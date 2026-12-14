import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { closeDb, getDb, purgeExpiredJourneys } from '../server/db.ts';
import { clearSuggestedPlacesCache, getSuggestedPlaces } from '../server/transitService.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase2-'));
const tmpDbPath = path.join(tmpDir, 'phase2.db');
const prevDbPath = process.env.ZTRANSIT_DB_PATH;

function useTempDb() {
  closeDb();
  process.env.ZTRANSIT_DB_PATH = tmpDbPath;
  clearSuggestedPlacesCache();
  return getDb();
}

after(() => {
  closeDb();
  clearSuggestedPlacesCache();
  if (prevDbPath === undefined) {
    delete process.env.ZTRANSIT_DB_PATH;
  } else {
    process.env.ZTRANSIT_DB_PATH = prevDbPath;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Phase 2: 24-hour purge cascades across all journey tables', () => {
  it('deletes expired journeys, monitored_journeys, bindings, companion state, and events while keeping fresh ones', () => {
    const db = useTempDb();
    const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
    const oldIso = new Date(nowMs - 26 * 3600 * 1000).toISOString();
    const freshIso = new Date(nowMs - 2 * 3600 * 1000).toISOString();
    const oldExpSec = Math.floor((nowMs - 3600 * 1000) / 1000);
    const freshExpSec = Math.floor((nowMs + 12 * 3600 * 1000) / 1000);

    // Seed old + fresh rows in journeys
    const insertJourney = db.prepare(
      `INSERT INTO journeys (journey_id, created_at, service_date, requested_time, origin_json, destination_json, plan_json)
       VALUES (?, ?, '20260615', '10:00', '{}', '{}', '{}')`
    );
    insertJourney.run('j-old', oldIso);
    insertJourney.run('j-fresh', freshIso);

    // Seed old + fresh rows in monitored_journeys + child tables
    const insertMonitored = db.prepare(
      `INSERT INTO monitored_journeys (
         id, token_hash, origin_json, destination_json, itinerary_json,
         service_date, planned_departure_ts, planned_arrival_ts, state,
         consent_at, expires_at_ts, expires_at, created_at, updated_at
       ) VALUES (?, ?, '{}', '{}', '{}', '20260615', 1000, 2000, 'ACTIVE', ?, ?, ?, ?, ?)`
    );
    insertMonitored.run('mj-old', 'hash-old', oldIso, oldExpSec, oldIso, oldIso, oldIso);
    insertMonitored.run('mj-fresh', 'hash-fresh', freshIso, freshExpSec, freshIso, freshIso, freshIso);

    const insertBinding = db.prepare(
      `INSERT INTO journey_legs_binding (journey_id, leg_index, vehicle_id, trip_id, bound_at, confidence, binding_mode, updated_at)
       VALUES (?, 0, 'V1', 'T1', ?, 'HIGH', 'VEHICLE', ?)`
    );
    insertBinding.run('mj-old', oldIso, oldIso);
    insertBinding.run('mj-fresh', freshIso, freshIso);

    const insertCompanion = db.prepare(
      `INSERT INTO journey_companion_state (journey_id, active_leg_index, step_state, last_passenger_lat, last_passenger_lon, updated_at)
       VALUES (?, 0, 'ON_BOARD', 13.08, 80.27, ?)`
    );
    insertCompanion.run('mj-old', oldIso);
    insertCompanion.run('mj-fresh', freshIso);

    const insertEvent = db.prepare(
      `INSERT INTO journey_events (journey_id, event, at, details_json) VALUES (?, 'BOUND', ?, '{}')`
    );
    insertEvent.run('mj-old', oldIso);
    insertEvent.run('mj-fresh', freshIso);

    const result = purgeExpiredJourneys(24, nowMs);

    assert.equal(result.deleted, 1);
    assert.equal(result.monitoredDeleted, 1);
    assert.equal(result.remaining, 1);
    assert.equal(result.monitoredRemaining, 1);

    const bindingIds = (
      db.prepare(`SELECT journey_id FROM journey_legs_binding`).all() as Array<{ journey_id: string }>
    ).map((r) => r.journey_id);
    const companionIds = (
      db.prepare(`SELECT journey_id FROM journey_companion_state`).all() as Array<{ journey_id: string }>
    ).map((r) => r.journey_id);
    const eventIds = (
      db.prepare(`SELECT journey_id FROM journey_events`).all() as Array<{ journey_id: string }>
    ).map((r) => r.journey_id);

    assert.deepEqual(bindingIds, ['mj-fresh']);
    assert.deepEqual(companionIds, ['mj-fresh']);
    assert.deepEqual(eventIds, ['mj-fresh']);
  });
});

describe('Phase 2: SQLite-only suggested places grouping', () => {
  it('groups nearby same-name MTC stops, merges distinct serving routes, and caps at max 4', () => {
    const db = useTempDb();

    // Seed synthetic routes, trips, stops, stop_times
    const insertRoute = db.prepare(
      `INSERT OR REPLACE INTO routes (id, feed_id, source_route_id, route_short_name, route_long_name, route_type)
       VALUES (?, 'mtc', ?, ?, ?, 3)`
    );
    const insertTrip = db.prepare(
      `INSERT OR REPLACE INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, trip_headsign)
       VALUES (?, 'mtc', ?, ?, 'SVC1', 0, 'Test')`
    );
    const insertStop = db.prepare(
      `INSERT OR REPLACE INTO stops (id, feed_id, source_stop_id, stop_name, stop_lat, stop_lon)
       VALUES (?, 'mtc', ?, ?, ?, ?)`
    );
    const insertSt = db.prepare(
      `INSERT OR REPLACE INTO stop_times (trip_id, feed_id, stop_id, stop_sequence, arrival_seconds, departure_seconds, arrival_time, departure_time)
       VALUES (?, 'mtc', ?, ?, 36000, 36000, '10:00:00', '10:00:00')`
    );

    for (let i = 1; i <= 6; i++) {
      insertRoute.run(`mtc:r${i}`, `r${i}`, `R${i}`, `Route ${i}`);
      insertTrip.run(`mtc:t${i}`, `t${i}`, `mtc:r${i}`);
    }

    // Two nearby same-name bays (within ~120m): should merge into 1 cluster with 5 distinct routes (r1..r5)
    insertStop.run('mtc:s1a', 's1a', 'Alpha Central', 13.0827, 80.2707);
    insertStop.run('mtc:s1b', 's1b', 'Alpha Central R.S.', 13.0835, 80.2712);

    // 4 other distinct stops far apart
    insertStop.run('mtc:s2', 's2', 'Beta Junction', 13.0400, 80.2300);
    insertStop.run('mtc:s3', 's3', 'Gamma Gate', 13.0100, 80.2100);
    insertStop.run('mtc:s4', 's4', 'Delta Bridge', 12.9800, 80.2500);
    insertStop.run('mtc:s5', 's5', 'Epsilon Depot', 12.9500, 80.2200);

    // s1a served by r1, r2, r3; s1b served by r3, r4, r5 => union = 5 routes
    insertSt.run('mtc:t1', 'mtc:s1a', 1);
    insertSt.run('mtc:t2', 'mtc:s1a', 1);
    insertSt.run('mtc:t3', 'mtc:s1a', 1);
    insertSt.run('mtc:t3', 'mtc:s1b', 2);
    insertSt.run('mtc:t4', 'mtc:s1b', 1);
    insertSt.run('mtc:t5', 'mtc:s1b', 1);

    // s2 served by r1..r4 (4 routes)
    for (let r = 1; r <= 4; r++) insertSt.run(`mtc:t${r}`, 'mtc:s2', 3);
    // s3 served by r1..r3 (3 routes)
    for (let r = 1; r <= 3; r++) insertSt.run(`mtc:t${r}`, 'mtc:s3', 4);
    // s4 served by r1..r2 (2 routes)
    for (let r = 1; r <= 2; r++) insertSt.run(`mtc:t${r}`, 'mtc:s4', 5);
    // s5 served by r1 (1 route) -> should be cut off by max 4 limit
    insertSt.run('mtc:t1', 'mtc:s5', 6);

    clearSuggestedPlacesCache();
    const res = getSuggestedPlaces({ kind: 'quick', limit: 10 });

    assert.equal(res.source, 'SQLite GTFS (MTC)');
    assert.equal(res.places.length, 4, 'must cap at max 4 chips even if limit > 4 requested');
    assert.equal(res.places[0].name, 'Alpha Central');
    assert.equal(res.places[0].servingRoutesCount, 5, 'must merge distinct routes across grouped nearby bays');
    assert.equal(res.places[0].groupedStopsCount, 2);
    assert.ok(!res.places.some((p) => p.name.includes('R.S.')), 'duplicate nearby bay must not appear as a second chip');
  });
});

describe('Phase 2: Planner clutter removal & search boundary checks', () => {
  it('removes JourneyMonitorPanel and nested RouteVerification cards from PlannerPage', () => {
    const plannerSrc = fs.readFileSync(path.resolve('src/pages/PlannerPage.tsx'), 'utf8');
    assert.ok(!plannerSrc.includes('JourneyMonitorPanel'), 'consent panel must be removed from PlannerPage');
    assert.ok(
      !plannerSrc.includes('RouteVerificationDetailPanel'),
      'nested verification card must be removed from PlannerPage'
    );
    assert.ok(
      !plannerSrc.includes('RouteVerificationSummaryPill'),
      'verification pill must be removed from PlannerPage'
    );
  });

  it('keeps autocomplete on local SQLite stops and Nominatim geocode strictly on explicit submit', () => {
    const inputSrc = fs.readFileSync(path.resolve('src/components/LocationSearchInput.tsx'), 'utf8');
    assert.ok(inputSrc.includes('/api/search/stops'), 'typing autocomplete must query local SQLite stops');
    assert.ok(inputSrc.includes('/api/geocode'), 'explicit search submit must use /api/geocode');
    assert.ok(inputSrc.includes('showFocusChips'), 'quick chips must render only on focus');
  });
});
