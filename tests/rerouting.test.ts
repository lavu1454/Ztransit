import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { JourneyOption, JourneyPlanResponse, LocationCandidate } from '../shared/types.ts';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll, REPLAY_TRAFFIC_PROVIDER } from '../server/incidents.ts';
import {
  createMonitoredJourney,
  getMonitoredJourneySnapshotByToken,
  parseIstDateTimeToUnix,
  reassessAllMonitoredJourneys,
  updateMonitoredJourneyControl,
} from '../server/monitoring.ts';
import {
  acceptMonitoredAlternative,
  generateAndVerifyAlternatives,
  type PlannerFn,
} from '../server/rerouting.ts';
import { syncRouteMappingFromStoredIncidents } from '../server/routeMapping.ts';

let tempDir = '';
let prevDbPath: string | undefined;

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
  lat: 13.010,
  lon: 80.220,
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
  insRoute.run('mtc:21G', '21G', '21G', 'BROADWAY TO TAMBARAM VIA CHEPAUK');
  insRoute.run('mtc:27C', '27C', '27C', 'BROADWAY TO GUINDY VIA CHEPAUK');
  insRoute.run('mtc:16A', '16A', '16A', 'BROADWAY TO GUINDY INLAND BYPASS');
  insRoute.run('mtc:47D', '47D', '47D', 'INLAND FEEDER TO GUINDY');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Broadway Terminal', 13.088, 80.283);
  insStop.run('mtc:STOP_A2', 'STOP_A2', 'Parrys Corner Stand', 13.090, 80.285); // ~300m from STOP_A
  insStop.run('mtc:STOP_CHEP', 'STOP_CHEP', 'Chepauk Stadium', 13.063, 80.280);
  insStop.run('mtc:STOP_INL', 'STOP_INL', 'Egmore Station', 13.073, 80.261); // ~2.2km inland west of Chepauk
  insStop.run('mtc:STOP_D', 'STOP_D', 'Guindy Industrial Estate', 13.010, 80.220);

  // Route 21G & 27C pass Chepauk (13.063, 80.280)
  db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES ('mtc:T21G', 'mtc', 'T21G', 'mtc:21G', 'WK', 0, 'SHP_CHEP', 'GUINDY')
  `).run();
  db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES ('mtc:T27C', 'mtc', 'T27C', 'mtc:27C', 'WK', 0, 'SHP_CHEP', 'GUINDY')
  `).run();
  // Route 16A passes Egmore inland (13.073, 80.261) — nowhere near Chepauk
  db.prepare(`
    INSERT OR IGNORE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign)
    VALUES ('mtc:T16A', 'mtc', 'T16A', 'mtc:16A', 'WK', 0, 'SHP_INL', 'GUINDY')
  `).run();

  const insSt = db.prepare(`
    INSERT OR IGNORE INTO stop_times (trip_id, feed_id, arrival_time, departure_time, arrival_seconds, departure_seconds, stop_id, stop_sequence)
    VALUES (?, 'mtc', ?, ?, ?, ?, ?, ?)
  `);
  for (const tid of ['mtc:T21G', 'mtc:T27C']) {
    insSt.run(tid, '10:00:00', '10:00:00', 36000, 36000, 'mtc:STOP_A', 0);
    insSt.run(tid, '10:20:00', '10:20:00', 37200, 37200, 'mtc:STOP_CHEP', 1);
    insSt.run(tid, '10:50:00', '10:50:00', 39000, 39000, 'mtc:STOP_D', 2);
  }
  insSt.run('mtc:T16A', '10:05:00', '10:05:00', 36300, 36300, 'mtc:STOP_A', 0);
  insSt.run('mtc:T16A', '10:25:00', '10:25:00', 37500, 37500, 'mtc:STOP_INL', 1);
  insSt.run('mtc:T16A', '11:00:00', '11:00:00', 39600, 39600, 'mtc:STOP_D', 2);

  const insShp = db.prepare(`
    INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
    VALUES ('mtc', ?, ?, ?, ?)
  `);
  insShp.run('SHP_CHEP', 0, 13.088, 80.283);
  insShp.run('SHP_CHEP', 1, 13.063, 80.280);
  insShp.run('SHP_CHEP', 2, 13.010, 80.220);

  insShp.run('SHP_INL', 0, 13.088, 80.283);
  insShp.run('SHP_INL', 1, 13.073, 80.261);
  insShp.run('SHP_INL', 2, 13.010, 80.220);
}

function makeOriginalOption(): JourneyOption {
  return {
    journeyId: 'orig-21g',
    leaveTime: '10:00',
    arriveTime: '10:50',
    totalMin: 50,
    walkMin: 4,
    waitMin: 4,
    rideMin: 42,
    changes: 0,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'orig-leg-21g',
        mode: 'BUS',
        routeShortName: '21G',
        canonicalRouteId: 'mtc:21G',
        headsign: 'GUINDY',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardCanonicalStopId: 'mtc:STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:00',
        alightStopName: 'Guindy Industrial Estate',
        alightStopId: 'STOP_D',
        alightCanonicalStopId: 'mtc:STOP_D',
        alightLat: 13.010,
        alightLon: 80.220,
        arriveAt: '10:50',
        stopsCount: 3,
        status: 'SCHEDULED',
      },
    ],
  };
}

function seedChepaukReplayIncident(serviceDate: string, nowSec: number) {
  const incStart = parseIstDateTimeToUnix(serviceDate, '08:00');
  const incEnd = parseIstDateTimeToUnix(serviceDate, '14:00');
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
            id: 'CHEP_REPLAY_21G',
            city: 'chennai',
            type: 'diversion',
            place: 'Victoria Hostel Road (Chepauk)',
            text: 'Diversion near Chepauk',
            start: incStart,
            end: incEnd,
            route_ids: ['21G'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase4-'));
  closeDb();
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'rerouting-test.db');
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

test('Rejects affected route AND different-route candidate on affected stretch, ranks clean bypass, and prevents backward replan', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  seedChepaukReplayIncident(serviceDate, nowSec);

  const { token, snapshot } = createMonitoredJourney({
    origin,
    destination,
    option: makeOriginalOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: true,
    nowSec,
  });
  assert.equal(snapshot.highestConfidence, 'HIGH');

  let callsCount = 0;
  const mockPlanner: PlannerFn = async ({ from, time }) => {
    callsCount++;
    const isLater = time === '10:30';
    return {
      planId: `p-${callsCount}`,
      origin: from,
      destination,
      serviceDate,
      requestedTime: time || '10:00',
      timezone: 'Asia/Kolkata',
      source: 'test-planner',
      status: 'SCHEDULED',
      options: [
        // Candidate 1: Original affected route 21G -> MUST BE REJECTED
        {
          journeyId: `cand-21g-${callsCount}`,
          leaveTime: isLater ? '10:30' : '10:00',
          arriveTime: isLater ? '11:20' : '10:50',
          totalMin: 50,
          walkMin: 4,
          waitMin: 4,
          rideMin: 42,
          changes: 0,
          status: 'SCHEDULED',
          legs: [
            {
              legId: 'l1',
              mode: 'BUS',
              routeShortName: '21G',
              canonicalRouteId: 'mtc:21G',
              boardStopName: from.name,
              boardStopId: 'STOP_A',
              boardLat: 13.088,
              boardLon: 80.283,
              boardAt: isLater ? '10:30' : '10:00',
              alightStopName: 'Guindy Industrial Estate',
              alightStopId: 'STOP_D',
              alightLat: 13.010,
              alightLon: 80.220,
              arriveAt: isLater ? '11:20' : '10:50',
              status: 'SCHEDULED',
            },
          ],
        },
        // Candidate 2: Different route 27C, NOT in incident route_ids, BUT traverses Chepauk & same stop pair -> MUST BE REJECTED
        {
          journeyId: `cand-27c-${callsCount}`,
          leaveTime: isLater ? '10:22' : '10:02',
          arriveTime: isLater ? '11:12' : '10:52',
          totalMin: 50,
          walkMin: 4,
          waitMin: 4,
          rideMin: 42,
          changes: 0,
          status: 'SCHEDULED',
          legs: [
            {
              legId: 'l2',
              mode: 'BUS',
              routeShortName: '27C',
              canonicalRouteId: 'mtc:27C',
              boardStopName: from.name,
              boardStopId: 'STOP_A',
              boardLat: 13.088,
              boardLon: 80.283,
              boardAt: isLater ? '10:22' : '10:02',
              alightStopName: 'Guindy Industrial Estate',
              alightStopId: 'STOP_D',
              alightLat: 13.010,
              alightLon: 80.220,
              arriveAt: isLater ? '11:12' : '10:52',
              status: 'SCHEDULED',
            },
          ],
        },
        // Candidate 3: Clean inland bypass 16A via Egmore -> SHOULD PASS
        {
          journeyId: `cand-16a-${callsCount}`,
          leaveTime: isLater ? '10:35' : '10:05',
          arriveTime: isLater ? '11:20' : '11:00',
          totalMin: 55,
          walkMin: 5,
          waitMin: 5,
          rideMin: 45,
          changes: 0,
          status: 'SCHEDULED',
          legs: [
            {
              legId: 'l3',
              mode: 'BUS',
              routeShortName: '16A',
              canonicalRouteId: 'mtc:16A',
              boardStopName: from.name,
              boardStopId: 'STOP_A',
              boardLat: 13.088,
              boardLon: 80.283,
              boardAt: isLater ? '10:35' : '10:05',
              alightStopName: 'Guindy Industrial Estate',
              alightStopId: 'STOP_D',
              alightLat: 13.010,
              alightLon: 80.220,
              arriveAt: isLater ? '11:20' : '11:00',
              status: 'SCHEDULED',
            },
          ],
        },
      ],
    };
  };

  const res = await generateAndVerifyAlternatives(token, { nowSec, plannerFn: mockPlanner });
  assert.ok(res);
  assert.ok(res.plannerCallsUsed <= 4);
  assert.ok(res.rejectedCount >= 2);
  assert.ok(res.rejectedReasons.some((r) => r.routeSummary.includes('21G')));
  assert.ok(res.rejectedReasons.some((r) => r.routeSummary.includes('27C')));

  assert.ok(res.alternatives.length >= 1);
  // First ranked alternative should be immediate 16A (arrives 11:00 = +10 min vs 10:50), NOT later departure (11:20 = +30 min)
  const best = res.alternatives[0];
  assert.equal(best.option.legs[0].routeShortName, '16A');
  assert.equal(best.deltaMinutesVsOriginal, 10);
  assert.equal(best.isLaterDeparture, false);
  assert.equal(best.verificationStatus, 'NO_REPORTED_INCIDENT_FOUND');
  assert.ok(!best.verificationLabel.toLowerCase().includes('safe'));

  const laterAlt = res.alternatives.find((a) => a.isLaterDeparture);
  assert.ok(laterAlt);
  assert.equal(laterAlt.deltaMinutesVsOriginal, 30);

  // Accept alternative -> creates version 2 with parentId and marks v1 COMPLETED
  const accepted = acceptMonitoredAlternative(token, best.option, { nowSec });
  assert.ok(accepted);
  assert.notEqual(accepted.token, token);
  assert.equal(accepted.previousJourneyId, snapshot.journey.id);
  assert.equal(accepted.snapshot.journey.version, 2);
  assert.equal(accepted.snapshot.journey.parentId, snapshot.journey.id);
  assert.equal(accepted.snapshot.journey.state, 'ACTIVE');
  assert.equal(accepted.snapshot.activeAlertCount, 0);

  const prevAfter = getMonitoredJourneySnapshotByToken(token, nowSec);
  assert.equal(prevAfter?.journey.state, 'COMPLETED');

  // If a new incident affects Egmore (route 16A), accepted alternative v2 MUST be reassessed!
  ingestTrafficAlertsPoll({
    provider: REPLAY_TRAFFIC_PROVIDER,
    city: 'chennai',
    endpoint: '/api/dev/replay',
    finishedAtMs: (nowSec + 60) * 1000,
    httpStatus: 200,
    fetchOk: true,
    isReplay: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: nowSec + 60, fetched: nowSec + 60 },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.261, 13.073] }, // Egmore on SHP_INL
          properties: {
            id: 'EGMORE_NEW_16A',
            city: 'chennai',
            type: 'waterlogging',
            place: 'Egmore Station Road',
            text: 'Waterlogging reported at Egmore',
            start: nowSec - 600,
            end: null,
            route_ids: ['16A'],
          },
        },
      ],
    },
  });
  syncRouteMappingFromStoredIncidents();
  reassessAllMonitoredJourneys({ isReplay: true, nowSec: nowSec + 60 });

  const v2Reassessed = getMonitoredJourneySnapshotByToken(accepted.token, nowSec + 60);
  assert.ok(v2Reassessed);
  assert.equal(v2Reassessed.highestConfidence, 'HIGH');
  assert.equal(v2Reassessed.activeAlertCount, 1);

  // Boarded 2-leg journey prevents backward replan: anchor advances to transfer stop, never behind
  const twoLegOpt: JourneyOption = {
    journeyId: 'two-leg',
    leaveTime: '10:00',
    arriveTime: '11:00',
    totalMin: 60,
    walkMin: 2,
    waitMin: 5,
    rideMin: 53,
    changes: 1,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'l-a',
        mode: 'BUS',
        routeShortName: '21G',
        boardStopName: 'Broadway Terminal',
        boardStopId: 'STOP_A',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:00',
        alightStopName: 'Egmore Station',
        alightStopId: 'STOP_INL',
        alightLat: 13.073,
        alightLon: 80.261,
        arriveAt: '10:25',
        status: 'SCHEDULED',
      },
      {
        legId: 'l-b',
        mode: 'BUS',
        routeShortName: '47D',
        boardStopName: 'Egmore Station',
        boardStopId: 'STOP_INL',
        boardLat: 13.073,
        boardLon: 80.261,
        boardAt: '10:30',
        alightStopName: 'Guindy Industrial Estate',
        alightStopId: 'STOP_D',
        alightLat: 13.010,
        alightLon: 80.220,
        arriveAt: '11:00',
        status: 'SCHEDULED',
      },
    ],
  };

  const twoLegMon = createMonitoredJourney({
    origin,
    destination,
    option: twoLegOpt,
    serviceDate,
    consentAccepted: true,
    isReplay: true,
    nowSec,
  });
  updateMonitoredJourneyControl(twoLegMon.token, 'boarded', { legIndex: 0, nowSec: nowSec + 1200 });
  const twoLegAlts = await generateAndVerifyAlternatives(twoLegMon.token, {
    nowSec: nowSec + 1200,
    plannerFn: mockPlanner,
  });
  assert.ok(twoLegAlts);
  assert.equal(twoLegAlts.replanOrigin.name, 'Egmore Station');
});

test('When planner returns only affected routes, keeps original and explains what was checked', async () => {
  const serviceDate = '2026-12-12';
  const nowSec = parseIstDateTimeToUnix(serviceDate, '09:50');
  seedChepaukReplayIncident(serviceDate, nowSec);

  const { token } = createMonitoredJourney({
    origin,
    destination,
    option: makeOriginalOption(),
    serviceDate,
    consentAccepted: true,
    isReplay: true,
    nowSec,
  });

  const onlyAffectedPlanner: PlannerFn = async ({ from, time }) => ({
    planId: 'only-bad',
    origin: from,
    destination,
    serviceDate,
    requestedTime: time || '10:00',
    timezone: 'Asia/Kolkata',
    source: 'test-planner',
    status: 'SCHEDULED',
    options: [
      {
        journeyId: 'bad-21g',
        leaveTime: '10:00',
        arriveTime: '10:50',
        totalMin: 50,
        walkMin: 4,
        waitMin: 4,
        rideMin: 42,
        changes: 0,
        status: 'SCHEDULED',
        legs: [
          {
            legId: 'bad-l1',
            mode: 'BUS',
            routeShortName: '21G',
            canonicalRouteId: 'mtc:21G',
            boardStopName: 'Broadway Terminal',
            boardStopId: 'STOP_A',
            boardLat: 13.088,
            boardLon: 80.283,
            boardAt: '10:00',
            alightStopName: 'Guindy Industrial Estate',
            alightStopId: 'STOP_D',
            alightLat: 13.010,
            alightLon: 80.220,
            arriveAt: '10:50',
            status: 'SCHEDULED',
          },
        ],
      },
    ],
  });

  const res = await generateAndVerifyAlternatives(token, {
    nowSec,
    plannerFn: onlyAffectedPlanner,
  });
  assert.ok(res);
  assert.equal(res.alternatives.length, 0);
  assert.ok(res.rejectedCount >= 1);
  assert.ok(res.keptOriginalReason?.includes('Keeping your original journey'));
});
