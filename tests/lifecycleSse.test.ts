import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { JourneyOption, LocationCandidate, MonitoredJourneySnapshot } from '../shared/types.ts';
import { closeDb, getDb } from '../server/db.ts';
import {
  getIncidentFeedStatus,
  IncidentPoller,
  ingestTrafficAlertsPoll,
  listStoredIncidents,
} from '../server/incidents.ts';
import { seedDataSourceRegistry } from '../server/inspector.ts';
import {
  createMonitoredJourney,
  deleteMonitoredJourneyByToken,
  dismissAssessmentByToken,
  getMonitoredJourneyByToken,
  getMonitoredJourneySnapshotByToken,
  parseIstDateTimeToUnix,
  purgeExpiredMonitoredJourneys,
  reassessAllMonitoredJourneys,
  registerMonitoringIncidentHooks,
  subscribeJourneyStream,
} from '../server/monitoring.ts';
import { acceptMonitoredAlternative, generateAndVerifyAlternatives } from '../server/rerouting.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';

let tempDir = '';
let prevDbPath: string | undefined;

function getIstDateAndHm(unixSec: number): { serviceDate: string; hm: string } {
  const d = new Date(unixSec * 1000);
  const serviceDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const hm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return { serviceDate, hm };
}

const origin: LocationCandidate = {
  id: 'mtc:STOP_A',
  feedId: 'mtc',
  sourceStopId: 'STOP_A',
  name: 'Broadway Terminal',
  lat: 13.088,
  lon: 80.283,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

const destination: LocationCandidate = {
  id: 'mtc:STOP_D',
  feedId: 'mtc',
  sourceStopId: 'STOP_D',
  name: 'Guindy Industrial Estate',
  lat: 13.01,
  lon: 80.22,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

function seedGtfs() {
  const db = getDb();
  db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `).run();

  const insRoute = db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES (?, 'mtc', ?, 'mtc:MTC', ?, ?, 3)
  `);
  insRoute.run('mtc:21G', '21G', '21G', 'BROADWAY TO TAMBARAM VIA CHEPAUK');
  insRoute.run('mtc:16A', '16A', '16A', 'BROADWAY TO GUINDY VIA EGMORE');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Broadway Terminal', 13.088, 80.283);
  insStop.run('mtc:STOP_B', 'STOP_B', 'Chepauk Stadium', 13.063, 80.280);
  insStop.run('mtc:STOP_EGMORE', 'STOP_EGMORE', 'Egmore Station', 13.073, 80.261);
  insStop.run('mtc:STOP_D', 'STOP_D', 'Guindy Industrial Estate', 13.010, 80.220);

  const insShp = db.prepare(`
    INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
    VALUES ('mtc', ?, ?, ?, ?)
  `);
  insShp.run('SHP_21G', 0, 13.088, 80.283);
  insShp.run('SHP_21G', 1, 13.063, 80.280);
  insShp.run('SHP_21G', 2, 13.010, 80.220);

  insShp.run('SHP_16A', 0, 13.088, 80.283);
  insShp.run('SHP_16A', 1, 13.073, 80.261);
  insShp.run('SHP_16A', 2, 13.010, 80.220);
}

function makeOption(route: '21G' | '16A', hhmmLeave: string, hhmmArrive: string): JourneyOption {
  const is16A = route === '16A';
  return {
    journeyId: `opt-${route}-${hhmmLeave}`,
    leaveTime: hhmmLeave,
    arriveTime: hhmmArrive,
    totalMin: 50,
    walkMin: 4,
    waitMin: 5,
    rideMin: 41,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: `leg-${route}`,
        mode: 'BUS',
        routeShortName: route,
        canonicalRouteId: `mtc:${route}`,
        headsign: is16A ? 'GUINDY VIA EGMORE' : 'TAMBARAM VIA CHEPAUK',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: hhmmLeave,
        alightStopName: 'Guindy Industrial Estate',
        alightStopId: 'STOP_D',
        alightCanonicalStopId: 'mtc:STOP_D',
        alightLat: 13.010,
        alightLon: 80.220,
        arriveAt: hhmmArrive,
        stopsCount: 3,
        shapeCoords: is16A
          ? [
              [13.088, 80.283],
              [13.073, 80.261],
              [13.010, 80.220],
            ]
          : [
              [13.088, 80.283],
              [13.063, 80.280],
              [13.010, 80.220],
            ],
        status: 'SCHEDULED',
      },
    ],
  };
}

function buildSseTestApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/monitor/:token/impacts', (req, res) => {
    const snap = getMonitoredJourneySnapshotByToken(req.params.token);
    if (!snap) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.json(snap);
  });

  app.get('/api/monitor/:token/stream', (req, res) => {
    const journey = getMonitoredJourneyByToken(req.params.token);
    if (!journey) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const snap = getMonitoredJourneySnapshotByToken(req.params.token);
    res.write(
      `event: connected\ndata: ${JSON.stringify({ type: 'connected', journeyId: journey.id, data: snap })}\n\n`
    );
    const unsub = subscribeJourneyStream(journey.id, (evt) => {
      if (!res.writableEnded) {
        res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
      }
    });
    req.on('close', () => {
      unsub();
      if (!res.writableEnded) res.end();
    });
  });

  app.delete('/api/monitor/:token', (req, res) => {
    const deleted = deleteMonitoredJourneyByToken(req.params.token);
    res.status(deleted ? 200 : 404).json({ ok: deleted });
  });

  return app;
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase6-'));
  closeDb();
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'phase6.db');
  getDb();
  seedDataSourceRegistry();
  seedGtfs();
  registerMonitoringIncidentHooks();
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM impact_assessments;
    DELETE FROM monitored_journeys;
    DELETE FROM route_alias_map;
    DELETE FROM unmapped_provider_routes;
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

test('SSE /api/monitor/:token/stream enforces token auth, streams NOT_RETURNED -> REAPPEARED -> CLEARED_INFERRED follow-ups, and preserves no duplicate banners', async () => {
  // Anchor journey dynamically around current real wall clock so stream + hooks agree on ACTIVE window
  const nowSec = Math.floor(Date.now() / 1000);
  const { serviceDate, hm: leaveHm } = getIstDateAndHm(nowSec + 300);
  const { hm: arriveHm } = getIstDateAndHm(nowSec + 3300);
  const incStart = nowSec - 1800;
  const incEnd = nowSec + 10800;

  const app = buildSseTestApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Unknown token -> 404
    const badRes = await fetch(`${baseUrl}/api/monitor/invalid-token-999/stream`);
    assert.equal(badRes.status, 404);

    // Create monitored journey active right now
    const created = createMonitoredJourney({
      origin,
      destination,
      option: makeOption('21G', leaveHm, arriveHm),
      serviceDate,
      consentAccepted: true,
      nowSec,
    });
    assert.equal(created.snapshot.journey.state, 'ACTIVE');

    // Open SSE stream
    const abort = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/monitor/${created.token}/stream`, {
      signal: abort.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    assert.ok(sseRes.body);

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    const frames: Array<{ event: string; data: { type: string; data?: MonitoredJourneySnapshot } }> = [];
    let buffer = '';

    async function readUntil(predicate: () => boolean): Promise<void> {
      const deadline = Date.now() + 3000;
      while (!predicate() && Date.now() < deadline) {
        const remainingMs = Math.max(50, deadline - Date.now());
        const readResult = await Promise.race([
          reader.read(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), remainingMs)),
        ]);
        if (!readResult || readResult.done) break;
        buffer += decoder.decode(readResult.value, { stream: true });
        let idx = buffer.indexOf('\n\n');
        while (idx !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let evtName = 'message';
          let dataLine = '';
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event: ')) evtName = line.slice(7).trim();
            else if (line.startsWith('data: ')) dataLine = line.slice(6).trim();
          }
          if (dataLine) {
            frames.push({ event: evtName, data: JSON.parse(dataLine) });
          }
          idx = buffer.indexOf('\n\n');
        }
      }
      assert.equal(predicate(), true, `Timed out waiting for SSE event. Received events: ${frames.map((f) => f.event).join(', ')}`);
    }

    // 1. Initial connected event
    await readUntil(() => frames.some((f) => f.event === 'connected'));
    assert.equal(frames[0].event, 'connected');

    // 2. Poll 1: Chepauk 21G incident appears -> impact:updated delivered via SSE via hooks
    const feature21G = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [80.280, 13.063] },
      properties: {
        id: 'PHASE6-21G',
        city: 'chennai',
        type: 'diversion',
        place: 'Victoria Hostel Road',
        text: 'Traffic diversion at Chepauk',
        start: incStart,
        end: incEnd,
        route_ids: ['21G'],
      },
    };
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: nowSec * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec, fetched: nowSec },
        features: [feature21G],
      },
    });
    await readUntil(() => frames.some((f) => f.event === 'impact:updated'));
    const impactEvt = frames.find((f) => f.event === 'impact:updated');
    assert.equal(impactEvt?.data.data?.highestConfidence, 'HIGH');

    // Dismiss banner; repeat identical poll -> no duplicate notification and stays dismissed
    dismissAssessmentByToken(created.token, undefined, nowSec + 10);
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: (nowSec + 20) * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec, fetched: nowSec + 20 },
        features: [feature21G],
      },
    });
    const snapAfterRepeat = getMonitoredJourneySnapshotByToken(created.token, nowSec + 20);
    assert.equal(snapAfterRepeat?.consolidatedBanner, null);

    // 3. Qualifying Miss #1 -> NOT_RETURNED ("clearance not confirmed", still retained on journey)
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: (nowSec + 60) * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec + 60, fetched: nowSec + 60 },
        features: [],
      },
    });
    await readUntil(() =>
      frames.some(
        (f) =>
          f.event === 'incident:lifecycle' &&
          f.data.data?.consolidatedBanner?.hasFollowUpNotice === true
      )
    );
    const notReturnedFrame = frames[frames.length - 1];
    assert.match(
      notReturnedFrame.data.data?.consolidatedBanner?.followUpMessage || '',
      /clearance is not confirmed/i
    );

    // 4. Incident REAPPEARS on next poll -> back to ACTIVE cleanly
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: (nowSec + 120) * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec + 120, fetched: nowSec + 120 },
        features: [feature21G],
      },
    });
    await readUntil(
      () => frames.filter((f) => f.event === 'incident:lifecycle').length >= 2
    );
    const reappearedSnap = frames[frames.length - 1].data.data;
    assert.equal(reappearedSnap?.impacts.length, 1);
    assert.equal(reappearedSnap?.impacts[0].incidentLifecycleState, 'ACTIVE');

    // 5. Two consecutive misses -> CLEARED_INFERRED ("Reported incident no longer listed as active")
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: (nowSec + 180) * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec + 180, fetched: nowSec + 180 },
        features: [],
      },
    });
    ingestTrafficAlertsPoll({
      city: 'chennai',
      endpoint: '/traffic/v1/chennai/alerts',
      finishedAtMs: (nowSec + 240) * 1000,
      httpStatus: 200,
      fetchOk: true,
      clearMissedPolls: 2,
      rawPayload: {
        type: 'FeatureCollection',
        city: 'chennai',
        freshness: { ok: true, source_updated: nowSec + 240, fetched: nowSec + 240 },
        features: [],
      },
    });
    await readUntil(() =>
      frames.some(
        (f) =>
          f.event === 'incident:lifecycle' &&
          f.data.data?.consolidatedBanner?.title === 'Reported incident no longer listed as active'
      )
    );
    const clearedBanner = frames[frames.length - 1].data.data?.consolidatedBanner;
    assert.equal(clearedBanner?.title, 'Reported incident no longer listed as active');
    assert.match(clearedBanner?.impactLabel || '', /usable again/i);

    abort.abort();
    await reader.cancel().catch(() => null);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test('IncidentPoller checks alerts?state=all before clearing, accepted v2 is reassessed on new disruption, and journeys auto-complete & expire', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const { serviceDate, hm: leaveHm } = getIstDateAndHm(nowSec + 300);
  const { hm: arriveHm } = getIstDateAndHm(nowSec + 3300);
  const { hm: altLeaveHm } = getIstDateAndHm(nowSec + 600);
  const { hm: altArriveHm } = getIstDateAndHm(nowSec + 3600);
  const incStart = nowSec - 1800;
  const incEnd = nowSec + 10800;
  let nowMs = nowSec * 1000;

  let activeReturned = true;
  let stateAllReturned = true;

  const poller = new IncidentPoller({
    city: 'chennai',
    pollIntervalSec: 60,
    clearMissedPolls: 2,
    nowFn: () => nowMs,
    fetcher: async (url) => {
      const isStateAll = url.includes('state=all');
      const includeFeature = isStateAll ? stateAllReturned : activeReturned;
      return {
        ok: true,
        status: 200,
        cacheControl: 'public, max-age=30',
        retryAfter: null,
        data: {
          type: 'FeatureCollection',
          city: 'chennai',
          freshness: { ok: true, source_updated: Math.floor(nowMs / 1000), fetched: Math.floor(nowMs / 1000) },
          features: includeFeature
            ? [
                {
                  type: 'Feature',
                  geometry: { type: 'Point', coordinates: [80.280, 13.063] },
                  properties: {
                    id: 'STATE-ALL-CHK-1',
                    city: 'chennai',
                    status: isStateAll ? 'upcoming' : 'active',
                    type: 'diversion',
                    place: 'Victoria Hostel Road',
                    text: 'Match diversion',
                    start: incStart,
                    end: incEnd,
                    route_ids: ['21G'],
                  },
                },
              ]
            : [],
        },
      };
    },
  });

  // Poll 1: present
  await poller.pollOnce(true);
  // Poll 2: missing from state=active -> NOT_RETURNED (miss 1)
  nowMs += 60_000;
  activeReturned = false;
  await poller.pollOnce(true);
  assert.equal(listStoredIncidents({ city: 'chennai' })[0].lifecycleState, 'NOT_RETURNED');

  // Poll 3: miss 2 would normally clear, BUT state=all still lists it as upcoming -> stays NOT_RETURNED!
  nowMs += 60_000;
  await poller.pollOnce(true);
  assert.equal(listStoredIncidents({ city: 'chennai' })[0].lifecycleState, 'NOT_RETURNED');

  // Poll 4: now state=all also stops returning it -> CLEARED_INFERRED!
  nowMs += 60_000;
  stateAllReturned = false;
  await poller.pollOnce(true);
  const clearedRow = listStoredIncidents({ city: 'chennai', includeCleared: true })[0];
  assert.equal(clearedRow.lifecycleState, 'CLEARED_INFERRED');
  assert.equal(getIncidentFeedStatus('chennai', nowMs).activeIncidentsCount, 0);

  // Accepted alternative v2 gets reassessed when new disruption hits 16A
  const v1 = createMonitoredJourney({
    origin,
    destination,
    option: makeOption('21G', leaveHm, arriveHm),
    serviceDate,
    consentAccepted: true,
    nowSec,
  });

  const altRes = await generateAndVerifyAlternatives(v1.token, {
    nowSec,
    plannerFn: async (req) => ({
      planId: 'mock-plan-16a',
      origin: req.from,
      destination: req.to,
      serviceDate: req.date || serviceDate,
      requestedTime: req.time || altLeaveHm,
      timezone: 'Asia/Kolkata',
      source: 'Mock Reclaim',
      status: 'SCHEDULED',
      options: [makeOption('16A', altLeaveHm, altArriveHm)],
    }),
  });
  assert.equal(altRes?.alternatives.length, 1);

  const v2 = acceptMonitoredAlternative(v1.token, altRes!.alternatives[0].option, { nowSec });
  assert.ok(v2);
  assert.equal(v2.snapshot.journey.version, 2);
  assert.equal(v2.snapshot.activeAlertCount, 0);

  // Now new incident impacts 16A near Egmore!
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: (nowSec + 120) * 1000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec + 120, fetched: nowSec + 120 },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.261, 13.073] },
          properties: {
            id: 'EGMORE-16A-NEW',
            city: 'chennai',
            type: 'accident',
            place: 'Egmore Pantheon Rd',
            text: 'Accident near Egmore',
            start: incStart,
            end: incEnd,
            route_ids: ['16A'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();

  const v2After = getMonitoredJourneySnapshotByToken(v2.token, nowSec + 120);
  assert.equal(v2After?.highestConfidence, 'HIGH');
  assert.equal(v2After?.impacts[0].affectedRouteShortName, '16A');

  // Auto-COMPLETE after plannedArrival (nowSec + 3600) + MONITOR_TAIL_MIN (30m)
  const afterTailSec = nowSec + 6000;
  reassessAllMonitoredJourneys({ isReplay: false, nowSec: afterTailSec });
  const completedSnap = getMonitoredJourneySnapshotByToken(v2.token, afterTailSec);
  assert.equal(completedSnap?.journey.state, 'COMPLETED');
  assert.equal(completedSnap?.activeAlertCount, 0);

  // Auto-EXPIRED purge after retention window
  const farFuture = nowSec + 48 * 3600;
  const purged = purgeExpiredMonitoredJourneys(farFuture);
  assert.ok(purged >= 1);
  assert.equal(getMonitoredJourneySnapshotByToken(v2.token, farFuture), null);
});
