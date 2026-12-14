import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { closeDb, getDb } from '../server/db.ts';
import { fetchUpstream, getInspectorLogs } from '../server/inspector.ts';
import { createMonitoredJourney, parseIstDateTimeToUnix } from '../server/monitoring.ts';
import { verifyItineraryConditions } from '../server/multiSource.ts';
import {
  fetchHereTrafficSignalsIfConfigured,
  fetchTomTomTrafficSignalsIfConfigured,
  normalizeHereIncidentsPayload,
  normalizeTomTomIncidentsPayload,
  probeGoogleRoutesTrafficComparison,
  resetOptionalProvidersForTests,
} from '../server/optionalProviders.ts';
import { generateAndVerifyAlternatives } from '../server/rerouting.ts';
import type { JourneyOption, LocationCandidate, NormalizedDisruptionSignal } from '../shared/types.ts';

let tempDir = '';
let prevDbPath: string | undefined;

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
  id: 'mtc:STOP_D',
  feedId: 'mtc',
  sourceStopId: 'STOP_D',
  name: 'Destination Depot',
  lat: 13.01,
  lon: 80.22,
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
  insRoute.run('mtc:R1', 'R1', 'R1', 'North Hub to South Hub via Corridor 1');
  insRoute.run('mtc:R2', 'R2', 'R2', 'North Hub to South Hub via Bypass 2');

  const insStop = db.prepare(`
    INSERT OR IGNORE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
    VALUES (?, 'mtc', ?, ?, ?, ?)
  `);
  insStop.run('mtc:STOP_A', 'STOP_A', 'Origin Hub', 13.088, 80.283);
  insStop.run('mtc:STOP_B', 'STOP_B', 'Midway Junction', 13.063, 80.280);
  insStop.run('mtc:STOP_C', 'STOP_C', 'Bypass Point', 13.073, 80.250);
  insStop.run('mtc:STOP_D', 'STOP_D', 'Destination Depot', 13.010, 80.220);
}

function makeOption(route: 'R1' | 'R2'): JourneyOption {
  const isBypass = route === 'R2';
  const midStop = isBypass
    ? {
        stopId: 'mtc:STOP_C',
        sourceStopId: 'STOP_C',
        stopName: 'Bypass Point',
        stopLat: 13.073,
        stopLon: 80.250,
        stopSequence: 2,
      }
    : {
        stopId: 'mtc:STOP_B',
        sourceStopId: 'STOP_B',
        stopName: 'Midway Junction',
        stopLat: 13.063,
        stopLon: 80.280,
        stopSequence: 2,
      };

  const shapeCoords: Array<[number, number]> = isBypass
    ? [
        [13.088, 80.283],
        [13.073, 80.250],
        [13.010, 80.220],
      ]
    : [
        [13.088, 80.283],
        [13.063, 80.280],
        [13.010, 80.220],
      ];

  return {
    journeyId: `opt-${route}`,
    leaveTime: '10:05',
    arriveTime: isBypass ? '10:50' : '10:45',
    totalMin: isBypass ? 45 : 40,
    walkMin: 2,
    waitMin: 3,
    rideMin: isBypass ? 40 : 35,
    changes: 0,
    legs: [
      {
        legId: `leg-${route}`,
        mode: 'BUS',
        routeShortName: route,
        canonicalRouteId: `mtc:${route}`,
        boardStopId: 'STOP_A',
        boardStopName: 'Origin Hub',
        boardLat: 13.088,
        boardLon: 80.283,
        boardAt: '10:07',
        alightStopId: 'STOP_D',
        alightStopName: 'Destination Depot',
        alightLat: 13.010,
        alightLon: 80.220,
        arriveAt: isBypass ? '10:50' : '10:45',
        status: 'SCHEDULED',
        intermediateStops: [
          {
            stopId: 'mtc:STOP_A',
            sourceStopId: 'STOP_A',
            stopName: 'Origin Hub',
            stopLat: 13.088,
            stopLon: 80.283,
            stopSequence: 1,
          },
          midStop,
          {
            stopId: 'mtc:STOP_D',
            sourceStopId: 'STOP_D',
            stopName: 'Destination Depot',
            stopLat: 13.010,
            stopLon: 80.220,
            stopSequence: 3,
          },
        ],
        shapeCoords,
      },
    ],
    label: `Route ${route}`,
    status: 'SCHEDULED',
  };
}

before(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-sync-test-'));
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'sync.sqlite');
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) delete process.env.ZTRANSIT_DB_PATH;
  else process.env.ZTRANSIT_DB_PATH = prevDbPath;
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  closeDb();
  const dbFile = process.env.ZTRANSIT_DB_PATH!;
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  seedGtfsFixture();
  resetOptionalProvidersForTests();
});

test('1. Optional commercial traffic providers are strictly gated on env keys', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error('Must not make network calls when env keys are unset');
  }) as typeof fetch;

  const prevTT = process.env.TOMTOM_API_KEY;
  const prevHere = process.env.HERE_API_KEY;
  const prevGoogle = process.env.GOOGLE_MAPS_API_KEY;
  delete process.env.TOMTOM_API_KEY;
  delete process.env.HERE_API_KEY;
  delete process.env.GOOGLE_MAPS_API_KEY;

  try {
    const tt = await fetchTomTomTrafficSignalsIfConfigured({ force: true });
    const hr = await fetchHereTrafficSignalsIfConfigured({ force: true });
    const gr = await probeGoogleRoutesTrafficComparison({
      originLat: 13.088,
      originLon: 80.283,
      destLat: 13.01,
      destLon: 80.22,
    });

    assert.equal(tt.configured, false);
    assert.deepEqual(tt.signals, []);
    assert.equal(hr.configured, false);
    assert.deepEqual(hr.signals, []);
    assert.equal(gr.configured, false);
    assert.equal(gr.cached, false);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
    if (prevTT !== undefined) process.env.TOMTOM_API_KEY = prevTT;
    if (prevHere !== undefined) process.env.HERE_API_KEY = prevHere;
    if (prevGoogle !== undefined) process.env.GOOGLE_MAPS_API_KEY = prevGoogle;
  }
});

test('2. TomTom/HERE normalization, inspector URL key scrubbing, and Google non-caching contract', async () => {
  const origFetch = globalThis.fetch;
  const prevTT = process.env.TOMTOM_API_KEY;
  const prevGoogle = process.env.GOOGLE_MAPS_API_KEY;
  process.env.TOMTOM_API_KEY = 'secret-tomtom-test-key-123';
  process.env.GOOGLE_MAPS_API_KEY = 'secret-google-test-key-456';

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('tomtom.com')) {
      return new Response(
        JSON.stringify({
          incidents: [
            {
              geometry: { type: 'Point', coordinates: [80.28, 13.063] },
              properties: {
                id: 'TT-99',
                iconCategory: 9,
                magnitudeOfDelay: 4,
                from: 'Midway Junction',
                to: 'South Approach',
                events: [{ description: 'Road closed for utility work' }],
                delay: 420,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        routes: [{ duration: '1800s', staticDuration: '1200s' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const ttRes = await fetchTomTomTrafficSignalsIfConfigured({ force: true });
    assert.equal(ttRes.configured, true);
    assert.equal(ttRes.ok, true);
    assert.equal(ttRes.signals.length, 1);
    assert.equal(ttRes.signals[0].severity, 'HIGH');
    assert.equal(ttRes.signals[0].isLongTermConstruction, true);
    assert.equal(ttRes.signals[0].sourceLabels[0], 'TomTom Traffic Incidents v5');

    const googleRes = await probeGoogleRoutesTrafficComparison({
      originLat: 13.088,
      originLon: 80.283,
      destLat: 13.01,
      destLon: 80.22,
    });
    assert.equal(googleRes.configured, true);
    assert.equal(googleRes.ok, true);
    assert.equal(googleRes.cached, false);
    assert.equal(googleRes.trafficRatio, 1.5);
    assert.ok(googleRes.congestionNote?.includes('1.5x'));

    await fetchUpstream('https://example.com/v1/traffic?apiKey=MY_SECRET_TOKEN&token=ANOTHER', {
      feature: 'test_scrub',
      sourceId: 'tomtom_traffic',
      retries: 0,
    }).catch(() => null);

    const logs = getInspectorLogs();
    assert.ok(logs.length >= 2);
    for (const log of logs) {
      assert.equal(log.upstreamUrl.includes('secret-tomtom-test-key-123'), false);
      assert.equal(log.upstreamUrl.includes('MY_SECRET_TOKEN'), false);
      assert.equal(log.upstreamUrl.includes('ANOTHER'), false);
    }
  } finally {
    globalThis.fetch = origFetch;
    if (prevTT === undefined) delete process.env.TOMTOM_API_KEY;
    else process.env.TOMTOM_API_KEY = prevTT;
    if (prevGoogle === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = prevGoogle;
  }

  const hereSignals = normalizeHereIncidentsPayload({
    results: [
      {
        location: {
          description: 'Corridor X',
          shape: { links: [{ points: [{ lat: 13.063, lng: 80.28 }] }] },
        },
        incidentDetails: {
          id: 'HERE-1',
          type: 'roadClosure',
          criticality: 'critical',
          summary: { value: 'Carriageway closed' },
        },
      },
    ],
  });
  assert.equal(hereSignals.length, 1);
  assert.equal(hereSignals[0].severity, 'HIGH');
  assert.equal(hereSignals[0].sourceLabels[0], 'HERE Traffic Incidents v7');

  const ttDirect = normalizeTomTomIncidentsPayload({
    incidents: [
      {
        geometry: { type: 'Point', coordinates: [80.28, 13.063] },
        properties: { id: 'TT-2', magnitudeOfDelay: 3, from: 'Node B', events: [{ description: 'Queue' }] },
      },
    ],
  });
  assert.equal(ttDirect.length, 1);
});

test('3. Multi-source verification and rerouting block candidates intersecting extra commercial signals', async () => {
  const extraSignal: NormalizedDisruptionSignal = {
    id: 'sig_tomtom_TT-BLOCK',
    kind: 'official_incident',
    sourceIds: ['tomtom_traffic'],
    sourceLabels: ['TomTom Traffic Incidents v5'],
    confidenceTier: 'REPORTED',
    confidenceLabel: 'Reported by TomTom Traffic v5',
    title: 'Closure: Midway Junction',
    place: 'Midway Junction',
    description: 'Road closed for metro work',
    severity: 'HIGH',
    routeTokens: [],
    matchedGtfsRoutes: [],
    startIso: null,
    endIso: null,
    isLongTermConstruction: true,
    centroidLat: 13.063,
    centroidLon: 80.28,
    coords: [[13.063, 80.28]],
    corroboratedBy: [],
    observedAtIso: new Date().toISOString(),
    isReplay: false,
  };

  const optR1 = makeOption('R1');
  const optR2 = makeOption('R2');
  const serviceDate = '2026-04-20';
  const nowUnix = parseIstDateTimeToUnix(serviceDate, '10:00');
  const depUnix = parseIstDateTimeToUnix(serviceDate, '10:05');

  const verificationR1 = verifyItineraryConditions({
    option: optR1,
    serviceDate,
    plannedDepartureTs: depUnix,
    nowSec: nowUnix,
    extraSignals: [extraSignal],
    extraCheckedSources: [
      {
        id: 'tomtom_traffic',
        name: 'TomTom Traffic Incidents v5',
        status: 'CURRENT',
        checked: true,
        note: '1 Chennai incident checked',
      },
    ],
  });

  assert.ok(verificationR1.matchedSignals.some((s) => s.id === 'sig_tomtom_TT-BLOCK'));
  assert.ok(verificationR1.checkedSources.some((c) => c.id === 'tomtom_traffic'));

  const created = createMonitoredJourney({
    origin,
    destination,
    option: optR1,
    serviceDate,
    consentAccepted: true,
    nowSec: nowUnix,
  });

  const altResult = await generateAndVerifyAlternatives(created.token, {
    nowSec: nowUnix,
    plannerFn: async () => ({
      planId: 'mock-plan-1',
      origin,
      destination,
      serviceDate,
      requestedTime: '10:00',
      timezone: 'Asia/Kolkata',
      source: 'test-planner',
      status: 'LIVE',
      options: [optR1, optR2],
    }),
    busDeviations: [],
    speedAnomalies: [],
    rawSpeedSegments: [
      {
        id: 'seg-r2-bypass',
        fromStopName: 'Origin Hub',
        toStopName: 'Bypass Point',
        lengthM: 3200,
        speedNowKmph: 24,
        speedTypicalKmph: 22,
        freeFlowKmph: 28,
        busesLastHour: 8,
        congestion: 0.1,
        congestionBasis: 'typical',
        coords: [
          [13.088, 80.283],
          [13.073, 80.250],
          [13.010, 80.220],
        ],
      },
    ],
    overpassWays: [],
    feedStatusOverride: {
      city: 'chennai',
      endpoint: 'https://api.reclaim.city',
      feedStatus: 'CURRENT',
      statusLabel: 'Current',
      providerOk: true,
      sourceUpdatedTs: nowUnix,
      sourceUpdatedIso: new Date(nowUnix * 1000).toISOString(),
      providerFetchedTs: nowUnix,
      providerFetchedIso: new Date(nowUnix * 1000).toISOString(),
      lastSuccessfulPollIso: new Date(nowUnix * 1000).toISOString(),
      lastQualifyingPollIso: new Date(nowUnix * 1000).toISOString(),
      lastPollAttemptIso: new Date(nowUnix * 1000).toISOString(),
      lastPollHttpStatus: 200,
      lastPollError: null,
      cacheMaxAgeSec: 120,
      pollIntervalSec: 60,
      sourceSilenceNotice: null,
      activeIncidentsCount: 0,
      notReturnedCount: 0,
      attribution: 'test',
    },
    speedsStatusOverride: {
      status: 'CURRENT',
      statusLabel: 'Current',
      source: 'test',
      endpoint: 'https://api.reclaim.city',
      lastSuccessIso: new Date(nowUnix * 1000).toISOString(),
      lastAttemptIso: new Date(nowUnix * 1000).toISOString(),
      lastError: null,
      totalSegments: 100,
      qualifyingSegments: 100,
      anomaliesCount: 0,
      severeCount: 0,
      cityMedianKmphNow: 22,
      attribution: 'test',
    },
    deviationsStatusOverride: {
      status: 'LIVE',
      lastEvaluatedIso: new Date(nowUnix * 1000).toISOString(),
      vehiclesEvaluated: 50,
      movingVehiclesEvaluated: 40,
      activeCount: 0,
      thresholds: {
        offRouteMeters: 250,
        terminalExclusionMeters: 400,
        minMovementMeters: 150,
      },
      limitations: [],
    },
    overpassStatusOverride: {
      status: 'CURRENT',
      endpoint: 'https://overpass-api.de',
      lastSuccessIso: new Date(nowUnix * 1000).toISOString(),
      lastAttemptIso: new Date(nowUnix * 1000).toISOString(),
      lastError: null,
      waysCount: 10,
      cacheTtlSec: 300,
      attribution: 'OSM',
    },
    extraSignals: [extraSignal],
  });

  assert.ok(altResult);
  assert.equal(altResult.alternatives.length, 1);
  assert.equal(altResult.alternatives[0].option.journeyId, 'opt-R2');
  assert.equal(altResult.rejectedCount, 1);
  assert.ok(altResult.rejectedReasons[0].reason.includes('TomTom'));
});

test('4. PlannerPage keeps clean non-regression guarantees (no forbidden debug panel symbols)', () => {
  const plannerSrc = fs.readFileSync(path.join(process.cwd(), 'src/pages/PlannerPage.tsx'), 'utf8');
  for (const forbidden of [
    'JourneyMonitorPanel',
    'RouteVerificationDetailPanel',
    'RouteVerificationSummaryPill',
  ]) {
    assert.equal(
      plannerSrc.includes(forbidden),
      false,
      `PlannerPage.tsx must not contain ${forbidden}`
    );
  }
});
