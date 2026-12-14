import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type {
  BusDeviationEventRecord,
  IncidentFeedFreshnessStatus,
  JourneyOption,
  LocationCandidate,
  OverpassStatus,
  RoadSpeedAnomalyRecord,
  RoadSpeedsSnapshotStatus,
} from '../shared/types.ts';
import { BusDeviationDetector } from '../server/busDeviations.ts';
import { buildCoverageMatrix } from '../server/coverage.ts';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll } from '../server/incidents.ts';
import { createMonitoredJourney, parseIstDateTimeToUnix } from '../server/monitoring.ts';
import { buildNormalizedSignals, verifyItineraryConditions } from '../server/multiSource.ts';
import { generateAndVerifyAlternatives, type PlannerFn } from '../server/rerouting.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';
import {
  classifySpeedAnomaly,
  parseAndIngestOverpassPayload,
  parseAndIngestSpeedsPayload,
  pollOverpassConstructionOnce,
  resetTrafficSpeedsStateForTests,
} from '../server/trafficSpeeds.ts';

let tempDir = '';
let prevDbPath: string | undefined;

function seedNorthChennaiGtfs() {
  const db = getDb();
  const nowIso = new Date().toISOString();

  db.prepare(`
    INSERT OR IGNORE INTO feed_versions (
      feed_id, source_url, sha256, feed_version, service_start, service_end,
      ingested_at, is_active, routes_count, stops_count, trips_count, stop_times_count
    ) VALUES
      ('mtc', 'https://maps.reclaim.city/gtfs/mtc.zip', 'sha-mtc-1', 'test-mtc', '20260101', '20271231', ?, 1, 2, 4, 2, 6),
      ('chennai-metro', 'https://maps.reclaim.city/gtfs/chennai-metro.zip', 'sha-cmrl-1', 'test-cmrl', '20260101', '20271231', ?, 1, 2, 10, 20, 200)
  `).run(nowIso, nowIso);

  db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `).run();

  db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES
      ('mtc:44CT', 'mtc', '44CT', 'mtc:MTC', '44CT', 'ISLAND GROUNDS TO IOC TONDIARPET', 3),
      ('mtc:56D', 'mtc', '56D', 'mtc:MTC', '56D', 'ISLAND GROUNDS TO IOC VIA TH ROAD', 3)
  `).run();

  db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES
      ('mtc:S_ISLAND', 'mtc', 'S_ISLAND', 'Island Grounds', 13.0747, 80.2863),
      ('mtc:S_RK', 'mtc', 'S_RK', 'R.K. Nagar Ennore High Rd', 13.1120, 80.2830),
      ('mtc:S_TH', 'mtc', 'S_TH', 'T.H. Road Tondiarpet', 13.1120, 80.2950),
      ('mtc:S_IOC', 'mtc', 'S_IOC', 'IOC Bus Terminus', 13.1355, 80.2923)
  `).run();

  db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES
      ('mtc:T44CT', 'mtc', 'T44CT', 'mtc:44CT', 'WK', 0, 'SHP_44CT', 'IOC'),
      ('mtc:T56D', 'mtc', 'T56D', 'mtc:56D', 'WK', 0, 'SHP_56D', 'IOC')
  `).run();

  const insSt = db.prepare(`
    INSERT OR IGNORE INTO stop_times (trip_id, feed_id, arrival_time, departure_time, arrival_seconds, departure_seconds, stop_id, stop_sequence)
    VALUES (?, 'mtc', ?, ?, ?, ?, ?, ?)
  `);
  insSt.run('mtc:T44CT', '10:00:00', '10:00:00', 36000, 36000, 'mtc:S_ISLAND', 0);
  insSt.run('mtc:T44CT', '10:15:00', '10:15:00', 36900, 36900, 'mtc:S_RK', 1);
  insSt.run('mtc:T44CT', '10:30:00', '10:30:00', 37800, 37800, 'mtc:S_IOC', 2);

  insSt.run('mtc:T56D', '10:05:00', '10:05:00', 36300, 36300, 'mtc:S_ISLAND', 0);
  insSt.run('mtc:T56D', '10:20:00', '10:20:00', 37200, 37200, 'mtc:S_TH', 1);
  insSt.run('mtc:T56D', '10:35:00', '10:35:00', 38100, 38100, 'mtc:S_IOC', 2);

  const insShp = db.prepare(`
    INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
    VALUES ('mtc', ?, ?, ?, ?)
  `);
  insShp.run('SHP_44CT', 0, 13.0747, 80.2863);
  insShp.run('SHP_44CT', 1, 13.1120, 80.2830);
  insShp.run('SHP_44CT', 2, 13.1355, 80.2923);

  insShp.run('SHP_56D', 0, 13.0747, 80.2863);
  insShp.run('SHP_56D', 1, 13.1120, 80.2950);
  insShp.run('SHP_56D', 2, 13.1355, 80.2923);
}

function make44ctOption(): JourneyOption {
  return {
    journeyId: 'opt-44ct',
    leaveTime: '10:00',
    arriveTime: '10:30',
    totalMin: 30,
    walkMin: 2,
    waitMin: 2,
    rideMin: 26,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-44ct',
        mode: 'BUS',
        routeShortName: '44CT',
        canonicalRouteId: 'mtc:44CT',
        boardStopId: 'S_ISLAND',
        boardStopName: 'Island Grounds',
        boardLat: 13.0747,
        boardLon: 80.2863,
        alightStopId: 'S_IOC',
        alightStopName: 'IOC Bus Terminus',
        alightLat: 13.1355,
        alightLon: 80.2923,
        boardAt: '10:00',
        arriveAt: '10:30',
        status: 'SCHEDULED',
        shapeCoords: [
          [13.0747, 80.2863],
          [13.1120, 80.2830],
          [13.1355, 80.2923],
        ],
      },
    ],
  };
}

function makeCurrentStatuses(nowIso: string): {
  feedStatus: IncidentFeedFreshnessStatus;
  speedsStatus: RoadSpeedsSnapshotStatus;
  overpassStatus: OverpassStatus;
} {
  return {
    feedStatus: {
      city: 'chennai',
      endpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
      feedStatus: 'CURRENT',
      statusLabel: 'Current',
      providerOk: true,
      sourceUpdatedTs: Math.floor(Date.now() / 1000) - 30,
      sourceUpdatedIso: nowIso,
      providerFetchedTs: Math.floor(Date.now() / 1000) - 5,
      providerFetchedIso: nowIso,
      lastSuccessfulPollIso: nowIso,
      lastQualifyingPollIso: nowIso,
      lastPollAttemptIso: nowIso,
      lastPollHttpStatus: 200,
      lastPollError: null,
      cacheMaxAgeSec: 30,
      pollIntervalSec: 60,
      sourceSilenceNotice: null,
      activeIncidentsCount: 0,
      notReturnedCount: 0,
      attribution: 'Test attribution',
    },
    speedsStatus: {
      status: 'CURRENT',
      statusLabel: 'Current',
      source: 'Reclaim Speeds',
      endpoint: 'https://api.reclaim.city/traffic/v1/chennai/speeds',
      lastSuccessIso: nowIso,
      lastAttemptIso: nowIso,
      lastError: null,
      totalSegments: 476,
      qualifyingSegments: 366,
      anomaliesCount: 0,
      severeCount: 0,
      cityMedianKmphNow: 18.5,
      attribution: 'Test attribution',
    },
    overpassStatus: {
      status: 'CURRENT',
      endpoint: 'https://overpass-api.de/api/interpreter',
      lastSuccessIso: nowIso,
      lastAttemptIso: nowIso,
      lastError: null,
      waysCount: 0,
      cacheTtlSec: 900,
      attribution: '© OpenStreetMap contributors',
    },
  };
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-multisource-'));
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'test.db');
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
    DELETE FROM incident_events;
    DELETE FROM incidents;
    DELETE FROM provider_polls;
    DELETE FROM impact_assessments;
    DELETE FROM monitored_journeys;
  `);
  resetTrafficSpeedsStateForTests();
  seedNorthChennaiGtfs();
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) delete process.env.ZTRANSIT_DB_PATH;
  else process.env.ZTRANSIT_DB_PATH = prevDbPath;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('BusDeviationDetector ignores stationary buses, near-terminal buses, and single-poll GPS jitter, but detects sustained moving off-route diversions as INFERRED', () => {
  const detector = new BusDeviationDetector();
  const baseTs = 1797134000;

  const makeVehicle = (vehicleId: string, lat: number, lon: number, timestamp: number) => ({
    vehicleId,
    sourceRouteId: '44CT',
    canonicalRouteId: 'mtc:44CT',
    sourceTripId: 'T44CT',
    canonicalTripId: 'mtc:T44CT',
    lat,
    lon,
    bearing: 10,
    speedMps: 0, // Real MTC feed always sends speed=0!
    currentStatus: 'IN_TRANSIT_TO',
    timestamp,
    observedAtIso: new Date(timestamp * 1000).toISOString(),
    fixAgeSec: 10,
    feedAgeSec: 10,
    status: 'LIVE' as const,
    matchEvidence: 'exact',
    capabilities: { ac: false, electric: true, lowFloor: true, serviceTier: 'Deluxe', depot: undefined },
  });

  // Poll 1:
  // - BUS_STAT: off-route (~1.2km east on T.H. Road) but stationary
  // - BUS_TERM: near Island Grounds terminal (within 100m)
  // - BUS_DIV: off-route (~1.2km east on T.H. Road) and will keep moving across polls
  let res = detector.evaluateSnapshot({
    feedStatus: 'LIVE',
    fetchedAtIso: new Date(baseTs * 1000).toISOString(),
    vehicles: [
      makeVehicle('BUS_STAT', 13.1120, 80.2950, baseTs),
      makeVehicle('BUS_TERM', 13.0750, 80.2865, baseTs),
      makeVehicle('BUS_DIV', 13.1100, 80.2950, baseTs),
    ],
  });
  // Single poll alone must NEVER trigger an event
  assert.equal(res.activeEvents.length, 0);

  // Poll 2 (+20s): BUS_DIV moves 110m north along T.H. Road (1st moving off-route fix); BUS_STAT stays still
  res = detector.evaluateSnapshot({
    feedStatus: 'LIVE',
    fetchedAtIso: new Date((baseTs + 20) * 1000).toISOString(),
    vehicles: [
      makeVehicle('BUS_STAT', 13.1120, 80.2950, baseTs + 20),
      makeVehicle('BUS_TERM', 13.0755, 80.2867, baseTs + 20),
      makeVehicle('BUS_DIV', 13.1110, 80.2950, baseTs + 20),
    ],
  });
  assert.equal(res.activeEvents.length, 0, 'Need >=2 consecutive moving off-route observations');

  // Poll 3 (+40s): BUS_DIV moves another 110m north along T.H. Road (2nd consecutive moving off-route fix)
  res = detector.evaluateSnapshot({
    feedStatus: 'LIVE',
    fetchedAtIso: new Date((baseTs + 40) * 1000).toISOString(),
    vehicles: [
      makeVehicle('BUS_STAT', 13.1120, 80.2950, baseTs + 40),
      makeVehicle('BUS_TERM', 13.0758, 80.2868, baseTs + 40),
      makeVehicle('BUS_DIV', 13.1120, 80.2950, baseTs + 40),
    ],
  });
  assert.equal(res.activeEvents.length, 1);
  assert.equal(res.activeEvents[0].routeShortName, '44CT');
  assert.equal(res.activeEvents[0].confidenceTier, 'INFERRED');
  assert.equal(res.activeEvents[0].corroborationType, 'CONSECUTIVE_VEHICLE');
  assert.deepEqual(res.activeEvents[0].vehicleIds, ['BUS_DIV']);
  assert.ok(res.activeEvents[0].offRouteMeters > 1000);

  // Poll 4 (+60s): BUS_DIV returns onto scheduled Ennore High Rd shape -> resolves deviation
  res = detector.evaluateSnapshot({
    feedStatus: 'LIVE',
    fetchedAtIso: new Date((baseTs + 60) * 1000).toISOString(),
    vehicles: [makeVehicle('BUS_DIV', 13.1130, 80.2831, baseTs + 60)],
  });
  assert.equal(res.activeEvents.length, 0);
});

test('Road speeds parser filters low-sample segments (<3 buses/hr), flags SEVERE slowdowns, and Overpass handles malformed payloads honestly', async () => {
  const lowSample = classifySpeedAnomaly(
    {
      id: 'seg-low',
      fromStopName: 'A',
      toStopName: 'B',
      lengthM: 400,
      speedNowKmph: 4,
      speedTypicalKmph: 20,
      freeFlowKmph: 28,
      busesLastHour: 2,
      congestion: 0.9,
      congestionBasis: 'measured',
      coords: [
        [13.11, 80.283],
        [13.115, 80.284],
      ],
    },
    new Date().toISOString()
  );
  assert.equal(lowSample, null, 'Segments with <3 buses/hr must not emit anomalies');

  const parsed = parseAndIngestSpeedsPayload({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          id: 'seg-rk-nagar',
          from_stop_name: 'R.K. Nagar',
          to_stop_name: 'Vaidyanathan Flyover',
          length_m: 620,
          speed_kmph_now: 5.2,
          speed_kmph_typical: 18.4,
          free_flow_kmph: 26.0,
          buses_last_hour: 11,
          congestion: 0.88,
          congestion_basis: 'measured',
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [80.2830, 13.1120],
            [80.2845, 13.1160],
          ],
        },
      },
    ],
  });
  assert.equal(parsed.totalSegments, 1);
  assert.equal(parsed.anomalies.length, 1);
  assert.equal(parsed.anomalies[0].severity, 'SEVERE');

  // Overpass valid + malformed handling
  const ways = parseAndIngestOverpassPayload({
    elements: [
      {
        type: 'way',
        id: 991234,
        tags: { highway: 'construction', construction: 'primary', name: 'Ennore High Rd LC2A Bridge' },
        geometry: [
          { lat: 13.1115, lon: 80.2828 },
          { lat: 13.1125, lon: 80.2832 },
        ],
      },
    ],
  });
  assert.equal(ways.length, 1);
  assert.equal(ways[0].name, 'Ennore High Rd LC2A Bridge');

  const failedOverpass = await pollOverpassConstructionOnce({
    force: true,
    fetcher: async () => ({
      ok: false,
      status: 504,
      latencyMs: 8000,
      data: null,
      headers: {},
      cacheControl: null,
      error: 'HTTP 504 Gateway Timeout',
      inspectorId: 'test',
    }),
  });
  assert.equal(failedOverpass.ok, false);
  assert.equal(failedOverpass.status.status, 'STALE');
});

test('Multi-source verification enforces strict outage gating, corroborates official + live telemetry into CONFIRMED, handles long-running construction, and detects INFERRED diversions without official alerts', () => {
  const serviceDate = '2026-12-12';
  const depTs = parseIstDateTimeToUnix(serviceDate, '10:00');
  const nowSec = depTs - 600;
  const nowIso = new Date(nowSec * 1000).toISOString();
  const opt = make44ctOption();
  const { feedStatus, speedsStatus, overpassStatus } = makeCurrentStatuses(nowIso);

  // 1. Outage gating: if incident feed is UNAVAILABLE, NEVER return "No disruption found"
  const gated = verifyItineraryConditions({
    option: opt,
    serviceDate,
    plannedDepartureTs: depTs,
    nowSec,
    feedStatus: { ...feedStatus, feedStatus: 'UNAVAILABLE', statusLabel: 'Down' },
    speedsStatus,
    rtStatus: 'LIVE',
    overpassStatus,
    incidents: [],
    speedAnomalies: [],
    busDeviations: [],
    overpassWays: [],
  });
  assert.equal(gated.verdict, 'Insufficient data to verify route conditions');
  assert.equal(gated.confidenceTier, 'UNKNOWN');

  // 2. Unreported bus operational diversion (0 official alerts, 1 active GPS deviation)
  const dev: BusDeviationEventRecord = {
    id: 'dev_44ct_1',
    routeId: 'mtc:44CT',
    sourceRouteId: '44CT',
    routeShortName: '44CT',
    tripId: 'mtc:T44CT',
    shapeId: 'SHP_44CT',
    vehicleIds: ['K5353', 'J1546'],
    corroborationType: 'CORRIDOR_MULTI_VEHICLE',
    confidenceTier: 'INFERRED',
    confidenceLabel: 'Likely operational diversion (inferred from bus GPS)',
    offRouteMeters: 1180,
    movedMeters: 180,
    terminalDistanceMeters: 2100,
    lat: 13.1120,
    lon: 80.2950,
    status: 'ACTIVE',
    evidenceSummary: '2 moving 44CT buses diverted via T.H. Road',
    firstDetectedAt: nowIso,
    lastObservedAt: nowIso,
    resolvedAt: null,
  };
  const inferred = verifyItineraryConditions({
    option: opt,
    serviceDate,
    plannedDepartureTs: depTs,
    nowSec,
    feedStatus,
    speedsStatus,
    rtStatus: 'LIVE',
    overpassStatus,
    incidents: [],
    speedAnomalies: [],
    busDeviations: [dev],
    overpassWays: [],
  });
  assert.equal(inferred.verdict, 'Likely operational diversion');
  assert.equal(inferred.confidenceTier, 'INFERRED');
  assert.equal(inferred.busDeviationCount, 1);

  // 3. Long-running multi-month construction incident (float severity 0.8) + speed anomaly -> CONFIRMED
  ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic_live',
    city: 'chennai',
    endpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
    httpStatus: 200,
    fetchOk: true,
    finishedAtMs: nowSec * 1000,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec - 60, fetched: nowSec },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.2830, 13.1120] },
          properties: {
            id: 'gctp_lc2a_bridge',
            city: 'chennai',
            agency: 'Greater Chennai Traffic Police',
            type: 'works',
            severity: 0.8,
            status: 'active',
            place: 'LC2A Ennore High Road Bridge Construction',
            text: 'Long-term 18-month rail overbridge construction diversion for MTC buses.',
            start: nowSec - 30 * 86400,
            end: nowSec + 300 * 86400,
            source_url: 'https://x.com/ChennaiTraffic/status/1',
            route_ids: ['44CT'],
            stop_ids: [],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();

  const speedAnomaly: RoadSpeedAnomalyRecord = {
    id: 'spd_rk',
    segmentId: 'seg-rk',
    fromStopName: 'R.K. Nagar',
    toStopName: 'Vaidyanathan Flyover',
    lengthM: 500,
    speedNowKmph: 5.5,
    speedTypicalKmph: 18.0,
    freeFlowKmph: 25.0,
    busesLastHour: 12,
    congestion: 0.88,
    congestionBasis: 'measured',
    severity: 'SEVERE',
    coords: [
      [13.1118, 80.2829],
      [13.1126, 80.2832],
    ],
    observedAtIso: nowIso,
  };

  const signals = buildNormalizedSignals({ speedAnomalies: [speedAnomaly] });
  const incSignal = signals.find((s) => s.kind === 'official_incident');
  assert.ok(incSignal);
  assert.equal(incSignal.severity, 'HIGH', 'Float severity 0.8 must map to HIGH');
  assert.equal(incSignal.isLongTermConstruction, true);
  assert.equal(incSignal.confidenceTier, 'CONFIRMED');
  assert.equal(incSignal.sourceUrl, 'https://x.com/ChennaiTraffic/status/1');

  const confirmed = verifyItineraryConditions({
    option: opt,
    serviceDate,
    plannedDepartureTs: depTs,
    nowSec,
    feedStatus,
    speedsStatus,
    rtStatus: 'LIVE',
    overpassStatus,
    speedAnomalies: [speedAnomaly],
    busDeviations: [],
    overpassWays: [],
  });
  assert.equal(confirmed.verdict, 'Confirmed disruption');
  assert.equal(confirmed.confidenceTier, 'CONFIRMED');
  assert.equal(confirmed.officialIncidentCount, 1);
  assert.equal(confirmed.speedAnomalyCount, 1);
});

test('Rerouting rejects candidates overlapping active INFERRED bus deviations and coverage matrix reports CMRL static GTFS + credentials', async () => {
  const serviceDate = '2026-12-12';
  const depTs = parseIstDateTimeToUnix(serviceDate, '10:00');
  const nowSec = depTs - 600;
  const nowIso = new Date(nowSec * 1000).toISOString();

  // Keep incident feed current with 0 incidents so rejection is proven purely by bus GPS deviation
  ingestTrafficAlertsPoll({
    provider: 'reclaim_traffic_live',
    city: 'chennai',
    endpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
    httpStatus: 200,
    fetchOk: true,
    finishedAtMs: nowSec * 1000,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec - 60, fetched: nowSec },
      features: [],
    },
  });

  const origin: LocationCandidate = {
    id: 'mtc:S_ISLAND',
    feedId: 'mtc',
    sourceStopId: 'S_ISLAND',
    name: 'Island Grounds',
    lat: 13.0747,
    lon: 80.2863,
    kind: 'gtfs_stop',
    source: 'GTFS',
    confidence: 'exact',
  };
  const destination: LocationCandidate = {
    id: 'mtc:S_IOC',
    feedId: 'mtc',
    sourceStopId: 'S_IOC',
    name: 'IOC Bus Terminus',
    lat: 13.1355,
    lon: 80.2923,
    kind: 'gtfs_stop',
    source: 'GTFS',
    confidence: 'exact',
  };

  const { token } = createMonitoredJourney({
    origin,
    destination,
    option: make44ctOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: false,
    nowSec,
  });

  const bypass56d: JourneyOption = {
    journeyId: 'alt-56d',
    leaveTime: '10:05',
    arriveTime: '10:35',
    totalMin: 30,
    walkMin: 2,
    waitMin: 2,
    rideMin: 26,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-56d',
        mode: 'BUS',
        routeShortName: '56D',
        canonicalRouteId: 'mtc:56D',
        boardStopId: 'S_ISLAND',
        boardStopName: 'Island Grounds',
        boardLat: 13.0747,
        boardLon: 80.2863,
        alightStopId: 'S_IOC',
        alightStopName: 'IOC Bus Terminus',
        alightLat: 13.1355,
        alightLon: 80.2923,
        boardAt: '10:05',
        arriveAt: '10:35',
        status: 'SCHEDULED',
        shapeCoords: [
          [13.0747, 80.2863],
          [13.1120, 80.2950],
          [13.1355, 80.2923],
        ],
      },
    ],
  };

  const plannerFn: PlannerFn = async () => ({
    planId: 'plan-north-chennai',
    origin,
    destination,
    serviceDate,
    requestedTime: '10:00',
    timezone: 'Asia/Kolkata',
    status: 'SCHEDULED',
    source: 'test-planner',
    options: [make44ctOption(), bypass56d],
  });

  const devOn44ct: BusDeviationEventRecord = {
    id: 'dev_44ct',
    routeId: 'mtc:44CT',
    sourceRouteId: '44CT',
    routeShortName: '44CT',
    tripId: 'mtc:T44CT',
    shapeId: 'SHP_44CT',
    vehicleIds: ['K5353'],
    corroborationType: 'CONSECUTIVE_VEHICLE',
    confidenceTier: 'INFERRED',
    confidenceLabel: 'Likely operational diversion (inferred from bus GPS)',
    offRouteMeters: 520,
    movedMeters: 120,
    terminalDistanceMeters: 1800,
    lat: 13.1120,
    lon: 80.2830,
    status: 'ACTIVE',
    evidenceSummary: '44CT off scheduled shape near R.K. Nagar',
    firstDetectedAt: nowIso,
    lastObservedAt: nowIso,
    resolvedAt: null,
  };

  const rerouteRes = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn,
    busDeviations: [devOn44ct],
    speedAnomalies: [],
  });

  assert.ok(rerouteRes);
  assert.equal(rerouteRes.rejectedReasons.some((r) => r.routeSummary.includes('44CT')), true);
  assert.equal(rerouteRes.alternatives.length, 1);
  assert.equal(rerouteRes.alternatives[0].option.legs[0].routeShortName, '56D');

  const cov = await buildCoverageMatrix();
  assert.equal(cov.networkSummary.mtcRoutesCount, 2);
  assert.equal(cov.networkSummary.cmrlRoutesCount, 2);
  const cmrlCorridor = cov.corridors.find((c) => c.corridorName.includes('CMRL'));
  assert.equal(cmrlCorridor?.staticRoutesPresent, true);
  assert.ok(cov.missingCredentials.some((c) => c.envVar === 'TOMTOM_API_KEY'));
  assert.ok(cov.missingCredentials.some((c) => c.envVar === 'HERE_API_KEY'));
  assert.ok(cov.missingCredentials.some((c) => c.envVar === 'GOOGLE_MAPS_API_KEY'));
});
