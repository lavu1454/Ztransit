import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type {
  BusDeviationEventRecord,
  JourneyOption,
  LocationCandidate,
  RoadSpeedAnomalyRecord,
} from '../shared/types.ts';
import { BusDeviationDetector } from '../server/busDeviations.ts';
import { closeDb, getDb } from '../server/db.ts';
import { DEFAULT_TRAFFIC_PROVIDER, ingestTrafficAlertsPoll } from '../server/incidents.ts';
import {
  createMonitoredJourney,
  getMonitoredJourneySnapshotByToken,
  parseIstDateTimeToUnix,
  reassessAllMonitoredJourneys,
  subscribeJourneyStream,
} from '../server/monitoring.ts';
import {
  acceptMonitoredAlternative,
  generateAndVerifyAlternatives,
  type PlannerFn,
} from '../server/rerouting.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';
import {
  resetTrafficSpeedsStateForTests,
  type RawSpeedSegment,
} from '../server/trafficSpeeds.ts';

let tempDir = '';
let prevDbPath: string | undefined;

const islandGrounds: LocationCandidate = {
  id: 'mtc:S_ISLAND',
  feedId: 'mtc',
  sourceStopId: 'S_ISLAND',
  name: 'Island Grounds',
  lat: 13.0747,
  lon: 80.2863,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

const iocTerminus: LocationCandidate = {
  id: 'mtc:S_IOC',
  feedId: 'mtc',
  sourceStopId: 'S_IOC',
  name: 'IOC Bus Terminus',
  lat: 13.1355,
  lon: 80.2923,
  kind: 'gtfs_stop',
  source: 'GTFS (MTC)',
  confidence: 'exact',
};

function seedIslandGroundsIocCorridor() {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.prepare(`
    INSERT OR IGNORE INTO feed_versions (
      feed_id, source_url, sha256, feed_version, service_start, service_end,
      ingested_at, is_active, routes_count, stops_count, trips_count, stop_times_count
    ) VALUES
      ('mtc', 'https://maps.reclaim.city/gtfs/mtc.zip', 'sha-mtc-ig', 'test-mtc', '20260101', '20271231', ?, 1, 3, 5, 3, 9)
  `).run(nowIso);

  db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `).run();

  const insRoute = db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES (?, 'mtc', ?, 'mtc:MTC', ?, ?, 3)
  `);
  insRoute.run('mtc:44CT', '44CT', '44CT', 'ISLAND GROUNDS TO IOC VIA ENNORE HIGH RD');
  insRoute.run('mtc:56C', '56C', '56C', 'ISLAND GROUNDS TO ENNORE VIA ENNORE HIGH RD');
  insRoute.run('mtc:56D', '56D', '56D', 'ISLAND GROUNDS TO IOC VIA TH ROAD');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:S_ISLAND', 'S_ISLAND', 'Island Grounds', 13.0747, 80.2863);
  insStop.run('mtc:S_LC2A', 'S_LC2A', 'R.K. Nagar LC2A Ennore High Rd', 13.1120, 80.2830);
  insStop.run('mtc:S_TH', 'S_TH', 'T.H. Road Tondiarpet', 13.1120, 80.2965);
  insStop.run('mtc:S_IOC', 'S_IOC', 'IOC Bus Terminus', 13.1355, 80.2923);

  const insTrip = db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES (?, 'mtc', ?, ?, 'WK', 0, ?, 'IOC')
  `);
  insTrip.run('mtc:T44CT', 'T44CT', 'mtc:44CT', 'SHP_ENNORE');
  insTrip.run('mtc:T56C', 'T56C', 'mtc:56C', 'SHP_ENNORE');
  insTrip.run('mtc:T56D', 'T56D', 'mtc:56D', 'SHP_THROAD');

  const insSt = db.prepare(`
    INSERT OR IGNORE INTO stop_times (trip_id, feed_id, arrival_time, departure_time, arrival_seconds, departure_seconds, stop_id, stop_sequence)
    VALUES (?, 'mtc', ?, ?, ?, ?, ?, ?)
  `);
  for (const tid of ['mtc:T44CT', 'mtc:T56C']) {
    insSt.run(tid, '10:00:00', '10:00:00', 36000, 36000, 'mtc:S_ISLAND', 0);
    insSt.run(tid, '10:15:00', '10:15:00', 36900, 36900, 'mtc:S_LC2A', 1);
    insSt.run(tid, '10:30:00', '10:30:00', 37800, 37800, 'mtc:S_IOC', 2);
  }
  insSt.run('mtc:T56D', '10:05:00', '10:05:00', 36300, 36300, 'mtc:S_ISLAND', 0);
  insSt.run('mtc:T56D', '10:20:00', '10:20:00', 37200, 37200, 'mtc:S_TH', 1);
  insSt.run('mtc:T56D', '10:35:00', '10:35:00', 38100, 38100, 'mtc:S_IOC', 2);

  const insShp = db.prepare(`
    INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
    VALUES ('mtc', ?, ?, ?, ?)
  `);
  insShp.run('SHP_ENNORE', 0, 13.0747, 80.2863);
  insShp.run('SHP_ENNORE', 1, 13.1120, 80.2830);
  insShp.run('SHP_ENNORE', 2, 13.1355, 80.2923);

  insShp.run('SHP_THROAD', 0, 13.0747, 80.2863);
  insShp.run('SHP_THROAD', 1, 13.1120, 80.2965);
  insShp.run('SHP_THROAD', 2, 13.1355, 80.2923);
}

function makeBusOption(params: {
  id: string;
  route: string;
  canonicalRouteId?: string;
  leave: string;
  arrive: string;
  totalMin: number;
  shapeCoords?: Array<[number, number]>;
}): JourneyOption {
  return {
    journeyId: params.id,
    leaveTime: params.leave,
    arriveTime: params.arrive,
    totalMin: params.totalMin,
    walkMin: 2,
    waitMin: 3,
    rideMin: params.totalMin - 5,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: `leg-${params.id}`,
        mode: 'BUS',
        routeShortName: params.route,
        canonicalRouteId: params.canonicalRouteId,
        boardStopId: 'S_ISLAND',
        boardStopName: 'Island Grounds',
        boardLat: 13.0747,
        boardLon: 80.2863,
        alightStopId: 'S_IOC',
        alightStopName: 'IOC Bus Terminus',
        alightLat: 13.1355,
        alightLon: 80.2923,
        boardAt: params.leave,
        arriveAt: params.arrive,
        status: 'SCHEDULED',
        shapeCoords: params.shapeCoords,
      },
    ],
  };
}

function make44ctOriginal(): JourneyOption {
  return makeBusOption({
    id: 'orig-44ct',
    route: '44CT',
    canonicalRouteId: 'mtc:44CT',
    leave: '10:00',
    arrive: '10:30',
    totalMin: 30,
    shapeCoords: [
      [13.0747, 80.2863],
      [13.1120, 80.2830],
      [13.1355, 80.2923],
    ],
  });
}

function make56cSharedAffected(): JourneyOption {
  return makeBusOption({
    id: 'alt-56c',
    route: '56C',
    canonicalRouteId: 'mtc:56C',
    leave: '10:03',
    arrive: '10:33',
    totalMin: 30,
    shapeCoords: [
      [13.0747, 80.2863],
      [13.1120, 80.2830],
      [13.1355, 80.2923],
    ],
  });
}

function make56dThRoadBypass(): JourneyOption {
  return makeBusOption({
    id: 'alt-56d',
    route: '56D',
    canonicalRouteId: 'mtc:56D',
    leave: '10:05',
    arrive: '10:38',
    totalMin: 33,
    shapeCoords: [
      [13.0747, 80.2863],
      [13.1120, 80.2965],
      [13.1355, 80.2923],
    ],
  });
}

function makeThRoadSpeedSegment(): RawSpeedSegment {
  return {
    id: 'seg-th-road-1',
    fromStopName: 'T.H. Road Royapuram',
    toStopName: 'T.H. Road Tondiarpet',
    lengthM: 800,
    speedNowKmph: 21.5,
    speedTypicalKmph: 20.0,
    freeFlowKmph: 28.0,
    busesLastHour: 12,
    congestion: 0.2,
    congestionBasis: 'measured',
    coords: [
      [13.1050, 80.2950],
      [13.1120, 80.2965],
    ],
  };
}

function makeDistantSpeedSegment(): RawSpeedSegment {
  return {
    id: 'seg-distant-guindy',
    fromStopName: 'Guindy',
    toStopName: 'Saidapet',
    lengthM: 900,
    speedNowKmph: 20.0,
    speedTypicalKmph: 21.0,
    freeFlowKmph: 30.0,
    busesLastHour: 15,
    congestion: 0.25,
    congestionBasis: 'measured',
    coords: [
      [13.0100, 80.2200],
      [13.0250, 80.2260],
    ],
  };
}

function seedCurrentPoll(nowSec: number, features: unknown[]) {
  ingestTrafficAlertsPoll({
    provider: DEFAULT_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
    finishedAtMs: nowSec * 1000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec - 30, fetched: nowSec },
      features,
    },
  });
  syncRouteMappingFromStoredIncidents();
}

function makePlannerFor(serviceDate: string, options: JourneyOption[]): PlannerFn {
  return async ({ from, time }) => ({
    planId: 'plan-ig-ioc',
    origin: from,
    destination: iocTerminus,
    serviceDate,
    requestedTime: time || '10:00',
    timezone: 'Asia/Kolkata',
    status: 'SCHEDULED',
    source: 'test-planner',
    options,
  });
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-reroute-harden-'));
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'hardening.db');
  closeDb();
  getDb();
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM bus_deviation_events;
    DELETE FROM road_speed_anomalies;
    DELETE FROM overpass_construction_ways;
    DELETE FROM disruption_signals;
    DELETE FROM impact_assessments;
    DELETE FROM monitored_journeys;
    DELETE FROM route_alias_map;
    DELETE FROM unmapped_provider_routes;
    DELETE FROM incident_events;
    DELETE FROM incidents;
    DELETE FROM provider_polls;
  `);
  resetTrafficSpeedsStateForTests();
  seedIslandGroundsIocCorridor();
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) delete process.env.ZTRANSIT_DB_PATH;
  else process.env.ZTRANSIT_DB_PATH = prevDbPath;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Island Grounds → IOC: original construction alert, shared affected segment rejection (KNOWN_DISRUPTION), and long-running construction with uncertain/passed end date', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');

  // Long-running bridge construction whose estimated end date ALREADY passed yesterday, yet still actively returned
  seedCurrentPoll(nowSec, [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [80.2830, 13.1120] },
      properties: {
        id: 'LC2A_BRIDGE_WORK',
        city: 'chennai',
        agency: 'Greater Chennai Traffic Police',
        type: 'works',
        severity: 0.85,
        status: 'active',
        place: 'LC2A Ennore High Road Bridge Construction',
        text: 'Rail overbridge construction diversion for north Chennai buses.',
        start: nowSec - 90 * 86400,
        end: nowSec - 86400, // passed yesterday, still active!
        route_ids: ['44CT'],
      },
    },
  ]);

  const { token, snapshot } = createMonitoredJourney({
    origin: islandGrounds,
    destination: iocTerminus,
    option: make44ctOriginal(),
    serviceDate,
    consentAccepted: true,
    nowSec,
  });

  // Original 44CT MUST be flagged HIGH even though estimated end date passed (still active long-running construction)
  assert.equal(snapshot.highestConfidence, 'HIGH');
  assert.equal(snapshot.activeAlertCount, 1);

  const res = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [make56cSharedAffected(), make56dThRoadBypass()]),
    busDeviations: [],
    speedAnomalies: [],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(res);

  // 56C shares the affected Ennore High Rd corridor -> KNOWN_DISRUPTION (never VERIFIED_CLEAR)
  const cand56c = res.affectedAlternatives.find((a) => a.option.legs[0].routeShortName === '56C');
  assert.ok(cand56c);
  assert.equal(cand56c.verificationCode, 'KNOWN_DISRUPTION');
  assert.equal(cand56c.verification.constructionMatches.length >= 1, true);
  assert.equal(cand56c.verification.constructionMatches[0].uncertainEndDate, true);
  assert.equal(cand56c.verification.knownConflicts.length >= 1, true);

  // 56D uses T.H. Road with measured speed segment coverage -> VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES
  assert.equal(res.alternatives.length, 1);
  assert.equal(res.alternatives[0].option.legs[0].routeShortName, '56D');
  assert.equal(res.alternatives[0].verificationCode, 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES');
  assert.equal(res.alternatives[0].verification.routeMappingCoverage.fullyMapped, true);
  assert.ok(res.alternatives[0].verification.roadSpeedEvidence.checkedSegmentsCount >= 1);
});

test('Island Grounds → IOC: alternative on different road with insufficient speed coverage, unmapped route, and Metro/Walk missing coverage all yield UNVERIFIED_INSUFFICIENT_COVERAGE', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  seedCurrentPoll(nowSec, []);

  const { token } = createMonitoredJourney({
    origin: islandGrounds,
    destination: iocTerminus,
    option: make44ctOriginal(),
    serviceDate,
    consentAccepted: true,
    nowSec,
  });

  const unmappedOption = makeBusOption({
    id: 'alt-unmapped',
    route: '999Z_UNMAPPED',
    leave: '10:06',
    arrive: '10:39',
    totalMin: 33,
    shapeCoords: [
      [13.0747, 80.2863],
      [13.1120, 80.2965],
      [13.1355, 80.2923],
    ],
  });

  const metroWalkOption: JourneyOption = {
    journeyId: 'alt-metro-walk',
    leaveTime: '10:04',
    arriveTime: '10:36',
    totalMin: 32,
    walkMin: 12,
    waitMin: 4,
    rideMin: 16,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-walk-1',
        mode: 'WALK',
        walkMin: 12,
        status: 'SCHEDULED',
      },
      {
        legId: 'leg-metro-1',
        mode: 'METRO',
        routeShortName: 'Blue Line',
        boardStopName: 'High Court Metro',
        alightStopName: 'Washermanpet Metro',
        boardAt: '10:16',
        arriveAt: '10:36',
        status: 'SCHEDULED',
      },
    ],
  };

  // Provide only a distant speed segment so T.H. Road (56D) has 0 measured road-speed coverage
  const res = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass(), unmappedOption, metroWalkOption]),
    busDeviations: [],
    speedAnomalies: [],
    rawSpeedSegments: [makeDistantSpeedSegment()],
  });
  assert.ok(res);

  // None of the three may be marked VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES!
  assert.equal(res.alternatives.length, 0);
  assert.equal(res.uncertainAlternatives.length, 3);

  const byId = new Map(res.uncertainAlternatives.map((u) => [u.option.journeyId, u]));
  assert.equal(byId.get('alt-56d')?.verificationCode, 'UNVERIFIED_INSUFFICIENT_COVERAGE');
  assert.ok(
    byId.get('alt-56d')?.verification.unverifiedSegments.some((s) => s.includes('0 measured road-speed segments'))
  );

  assert.equal(byId.get('alt-unmapped')?.verificationCode, 'UNVERIFIED_INSUFFICIENT_COVERAGE');
  assert.equal(byId.get('alt-unmapped')?.verification.routeMappingCoverage.fullyMapped, false);
  assert.deepEqual(byId.get('alt-unmapped')?.verification.routeMappingCoverage.unmappedBusRoutes, ['999Z_UNMAPPED']);

  assert.equal(byId.get('alt-metro-walk')?.verificationCode, 'UNVERIFIED_INSUFFICIENT_COVERAGE');
  assert.ok(
    byId.get('alt-metro-walk')?.verification.unverifiedSegments.some((s) => s.includes('Metro segment'))
  );
  assert.ok(
    byId.get('alt-metro-walk')?.verification.unverifiedSegments.some((s) => s.includes('Walking segment'))
  );

  // Also test Metro with active CMRL alert -> escalates to KNOWN_DISRUPTION
  const resWithMetroAlert = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [metroWalkOption]),
    busDeviations: [],
    speedAnomalies: [],
    cmrlAlerts: [
      {
        id: 'cmrl-1',
        agency: 'CMRL',
        city: 'chennai',
        alertType: 'delay',
        place: 'Blue Line',
        text: 'Signal fault between High Court and Washermanpet',
        severity: 4,
        startIso: new Date(nowSec * 1000).toISOString(),
        endIso: null,
        lat: 13.09,
        lon: 80.285,
        routeIds: ['Blue Line'],
        source: 'CMRL GTFS-RT',
        sourceUrl: null,
        status: 'ACTIVE',
        dataStatus: 'LIVE',
      },
    ],
  });
  assert.ok(resWithMetroAlert);
  assert.equal(resWithMetroAlert.affectedAlternatives.length, 1);
  assert.equal(resWithMetroAlert.affectedAlternatives[0].verificationCode, 'KNOWN_DISRUPTION');
});

test('Island Grounds → IOC: unreported bus GPS deviation triggers LIKELY_DISRUPTION, temporary 1-poll GPS glitch is ignored, and severe slowdown with 0 official alerts triggers LIKELY_DISRUPTION', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  seedCurrentPoll(nowSec, []); // 0 official alerts!

  const { token } = createMonitoredJourney({
    origin: islandGrounds,
    destination: iocTerminus,
    option: make44ctOriginal(),
    serviceDate,
    consentAccepted: true,
    nowSec,
  });

  // 1) Temporary 1-poll GPS glitch on 56D via BusDeviationDetector -> 0 active deviations -> VERIFIED_CLEAR
  const detector = new BusDeviationDetector();
  const glitchRes = detector.evaluateSnapshot({
    feedStatus: 'LIVE',
    fetchedAtIso: new Date(nowSec * 1000).toISOString(),
    vehicles: [
      {
        vehicleId: 'BUS_GLITCH_56D',
        sourceRouteId: '56D',
        canonicalRouteId: 'mtc:56D',
        sourceTripId: 'T56D',
        canonicalTripId: 'mtc:T56D',
        lat: 13.1120,
        lon: 80.3050, // 900m off-route for just 1 poll
        bearing: 0,
        speedMps: 0,
        currentStatus: 'IN_TRANSIT_TO',
        timestamp: nowSec,
        observedAtIso: new Date(nowSec * 1000).toISOString(),
        fixAgeSec: 5,
        feedAgeSec: 5,
        status: 'LIVE',
        matchEvidence: 'exact',
        capabilities: { ac: false, electric: false, lowFloor: false, service: 'Ordinary', depot: undefined },
      },
    ],
  });
  assert.equal(glitchRes.activeEvents.length, 0);

  const afterGlitch = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass()]),
    busDeviations: glitchRes.activeEvents,
    speedAnomalies: [],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(afterGlitch);
  assert.equal(afterGlitch.alternatives.length, 1);
  assert.equal(afterGlitch.alternatives[0].verificationCode, 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES');

  // 2) Sustained active GPS deviation on 56D without official alert -> LIKELY_DISRUPTION
  const dev56d: BusDeviationEventRecord = {
    id: 'dev-56d-live',
    routeId: 'mtc:56D',
    sourceRouteId: '56D',
    routeShortName: '56D',
    tripId: 'mtc:T56D',
    shapeId: 'SHP_THROAD',
    vehicleIds: ['J1546', 'K5353'],
    corroborationType: 'CORRIDOR_MULTI_VEHICLE',
    confidenceTier: 'INFERRED',
    confidenceLabel: 'Likely operational diversion (inferred from bus GPS)',
    offRouteMeters: 640,
    movedMeters: 160,
    terminalDistanceMeters: 2100,
    lat: 13.1120,
    lon: 80.2965,
    status: 'ACTIVE',
    evidenceSummary: '2 moving 56D buses diverted off T.H. Road',
    firstDetectedAt: new Date(nowSec * 1000).toISOString(),
    lastObservedAt: new Date(nowSec * 1000).toISOString(),
    resolvedAt: null,
  };

  const withDev = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass()]),
    busDeviations: [dev56d],
    speedAnomalies: [],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(withDev);
  assert.equal(withDev.alternatives.length, 0);
  assert.equal(withDev.affectedAlternatives.length, 1);
  assert.equal(withDev.affectedAlternatives[0].verificationCode, 'LIKELY_DISRUPTION');
  assert.equal(withDev.affectedAlternatives[0].verification.busDeviationEvidence.matchedDeviationsCount, 1);

  // 3) 0 official alerts + 0 bus deviations, but SEVERE road-speed slowdown on T.H. Road -> LIKELY_DISRUPTION
  const severeSpd: RoadSpeedAnomalyRecord = {
    id: 'spd-th-severe',
    segmentId: 'seg-th-1',
    fromStopName: 'T.H. Road Royapuram',
    toStopName: 'T.H. Road Tondiarpet',
    lengthM: 700,
    speedNowKmph: 4.5,
    speedTypicalKmph: 19.5,
    freeFlowKmph: 27.0,
    busesLastHour: 11,
    congestion: 0.91,
    congestionBasis: 'measured',
    severity: 'SEVERE',
    coords: [
      [13.1100, 80.2960],
      [13.1130, 80.2966],
    ],
    observedAtIso: new Date(nowSec * 1000).toISOString(),
  };

  const withSevereSpeed = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass()]),
    busDeviations: [],
    speedAnomalies: [severeSpd],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(withSevereSpeed);
  assert.equal(withSevereSpeed.alternatives.length, 0);
  assert.equal(withSevereSpeed.affectedAlternatives.length, 1);
  assert.equal(withSevereSpeed.affectedAlternatives[0].verificationCode, 'LIKELY_DISRUPTION');
  assert.equal(withSevereSpeed.affectedAlternatives[0].verification.roadSpeedEvidence.severeAnomaliesCount, 1);
});

test('Island Grounds → IOC: stale traffic API triggers STALE_SOURCE_UNAVAILABLE + SSE feed:status push, empty planner / all-disrupted fallbacks, and post-switch v2 invalidation on new disruption', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  seedCurrentPoll(nowSec, []);

  const { token, snapshot } = createMonitoredJourney({
    origin: islandGrounds,
    destination: iocTerminus,
    option: make44ctOriginal(),
    serviceDate,
    consentAccepted: true,
    nowSec,
  });

  // 1) Planner returns NO alternatives
  const noAlt = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: makePlannerFor(serviceDate, []),
    busDeviations: [],
    speedAnomalies: [],
  });
  assert.ok(noAlt);
  assert.equal(noAlt.alternatives.length, 0);
  assert.equal(noAlt.allCandidates.length, 0);
  assert.match(noAlt.keptOriginalReason || '', /No alternative itinerary/i);

  // 2) Traffic API becomes STALE during monitoring -> SSE receives feed:status AND alternatives return STALE_SOURCE_UNAVAILABLE
  const sseEvents: string[] = [];
  const unsub = subscribeJourneyStream(snapshot.journey.id, (evt) => {
    sseEvents.push(evt.type);
  });

  ingestTrafficAlertsPoll({
    provider: DEFAULT_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
    finishedAtMs: (nowSec + 60) * 1000,
    httpStatus: 503,
    fetchOk: false,
    error: 'Upstream 503',
  });
  reassessAllMonitoredJourneys({ isReplay: false, nowSec: nowSec + 60 });
  unsub();

  assert.ok(sseEvents.includes('feed:status'), 'Connected SSE stream must be notified when feed degrades to STALE');

  const staleRes = await generateAndVerifyAlternatives(token, {
    nowSec: nowSec + 60,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass()]),
    busDeviations: [],
    speedAnomalies: [],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(staleRes);
  assert.equal(staleRes.alternatives.length, 0);
  assert.equal(staleRes.uncertainAlternatives.length, 1);
  assert.equal(staleRes.uncertainAlternatives[0].verificationCode, 'STALE_SOURCE_UNAVAILABLE');

  // 3) Recover feed, switch passenger to 56D (v2), then inject NEW disruption on 56D -> v2 immediately invalidated!
  seedCurrentPoll(nowSec + 120, []);
  const switched = acceptMonitoredAlternative(token, make56dThRoadBypass(), { nowSec: nowSec + 120 });
  assert.ok(switched);
  assert.equal(switched.snapshot.journey.version, 2);
  assert.equal(switched.snapshot.activeAlertCount, 0);

  seedCurrentPoll(nowSec + 180, [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [80.2965, 13.1120] },
      properties: {
        id: 'TH_ROAD_NEW_BREAKDOWN',
        city: 'chennai',
        agency: 'Greater Chennai Traffic Police',
        type: 'road_closure',
        severity: 0.9,
        status: 'active',
        place: 'T.H. Road Tondiarpet Junction',
        text: 'Water main burst blocking T.H. Road buses',
        start: nowSec + 150,
        end: null,
        route_ids: ['56D'],
      },
    },
  ]);
  reassessAllMonitoredJourneys({ isReplay: false, nowSec: nowSec + 180 });

  const v2After = getMonitoredJourneySnapshotByToken(switched.token, nowSec + 180);
  assert.ok(v2After);
  assert.equal(v2After.highestConfidence, 'HIGH');
  assert.equal(v2After.activeAlertCount, 1);
  assert.ok(v2After.consolidatedBanner?.subtitle.includes('56D'));

  // 4) All returned alternatives have known disruptions -> 0 clear, affectedAlternatives populated honestly
  const allBad = await generateAndVerifyAlternatives(switched.token, {
    nowSec: nowSec + 180,
    plannerFn: makePlannerFor(serviceDate, [make56dThRoadBypass()]),
    busDeviations: [],
    speedAnomalies: [],
    rawSpeedSegments: [makeThRoadSpeedSegment()],
  });
  assert.ok(allBad);
  assert.equal(allBad.alternatives.length, 0);
  assert.equal(allBad.affectedAlternatives.length, 1);
  assert.equal(allBad.affectedAlternatives[0].verificationCode, 'KNOWN_DISRUPTION');
  assert.match(allBad.keptOriginalReason || '', /known\/likely disruptions/i);
});
