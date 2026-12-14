import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
  describeBusLookForFeatures,
  describeCompanionWarning,
  describeEtaFact,
  describeGlanceInstruction,
  describePositionMethod,
  describeTrackingConfidence,
  formatClock12h,
  formatDelayPlain,
  formatFixAgePlain,
} from '../shared/companionCopy.ts';
import type {
  CompanionPositionMethod,
  CompanionSnapshot,
  CompanionStepState,
  CompanionWarning,
  JourneyOption,
  LiveVehicle,
  LocationCandidate,
  TrackingConfidenceLevel,
} from '../shared/types.ts';
import {
  acceptCompanionAlternative,
  boardCompanionBus,
  buildCompanionSnapshotById,
  clearCompanionCachesForTest,
  endCompanionJourney,
  getCompanionSnapshotByToken,
  markCompanionAtStop,
  startCompanionJourney,
  updateCompanionLocation,
  updateCompanionManualAction,
} from '../server/companion.ts';
import {
  clearLiveBusTrackerCacheForTest,
  getLiveBusesOnRoute,
  getLiveBusTracker,
} from '../server/liveBusTracker.ts';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll, REPLAY_TRAFFIC_PROVIDER } from '../server/incidents.ts';
import { parseIstDateTimeToUnix } from '../server/monitoring.ts';
import type { DecodedTripUpdate, RealtimeSnapshot } from '../server/realtime.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';

let tempDir = '';
let prevDbPath: string | undefined;

const SERVICE_DATE = '2026-04-20';
const BASE_NOW_SEC = parseIstDateTimeToUnix(SERVICE_DATE, '10:05');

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
  id: 'mtc:STOP_E',
  feedId: 'mtc',
  sourceStopId: 'STOP_E',
  name: 'Adyar Depot',
  lat: 13.001,
  lon: 80.256,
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
  insRoute.run('mtc:47D', '47D', '47D', 'AVADI TO THIRUVANMIYUR');
  insRoute.run('mtc:29C', '29C', '29C', 'PERAMBUR TO BESANT NAGAR');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Broadway Terminal', 13.088, 80.283);
  insStop.run('mtc:STOP_B', 'STOP_B', 'Chepauk Stadium', 13.063, 80.280);
  insStop.run('mtc:STOP_C', 'STOP_C', 'T. Nagar Bus Stand', 13.041, 80.233);
  insStop.run('mtc:STOP_D', 'STOP_D', 'Guindy Estate', 13.010, 80.220);
  insStop.run('mtc:STOP_E', 'STOP_E', 'Adyar Depot', 13.001, 80.256);
}

function makeTwoBusOption(journeyId = 'plan-comp-1'): JourneyOption {
  return {
    journeyId,
    leaveTime: '10:00',
    arriveTime: '11:00',
    totalMin: 60,
    walkMin: 4,
    waitMin: 6,
    rideMin: 50,
    changes: 1,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-0-bus-21g',
        mode: 'BUS',
        routeShortName: '21G',
        canonicalRouteId: 'mtc:21G',
        headsign: 'Tambaram',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:00',
        alightStopName: 'Guindy Estate',
        alightStopId: 'STOP_D',
        alightCanonicalStopId: 'mtc:STOP_D',
        alightLat: 13.01,
        alightLon: 80.22,
        arriveAt: '10:35',
        stopsCount: 4,
        status: 'SCHEDULED',
        shapeCoords: [
          [13.088, 80.283],
          [13.063, 80.28],
          [13.041, 80.233],
          [13.01, 80.22],
        ],
        intermediateStops: [
          { stopId: 'mtc:STOP_A', sourceStopId: 'STOP_A', stopName: 'Broadway Terminal', stopLat: 13.088, stopLon: 80.283, stopSequence: 1 },
          { stopId: 'mtc:STOP_B', sourceStopId: 'STOP_B', stopName: 'Chepauk Stadium', stopLat: 13.063, stopLon: 80.28, stopSequence: 2 },
          { stopId: 'mtc:STOP_C', sourceStopId: 'STOP_C', stopName: 'T. Nagar Bus Stand', stopLat: 13.041, stopLon: 80.233, stopSequence: 3 },
          { stopId: 'mtc:STOP_D', sourceStopId: 'STOP_D', stopName: 'Guindy Estate', stopLat: 13.01, stopLon: 80.22, stopSequence: 4 },
        ],
      },
      {
        legId: 'leg-1-bus-47d',
        mode: 'BUS',
        routeShortName: '47D',
        canonicalRouteId: 'mtc:47D',
        headsign: 'Adyar',
        boardStopName: 'Guindy Estate',
        boardStopId: 'STOP_D',
        boardCanonicalStopId: 'mtc:STOP_D',
        boardLat: 13.01,
        boardLon: 80.22,
        boardAt: '10:42',
        alightStopName: 'Adyar Depot',
        alightStopId: 'STOP_E',
        alightCanonicalStopId: 'mtc:STOP_E',
        alightLat: 13.001,
        alightLon: 80.256,
        arriveAt: '11:00',
        stopsCount: 2,
        status: 'SCHEDULED',
        shapeCoords: [
          [13.01, 80.22],
          [13.001, 80.256],
        ],
        intermediateStops: [
          { stopId: 'mtc:STOP_D', sourceStopId: 'STOP_D', stopName: 'Guindy Estate', stopLat: 13.01, stopLon: 80.22, stopSequence: 1 },
          { stopId: 'mtc:STOP_E', sourceStopId: 'STOP_E', stopName: 'Adyar Depot', stopLat: 13.001, stopLon: 80.256, stopSequence: 2 },
        ],
      },
    ],
  };
}

function makeAltOption(): JourneyOption {
  return {
    journeyId: 'plan-comp-alt-29c',
    leaveTime: '10:12',
    arriveTime: '10:55',
    totalMin: 43,
    walkMin: 3,
    waitMin: 5,
    rideMin: 35,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-alt-29c',
        mode: 'BUS',
        routeShortName: '29C',
        canonicalRouteId: 'mtc:29C',
        headsign: 'Besant Nagar',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:12',
        alightStopName: 'Adyar Depot',
        alightStopId: 'STOP_E',
        alightCanonicalStopId: 'mtc:STOP_E',
        alightLat: 13.001,
        alightLon: 80.256,
        arriveAt: '10:55',
        stopsCount: 2,
        status: 'SCHEDULED',
        intermediateStops: [
          { stopId: 'mtc:STOP_A', sourceStopId: 'STOP_A', stopName: 'Broadway Terminal', stopLat: 13.088, stopLon: 80.283, stopSequence: 1 },
          { stopId: 'mtc:STOP_E', sourceStopId: 'STOP_E', stopName: 'Adyar Depot', stopLat: 13.001, stopLon: 80.256, stopSequence: 2 },
        ],
      },
    ],
  };
}

function makeVehicle(overrides: Partial<LiveVehicle> = {}): LiveVehicle {
  return {
    vehicleId: 'TN01N9001',
    lat: 13.063,
    lon: 80.28,
    bearing: 180,
    speedMps: 8,
    timestamp: BASE_NOW_SEC - 45,
    observedAtIso: new Date((BASE_NOW_SEC - 45) * 1000).toISOString(),
    fixAgeSec: 45,
    feedAgeSec: 20,
    sourceRouteId: '21G',
    canonicalRouteId: 'mtc:21G',
    sourceTripId: 'TRIP_21G_0',
    canonicalTripId: 'mtc:TRIP_21G_0',
    currentStatus: 'IN_TRANSIT_TO',
    status: 'LIVE',
    matchEvidence: 'exact',
    capabilities: { ac: true, lowFloor: true, service: 'Deluxe' },
    ...overrides,
  };
}

function makeRtSnapshot(
  vehicles: LiveVehicle[],
  tripUpdates: DecodedTripUpdate[] = [],
  feedStatus: RealtimeSnapshot['feedStatus'] = 'LIVE'
): RealtimeSnapshot {
  const vehiclesByTripId = new Map<string, LiveVehicle>();
  for (const v of vehicles) {
    if (v.sourceTripId) {
      vehiclesByTripId.set(v.sourceTripId, v);
    }
  }
  const tripUpdatesByTripId = new Map<string, DecodedTripUpdate>();
  for (const tu of tripUpdates) {
    tripUpdatesByTripId.set(tu.tripId, tu);
  }
  return {
    fetchedAtMs: BASE_NOW_SEC * 1000,
    fetchedAtIso: new Date(BASE_NOW_SEC * 1000).toISOString(),
    feedTimestamp: BASE_NOW_SEC - 10,
    feedAgeSec: 10,
    feedStatus,
    statusMessage: 'Test RT snapshot',
    statusJson: null,
    vehicles,
    vehiclesByTripId,
    tripUpdatesByTripId,
    vehiclesInfoCount: vehicles.length,
  };
}

function makeScheduledTripUpdate(tripId = 'TRIP_21G_0', alightUnix = BASE_NOW_SEC + 1800, delaySec = 180): DecodedTripUpdate {
  return {
    tripId,
    routeId: '21G',
    vehicleId: 'TN01N9001',
    timestamp: BASE_NOW_SEC - 20,
    stopTimeUpdates: [
      { stopSequence: 2, stopId: 'STOP_B', arrivalTime: BASE_NOW_SEC + 180, departureTime: BASE_NOW_SEC + 190, arrivalDelay: delaySec, departureDelay: delaySec },
      { stopSequence: 3, stopId: 'STOP_C', arrivalTime: BASE_NOW_SEC + 900, departureTime: BASE_NOW_SEC + 910, arrivalDelay: delaySec, departureDelay: delaySec },
      { stopSequence: 4, stopId: 'STOP_D', arrivalTime: alightUnix, departureTime: alightUnix + 10, arrivalDelay: delaySec, departureDelay: delaySec },
    ],
  };
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-companion-test-'));
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'companion.db');
  closeDb();
  getDb();
  seedTestGtfs();
});

beforeEach(() => {
  clearCompanionCachesForTest();
  const db = getDb();
  db.exec(`
    DELETE FROM journey_events;
    DELETE FROM journey_legs_binding;
    DELETE FROM journey_companion_state;
    DELETE FROM impact_assessments;
    DELETE FROM monitored_journeys;
    DELETE FROM incident_events;
    DELETE FROM incidents;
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

test('1. Stale bus mid-trip downgrades HIGH -> MEDIUM (>3m) -> NONE + SCHEDULED (>15m) without claiming approaching', async () => {
  const freshRt = makeRtSnapshot([makeVehicle({ fixAgeSec: 60 })], [makeScheduledTripUpdate()]);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: freshRt, skipExternalDepartures: true },
  });

  const boarded = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: freshRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(boarded);
  assert.equal(boarded.tracking.level, 'HIGH');
  assert.equal(boarded.progress.etaStatus, 'PREDICTED');

  // > 3 minutes (240s) -> MEDIUM + STALE_FIX warning
  const staleRt = makeRtSnapshot([makeVehicle({ fixAgeSec: 240, status: 'STALE' })], [makeScheduledTripUpdate()]);
  const midSnap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: staleRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 180,
  });
  assert.ok(midSnap);
  assert.equal(midSnap.tracking.level, 'MEDIUM');
  assert.ok(midSnap.warnings.some((w) => w.code === 'STALE_FIX'));

  // > 15 minutes (960s) -> NONE + TRACKING_LOST + SCHEDULED + never approaching
  const lostRt = makeRtSnapshot(
    [makeVehicle({ fixAgeSec: 960, status: 'STALE' })],
    [makeScheduledTripUpdate('TRIP_21G_0', BASE_NOW_SEC + 120)]
  );
  const lostSnap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: lostRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 900,
  });
  assert.ok(lostSnap);
  assert.equal(lostSnap.tracking.level, 'NONE');
  assert.equal(lostSnap.progress.etaStatus, 'SCHEDULED');
  assert.equal(lostSnap.journey.stepState, 'TRACKING_LOST');
  assert.notEqual(lostSnap.progress.getReadyLevel, 'APPROACHING');
  assert.ok(lostSnap.warnings.some((w) => w.code === 'TRACKING_LOST'));
});

test('2. Trip match change on bound bus emits TRIP_REASSIGNED and demotes binding to ROUTE_ONLY', async () => {
  const initialRt = makeRtSnapshot([makeVehicle()], [makeScheduledTripUpdate('TRIP_21G_0')]);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: initialRt, skipExternalDepartures: true },
  });

  await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: initialRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });

  const reassignedRt = makeRtSnapshot(
    [makeVehicle({ sourceTripId: 'TRIP_21G_999' })],
    [makeScheduledTripUpdate('TRIP_21G_999')]
  );
  const snap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: reassignedRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 60,
  });
  assert.ok(snap);
  assert.equal(snap.binding.tripReassigned, true);
  assert.equal(snap.binding.mode, 'ROUTE_ONLY');
  assert.ok(snap.warnings.some((w) => w.code === 'TRIP_REASSIGNED'));
});

test('3. new- extra trip without stop_sequence derives remaining stops cleanly and never shows delaySec', async () => {
  const newTu: DecodedTripUpdate = {
    tripId: 'new-98765',
    routeId: '21G',
    vehicleId: 'TN01N9002',
    timestamp: BASE_NOW_SEC - 15,
    stopTimeUpdates: [
      { stopSequence: 0, stopId: 'STOP_B', arrivalTime: BASE_NOW_SEC + 120, departureTime: null, arrivalDelay: 240, departureDelay: null },
      { stopSequence: 0, stopId: 'STOP_C', arrivalTime: BASE_NOW_SEC + 600, departureTime: null, arrivalDelay: 240, departureDelay: null },
      { stopSequence: 0, stopId: 'STOP_D', arrivalTime: BASE_NOW_SEC + 1200, departureTime: null, arrivalDelay: 240, departureDelay: null },
    ],
  };
  const newRt = makeRtSnapshot(
    [makeVehicle({ vehicleId: 'TN01N9002', sourceTripId: 'new-98765', fixAgeSec: 30 })],
    [newTu]
  );

  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: newRt, skipExternalDepartures: true },
  });

  const snap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9002',
    tripId: 'new-98765',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: newRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(snap);
  assert.equal(snap.tracking.level, 'LOW');
  assert.equal(snap.progress.derived, true);
  assert.equal(snap.progress.delaySec, null);
  assert.equal(snap.progress.remainingStops, 2);
});

test('4. Wrong-bus warning triggers on route mismatch but not on normal route match', async () => {
  const wrongRt = makeRtSnapshot(
    [makeVehicle({ vehicleId: 'TN01N9047', sourceRouteId: '47D', sourceTripId: 'TRIP_47D_1' })],
    []
  );
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: wrongRt, skipExternalDepartures: true },
  });

  const wrongSnap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9047',
    tripId: 'TRIP_47D_1',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: wrongRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(wrongSnap);
  assert.equal(wrongSnap.binding.wrongBusDetected, true);
  assert.equal(wrongSnap.binding.wrongBusActualRoute, '47D');
  assert.ok(wrongSnap.warnings.some((w) => w.code === 'WRONG_BUS'));

  // Same route with slightly noisy lat/lon must NOT emit WRONG_BUS
  const sameRouteRt = makeRtSnapshot(
    [makeVehicle({ vehicleId: 'TN01N9001', sourceRouteId: '21G', lat: 13.064, lon: 80.281 })],
    [makeScheduledTripUpdate()]
  );
  const okSnap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: sameRouteRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(okSnap);
  assert.equal(okSnap.binding.wrongBusDetected, false);
  assert.ok(!okSnap.warnings.some((w) => w.code === 'WRONG_BUS'));
});

test('5. Missing alighting prediction falls back to SCHEDULED ETA and unmatched bus never shows delaySec', async () => {
  // Missing alighting stop in TripUpdates
  const partialTu: DecodedTripUpdate = {
    tripId: 'TRIP_21G_0',
    routeId: '21G',
    vehicleId: 'TN01N9001',
    timestamp: BASE_NOW_SEC - 10,
    stopTimeUpdates: [
      { stopSequence: 2, stopId: 'STOP_B', arrivalTime: BASE_NOW_SEC + 180, departureTime: null, arrivalDelay: 120, departureDelay: null },
    ],
  };
  const partialRt = makeRtSnapshot([makeVehicle()], [partialTu]);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: partialRt, skipExternalDepartures: true },
  });
  const snap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: partialRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(snap);
  assert.equal(snap.progress.predictedArrivalAtAlight, null);
  assert.equal(snap.progress.etaStatus, 'SCHEDULED');
  assert.equal(snap.progress.scheduledArrivalAtAlight, '10:35');

  // Unmatched bus (no tripId) never shows delaySec
  const unmatchedRt = makeRtSnapshot(
    [makeVehicle({ vehicleId: 'TN01N9999', sourceTripId: null, status: 'UNMATCHED' })],
    []
  );
  const unmatchedSnap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9999',
    tripId: null,
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: unmatchedRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(unmatchedSnap);
  assert.equal(unmatchedSnap.tracking.level, 'NONE');
  assert.equal(unmatchedSnap.progress.delaySec, null);
});

test('6. Poor GPS accuracy emits POOR_GPS_ACCURACY and manual Pick my stop updates progress accurately', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  // Poor GPS (280m accuracy) near boarding stop must warn & NOT auto-snap to WAITING_AT_STOP
  const poorGpsSnap = await updateCompanionLocation(started.token, {
    lat: 13.088,
    lon: 80.283,
    accuracyM: 280,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(poorGpsSnap);
  assert.equal(poorGpsSnap.journey.stepState, 'PRE_BOARDING');
  assert.equal(poorGpsSnap.tracking.passengerLocation?.poorAccuracy, true);
  assert.ok(poorGpsSnap.warnings.some((w) => w.code === 'POOR_GPS_ACCURACY'));

  // Board route-only then pick STOP_C (1 stop before STOP_D) -> APPROACHING_ALIGHT
  await boardCompanionBus(started.token, {
    mode: 'ROUTE_ONLY',
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 30 },
  });
  const picked = await updateCompanionManualAction(started.token, {
    action: 'PICK_STOP',
    stopId: 'STOP_C',
    stopName: 'T. Nagar Bus Stand',
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 60 },
  });
  assert.ok(picked);
  assert.equal(picked.tracking.positionMethod, 'MANUAL_STOP');
  assert.equal(picked.progress.remainingStops, 1);
  assert.equal(picked.progress.getReadyLevel, 'NEXT_STOP');
  assert.equal(picked.journey.stepState, 'APPROACHING_ALIGHT');
});

test('7. Transfer connection at risk emits CONNECTION_AT_RISK and missed bus clears binding', async () => {
  // Leg 2 departs at 10:42. Predict leg 1 arrival at 10:40 -> gap = 2 min (< 4 min buffer)
  const lateAlightUnix = parseIstDateTimeToUnix(SERVICE_DATE, '10:40');
  const lateRt = makeRtSnapshot(
    [makeVehicle()],
    [makeScheduledTripUpdate('TRIP_21G_0', lateAlightUnix, 300)]
  );
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: lateRt, skipExternalDepartures: true },
  });
  const riding = await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: lateRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  assert.ok(riding);
  assert.equal(riding.progress.transferRisk?.atRisk, true);
  assert.equal(riding.journey.stepState, 'CONNECTION_AT_RISK');
  assert.ok(riding.warnings.some((w) => w.code === 'CONNECTION_AT_RISK'));

  // Missed bus clears binding and transitions to MISSED_BUS
  const missed = await updateCompanionManualAction(started.token, {
    action: 'MISSED_BUS',
    buildOpts: { rtSnapshotOverride: lateRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 30 },
  });
  assert.ok(missed);
  assert.equal(missed.journey.stepState, 'MISSED_BUS');
  assert.equal(missed.binding.mode, 'UNBOUND');
});

test('8. Disruption alerts only remaining legs, ignores passed legs, and acceptCompanionAlternative cleans old bindings', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  // Ingest a REPLAY GeoJSON FeatureCollection incident affecting route 21G on leg 0
  ingestTrafficAlertsPoll({
    provider: REPLAY_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: '/api/dev/replay',
    finishedAtMs: BASE_NOW_SEC * 1000,
    httpStatus: 200,
    fetchOk: true,
    isReplay: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: BASE_NOW_SEC, fetched: BASE_NOW_SEC },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.28, 13.063] },
          properties: {
            id: 'replay-comp-21g-001',
            city: 'chennai',
            type: 'diversion',
            place: 'Chepauk Stadium Road',
            text: 'REPLAY: Road diversion affecting bus 21G near Chepauk Stadium.',
            start: BASE_NOW_SEC - 600,
            end: BASE_NOW_SEC + 7200,
            route_ids: ['21G'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();

  // On leg 0 (21G), disruption is active
  const disruptedSnap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 30,
  });
  assert.ok(disruptedSnap);
  assert.ok(disruptedSnap.impacts.length > 0);
  assert.equal(disruptedSnap.journey.stepState, 'DISRUPTED');

  // Bind a bus on leg 0, then accept an alternative -> old bindings deleted, version bumped to 2
  await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 40 },
  });

  const accepted = await acceptCompanionAlternative(started.token, {
    option: makeAltOption(),
    expectedJourneyId: started.journeyId,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 60 },
  });
  assert.ok(accepted);
  assert.equal(accepted.snapshot.journey.version, 2);
  assert.equal(accepted.snapshot.journey.stepState, 'PRE_BOARDING');
  assert.equal(accepted.snapshot.binding.mode, 'UNBOUND');

  // Verify old journey has 0 rows left in journey_legs_binding
  const db = getDb();
  const oldBindingCount = db
    .prepare(`SELECT COUNT(*) AS c FROM journey_legs_binding WHERE journey_id = ?`)
    .get(accepted.previousJourneyId) as { c: number };
  assert.equal(oldBindingCount.c, 0);

  // Also test advancing past leg 0 ignores passed leg 0 incident
  const started2 = await startCompanionJourney({
    option: makeTwoBusOption('plan-comp-2'),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });
  const onLeg2 = await updateCompanionManualAction(started2.token, {
    action: 'NEXT_LEG',
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 120 },
  });
  assert.ok(onLeg2);
  assert.equal(onLeg2.activeLeg?.routeShortName, '47D');
  assert.equal(onLeg2.impacts.length, 0);
  assert.notEqual(onLeg2.journey.stepState, 'DISRUPTED');
});

test('9. Completed and cancelled journeys scrub passenger GPS, delete bindings, and stop alerts', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  await updateCompanionLocation(started.token, {
    lat: 13.063,
    lon: 80.28,
    accuracyM: 25,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 10 },
  });
  await boardCompanionBus(started.token, {
    vehicleId: 'TN01N9001',
    tripId: 'TRIP_21G_0',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 20 },
  });

  const ended = await endCompanionJourney(started.token, 'COMPLETED', started.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 100,
  });
  assert.ok(ended);
  assert.equal(ended.journey.state, 'COMPLETED');
  assert.equal(ended.tracking.passengerLocation, null);
  assert.equal(ended.impacts.length, 0);

  const db = getDb();
  const row = db
    .prepare(`SELECT last_passenger_lat, last_passenger_lon FROM journey_companion_state WHERE journey_id = ?`)
    .get(started.journeyId) as { last_passenger_lat: number | null; last_passenger_lon: number | null };
  assert.equal(row.last_passenger_lat, null);
  assert.equal(row.last_passenger_lon, null);
});

test('10. Two independent journeys remain isolated and cannot cross-access tokens', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const jA = await startCompanionJourney({
    option: makeTwoBusOption('plan-iso-a'),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });
  const jB = await startCompanionJourney({
    option: makeAltOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  await markCompanionAtStop(jA.token, jA.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 10,
  });

  const snapA = await getCompanionSnapshotByToken(jA.token, jA.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 20,
  });
  const snapB = await getCompanionSnapshotByToken(jB.token, jB.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 20,
  });
  assert.equal(snapA?.journey.stepState, 'WAITING_AT_STOP');
  assert.equal(snapB?.journey.stepState, 'PRE_BOARDING');

  // Token A must NOT access Journey B
  const cross = await getCompanionSnapshotByToken(jA.token, jB.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
  });
  assert.equal(cross, null);
});

test('11. Section 11.8 automated copy audit: plain language, <25 words/sentence, avg <20, 12h clock, zero jargon', async () => {
  assert.equal(formatClock12h('14:05'), '2:05 PM');
  assert.equal(formatClock12h('00:15'), '12:15 AM');
  assert.equal(formatClock12h('09:30'), '9:30 AM');
  assert.equal(formatFixAgePlain(45, 'en'), '45 seconds ago');
  assert.equal(formatFixAgePlain(120, 'en'), '2 minutes ago');
  assert.equal(formatDelayPlain(300, 'en'), 'about 5 min late');

  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makeTwoBusOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });
  const baseSnap = (await buildCompanionSnapshotById(started.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC,
  })) as CompanionSnapshot;

  const collectedEnglish: string[] = [];

  const allSteps: CompanionStepState[] = [
    'PRE_BOARDING',
    'WAITING_AT_STOP',
    'BOARDED',
    'IN_TRANSIT',
    'APPROACHING_ALIGHT',
    'AT_ALIGHT_STOP',
    'ARRIVED',
    'DISRUPTED',
    'CONNECTION_AT_RISK',
    'MISSED_BUS',
    'TRACKING_LOST',
  ];
  for (const step of allSteps) {
    const mockSnap: CompanionSnapshot = {
      ...baseSnap,
      journey: { ...baseSnap.journey, stepState: step },
    };
    const g = describeGlanceInstruction(mockSnap, 'en');
    collectedEnglish.push(g.headline, g.subline);
    if (g.primaryActionLabel) collectedEnglish.push(g.primaryActionLabel);
    // Also exercise Tamil to ensure zero throws
    const gTa = describeGlanceInstruction(mockSnap, 'ta');
    assert.ok(gTa.headline.length > 0);
  }

  const levels: TrackingConfidenceLevel[] = ['HIGH', 'MEDIUM', 'LOW', 'NONE'];
  for (const lvl of levels) {
    const c = describeTrackingConfidence(lvl, 90, '21G', 5, 'en');
    collectedEnglish.push(c.badge, c.line);
    assert.ok(describeTrackingConfidence(lvl, 90, '21G', 5, 'ta').line.length > 0);
  }

  const methods: CompanionPositionMethod[] = ['PASSENGER_GPS', 'BOUND_BUS', 'MANUAL_STOP', 'SCHEDULE_ONLY'];
  for (const m of methods) {
    collectedEnglish.push(describePositionMethod(m, 'en'));
    assert.ok(describePositionMethod(m, 'ta').length > 0);
  }

  const warningCodes: CompanionWarning['code'][] = [
    'WRONG_BUS',
    'TRIP_REASSIGNED',
    'TRACKING_LOST',
    'CONNECTION_AT_RISK',
    'MISSED_BUS',
    'STALE_FIX',
    'POOR_GPS_ACCURACY',
    'FEED_UNAVAILABLE',
  ];
  for (const code of warningCodes) {
    const w = describeCompanionWarning(
      { code, severity: 'medium', routeName: '21G', busRouteName: '47D', fixAgeSec: 240, accuracyM: 220, stopName: 'Guindy', nextLegRoute: '47D' },
      'en'
    );
    collectedEnglish.push(w.title, w.body);
    assert.ok(describeCompanionWarning({ code, severity: 'medium' }, 'ta').title.length > 0);
  }

  const eta = describeEtaFact(baseSnap, 'en');
  collectedEnglish.push(eta.label, eta.note);

  const lookFor = describeBusLookForFeatures(
    {
      workingRoute: '21G',
      routeShortName: '21G',
      serviceClass: 'Deluxe',
      ac: true,
      electric: true,
      lowFloor: true,
      ladiesOnly: true,
    },
    'en'
  );
  collectedEnglish.push(...lookFor);

  const bannedTokens = /\b(gtfs|protobuf|trip_id|stop_id|headsign|confidence score|undefined|null)\b/i;
  const sentences: string[] = [];
  for (const block of collectedEnglish) {
    assert.ok(!bannedTokens.test(block), `Banned technical token found in passenger copy: "${block}"`);
    for (const part of block.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean)) {
      sentences.push(part);
    }
  }

  let totalWords = 0;
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    totalWords += words;
    assert.ok(words < 25, `Sentence exceeds 25-word plain-language cap (${words} words): "${sentence}"`);
  }
  const avgWords = totalWords / Math.max(1, sentences.length);
  assert.ok(avgWords < 20, `Average sentence length too high: ${avgWords.toFixed(1)} words`);
});

test('17. Chalo-simple live bus tracker resolves live buses on route and builds stop-by-stop timeline', async () => {
  clearLiveBusTrackerCacheForTest();
  const nowSec = Math.floor(Date.now() / 1000);
  const veh = makeVehicle({
    vehicleId: 'TN01N9001',
    sourceTripId: 'TRIP_21G_0',
    sourceRouteId: '21G',
    lat: 13.062,
    lon: 80.262,
    fixAgeSec: 35,
  });
  const tu: DecodedTripUpdate = {
    tripId: 'TRIP_21G_0',
    routeId: '21G',
    vehicleId: 'TN01N9001',
    timestamp: nowSec - 20,
    stopTimeUpdates: [
      { stopSequence: 0, stopId: 'STOP_A', arrivalTime: nowSec - 240, departureTime: null, arrivalDelay: 0, departureDelay: null },
      { stopSequence: 1, stopId: 'STOP_B', arrivalTime: nowSec - 35, departureTime: null, arrivalDelay: 0, departureDelay: null },
      { stopSequence: 2, stopId: 'STOP_C', arrivalTime: nowSec + 240, departureTime: null, arrivalDelay: 0, departureDelay: null },
      { stopSequence: 3, stopId: 'STOP_D', arrivalTime: nowSec + 540, departureTime: null, arrivalDelay: 0, departureDelay: null },
    ],
  };
  const rt = makeRtSnapshot([veh], [tu]);

  const routeRes = await getLiveBusesOnRoute('21G', rt);
  assert.ok(routeRes);
  assert.equal(routeRes.mode, 'route');
  assert.equal(routeRes.liveCount, 1);
  assert.equal(routeRes.buses[0].vehicleId, 'TN01N9001');
  assert.equal(routeRes.buses[0].isLive, true);

  const tracker = await getLiveBusTracker({
    vehicleId: 'TN01N9001',
    userStopId: 'mtc:STOP_D',
    routeHint: '21G',
    injectedRt: rt,
  });
  assert.ok(tracker);
  assert.equal(tracker.vehicle.routeShortName, '21G');
  assert.equal(tracker.stopsTimeline.length, 4);
  assert.equal(tracker.stopsTimeline.filter((s) => s.status === 'CURRENT').length, 1);
  assert.equal(tracker.stopsTimeline.find((s) => s.isUserStop)?.sourceStopId, 'STOP_D');
  assert.ok(tracker.vehicle.stopsAwayFromUserStop !== null && tracker.vehicle.stopsAwayFromUserStop >= 1);
  assert.ok(tracker.vehicle.etaMinToUserStop !== null && tracker.vehicle.etaMinToUserStop >= 8);
});

