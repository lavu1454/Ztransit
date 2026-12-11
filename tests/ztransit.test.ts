import assert from 'node:assert/strict';
import test from 'node:test';
import { getDb } from '../server/db.ts';
import { getReclaimApiBase, getReclaimMapsBase, getReclaimMetroBase } from '../server/env.ts';
import {
  ensureAllChennaiFeedsIngested,
  getActiveServiceIdsForDate,
  parseGtfsTime,
  toServiceDateYmd,
} from '../server/gtfs.ts';
import { seedDataSourceRegistry } from '../server/inspector.ts';
import { evaluateFreshnessStatus, getRouteReliabilityFromObservations } from '../server/realtime.ts';
import {
  getRouteDetail,
  getStopDepartures,
  haversineMeters,
  searchRoutes,
  searchStops,
  sliceShapeBetweenStops,
} from '../server/transitService.ts';

test('GTFS time parser handles standard and 24:00:00+ extended service hours', () => {
  const normal = parseGtfsTime('06:30:15');
  assert.ok(normal);
  assert.equal(normal.seconds, 6 * 3600 + 30 * 60 + 15);
  assert.equal(normal.hhmm, '06:30');

  const postMidnight = parseGtfsTime('25:15:00');
  assert.ok(postMidnight);
  assert.equal(postMidnight.seconds, 25 * 3600 + 15 * 60);
  assert.equal(postMidnight.hhmm, '01:15');

  assert.equal(parseGtfsTime('invalid'), null);
  assert.equal(parseGtfsTime('12:75:00'), null);
});

test('Realtime freshness and matching status rules are strict', () => {
  assert.equal(evaluateFreshnessStatus(20, 10, true, 180), 'LIVE');
  assert.equal(evaluateFreshnessStatus(250, 10, true, 180), 'STALE');
  assert.equal(evaluateFreshnessStatus(20, 200, true, 180), 'STALE');
  assert.equal(evaluateFreshnessStatus(20, 10, false, 180), 'UNMATCHED');
});

test('Haversine distance computes Chennai stop distances accurately', () => {
  // T. Nagar (13.0402, 80.2335) to M.G.R. Central (13.0819, 80.2753) ~ 6.48 km
  const dist = haversineMeters(13.0402, 80.2335, 13.0819, 80.2753);
  assert.ok(dist > 6000 && dist < 7000, `Unexpected distance: ${dist}`);
});

test('Environment base URL validators enforce verified Reclaim transit hosts', () => {
  const prevApi = process.env.RECLAIM_API_BASE;
  const prevMetro = process.env.RECLAIM_METRO_RT_BASE;

  process.env.RECLAIM_API_BASE = 'https://api.app.reclaim.ai';
  assert.equal(getReclaimApiBase(), 'https://api.reclaim.city');

  process.env.RECLAIM_METRO_RT_BASE = 'https://api.reclaim.city';
  assert.equal(getReclaimMetroBase(), 'https://metro.reclaim.city');

  process.env.RECLAIM_API_BASE = prevApi;
  process.env.RECLAIM_METRO_RT_BASE = prevMetro;
  assert.equal(getReclaimMapsBase().includes('reclaim'), true);
});

test('Shape slicing extracts forward and reverse stop sub-polylines accurately', () => {
  const line: Array<[number, number]> = [
    [13.030, 80.230],
    [13.040, 80.234],
    [13.050, 80.245],
    [13.060, 80.255],
    [13.080, 80.275],
  ];
  const fwd = sliceShapeBetweenStops(line, 13.0401, 80.2341, 13.0601, 80.2551);
  assert.equal(fwd.length, 3);
  assert.deepEqual(fwd[0], [13.040, 80.234]);
  assert.deepEqual(fwd[2], [13.060, 80.255]);

  const rev = sliceShapeBetweenStops(line, 13.0601, 80.2551, 13.0401, 80.2341);
  assert.equal(rev.length, 3);
  assert.deepEqual(rev[0], [13.060, 80.255]);
  assert.deepEqual(rev[2], [13.040, 80.234]);
});

test('Imported GTFS feeds support stop/route search, ordered stops, and service calendars', async () => {
  getDb();
  seedDataSourceRegistry();
  const feeds = await ensureAllChennaiFeedsIngested();
  assert.ok(feeds.length >= 2);

  const stops = searchStops('Pondy Bazaar', { limit: 5 });
  assert.ok(stops.length > 0);
  assert.ok(stops.every((s) => s.id.includes(':')));

  const routes = searchRoutes('21G', { limit: 5 });
  assert.ok(routes.some((r) => r.routeShortName === '21G'));

  const detail = getRouteDetail('mtc:21G');
  assert.ok(detail);
  assert.ok(detail.directions.length > 0);
  const dir0 = detail.directions[0];
  assert.ok(dir0.stops.length > 10);
  for (let i = 1; i < dir0.stops.length; i++) {
    assert.ok(dir0.stops[i].stopSequence >= dir0.stops[i - 1].stopSequence);
  }

  const today = toServiceDateYmd();
  const activeToday = getActiveServiceIdsForDate('mtc', today);
  assert.ok(activeToday.size > 0);
  const outOfRange = getActiveServiceIdsForDate('mtc', '20990101');
  assert.equal(outOfRange.size, 0);

  const futureBoard = await getStopDepartures('mtc:S01027', {
    date: '2026-12-25',
    fromTime: '09:00',
    windowMin: 60,
  });
  assert.ok(futureBoard);
  assert.equal(futureBoard.realtimeFeedStatus, 'SCHEDULED');
  assert.ok(futureBoard.departures.every((d) => d.status === 'SCHEDULED' && !d.isGhostBus));

  const rel = getRouteReliabilityFromObservations('NON_EXISTENT_ROUTE_XYZ');
  assert.equal(rel.sufficientData, false);
  assert.equal(rel.avgDelaySec, null);
});
