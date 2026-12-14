import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { JourneyOption, LocationCandidate } from '../shared/types.ts';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll, REPLAY_TRAFFIC_PROVIDER } from '../server/incidents.ts';
import {
  createMonitoredJourney,
  deleteMonitoredJourneyByToken,
  dismissAssessmentByToken,
  getMonitoredJourneyByToken,
  getMonitoredJourneySnapshotByToken,
  hashMonitorToken,
  parseIstDateTimeToUnix,
  purgeExpiredMonitoredJourneys,
  updateMonitoredJourneyControl,
} from '../server/monitoring.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';

let tempDir = '';
let prevDbPath: string | undefined;

const origin: LocationCandidate = {
  id: 'mtc:STOP_A',
  feedId: 'mtc',
  sourceStopId: 'STOP_A',
  name: 'Broadway',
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
  name: 'Guindy',
  lat: 13.01,
  lon: 80.22,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

function seedTestGtfs() {
  const db = getDb();
  db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `).run();

  const insRoute = db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES (?, 'mtc', ?, 'mtc:MTC', ?, ?, 3)
  `);
  insRoute.run('mtc:21G', '21G', '21G', 'BROADWAY TO TAMBARAM');
  insRoute.run('mtc:16A', '16A', '16A', 'KOYAMBEDU TO VANDALUR');
  insRoute.run('mtc:47D', '47D', '47D', 'AVADI TO THIRUVANMIYUR');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Broadway Terminal', 13.088, 80.283);
  insStop.run('mtc:STOP_B', 'STOP_B', 'Chepauk Stadium', 13.063, 80.280);
  insStop.run('mtc:STOP_C', 'STOP_C', 'T. Nagar Panagal Park', 13.041, 80.233);
  insStop.run('mtc:STOP_D', 'STOP_D', 'Guindy Industrial Estate', 13.010, 80.220);

  db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES ('mtc:TRIP_21G_0', 'mtc', 'TRIP_21G_0', 'mtc:21G', 'WK', 0, 'SHP_21G_0', 'TAMBARAM')
  `).run();

  const insSt = db.prepare(`
    INSERT OR IGNORE INTO stop_times (trip_id, feed_id, arrival_time, departure_time, arrival_seconds, departure_seconds, stop_id, stop_sequence)
    VALUES ('mtc:TRIP_21G_0', 'mtc', ?, ?, ?, ?, ?, ?)
  `);
  insSt.run('10:00:00', '10:00:00', 36000, 36000, 'mtc:STOP_A', 0);
  insSt.run('10:15:00', '10:15:00', 36900, 36900, 'mtc:STOP_B', 1);
  insSt.run('10:30:00', '10:30:00', 37800, 37800, 'mtc:STOP_C', 2);
  insSt.run('10:50:00', '10:50:00', 39000, 39000, 'mtc:STOP_D', 3);

  const insShp = db.prepare(`
    INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
    VALUES ('mtc', 'SHP_21G_0', ?, ?, ?)
  `);
  insShp.run(0, 13.088, 80.283);
  insShp.run(1, 13.063, 80.280); // passes Victoria Hostel / Chepauk
  insShp.run(2, 13.041, 80.233); // passes Pinjala Subramanian / T. Nagar
  insShp.run(3, 13.010, 80.220);
}

function makeTwoBusOption(): JourneyOption {
  return {
    journeyId: 'plan-1-opt-1',
    leaveTime: '10:00',
    arriveTime: '11:00',
    totalMin: 60,
    walkMin: 5,
    waitMin: 5,
    rideMin: 50,
    changes: 1,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-0-bus-21g',
        mode: 'BUS',
        routeShortName: '21G',
        canonicalRouteId: 'mtc:21G',
        headsign: 'TAMBARAM',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:00',
        alightStopName: 'T. Nagar Panagal Park',
        alightStopId: 'STOP_C',
        alightCanonicalStopId: 'mtc:STOP_C',
        alightLat: 13.041,
        alightLon: 80.233,
        arriveAt: '10:30',
        stopsCount: 3,
        status: 'SCHEDULED',
      },
      {
        legId: 'leg-1-bus-47d',
        mode: 'BUS',
        routeShortName: '47D',
        canonicalRouteId: 'mtc:47D',
        headsign: 'THIRUVANMIYUR',
        boardStopName: 'T. Nagar Panagal Park',
        boardStopId: 'STOP_C',
        boardCanonicalStopId: 'mtc:STOP_C',
        boardLat: 13.041,
        boardLon: 80.233,
        boardAt: '10:35',
        alightStopName: 'Guindy Industrial Estate',
        alightStopId: 'STOP_D',
        alightCanonicalStopId: 'mtc:STOP_D',
        alightLat: 13.010,
        alightLon: 80.220,
        arriveAt: '11:00',
        stopsCount: 2,
        shapeCoords: [
          [13.041, 80.233],
          [13.025, 80.226],
          [13.010, 80.220],
        ],
        status: 'SCHEDULED',
      },
    ],
  };
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase3-'));
  closeDb();
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'monitoring-test.db');
  getDb();
  seedTestGtfs();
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

test('Consent enforcement, SHA-256 token privacy, deletion, and retention expiry purge', () => {
  const opt = makeTwoBusOption();
  assert.throws(() => {
    createMonitoredJourney({
      origin,
      destination,
      option: opt,
      serviceDate: '2026-12-12',
      consentAccepted: false,
      nowSec: parseIstDateTimeToUnix('2026-12-12', '09:45'),
    });
  }, /consent/i);

  const nowSec = parseIstDateTimeToUnix('2026-12-12', '09:45');
  const { token, snapshot } = createMonitoredJourney({
    origin,
    destination,
    option: opt,
    serviceDate: '2026-12-12',
    consentAccepted: true,
    nowSec,
  });

  assert.equal(snapshot.journey.state, 'ACTIVE');
  assert.equal(getMonitoredJourneyByToken('wrong-token', nowSec), null);

  const db = getDb();
  const rawRow = db
    .prepare(`SELECT token_hash FROM monitored_journeys WHERE id = ?`)
    .get(snapshot.journey.id) as { token_hash: string };
  assert.notEqual(rawRow.token_hash, token);
  assert.equal(rawRow.token_hash, hashMonitorToken(token));

  // Hard deletion removes row completely
  assert.equal(deleteMonitoredJourneyByToken(token), true);
  assert.equal(getMonitoredJourneyByToken(token, nowSec), null);

  // Expiry purge deletes expired journeys
  const created2 = createMonitoredJourney({
    origin,
    destination,
    option: opt,
    serviceDate: '2026-12-12',
    consentAccepted: true,
    nowSec,
  });
  const farFuture = nowSec + 72 * 3600;
  const purged = purgeExpiredMonitoredJourneys(farFuture);
  assert.equal(purged, 1);
  assert.equal(getMonitoredJourneyByToken(created2.token, farFuture), null);
});

test('Matches real GeometryCollection & route_ids for HIGH confidence, and rejects unmapped/stop_ids for HIGH', () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  const incStart = parseIstDateTimeToUnix(serviceDate, '08:00');
  const incEnd = parseIstDateTimeToUnix(serviceDate, '14:00');

  // Seed REPLAY poll with:
  // 1) Mapped route 21G intersecting Chepauk Point -> HIGH
  // 2) GeometryCollection (Point + LineString) on Pinjala Subramanian St with mapped route 21G -> HIGH
  // 3) Unmapped route 578T near leg 1 shape -> MEDIUM (never HIGH)
  // 4) Proximity-only incident 400m away with unrelated route 16A -> LOW (never surfaced to passenger)
  // 5) Opposite direction incident on 47D ("Northbound" vs leg moving south) -> LOW
  ingestTrafficAlertsPoll({
    provider: REPLAY_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: '/api/dev/replay',
    finishedAtMs: nowSec * 1000,
    httpStatus: 200,
    fetchOk: true,
    isReplay: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec, fetched: nowSec },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.280, 13.063] },
          properties: {
            id: 'chennai_x:2131366029582557251',
            city: 'chennai',
            type: 'diversion',
            place: 'Victoria Hostel Road (Chepauk)',
            text: 'Cricket match diversion near Chepauk',
            start: incStart,
            end: incEnd,
            route_ids: ['21G'],
            stop_ids: ['PROVIDER_STOP_ONLY'],
          },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'GeometryCollection',
            geometries: [
              { type: 'Point', coordinates: [80.233, 13.041] },
              {
                type: 'LineString',
                coordinates: [
                  [80.235, 13.042],
                  [80.231, 13.040],
                ],
              },
            ],
          },
          properties: {
            id: 'chennai_x:2129217272657109321',
            city: 'chennai',
            type: 'road_closure',
            place: 'Pinjala Subramanian Street',
            text: 'Metro construction diversion on Pinjala Subramanian St',
            start: incStart,
            end: null,
            route_ids: ['21G'],
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.226, 13.025] },
          properties: {
            id: 'UNMAPPED_578T',
            city: 'chennai',
            type: 'congestion',
            place: 'Saidapet Bridge',
            text: 'Slow traffic near Saidapet',
            start: incStart,
            end: incEnd,
            route_ids: ['578T'],
            stop_ids: ['STOP_C', 'STOP_D'],
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.2305, 13.025] }, // ~480m away from leg 1
          properties: {
            id: 'PROXIMITY_ONLY_CORRIDOR',
            city: 'chennai',
            type: 'congestion',
            place: 'Parallel Road West',
            text: 'Parallel corridor slowdown',
            start: incStart,
            end: incEnd,
            route_ids: ['16A'],
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.226, 13.025] },
          properties: {
            id: 'OPPOSITE_DIR_47D',
            city: 'chennai',
            type: 'diversion',
            place: 'Saidapet Northbound',
            direction: 'Northbound only',
            text: 'Northbound lane diverted',
            start: incStart,
            end: incEnd,
            route_ids: ['47D'],
          },
        },
      ],
    },
  });

  syncRouteMappingFromStoredIncidents();

  const { token, snapshot } = createMonitoredJourney({
    origin,
    destination,
    option: makeTwoBusOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: true,
    nowSec,
  });

  assert.equal(snapshot.journey.isReplay, true);
  assert.equal(snapshot.journey.replayLabel, 'REPLAY — not live');
  assert.equal(snapshot.highestConfidence, 'HIGH');

  // Visible alerts contain:
  // - Leg 0 (21G): Chepauk (HIGH) + Pinjala Subramanian St (HIGH)
  // - Leg 1 (47D): Pinjala Subramanian St at transfer stop (MEDIUM) + Saidapet unmapped 578T (MEDIUM)
  // Total = 4 leg-incident pairs across 3 distinct incidents; LOW proximity & opposite-dir are excluded!
  const visible = snapshot.impacts.filter((i) => i.confidence !== 'LOW');
  assert.equal(snapshot.activeAlertCount, 4);
  assert.equal(visible.length, 4);

  const highChepauk = visible.find((i) => i.incidentPlace.includes('Chepauk'));
  assert.ok(highChepauk);
  assert.equal(highChepauk.confidence, 'HIGH');
  assert.equal(highChepauk.evidence.routeMatched, true);
  assert.equal(highChepauk.evidence.geometryIntersects, true);

  const highGc = visible.find((i) => i.incidentPlace.includes('Pinjala Subramanian') && i.legIndex === 0);
  assert.ok(highGc);
  assert.equal(highGc.confidence, 'HIGH');

  // Unmapped 578T even with matching stop_ids must NEVER yield HIGH
  const unmappedSaidapet = visible.find((i) => i.incidentPlace === 'Saidapet Bridge');
  assert.ok(unmappedSaidapet);
  assert.equal(unmappedSaidapet.confidence, 'MEDIUM');
  assert.equal(unmappedSaidapet.evidence.routeMatched, false);
  assert.ok(unmappedSaidapet.evidence.unmappedProviderRoutesOnIncident.includes('578T'));

  // Opposite-direction 47D and proximity-only 16A must be downgraded to LOW diagnostics only
  const lowOnly = snapshot.impacts.filter((i) => i.confidence === 'LOW');
  assert.equal(lowOnly.length, 2);
  assert.ok(lowOnly.some((i) => i.evidence.directionCheck === 'MISMATCH'));
  assert.ok(lowOnly.some((i) => i.incidentPlace === 'Parallel Road West'));

  // Consolidated single banner summarizes all 3 distinct active passenger disruptions
  assert.ok(snapshot.consolidatedBanner);
  assert.equal(snapshot.consolidatedBanner.incidentCount, 3);
  assert.equal(snapshot.consolidatedBanner.delayLabel, 'Delay: unknown');
  assert.equal(snapshot.consolidatedBanner.replayLabel, 'REPLAY — not live');

  // Live monitored journey MUST remain isolated and unaffected by REPLAY incidents
  const liveMon = createMonitoredJourney({
    origin,
    destination,
    option: makeTwoBusOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: false,
    nowSec,
  });
  assert.equal(liveMon.snapshot.activeAlertCount, 0);
  assert.equal(liveMon.snapshot.consolidatedBanner, null);

  // Marking boarded on legIndex=1 passes leg 0 (21G), leaving only leg 1 matches (Pinjala transfer + Saidapet Bridge)
  const afterBoard = updateMonitoredJourneyControl(token, 'boarded', { legIndex: 1, nowSec });
  assert.ok(afterBoard);
  assert.equal(afterBoard.activeAlertCount, 2);
  assert.equal(afterBoard.highestConfidence, 'MEDIUM');

  // Dismiss clears passenger banner
  const afterDismiss = dismissAssessmentByToken(token, undefined, nowSec);
  assert.ok(afterDismiss);
  assert.equal(afterDismiss.activeAlertCount, 0);
  assert.equal(afterDismiss.consolidatedBanner, null);
});

test('Future journey stays dormant PLANNED and outside travel window or passed schedule emits no alert', () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  const pastStart = parseIstDateTimeToUnix(serviceDate, '06:00');
  const pastEnd = parseIstDateTimeToUnix(serviceDate, '08:00');

  ingestTrafficAlertsPoll({
    provider: REPLAY_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: '/api/dev/replay',
    finishedAtMs: nowSec * 1000,
    httpStatus: 200,
    fetchOk: true,
    isReplay: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec, fetched: nowSec },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.280, 13.063] },
          properties: {
            id: 'PAST_INCIDENT',
            city: 'chennai',
            type: 'diversion',
            place: 'Morning Only Diversion',
            text: 'Ended before 10:00 departure',
            start: pastStart,
            end: pastEnd,
            route_ids: ['21G'],
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.280, 13.063] },
          properties: {
            id: 'ACTIVE_INCIDENT',
            city: 'chennai',
            type: 'diversion',
            place: 'Chepauk Active',
            text: 'Active at 10:00',
            start: pastStart,
            end: null,
            route_ids: ['21G'],
          },
        },
      ],
    },
  });

  // Journey tomorrow -> stays PLANNED dormant, 0 alerts
  const tomorrowSnap = createMonitoredJourney({
    origin,
    destination,
    option: makeTwoBusOption(),
    serviceDate: '2026-12-13',
    consentAccepted: true,
    isReplay: true,
    nowSec,
  });
  assert.equal(tomorrowSnap.snapshot.journey.state, 'PLANNED');
  assert.equal(tomorrowSnap.snapshot.activeAlertCount, 0);

  // Journey today at 10:40 -> leg 0 (10:00-10:30) already passed by schedule, and PAST_INCIDENT didn't overlap leg window
  const midTripNow = parseIstDateTimeToUnix(serviceDate, '10:40');
  const todayMid = createMonitoredJourney({
    origin,
    destination,
    option: makeTwoBusOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: true,
    nowSec: midTripNow,
  });
  assert.equal(todayMid.snapshot.journey.state, 'ACTIVE');
  assert.equal(todayMid.snapshot.activeAlertCount, 0);

  // Pause & resume checks
  const paused = updateMonitoredJourneyControl(todayMid.token, 'pause', { nowSec: midTripNow });
  assert.equal(paused?.journey.state, 'PAUSED');
  const fetched = getMonitoredJourneySnapshotByToken(todayMid.token, midTripNow);
  assert.equal(fetched?.journey.state, 'PAUSED');
  const resumed = updateMonitoredJourneyControl(todayMid.token, 'resume', { nowSec: midTripNow });
  assert.equal(resumed?.journey.state, 'ACTIVE');
});
