import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { closeDb, getDb } from '../server/db.ts';
import { isReplayEnabled } from '../server/env.ts';
import {
  buildCanonicalIncidentId,
  clearReplayIncidents,
  getIncidentFeedStatus,
  IncidentPoller,
  ingestTrafficAlertsPoll,
  listIncidentEvents,
  listStoredIncidents,
  parseCacheMaxAgeSec,
  parseIncidentGeometry,
  parseRetryAfterMs,
  REPLAY_TRAFFIC_PROVIDER,
  splitAndNormalizeRoutes,
  type RawTrafficFeatureCollection,
  type TrafficPollHttpResult,
} from '../server/incidents.ts';
import { seedDataSourceRegistry } from '../server/inspector.ts';

let tempDir = '';
let prevDbPath: string | undefined;

function makeFeature(
  id: string,
  overrides?: {
    city?: string;
    agency?: string;
    type?: string;
    kind?: string;
    severity?: number;
    status?: string;
    place?: string;
    direction?: string;
    text?: string;
    start?: number | null;
    end?: number | null;
    route_ids?: string[];
    stop_ids?: string[];
    tags?: string[];
    vehicles?: string[];
    geometry?: unknown;
  }
) {
  return {
    type: 'Feature',
    geometry:
      overrides?.geometry !== undefined
        ? overrides.geometry
        : {
            type: 'Point',
            coordinates: [80.2335, 13.0402],
          },
    properties: {
      id,
      city: overrides?.city ?? 'chennai',
      agency: overrides?.agency ?? 'Greater Chennai Traffic Police',
      type: overrides?.type ?? 'traffic_jam',
      kind: overrides?.kind ?? 'alerts',
      severity: overrides?.severity ?? 2,
      status: overrides?.status ?? 'active',
      place: overrides?.place ?? 'T. Nagar Pondy Bazaar',
      direction: overrides?.direction ?? 'northbound',
      text: overrides?.text ?? `Incident ${id} causing bus delay`,
      start: overrides?.start !== undefined ? overrides.start : 1760000000,
      end: overrides?.end !== undefined ? overrides.end : null,
      source_url: 'https://x.com/ChennaiTraffic/status/123456',
      route_ids: overrides?.route_ids ?? ['21G', '18A / 21G'],
      stop_ids: overrides?.stop_ids ?? ['S_EXT_1'],
      tags: overrides?.tags ?? ['congestion', 'diversion'],
      vehicles: overrides?.vehicles ?? ['TN01N1234'],
    },
  };
}

function makeFc(
  features: ReturnType<typeof makeFeature>[],
  opts?: {
    city?: string;
    ok?: boolean;
    source_updated?: number | null;
    fetched?: number | null;
  }
): RawTrafficFeatureCollection {
  return {
    type: 'FeatureCollection',
    city: opts?.city ?? 'chennai',
    kind: 'alerts',
    state: 'active',
    count: features.length,
    freshness: {
      ok: opts?.ok ?? true,
      source_updated: opts?.source_updated !== undefined ? opts.source_updated : 1760000100,
      fetched: opts?.fetched !== undefined ? opts.fetched : 1760000200,
    },
    features,
  };
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase1-'));
  closeDb();
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'incidents-test.db');
  getDb();
  seedDataSourceRegistry();
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM incident_events;
    DELETE FROM incidents;
    DELETE FROM provider_polls;
  `);
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) {
    delete process.env.ZTRANSIT_DB_PATH;
  } else {
    process.env.ZTRANSIT_DB_PATH = prevDbPath;
  }
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Poll success populates 5 freshness indicators and unchanged source_updated stays CURRENT (not stale)', async () => {
  let nowMs = 1_760_000_500_000;
  const fixedSourceUpdated = 1_760_000_100;
  const poller = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 60,
    nowFn: () => nowMs,
    fetcher: async () => ({
      ok: true,
      status: 200,
      data: makeFc([makeFeature('INC-1')], {
        ok: true,
        source_updated: fixedSourceUpdated,
        fetched: Math.floor(nowMs / 1000),
      }),
      cacheControl: 'public, max-age=30',
      retryAfter: null,
    }),
  });

  const s1 = await poller.pollOnce(true);
  assert.equal(s1.qualifying, true);
  assert.equal(s1.insertedCount, 1);

  nowMs += 60_000;
  const s2 = await poller.pollOnce(true);
  assert.equal(s2.qualifying, true);
  assert.equal(s2.updatedCount, 0);

  const status = getIncidentFeedStatus('chennai', nowMs, 60);
  assert.equal(status.feedStatus, 'CURRENT');
  assert.equal(status.providerOk, true);
  assert.equal(status.sourceUpdatedTs, fixedSourceUpdated);
  assert.ok(status.providerFetchedTs);
  assert.ok(status.lastSuccessfulPollIso);
  assert.ok(status.lastQualifyingPollIso);
  assert.equal(status.sourceSilenceNotice, null);
  assert.equal(status.activeIncidentsCount, 1);
  assert.ok(status.attribution.includes('Greater Chennai Traffic Police'));
});

test('Poll failure transitions feed from CURRENT -> STALE -> UNAVAILABLE after max poll age', async () => {
  let nowMs = 1_760_000_000_000;
  let shouldFail = false;

  const poller = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 60,
    nowFn: () => nowMs,
    fetcher: async (): Promise<TrafficPollHttpResult> => {
      if (shouldFail) {
        return {
          ok: false,
          status: 503,
          data: null,
          cacheControl: null,
          retryAfter: null,
          error: 'HTTP 503 Service Unavailable',
        };
      }
      return {
        ok: true,
        status: 200,
        data: makeFc([makeFeature('INC-FAIL-1')]),
        cacheControl: 'public, max-age=30',
        retryAfter: null,
      };
    },
  });

  await poller.pollOnce(true);
  assert.equal(getIncidentFeedStatus('chennai', nowMs).feedStatus, 'CURRENT');

  shouldFail = true;
  nowMs += 65_000;
  const failRes = await poller.pollOnce(true);
  assert.equal(failRes.qualifying, false);
  assert.equal(failRes.pollOk, false);

  // Within FEED_MAX_POLL_AGE_SEC (default 300s) -> STALE (serving last good copy)
  const staleStatus = getIncidentFeedStatus('chennai', nowMs);
  assert.equal(staleStatus.feedStatus, 'STALE');
  assert.equal(staleStatus.activeIncidentsCount, 1);
  assert.equal(staleStatus.lastPollHttpStatus, 503);

  // Beyond FEED_MAX_POLL_AGE_SEC (300s) -> UNAVAILABLE
  const unavailStatus = getIncidentFeedStatus('chennai', nowMs + 310_000);
  assert.equal(unavailStatus.feedStatus, 'UNAVAILABLE');
});

test('Provider stale response (freshness.ok === false) marks STALE and pauses lifecycle clearing', async () => {
  let nowMs = 1_760_000_000_000;
  let freshnessOk = true;
  let features = [makeFeature('INC-STALE-KEEP')];

  const poller = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 60,
    clearMissedPolls: 2,
    nowFn: () => nowMs,
    fetcher: async () => ({
      ok: true,
      status: 200,
      data: makeFc(features, { ok: freshnessOk, source_updated: 1760000010, fetched: 1760000020 }),
      cacheControl: 'public, max-age=30',
      retryAfter: null,
    }),
  });

  await poller.pollOnce(true);

  // Stale provider response omits the incident, yet must NOT increment missed_fresh_polls or clear it
  freshnessOk = false;
  features = [];
  nowMs += 60_000;
  const stalePoll = await poller.pollOnce(true);
  assert.equal(stalePoll.pollOk, true);
  assert.equal(stalePoll.qualifying, false);
  assert.equal(stalePoll.freshnessOk, false);
  assert.equal(stalePoll.notReturnedCount, 0);
  assert.equal(stalePoll.clearedInferredCount, 0);

  const feedStatus = getIncidentFeedStatus('chennai', nowMs);
  assert.equal(feedStatus.feedStatus, 'STALE');
  assert.equal(feedStatus.providerOk, false);

  const stored = listStoredIncidents({ city: 'chennai' });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].lifecycleState, 'NEW');
  assert.equal(stored[0].missedFreshPolls, 0);
});

test('Poller respects Cache-Control max-age window and backs off on HTTP 429 Retry-After', async () => {
  assert.equal(parseCacheMaxAgeSec('public, max-age=30'), 30);
  assert.equal(parseCacheMaxAgeSec('max-age=90, must-revalidate'), 90);
  assert.equal(parseRetryAfterMs('45'), 45_000);

  let nowMs = 1_760_000_000_000;
  let fetchCalls = 0;
  let mode: 'ok' | '429' = 'ok';

  const poller = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 30,
    maxBackoffMs: 240_000,
    nowFn: () => nowMs,
    jitterFn: () => 0.5,
    fetcher: async () => {
      fetchCalls++;
      if (mode === '429') {
        return {
          ok: false,
          status: 429,
          data: null,
          cacheControl: null,
          retryAfter: '75',
          error: 'HTTP 429 Too Many Requests',
        };
      }
      return {
        ok: true,
        status: 200,
        data: makeFc([makeFeature('INC-RL-1')]),
        cacheControl: 'public, max-age=90',
        retryAfter: null,
      };
    },
  });

  // First call honors max-age=90 (> pollIntervalSec 30)
  await poller.pollOnce(true);
  assert.equal(fetchCalls, 1);
  assert.equal(poller.getNextDelayMs(), 90_000);

  // Within cache window (30s < 90s): non-forced pollOnce skips HTTP request
  nowMs += 30_000;
  const skipped = await poller.pollOnce(false);
  assert.equal(fetchCalls, 1);
  assert.match(skipped.error || '', /Skipped poll/);

  // After 90s window expires, simulate 429 with Retry-After: 75
  nowMs += 65_000;
  mode = '429';
  await poller.pollOnce(false);
  assert.equal(fetchCalls, 2);
  assert.ok(poller.getNextDelayMs() >= 75_000);

  // Second consecutive 429 without Retry-After grows exponentially
  nowMs += 80_000;
  await poller.pollOnce(true);
  assert.equal(fetchCalls, 3);
  assert.ok(poller.getNextDelayMs() >= 60_000);
});

test('Deduplicates duplicate IDs and prevents provider/city ID collisions', () => {
  const canonicalA = buildCanonicalIncidentId('reclaim_traffic', 'chennai', 'DUP-1');
  const canonicalB = buildCanonicalIncidentId('reclaim_traffic', 'bengaluru', 'DUP-1');
  const canonicalC = buildCanonicalIncidentId('other_provider', 'chennai', 'DUP-1');
  assert.notEqual(canonicalA, canonicalB);
  assert.notEqual(canonicalA, canonicalC);

  // Same ID twice in one payload + preserved metadata
  const s1 = ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic',
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: 1_760_000_000_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([
      makeFeature('DUP-1', {
        text: 'First version',
        kind: 'alerts',
        severity: 3,
        status: 'active',
        direction: 'southbound',
        route_ids: ['21G / 47A', '5C'],
        stop_ids: ['STOP_99'],
        tags: ['flooding'],
        vehicles: ['TN01N9999'],
      }),
      makeFeature('DUP-1', { text: 'Duplicate second copy in same poll' }),
    ]),
  });

  assert.equal(s1.alertCount, 1);
  assert.equal(s1.dedupedCount, 1);
  assert.equal(s1.insertedCount, 1);

  // Same raw ID 'DUP-1' in a different city & different provider must NOT overwrite Chennai incident
  ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic',
    city: 'bengaluru',
    endpoint: '/traffic/v1/bengaluru/alerts',
    finishedAtMs: 1_760_000_010_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([makeFeature('DUP-1', { city: 'bengaluru', text: 'Bengaluru jam' })], {
      city: 'bengaluru',
    }),
  });
  ingestTrafficAlertsPoll({
    provider: 'other_provider',
    city: 'chennai',
    endpoint: '/other/alerts',
    finishedAtMs: 1_760_000_020_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([makeFeature('DUP-1', { text: 'Other provider Chennai jam' })]),
  });

  // Unchanged second poll for Chennai reclaim_traffic -> ACTIVE, lastChangedAt unchanged, no UPDATED event
  const s2 = ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic',
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: 1_760_000_060_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([
      makeFeature('DUP-1', {
        text: 'First version',
        kind: 'alerts',
        severity: 3,
        status: 'active',
        direction: 'southbound',
        route_ids: ['21G / 47A', '5C'],
        stop_ids: ['STOP_99'],
        tags: ['flooding'],
        vehicles: ['TN01N9999'],
      }),
    ]),
  });
  assert.equal(s2.updatedCount, 0);

  const chennaiRows = listStoredIncidents({ city: 'chennai', includeCleared: true });
  assert.equal(chennaiRows.length, 2);
  const reclaimRow = chennaiRows.find((r) => r.provider === 'reclaim_traffic');
  assert.ok(reclaimRow);
  assert.equal(reclaimRow.text, 'First version');
  assert.equal(reclaimRow.lifecycleState, 'ACTIVE');
  assert.equal(reclaimRow.firstSeenAt, reclaimRow.lastChangedAt);
  assert.deepEqual(reclaimRow.normalizedRoutes, ['21G', '47A', '5C']);
  assert.equal(reclaimRow.kind, 'alerts');
  assert.equal(reclaimRow.severity, 3);
  assert.equal(reclaimRow.direction, 'southbound');
  assert.deepEqual(reclaimRow.stopIds, ['STOP_99']);
  assert.deepEqual(reclaimRow.tags, ['flooding']);
  assert.deepEqual(reclaimRow.vehicles, ['TN01N9999']);
  assert.equal(listIncidentEvents(reclaimRow.id).map((e) => e.event).join(','), 'NEW');

  // Modified text on poll 3 -> UPDATED event logged
  const s3 = ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic',
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: 1_760_000_120_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([makeFeature('DUP-1', { text: 'Updated road closure extended' })]),
  });
  assert.equal(s3.updatedCount, 1);
  assert.deepEqual(
    listIncidentEvents(reclaimRow.id).map((e) => e.event),
    ['NEW', 'UPDATED']
  );
});

test('Consecutive qualifying poll misses infer CLEARED_INFERRED / EXPIRED; end timestamp while present triggers reassessment only; reappearance resets misses', () => {
  const t0 = 1_760_000_000;
  // Two incidents: A has no end; B has end=t0+30
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: t0 * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([
      makeFeature('INC-A', { end: null }),
      makeFeature('INC-B', { end: t0 + 30 }),
    ]),
  });

  // At t0+60, INC-B's end timestamp has passed, BUT it is still returned -> must remain ACTIVE and emit END_PASSED_REASSESS
  const stillPresent = ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 60) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([
      makeFeature('INC-A', { end: null }),
      makeFeature('INC-B', { end: t0 + 30 }),
    ]),
  });
  assert.equal(stillPresent.endReassessedCount, 1);
  assert.equal(stillPresent.expiredCount, 0);

  const activeB = listStoredIncidents({ city: 'chennai' }).find((i) => i.providerIncidentId === 'INC-B');
  assert.equal(activeB?.lifecycleState, 'ACTIVE');
  assert.ok(listIncidentEvents(activeB!.id).some((e) => e.event === 'END_PASSED_REASSESS'));

  // Non-qualifying failed poll & stale poll must NOT increment misses
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 90) * 1000,
    httpStatus: 500,
    fetchOk: false,
    clearMissedPolls: 2,
  });
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 100) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([], { ok: false }),
  });

  // Qualifying miss #1 for both A and B -> NOT_RETURNED
  const miss1 = ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 120) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([], { ok: true }),
  });
  assert.equal(miss1.notReturnedCount, 2);

  // INC-A reappears on next poll; INC-B stays missing (miss #2 -> EXPIRED because end <= now)
  const miss2 = ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 180) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([makeFeature('INC-A', { end: null })], { ok: true }),
  });
  assert.equal(miss2.reappearedCount, 1);
  assert.equal(miss2.expiredCount, 1);

  const allIncidents = listStoredIncidents({ city: 'chennai', includeCleared: true });
  const incA = allIncidents.find((i) => i.providerIncidentId === 'INC-A')!;
  const incB = allIncidents.find((i) => i.providerIncidentId === 'INC-B')!;
  assert.equal(incA.lifecycleState, 'ACTIVE');
  assert.equal(incA.missedFreshPolls, 0);
  assert.ok(listIncidentEvents(incA.id).some((e) => e.event === 'REAPPEARED'));
  assert.equal(incB.lifecycleState, 'EXPIRED');

  // Now INC-A misses twice consecutively -> CLEARED_INFERRED
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 240) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([], { ok: true }),
  });
  const clearedRes = ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (t0 + 300) * 1000,
    httpStatus: 200,
    fetchOk: true,
    clearMissedPolls: 2,
    rawPayload: makeFc([], { ok: true }),
  });
  assert.equal(clearedRes.clearedInferredCount, 1);

  const incACleared = listStoredIncidents({ city: 'chennai', includeCleared: true }).find(
    (i) => i.providerIncidentId === 'INC-A'
  )!;
  assert.equal(incACleared.lifecycleState, 'CLEARED_INFERRED');
});

test('Parses Point, GeometryCollection, LineString, and MultiLineString geometries and normalizes routes', () => {
  assert.deepEqual(splitAndNormalizeRoutes(['21G / 47A', ' 18A ', '21G']), ['21G', '47A', '18A']);

  const pt = parseIncidentGeometry({ type: 'Point', coordinates: [80.25, 13.05] });
  assert.ok(pt);
  assert.equal(pt.centroidLat, 13.05);
  assert.equal(pt.centroidLon, 80.25);
  assert.deepEqual(pt.points, [[13.05, 80.25]]);

  const line = parseIncidentGeometry({
    type: 'LineString',
    coordinates: [
      [80.20, 13.00],
      [80.22, 13.02],
    ],
  });
  assert.ok(line);
  assert.equal(line.lines.length, 1);
  assert.equal(line.centroidLat, 13.01);
  assert.equal(line.centroidLon, 80.21);

  const multiLine = parseIncidentGeometry({
    type: 'MultiLineString',
    coordinates: [
      [
        [80.20, 13.00],
        [80.22, 13.02],
      ],
      [
        [80.24, 13.04],
        [80.26, 13.06],
      ],
    ],
  });
  assert.ok(multiLine);
  assert.equal(multiLine.lines.length, 2);

  const gc = parseIncidentGeometry({
    type: 'GeometryCollection',
    geometries: [
      { type: 'Point', coordinates: [80.2335, 13.0402] },
      {
        type: 'LineString',
        coordinates: [
          [80.23, 13.04],
          [80.24, 13.05],
        ],
      },
    ],
  });
  assert.ok(gc);
  assert.equal(gc.rawType, 'GeometryCollection');
  assert.equal(gc.points.length, 1);
  assert.equal(gc.lines.length, 1);
  assert.equal(gc.centroidLat, 13.0402);
  assert.equal(gc.centroidLon, 80.2335);

  assert.equal(parseIncidentGeometry({ type: 'Point', coordinates: [999, 999] }), null);
});

test('SQLite incident state, events, and feed status persist across DB close/reopen without duplicating', async () => {
  const t0 = 1_760_000_000_000;
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: t0,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: makeFc([makeFeature('PERSIST-1', { text: 'Anna Flyover lane blocked' })]),
  });

  // Simulate process restart by closing SQLite and instantiating a new poller
  closeDb();
  getDb();

  const pollerAfterRestart = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 60,
    nowFn: () => t0 + 60_000,
    fetcher: async () => ({
      ok: true,
      status: 200,
      data: makeFc([makeFeature('PERSIST-1', { text: 'Anna Flyover lane blocked' })]),
      cacheControl: 'public, max-age=30',
      retryAfter: null,
    }),
  });

  const res = await pollerAfterRestart.pollOnce(true);
  assert.equal(res.insertedCount, 0);
  assert.equal(res.updatedCount, 0);

  const incidents = listStoredIncidents({ city: 'chennai' });
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].lifecycleState, 'ACTIVE');
  assert.equal(getIncidentFeedStatus('chennai', t0 + 60_000).feedStatus, 'CURRENT');
});

test('Replay incidents are strictly labelled, isolated from live incidents, and gated in production', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevEnableReplay = process.env.ENABLE_REPLAY;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ENABLE_REPLAY;
    assert.equal(isReplayEnabled(), false);

    process.env.ENABLE_REPLAY = 'true';
    assert.equal(isReplayEnabled(), true);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevEnableReplay === undefined) delete process.env.ENABLE_REPLAY;
    else process.env.ENABLE_REPLAY = prevEnableReplay;
  }

  ingestTrafficAlertsPoll({
    provider: REPLAY_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: '/api/dev/replay',
    finishedAtMs: 1_760_000_000_000,
    httpStatus: 200,
    fetchOk: true,
    isReplay: true,
    rawPayload: makeFc([makeFeature('REPLAY-1', { text: 'Simulated diversion' })]),
  });

  // Excluded from default live list
  assert.equal(listStoredIncidents({ city: 'chennai' }).length, 0);

  // Visible when includeReplay=true with strict REPLAY — not live label
  const replayRows = listStoredIncidents({ city: 'chennai', includeReplay: true });
  assert.equal(replayRows.length, 1);
  assert.equal(replayRows[0].isReplay, true);
  assert.equal(replayRows[0].replayLabel, 'REPLAY — not live');
  assert.equal(replayRows[0].provider, REPLAY_TRAFFIC_PROVIDER);

  // Replay ingestion must NOT overwrite live provider_polls
  assert.equal(getIncidentFeedStatus('chennai').lastPollAttemptIso, null);

  const deleted = clearReplayIncidents('chennai');
  assert.equal(deleted, 1);
});
