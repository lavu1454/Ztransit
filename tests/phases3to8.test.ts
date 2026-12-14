import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
  acceptCompanionAlternative,
  boardCompanionBus,
  buildCompanionSnapshotById,
  buildJourneyStatusById,
  clearCompanionCachesForTest,
  endCompanionJourney,
  getCompanionSnapshotByToken,
  getIncomingBusPreviewForLeg,
  startCompanionJourney,
  updateCompanionAlarm,
  updateCompanionManualAction,
} from '../server/companion.ts';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll, REPLAY_TRAFFIC_PROVIDER } from '../server/incidents.ts';
import { getLiveBusTracker } from '../server/liveBusTracker.ts';
import { dismissAssessmentByToken, parseIstDateTimeToUnix } from '../server/monitoring.ts';
import { verifyItineraryConditions } from '../server/multiSource.ts';
import type { DecodedTripUpdate, RealtimeSnapshot } from '../server/realtime.ts';
import { generateAndVerifyAlternatives } from '../server/rerouting.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';
import {
  listOverpassConstructionWays,
  pollOverpassConstructionOnce,
} from '../server/trafficSpeeds.ts';
import {
  SIMPLE_COPY,
  formatAlarmPausedNotSeen,
  formatAlarmStaleWarning,
  formatAlarmSwitchLabel,
  formatArrivedAt,
  formatBoardRouteAt,
  formatClock12hIst,
  formatDetourNear,
  formatDurationMin,
  formatExpectedTime,
  formatLeaveInMin,
  formatLiveAge,
  formatReliabilityUsuallyLate,
  formatRouteLevelBusLabel,
  formatSkippedStopWarning,
  formatSlowerBusesNear,
  formatStopsToGoHero,
  formatTimetableTime,
  formatTransfersLabel,
} from '../shared/simpleCopy.ts';
import type {
  JourneyOption,
  JourneyPlanResponse,
  LiveVehicle,
  LocationCandidate,
} from '../shared/types.ts';

let tempDir = '';
let prevDbPath: string | undefined;
let prevDevHint: string | undefined;

const SERVICE_DATE = '2026-04-20';
const BASE_NOW_SEC = parseIstDateTimeToUnix(SERVICE_DATE, '10:05');

const origin: LocationCandidate = {
  id: 'mtc:STOP_A',
  feedId: 'mtc',
  sourceStopId: 'STOP_A',
  name: 'Origin Hub',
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
  name: 'Destination Depot',
  lat: 13.001,
  lon: 80.256,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

function seedGtfsFixture() {
  const db = getDb();
  db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `).run();

  const insRoute = db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES (?, 'mtc', ?, 'mtc:MTC', ?, ?, 3)
  `);
  insRoute.run('mtc:R101', 'R101', '101', 'ORIGIN TO DEPOT');
  insRoute.run('mtc:R202', 'R202', '202', 'ALT CORRIDOR');
  insRoute.run('mtc:R303', 'R303', '303', 'OTHER ROUTE');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Origin Hub', 13.088, 80.283);
  insStop.run('mtc:STOP_B', 'STOP_B', 'Mid Stop One', 13.063, 80.28);
  insStop.run('mtc:STOP_C', 'STOP_C', 'Mid Stop Two', 13.041, 80.233);
  insStop.run('mtc:STOP_D', 'STOP_D', 'Mid Stop Three', 13.01, 80.22);
  insStop.run('mtc:STOP_E', 'STOP_E', 'Destination Depot', 13.001, 80.256);
  insStop.run('mtc:STOP_X', 'STOP_X', 'Short Terminus', 13.025, 80.245);

  const insTrip = db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, trip_headsign)
    VALUES (?, 'mtc', ?, ?, 'SVC1', ?, ?)
  `);
  insTrip.run('mtc:TRIP_101_D0_A', 'TRIP_101_D0_A', 'mtc:R101', 0, 'Depot');
  insTrip.run('mtc:TRIP_101_D0_B', 'TRIP_101_D0_B', 'mtc:R101', 0, 'Depot');
  insTrip.run('mtc:TRIP_101_D1_A', 'TRIP_101_D1_A', 'mtc:R101', 1, 'Origin');
  insTrip.run('mtc:TRIP_303_D0_A', 'TRIP_303_D0_A', 'mtc:R303', 0, 'Other');
}

function makePrimaryOption(journeyId = 'plan-p3-1'): JourneyOption {
  return {
    journeyId,
    leaveTime: '10:00',
    arriveTime: '10:50',
    totalMin: 50,
    walkMin: 2,
    waitMin: 5,
    rideMin: 43,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-r101',
        mode: 'BUS',
        routeShortName: '101',
        canonicalRouteId: 'mtc:R101',
        headsign: 'Depot',
        boardStopName: 'Origin Hub',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:00',
        alightStopName: 'Destination Depot',
        alightStopId: 'STOP_E',
        alightCanonicalStopId: 'mtc:STOP_E',
        alightLat: 13.001,
        alightLon: 80.256,
        arriveAt: '10:50',
        stopsCount: 5,
        status: 'SCHEDULED',
        shapeCoords: [
          [13.088, 80.283],
          [13.063, 80.28],
          [13.041, 80.233],
          [13.01, 80.22],
          [13.001, 80.256],
        ],
        intermediateStops: [
          { stopId: 'mtc:STOP_A', sourceStopId: 'STOP_A', stopName: 'Origin Hub', stopLat: 13.088, stopLon: 80.283, stopSequence: 1 },
          { stopId: 'mtc:STOP_B', sourceStopId: 'STOP_B', stopName: 'Mid Stop One', stopLat: 13.063, stopLon: 80.28, stopSequence: 2 },
          { stopId: 'mtc:STOP_C', sourceStopId: 'STOP_C', stopName: 'Mid Stop Two', stopLat: 13.041, stopLon: 80.233, stopSequence: 3 },
          { stopId: 'mtc:STOP_D', sourceStopId: 'STOP_D', stopName: 'Mid Stop Three', stopLat: 13.01, stopLon: 80.22, stopSequence: 4 },
          { stopId: 'mtc:STOP_E', sourceStopId: 'STOP_E', stopName: 'Destination Depot', stopLat: 13.001, stopLon: 80.256, stopSequence: 5 },
        ],
      },
    ],
  };
}

function makeBackupCleanOption(): JourneyOption {
  return {
    journeyId: 'plan-p6-alt-202',
    leaveTime: '10:12',
    arriveTime: '10:58',
    totalMin: 46,
    walkMin: 3,
    waitMin: 4,
    rideMin: 39,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-alt-202',
        mode: 'BUS',
        routeShortName: '202',
        canonicalRouteId: 'mtc:R202',
        headsign: 'Depot',
        boardStopName: 'Origin Hub',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:12',
        alightStopName: 'Destination Depot',
        alightStopId: 'STOP_E',
        alightCanonicalStopId: 'mtc:STOP_E',
        alightLat: 13.001,
        alightLon: 80.256,
        arriveAt: '10:58',
        stopsCount: 2,
        status: 'SCHEDULED',
        shapeCoords: [
          [13.088, 80.283],
          [13.05, 80.17],
          [13.001, 80.256],
        ],
        intermediateStops: [
          { stopId: 'mtc:STOP_A', sourceStopId: 'STOP_A', stopName: 'Origin Hub', stopLat: 13.088, stopLon: 80.283, stopSequence: 1 },
          { stopId: 'mtc:STOP_E', sourceStopId: 'STOP_E', stopName: 'Destination Depot', stopLat: 13.001, stopLon: 80.256, stopSequence: 2 },
        ],
      },
    ],
  };
}

function makeShortTerminusOption(): JourneyOption {
  return {
    journeyId: 'plan-p6-short-303',
    leaveTime: '10:10',
    arriveTime: '10:35',
    totalMin: 25,
    walkMin: 2,
    waitMin: 3,
    rideMin: 20,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-short-303',
        mode: 'BUS',
        routeShortName: '303',
        canonicalRouteId: 'mtc:R303',
        headsign: 'Short Terminus',
        boardStopName: 'Origin Hub',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:10',
        alightStopName: 'Short Terminus',
        alightStopId: 'STOP_X',
        alightCanonicalStopId: 'mtc:STOP_X',
        alightLat: 13.025,
        alightLon: 80.245,
        arriveAt: '10:35',
        stopsCount: 2,
        status: 'SCHEDULED',
        shapeCoords: [
          [13.088, 80.283],
          [13.025, 80.245],
        ],
        intermediateStops: [
          { stopId: 'mtc:STOP_A', sourceStopId: 'STOP_A', stopName: 'Origin Hub', stopLat: 13.088, stopLon: 80.283, stopSequence: 1 },
          { stopId: 'mtc:STOP_X', sourceStopId: 'STOP_X', stopName: 'Short Terminus', stopLat: 13.025, stopLon: 80.245, stopSequence: 2 },
        ],
      },
    ],
  };
}

function makeVehicle(overrides: Partial<LiveVehicle> = {}): LiveVehicle {
  return {
    vehicleId: 'TN01Z1001',
    lat: 13.063,
    lon: 80.28,
    bearing: 180,
    speedMps: 8,
    timestamp: BASE_NOW_SEC - 40,
    observedAtIso: new Date((BASE_NOW_SEC - 40) * 1000).toISOString(),
    fixAgeSec: 40,
    feedAgeSec: 15,
    sourceRouteId: '101',
    canonicalRouteId: 'mtc:R101',
    sourceTripId: 'TRIP_101_D0_A',
    canonicalTripId: 'mtc:TRIP_101_D0_A',
    currentStatus: 'IN_TRANSIT_TO',
    status: 'LIVE',
    matchEvidence: 'exact',
    capabilities: { ac: false, lowFloor: true, service: 'Ordinary' },
    ...overrides,
  };
}

function makeTripUpdate(
  tripId = 'TRIP_101_D0_A',
  stopIds: string[] = ['STOP_B', 'STOP_C', 'STOP_D', 'STOP_E']
): DecodedTripUpdate {
  return {
    tripId,
    routeId: '101',
    vehicleId: 'TN01Z1001',
    timestamp: BASE_NOW_SEC - 20,
    stopTimeUpdates: stopIds.map((stopId, idx) => ({
      stopSequence: idx + 2,
      stopId,
      arrivalTime: BASE_NOW_SEC + (idx + 1) * 300,
      departureTime: BASE_NOW_SEC + (idx + 1) * 300 + 15,
      arrivalDelay: 60,
      departureDelay: 60,
    })),
  };
}

function makeRtSnapshot(
  vehicles: LiveVehicle[],
  tripUpdates: DecodedTripUpdate[] = [],
  feedStatus: RealtimeSnapshot['feedStatus'] = 'LIVE'
): RealtimeSnapshot {
  const vehiclesByTripId = new Map<string, LiveVehicle>();
  for (const v of vehicles) {
    if (v.sourceTripId) vehiclesByTripId.set(v.sourceTripId, v);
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
    statusMessage: 'Test RT',
    statusJson: null,
    vehicles,
    vehiclesByTripId,
    tripUpdatesByTripId,
    vehiclesInfoCount: vehicles.length,
  };
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  prevDevHint = process.env.ENABLE_DEVIATION_HINT;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-p3to8-test-'));
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'phases3to8.db');
  closeDb();
  getDb();
  seedGtfsFixture();
});

beforeEach(() => {
  clearCompanionCachesForTest();
  if (prevDevHint === undefined) {
    delete process.env.ENABLE_DEVIATION_HINT;
  } else {
    process.env.ENABLE_DEVIATION_HINT = prevDevHint;
  }
  const db = getDb();
  db.exec(`
    DELETE FROM journey_events;
    DELETE FROM journey_legs_binding;
    DELETE FROM journey_companion_state;
    DELETE FROM impact_assessments;
    DELETE FROM monitored_journeys;
    DELETE FROM incident_events;
    DELETE FROM incidents;
    DELETE FROM road_speed_anomalies;
    DELETE FROM bus_deviation_events;
  `);
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) {
    delete process.env.ZTRANSIT_DB_PATH;
  } else {
    process.env.ZTRANSIT_DB_PATH = prevDbPath;
  }
  if (prevDevHint === undefined) {
    delete process.env.ENABLE_DEVIATION_HINT;
  } else {
    process.env.ENABLE_DEVIATION_HINT = prevDevHint;
  }
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('1. Amendment #5: bound vehicle silently keeps binding when trip changes within same route + direction, alerts only on direction/route mismatch', async () => {
  const rt1 = makeRtSnapshot([makeVehicle({ sourceTripId: 'TRIP_101_D0_A' })], [makeTripUpdate('TRIP_101_D0_A')]);
  const started = await startCompanionJourney({
    option: makePrimaryOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: rt1, skipExternalDepartures: true },
  });

  await boardCompanionBus(started.token, {
    vehicleId: 'TN01Z1001',
    tripId: 'TRIP_101_D0_A',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: rt1, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });

  // Same route (mtc:R101) + same direction_id (0) -> silently kept!
  const rtSameDir = makeRtSnapshot([makeVehicle({ sourceTripId: 'TRIP_101_D0_B' })], [makeTripUpdate('TRIP_101_D0_B')]);
  const sameDirSnap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: rtSameDir,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 60,
  });
  assert.ok(sameDirSnap);
  assert.equal(sameDirSnap.binding.mode, 'VEHICLE');
  assert.equal(sameDirSnap.binding.tripId, 'TRIP_101_D0_B');
  assert.equal(sameDirSnap.binding.tripReassigned, false);
  assert.ok(!sameDirSnap.warnings.some((w) => w.code === 'TRIP_REASSIGNED'));

  // Opposite direction_id (1) -> emits TRIP_REASSIGNED and demotes to ROUTE_ONLY
  const rtOppDir = makeRtSnapshot([makeVehicle({ sourceTripId: 'TRIP_101_D1_A' })], [makeTripUpdate('TRIP_101_D1_A')]);
  const oppDirSnap = await getCompanionSnapshotByToken(started.token, started.journeyId, {
    rtSnapshotOverride: rtOppDir,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 120,
  });
  assert.ok(oppDirSnap);
  assert.equal(oppDirSnap.binding.mode, 'ROUTE_ONLY');
  assert.equal(oppDirSnap.binding.tripReassigned, true);
  assert.ok(oppDirSnap.warnings.some((w) => w.code === 'TRIP_REASSIGNED'));
});

test('2. Phase 4 & Amendment #6: alarm transitions cleanly through ON -> STALE_WARN (>=360s) -> PAUSED (>900s / FEED_UNAVAILABLE / MANUAL_MODE) -> OFF', async () => {
  const rtFresh = makeRtSnapshot([makeVehicle({ fixAgeSec: 60 })], [makeTripUpdate()]);
  const started = await startCompanionJourney({
    option: makePrimaryOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: rtFresh, skipExternalDepartures: true },
  });

  await boardCompanionBus(started.token, {
    vehicleId: 'TN01Z1001',
    tripId: 'TRIP_101_D0_A',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: rtFresh, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });

  const onStatus = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtFresh,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC,
  });
  assert.ok(onStatus);
  assert.equal(onStatus.alarm.status, 'ON');
  assert.equal(onStatus.alarm.staleWarnSec, 360);
  assert.equal(onStatus.alarm.lostMin, 15);

  // Target stop selection via updateCompanionAlarm
  const customStopStatus = await updateCompanionAlarm(started.token, {
    enabled: true,
    targetStopId: 'STOP_D',
    targetStopName: 'Mid Stop Three',
    stopsBefore: 2,
    buildOpts: { rtSnapshotOverride: rtFresh, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 10 },
  });
  assert.equal(customStopStatus?.alarm.targetStopId, 'STOP_D');
  assert.equal(customStopStatus?.alarm.targetStopName, 'Mid Stop Three');

  // Pre-alarm stale position warning at >= 360s (e.g. 420s)
  const rtWarn = makeRtSnapshot([makeVehicle({ fixAgeSec: 420, status: 'STALE' })], [makeTripUpdate()]);
  const warnStatus = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtWarn,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 300,
  });
  assert.equal(warnStatus?.alarm.status, 'STALE_WARN');
  assert.equal(warnStatus?.alarm.pauseReason, null);

  // Paused at > 900s (BUS_NOT_SEEN)
  const rtLost = makeRtSnapshot([makeVehicle({ fixAgeSec: 960, status: 'STALE' })], [makeTripUpdate()]);
  const lostStatus = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtLost,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 920,
  });
  assert.equal(lostStatus?.alarm.status, 'PAUSED');
  assert.equal(lostStatus?.alarm.pauseReason, 'BUS_NOT_SEEN');

  // Paused when feed unavailable
  const rtDown = makeRtSnapshot([], [], 'UNAVAILABLE');
  const downStatus = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtDown,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 940,
  });
  assert.equal(downStatus?.alarm.status, 'PAUSED');
  assert.equal(downStatus?.alarm.pauseReason, 'FEED_UNAVAILABLE');

  // Turn alarm OFF explicitly
  const offStatus = await updateCompanionAlarm(started.token, {
    enabled: false,
    buildOpts: { rtSnapshotOverride: rtFresh, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 950 },
  });
  assert.equal(offStatus?.alarm.status, 'OFF');
});

test('3. Phase 4 & 7: skipped target stop detection, corridor speedHint, ghostNote, and gated deviationHint', async () => {
  // Set target stop to STOP_C while TripUpdate skips STOP_C and includes STOP_D and STOP_E
  const rtSkipped = makeRtSnapshot(
    [makeVehicle({ fixAgeSec: 30 })],
    [makeTripUpdate('TRIP_101_D0_A', ['STOP_B', 'STOP_D', 'STOP_E'])]
  );
  const started = await startCompanionJourney({
    option: makePrimaryOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: rtSkipped, skipExternalDepartures: true },
  });

  // Ghost bus note when RT feed is LIVE, pre-boarding, and 0 candidates on route
  const emptyLiveRt = makeRtSnapshot([], [], 'LIVE');
  const ghostCheck = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: emptyLiveRt,
    departuresOverride: null,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC,
  });
  assert.equal(ghostCheck?.ghostNote, true);

  await boardCompanionBus(started.token, {
    vehicleId: 'TN01Z1001',
    tripId: 'TRIP_101_D0_A',
    mode: 'VEHICLE',
    buildOpts: { rtSnapshotOverride: rtSkipped, skipExternalDepartures: true, nowSec: BASE_NOW_SEC },
  });
  await updateCompanionAlarm(started.token, {
    enabled: true,
    targetStopId: 'STOP_C',
    targetStopName: 'Mid Stop Two',
    stopsBefore: 2,
    buildOpts: { rtSnapshotOverride: rtSkipped, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 5 },
  });

  // Insert corridor speed slowdown matching route 101 polyline + unknown stop name sanitization
  const db = getDb();
  db.prepare(`
    INSERT INTO road_speed_anomalies (
      id, segment_id, from_stop_name, to_stop_name, length_m, speed_now_kmph, speed_typical_kmph,
      free_flow_kmph, buses_last_hour, congestion, congestion_basis, severity, coords_json, observed_at
    ) VALUES (?, ?, ?, ?, 600, 8.2, 20.0, 28.0, 6, 0.78, 'measured', 'MODERATE', ?, ?)
  `).run(
    'spd-seg-1',
    'seg-1',
    'Unknown stop',
    'Mid Stop Two',
    JSON.stringify([[13.063, 80.28], [13.041, 80.233]]),
    new Date(BASE_NOW_SEC * 1000).toISOString()
  );

  // Insert active bus deviation for route 101
  db.prepare(`
    INSERT INTO bus_deviation_events (
      id, dedup_key, route_id, source_route_id, route_short_name, trip_id, shape_id,
      vehicle_ids_json, corroboration_type, confidence_tier, off_route_meters, moved_meters,
      terminal_distance_meters, lat, lon, status, evidence_summary, first_detected_at, last_observed_at
    ) VALUES (?, ?, 'mtc:R101', '101', '101', 'TRIP_101_D0_A', NULL, '["TN01Z1001"]',
      'CONSECUTIVE_VEHICLE', 'INFERRED', 420, 600, 900, 13.055, 80.25, 'ACTIVE',
      'Corroborated off-route', ?, ?)
  `).run(
    'dev-101-1',
    'mtc:R101:0',
    new Date(BASE_NOW_SEC * 1000).toISOString(),
    new Date(BASE_NOW_SEC * 1000).toISOString()
  );

  // With default ENABLE_DEVIATION_HINT=false -> deviationHint MUST be null
  delete process.env.ENABLE_DEVIATION_HINT;
  const statusDefault = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtSkipped,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 15,
  });
  assert.ok(statusDefault);
  assert.equal(statusDefault.skippedStop.skipped, true);
  assert.equal(statusDefault.skippedStop.stopName, 'Mid Stop Two');
  assert.ok(statusDefault.speedHint);
  assert.equal(statusDefault.speedHint?.place, 'Mid Stop Two');
  assert.equal(statusDefault.deviationHint, null);

  // With ENABLE_DEVIATION_HINT=true -> deviationHint appears
  process.env.ENABLE_DEVIATION_HINT = 'true';
  const statusWithDev = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: rtSkipped,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 20,
  });
  assert.equal(statusWithDev?.deviationHint?.routeShortName, '101');
  assert.equal(statusWithDev?.deviationHint?.offRouteMeters, 420);
});

test('4. Phase 5 & 6: long-running diversion note, backup rejects wrong destination & affected route, clean backup verified & switches version+1', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makePrimaryOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  // Ingest a long-running construction incident affecting route 101 (started 14 days ago)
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
            id: 'replay-long-101',
            city: 'chennai',
            type: 'diversion',
            place: 'Mid Stop One Flyover Construction',
            text: 'REPLAY: Ongoing metro flyover construction diversion on route 101.',
            start: BASE_NOW_SEC - 14 * 86400,
            end: BASE_NOW_SEC + 30 * 86400,
            route_ids: ['101'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();

  const statusBefore = await buildJourneyStatusById(started.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 10,
  });
  assert.ok(statusBefore?.longRunningDiversionNote?.includes('Mid Stop One Flyover Construction'));
  assert.equal(statusBefore?.snapshot.impacts.length, 1);

  // Rule 4 + Rule 1: planner returns original disrupted route (101), a short-terminus bus that fails destination check (303), and clean 202
  const planStub = async (): Promise<JourneyPlanResponse> => ({
    planId: 'stub-plan-1',
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    requestedTime: '10:05',
    timezone: 'Asia/Kolkata',
    source: 'MTC GTFS',
    status: 'SCHEDULED',
    options: [makePrimaryOption('cand-101'), makeShortTerminusOption(), makeBackupCleanOption()],
  });

  const backupRes = await generateAndVerifyAlternatives(started.token, {
    nowSec: BASE_NOW_SEC + 15,
    plannerFn: planStub,
    overpassWays: [],
    rawSpeedSegments: [],
    speedAnomalies: [],
    busDeviations: [],
  });
  assert.ok(backupRes);
  // Only clean 202 reaches destination AND avoids incident on 101
  assert.equal(backupRes.alternatives.length, 1);
  assert.equal(backupRes.alternatives[0].option.legs[0].routeShortName, '202');
  assert.ok(backupRes.rejectedReasons.some((r) => r.reason.includes('Destination Depot')));

  // Accept verified backup -> version bumps to 2, old binding cleared
  const accepted = await acceptCompanionAlternative(started.token, {
    option: backupRes.alternatives[0].option,
    expectedJourneyId: started.journeyId,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 25 },
  });
  assert.ok(accepted);
  assert.equal(accepted.snapshot.journey.version, 2);
  assert.equal(accepted.snapshot.activeLeg?.routeShortName, '202');

  // Dismiss remaining impact stops banner cleanly
  const dismissed = dismissAssessmentByToken(started.token, statusBefore!.snapshot.impacts[0].id, BASE_NOW_SEC + 30);
  assert.ok(dismissed);
  await endCompanionJourney(accepted.token, 'CANCELLED', accepted.snapshot.journey.id, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 40,
  });
});

test('5. Section 14 copy audit & hard-coded transit name scan across passenger UI and shared copy', async () => {
  // Verify EN & TA key parity in SIMPLE_COPY
  function checkParity(enObj: Record<string, unknown>, taObj: Record<string, unknown>, prefix = '') {
    for (const key of Object.keys(enObj)) {
      const enVal = enObj[key];
      const taVal = taObj[key];
      const pathKey = prefix ? `${prefix}.${key}` : key;
      if (Array.isArray(enVal)) {
        assert.ok(Array.isArray(taVal) && taVal.length === enVal.length, `Array mismatch at ${pathKey}`);
        taVal.forEach((item, idx) => {
          assert.equal(typeof item, 'string');
          assert.ok(String(item).trim().length > 0, `Empty TA item at ${pathKey}[${idx}]`);
        });
      } else if (enVal && typeof enVal === 'object') {
        assert.ok(taVal && typeof taVal === 'object', `Missing TA object at ${pathKey}`);
        checkParity(enVal as Record<string, unknown>, taVal as Record<string, unknown>, pathKey);
      } else {
        assert.equal(typeof taVal, 'string', `Missing TA string at ${pathKey}`);
        assert.ok(String(taVal).trim().length > 0, `Empty TA string at ${pathKey}`);
      }
    }
  }
  checkParity(
    SIMPLE_COPY.en as unknown as Record<string, unknown>,
    SIMPLE_COPY.ta as unknown as Record<string, unknown>
  );

  // Verify helper formatters produce non-empty EN & TA strings without jargon or forbidden claims
  const enHelpers = [
    formatClock12hIst('15:42'),
    formatDurationMin(12, 'en'),
    formatLeaveInMin(5, '10:15', 'en'),
    formatTransfersLabel(1, 'en'),
    formatLiveAge(45, 'en'),
    formatExpectedTime('15:42', 'en'),
    formatTimetableTime('15:42', 'en'),
    formatSlowerBusesNear('Anna Salai', 'en'),
    formatDetourNear('Anna Salai', 'HIGH', 'en'),
    formatAlarmSwitchLabel('Central', 2, 'en'),
    formatAlarmStaleWarning(360, 'en'),
    formatAlarmPausedNotSeen(15, 'en'),
    formatSkippedStopWarning('Central', 'en'),
    formatBoardRouteAt('101', 'Origin Hub', 3, 'en'),
    formatStopsToGoHero(2, 'Next Stop', 'Destination Depot', 'en'),
    formatArrivedAt('Destination Depot', 'en'),
    formatRouteLevelBusLabel('101', 'en'),
    formatReliabilityUsuallyLate(4, 12, 'en'),
  ];
  const taHelpers = [
    formatDurationMin(12, 'ta'),
    formatLeaveInMin(5, '10:15', 'ta'),
    formatTransfersLabel(1, 'ta'),
    formatLiveAge(45, 'ta'),
    formatExpectedTime('15:42', 'ta'),
    formatTimetableTime('15:42', 'ta'),
    formatSlowerBusesNear('Anna Salai', 'ta'),
    formatDetourNear('Anna Salai', 'HIGH', 'ta'),
    formatAlarmSwitchLabel('Central', 2, 'ta'),
    formatAlarmStaleWarning(360, 'ta'),
    formatAlarmPausedNotSeen(15, 'ta'),
    formatSkippedStopWarning('Central', 'ta'),
    formatBoardRouteAt('101', 'Origin Hub', 3, 'ta'),
    formatStopsToGoHero(2, 'Next Stop', 'Destination Depot', 'ta'),
    formatArrivedAt('Destination Depot', 'ta'),
    formatRouteLevelBusLabel('101', 'ta'),
    formatReliabilityUsuallyLate(4, 12, 'ta'),
  ];
  for (const s of [...enHelpers, ...taHelpers]) {
    assert.ok(s.trim().length > 0);
  }

  // Sentence length & forbidden claims check on SIMPLE_COPY.en
  const allEnStrings: string[] = [];
  function collectStrings(obj: unknown) {
    if (typeof obj === 'string') allEnStrings.push(obj);
    else if (Array.isArray(obj)) obj.forEach(collectStrings);
    else if (obj && typeof obj === 'object') Object.values(obj).forEach(collectStrings);
  }
  collectStrings(SIMPLE_COPY.en);

  const forbiddenClaims = /\b(road is clear|road clear|verified clear|verified detour|safe route|live gps|gtfs|protobuf|trip_id|stop_id|undefined|null)\b/i;
  let totalWords = 0;
  let sentenceCount = 0;
  for (const block of allEnStrings) {
    if (block.startsWith('http')) continue;
    assert.ok(!forbiddenClaims.test(block) || block.includes("can't confirm the road is clear"), `Forbidden phrasing in copy: "${block}"`);
    for (const part of block.split(/[.!?]+/).map((p) => p.trim()).filter(Boolean)) {
      const words = part.split(/\s+/).filter(Boolean).length;
      totalWords += words;
      sentenceCount++;
      assert.ok(words <= 25, `Sentence exceeds 25 words (${words}): "${part}"`);
    }
  }
  assert.ok(totalWords / Math.max(1, sentenceCount) < 20, 'Average English sentence length exceeds 20 words');

  // Hard-coded Chennai transit name scan across passenger UI files
  const rootDir = process.cwd();
  const passengerFiles = [
    path.join(rootDir, 'shared/simpleCopy.ts'),
    path.join(rootDir, 'src/i18n.ts'),
    path.join(rootDir, 'src/components/Layout.tsx'),
    path.join(rootDir, 'src/pages/PlannerPage.tsx'),
    path.join(rootDir, 'src/pages/CompanionPage.tsx'),
    path.join(rootDir, 'src/pages/AlertsPage.tsx'),
  ];
  const hardCodedTransitPattern = /\b(T\.?\s*Nagar|Pondy Bazaar|Guindy|Broadway|Tambaram|Velachery|Adyar|Thiruvanmiyur|Avadi|Perambur|Egmore|Koyambedu|POPULAR_HUBS|21G|47D|29C|27B|5C)\b/;
  for (const filePath of passengerFiles) {
    const src = fs.readFileSync(filePath, 'utf8');
    const match = hardCodedTransitPattern.exec(src);
    assert.equal(match, null, `Hard-coded transit token "${match?.[0]}" found in passenger file ${path.basename(filePath)}`);
  }
});

test('6. Replay isolation in Plan verification, ROUTE_ONLY tracking, and leading-WALK backup leg index', async () => {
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
            id: 'replay-iso-101',
            city: 'chennai',
            type: 'diversion',
            place: 'Mid Stop One',
            text: 'REPLAY: Diversion on 101',
            start: BASE_NOW_SEC - 600,
            end: BASE_NOW_SEC + 3600,
            route_ids: ['101'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();

  const opt = makePrimaryOption('plan-replay-iso');
  const liveVerify = verifyItineraryConditions({
    option: opt,
    serviceDate: SERVICE_DATE,
    plannedDepartureTs: BASE_NOW_SEC,
    isReplay: false,
    nowSec: BASE_NOW_SEC,
    rtStatus: 'LIVE',
  });
  assert.ok(!liveVerify.matchedSignals.some((s) => s.id.includes('replay-iso-101')));

  const replayVerify = verifyItineraryConditions({
    option: opt,
    serviceDate: SERVICE_DATE,
    plannedDepartureTs: BASE_NOW_SEC,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    rtStatus: 'LIVE',
  });
  assert.ok(replayVerify.matchedSignals.some((s) => s.title.includes('Mid Stop One') || s.place.includes('Mid Stop One')));

  const rtLive = makeRtSnapshot([makeVehicle()], [makeTripUpdate()]);
  const started = await startCompanionJourney({
    option: opt,
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: rtLive, skipExternalDepartures: true },
  });

  const routeOnlySnap = await boardCompanionBus(started.token, {
    vehicleId: null,
    tripId: null,
    mode: 'ROUTE_ONLY',
    expectedJourneyId: started.journeyId,
    buildOpts: { rtSnapshotOverride: rtLive, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 5 },
  });
  assert.equal(routeOnlySnap?.binding.mode, 'ROUTE_ONLY');
  assert.equal(routeOnlySnap?.journey.isReplay, true);

  // Backup itinerary starting with a WALK leg -> activeLeg must select BUS leg index 1 and preserve isReplay
  const walkThenBus: JourneyOption = {
    ...makeBackupCleanOption(),
    journeyId: 'plan-walk-then-bus',
    legs: [
      {
        legId: 'leg-walk-0',
        mode: 'WALK',
        walkMin: 3,
        walkMeters: 220,
        status: 'SCHEDULED',
      },
      ...makeBackupCleanOption().legs,
    ],
  };
  const accepted = await acceptCompanionAlternative(started.token, {
    option: walkThenBus,
    expectedJourneyId: started.journeyId,
    buildOpts: { rtSnapshotOverride: rtLive, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 15 },
  });
  assert.ok(accepted);
  assert.equal(accepted.snapshot.activeLeg?.index, 1);
  assert.equal(accepted.snapshot.activeLeg?.mode, 'BUS');
  assert.equal(accepted.snapshot.journey.isReplay, true);
});

test('7. WALK -> BUS -> WALK backup option verifies destination via final transit alighting stop while short-terminus WALK -> BUS -> WALK is still rejected', async () => {
  const emptyRt = makeRtSnapshot([], []);
  const started = await startCompanionJourney({
    option: makePrimaryOption(),
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: emptyRt, skipExternalDepartures: true },
  });

  // Nearby terminal stop (~100 m north of STOP_E) + nearby-stop 10m walk + trailing coord-less WALK leg (like Reclaim produces)
  const cleanWalkBusWalk: JourneyOption = {
    journeyId: 'plan-walk-202-walk',
    leaveTime: '10:12',
    arriveTime: '11:07',
    totalMin: 55,
    walkMin: 12,
    waitMin: 4,
    rideMin: 39,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'w-start',
        mode: 'WALK',
        role: 'access',
        walkMin: 10,
        walkMeters: 700,
        status: 'SCHEDULED',
      },
      {
        ...makeBackupCleanOption().legs[0],
        legId: 'leg-202-nearby',
        alightStopId: 'STOP_E_NEAR',
        alightCanonicalStopId: 'mtc:STOP_E_NEAR',
        alightStopName: 'Depot Outer Gate',
        alightLat: 13.0018,
        alightLon: 80.2564,
        arriveAt: '10:58',
      },
      {
        legId: 'w-end',
        mode: 'WALK',
        role: 'egress',
        walkMin: 2,
        walkMeters: 120,
        status: 'SCHEDULED',
      },
    ],
  };

  // Short-terminus BUS (~2.9 km north of STOP_E) with a trailing WALK leg must still be rejected
  const shortWalkBusWalk: JourneyOption = {
    journeyId: 'plan-walk-303-walk',
    leaveTime: '10:10',
    arriveTime: '10:38',
    totalMin: 28,
    walkMin: 4,
    waitMin: 3,
    rideMin: 21,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'w-short-start',
        mode: 'WALK',
        role: 'access',
        walkMin: 2,
        walkMeters: 150,
        status: 'SCHEDULED',
      },
      makeShortTerminusOption().legs[0],
      {
        legId: 'w-short-end',
        mode: 'WALK',
        role: 'egress',
        walkMin: 2,
        walkMeters: 120,
        status: 'SCHEDULED',
      },
    ],
  };

  const backupRes = await generateAndVerifyAlternatives(started.token, {
    nowSec: BASE_NOW_SEC + 15,
    plannerFn: async () => ({
      planId: 'stub-wbw-plan',
      origin,
      destination,
      serviceDate: SERVICE_DATE,
      requestedTime: '10:05',
      timezone: 'Asia/Kolkata',
      source: 'MTC GTFS',
      status: 'SCHEDULED',
      options: [shortWalkBusWalk, cleanWalkBusWalk],
    }),
    overpassWays: [],
    rawSpeedSegments: [],
    speedAnomalies: [],
    busDeviations: [],
  });

  assert.ok(backupRes);
  assert.equal(backupRes.alternatives.length, 1);
  assert.equal(backupRes.alternatives[0].option.journeyId, 'plan-walk-202-walk');
  assert.equal(backupRes.alternatives[0].verificationCode, 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES');
  assert.ok(backupRes.rejectedReasons.some((r) => r.routeSummary.includes('303')));

  await endCompanionJourney(started.token, 'CANCELLED', started.journeyId, {
    rtSnapshotOverride: emptyRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 30,
  });
});

test('8. Chalo stops timeline, clean stop-name resolution (no S-codes), and multi-bus disambiguation', async () => {
  const veh1 = makeVehicle({
    vehicleId: 'TN01Z1001',
    lat: 13.063,
    lon: 80.28,
    sourceTripId: 'TRIP_101_D0_A',
    canonicalTripId: 'mtc:TRIP_101_D0_A',
    capabilities: { ac: true, lowFloor: true, service: 'AC', nextStop: 'STOP_B' },
  });
  const veh2 = makeVehicle({
    vehicleId: 'TN01Z2002',
    lat: 13.088,
    lon: 80.283,
    sourceTripId: 'TRIP_101_D0_B',
    canonicalTripId: 'mtc:TRIP_101_D0_B',
    capabilities: { ac: false, electric: true, lowFloor: false, service: 'Ordinary', nextStop: 'S99999' },
  });
  const tu1 = makeTripUpdate('TRIP_101_D0_A', ['STOP_A', 'STOP_B', 'STOP_C', 'STOP_D', 'STOP_E']);
  const tu2: DecodedTripUpdate = {
    tripId: 'TRIP_101_D0_B',
    routeId: '101',
    vehicleId: 'TN01Z2002',
    timestamp: BASE_NOW_SEC - 15,
    stopTimeUpdates: ['STOP_A', 'STOP_B', 'STOP_C', 'STOP_D', 'STOP_E'].map((stopId, idx) => ({
      stopSequence: idx + 1,
      stopId,
      arrivalTime: BASE_NOW_SEC + (idx + 2) * 360,
      departureTime: BASE_NOW_SEC + (idx + 2) * 360 + 10,
      arrivalDelay: 120,
      departureDelay: 120,
    })),
  };

  const multiRt = makeRtSnapshot([veh1, veh2], [tu1, tu2]);
  const primaryOpt = makePrimaryOption('plan-multi-101');

  // 1) Planner preview disambiguates multiple incoming buses on the same route
  const preview = getIncomingBusPreviewForLeg(primaryOpt.legs[0], multiRt, BASE_NOW_SEC);
  assert.ok(preview.liveIncomingCount >= 2, `Expected >=2 incoming buses, got ${preview.liveIncomingCount}`);
  assert.ok(preview.liveIncomingPreview.some((b) => b.vehicleId === 'TN01Z1001'));
  assert.ok(preview.liveIncomingPreview.some((b) => b.vehicleId === 'TN01Z2002'));
  for (const b of preview.liveIncomingPreview) {
    assert.ok(!/^S\d+$/i.test(b.currentStopName || ''), `Raw stop code leaked in preview: ${b.currentStopName}`);
  }

  // 2) Active Companion Snapshot includes full stopsTimeline + candidate coords + clean stop names
  const started = await startCompanionJourney({
    option: primaryOpt,
    origin,
    destination,
    serviceDate: SERVICE_DATE,
    consentAccepted: true,
    isReplay: true,
    nowSec: BASE_NOW_SEC,
    buildOpts: { rtSnapshotOverride: multiRt, skipExternalDepartures: true },
  });
  assert.ok(started.snapshot.boarding.candidates.length >= 2);
  for (const c of started.snapshot.boarding.candidates) {
    assert.ok(!/^S\d+$/i.test(c.currentStopName || ''), `Raw stop code leaked in candidate: ${c.currentStopName}`);
    if (c.vehicleId) {
      assert.ok(typeof c.lat === 'number' && typeof c.lon === 'number');
    }
  }

  const boardedSnap = await boardCompanionBus(started.token, {
    vehicleId: 'TN01Z1001',
    tripId: 'TRIP_101_D0_A',
    mode: 'VEHICLE',
    expectedJourneyId: started.journeyId,
    buildOpts: { rtSnapshotOverride: multiRt, skipExternalDepartures: true, nowSec: BASE_NOW_SEC + 10 },
  });
  assert.ok(boardedSnap);
  const tl = boardedSnap.progress.stopsTimeline || [];
  assert.equal(tl.length, 5);
  assert.equal(tl[0].isBoardStop, true);
  assert.equal(tl[tl.length - 1].isAlightStop, true);
  assert.ok(tl.some((s) => s.status === 'CURRENT'));
  for (const s of tl) {
    assert.ok(s.stopName && !/^(S\d+|STOP_[A-Z])$/i.test(s.stopName), `Raw stop code in timeline: ${s.stopName}`);
    if (s.status !== 'PASSED') {
      assert.ok(s.etaMin !== null || s.predictedClock !== null, `Missing timing on upcoming stop ${s.stopName}`);
    }
  }

  await endCompanionJourney(started.token, 'CANCELLED', started.journeyId, {
    rtSnapshotOverride: multiRt,
    skipExternalDepartures: true,
    nowSec: BASE_NOW_SEC + 20,
  });
});

test('9. Specific-bus live Chalo stops timeline (PRE_BOARDING) and Overpass highway construction ingestion/resilience', async () => {
  const realNowSec = Math.floor(Date.now() / 1000);
  const veh = makeVehicle({
    vehicleId: 'TN01Z9999',
    lat: 13.063,
    lon: 80.28,
    sourceTripId: 'TRIP_101_D0_A',
    canonicalTripId: 'mtc:TRIP_101_D0_A',
    capabilities: { ac: true, lowFloor: true, service: 'AC', nextStop: 'STOP_C' },
  });
  veh.timestamp = realNowSec - 10;

  const liveTu: DecodedTripUpdate = {
    tripId: 'TRIP_101_D0_A',
    routeId: '101',
    vehicleId: 'TN01Z9999',
    timestamp: realNowSec - 10,
    stopTimeUpdates: ['STOP_A', 'STOP_B', 'STOP_C', 'STOP_D', 'STOP_E'].map((stopId, idx) => ({
      stopSequence: idx + 1,
      stopId,
      arrivalTime: realNowSec + (idx - 1) * 300,
      departureTime: realNowSec + (idx - 1) * 300 + 10,
      arrivalDelay: 60,
      departureDelay: 60,
    })),
  };

  const liveRt: RealtimeSnapshot = {
    ...makeRtSnapshot([veh], [liveTu]),
    fetchedAtIso: new Date(realNowSec * 1000).toISOString(),
  };

  const tracker = await getLiveBusTracker({
    vehicleId: 'TN01Z9999',
    userStopId: 'mtc:STOP_C',
    destStopId: 'mtc:STOP_E',
    routeHint: '101',
    injectedRt: liveRt,
  });

  assert.ok(tracker, 'Expected specific bus tracker response');
  assert.equal(tracker.vehicle.vehicleId, 'TN01Z9999');
  assert.equal(tracker.stopsTimeline.length, 5);
  assert.ok(
    tracker.stopsTimeline.some((s) => s.status === 'CURRENT'),
    'Expected a CURRENT stop on specific-bus timeline'
  );
  assert.ok(tracker.stopsTimeline.some((s) => s.isUserStop && s.stopName === 'Mid Stop Two'));
  assert.ok(tracker.stopsTimeline.some((s) => s.isDestinationStop && s.stopName === 'Destination Depot'));
  for (const s of tracker.stopsTimeline) {
    assert.ok(!/^S\d+$/i.test(s.stopName), `Raw stop code leaked in live tracker: ${s.stopName}`);
    if (s.status !== 'PASSED') {
      assert.ok(s.etaMin !== null && s.clockTime !== null, `Missing live ETA on upcoming stop ${s.stopName}`);
    }
  }

  // Overpass construction query includes highway=construction & preserves existing ways on transient timeout
  const successPoll = await pollOverpassConstructionOnce({
    force: true,
    fetcher: async (url) => {
      assert.ok(url.includes('highway'), 'Overpass query must scope to highway construction');
      return {
        ok: true,
        status: 200,
        latencyMs: 50,
        data: {
          elements: [
            {
              type: 'way',
              id: 888001,
              tags: {
                name: 'Sample Arterial Work Zone',
                highway: 'construction',
                construction: 'primary',
                note: 'Pillar work',
              },
              geometry: [
                { lat: 13.063, lon: 80.28 },
                { lat: 13.065, lon: 80.281 },
              ],
            },
          ],
        },
        headers: {},
        cacheControl: null,
        error: undefined,
        inspectorId: 'test-overpass-ok',
      };
    },
  });

  assert.equal(successPoll.ok, true);
  assert.equal(successPoll.ways.length, 1);
  assert.equal(successPoll.ways[0].name, 'Sample Arterial Work Zone');

  const failedPoll = await pollOverpassConstructionOnce({
    force: true,
    fetcher: async () => ({
      ok: false,
      status: null,
      latencyMs: 20000,
      data: null,
      headers: {},
      cacheControl: null,
      error: 'The operation was aborted due to timeout',
      inspectorId: 'test-overpass-timeout',
    }),
  });

  assert.equal(failedPoll.ok, false);
  assert.equal(failedPoll.status.status, 'STALE');
  assert.ok(failedPoll.status.lastError?.includes('timeout'));
  assert.equal(listOverpassConstructionWays().length, 1, 'Existing construction ways must stay cached on Overpass error');
});




