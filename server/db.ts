import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { getJourneyRetentionHours } from './env.ts';

let dbInstance: Database.Database | null = null;

export function getDbPath(): string {
  return process.env.ZTRANSIT_DB_PATH || path.resolve(process.cwd(), 'data/ztransit.db');
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('busy_timeout = 5000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -64000');

  initSchema(db);
  dbInstance = db;
  return db;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS feed_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feed_id TEXT NOT NULL,
      source_url TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      feed_version TEXT NOT NULL,
      service_start TEXT NOT NULL,
      service_end TEXT NOT NULL,
      ingested_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0,
      routes_count INTEGER NOT NULL DEFAULT 0,
      stops_count INTEGER NOT NULL DEFAULT 0,
      trips_count INTEGER NOT NULL DEFAULT 0,
      stop_times_count INTEGER NOT NULL DEFAULT 0,
      shapes_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS agencies (
      id TEXT PRIMARY KEY,
      feed_id TEXT NOT NULL,
      source_agency_id TEXT NOT NULL,
      agency_name TEXT NOT NULL,
      agency_url TEXT,
      agency_timezone TEXT NOT NULL,
      agency_lang TEXT
    );

    CREATE TABLE IF NOT EXISTS routes (
      id TEXT PRIMARY KEY,
      feed_id TEXT NOT NULL,
      source_route_id TEXT NOT NULL,
      agency_id TEXT REFERENCES agencies(id),
      route_short_name TEXT NOT NULL,
      route_long_name TEXT NOT NULL,
      route_type INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_routes_feed_source ON routes(feed_id, source_route_id);
    CREATE INDEX IF NOT EXISTS idx_routes_short ON routes(route_short_name);

    CREATE TABLE IF NOT EXISTS stops (
      id TEXT PRIMARY KEY,
      feed_id TEXT NOT NULL,
      source_stop_id TEXT NOT NULL,
      stop_code TEXT,
      stop_name TEXT NOT NULL,
      stop_lat REAL NOT NULL,
      stop_lon REAL NOT NULL,
      location_type INTEGER DEFAULT 0,
      parent_station TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_stops_feed_source ON stops(feed_id, source_stop_id);
    CREATE INDEX IF NOT EXISTS idx_stops_name ON stops(stop_name);
    CREATE INDEX IF NOT EXISTS idx_stops_coords ON stops(stop_lat, stop_lon);

    CREATE TABLE IF NOT EXISTS service_calendars (
      id TEXT PRIMARY KEY,
      feed_id TEXT NOT NULL,
      source_service_id TEXT NOT NULL,
      monday INTEGER NOT NULL,
      tuesday INTEGER NOT NULL,
      wednesday INTEGER NOT NULL,
      thursday INTEGER NOT NULL,
      friday INTEGER NOT NULL,
      saturday INTEGER NOT NULL,
      sunday INTEGER NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS calendar_exceptions (
      feed_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      date TEXT NOT NULL,
      exception_type INTEGER NOT NULL,
      PRIMARY KEY (feed_id, service_id, date)
    );

    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY,
      feed_id TEXT NOT NULL,
      source_trip_id TEXT NOT NULL,
      route_id TEXT NOT NULL REFERENCES routes(id),
      service_id TEXT NOT NULL,
      direction_id INTEGER DEFAULT 0,
      shape_id TEXT,
      trip_headsign TEXT,
      service_tier TEXT,
      wheelchair_accessible INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_trips_route ON trips(route_id, direction_id);
    CREATE INDEX IF NOT EXISTS idx_trips_feed_source ON trips(feed_id, source_trip_id);

    CREATE TABLE IF NOT EXISTS stop_times (
      trip_id TEXT NOT NULL REFERENCES trips(id),
      feed_id TEXT NOT NULL,
      arrival_time TEXT NOT NULL,
      departure_time TEXT NOT NULL,
      arrival_seconds INTEGER NOT NULL,
      departure_seconds INTEGER NOT NULL,
      stop_id TEXT NOT NULL REFERENCES stops(id),
      stop_sequence INTEGER NOT NULL,
      PRIMARY KEY (trip_id, stop_sequence)
    );
    CREATE INDEX IF NOT EXISTS idx_stop_times_stop_dep ON stop_times(stop_id, departure_seconds);

    CREATE TABLE IF NOT EXISTS shape_points (
      feed_id TEXT NOT NULL,
      shape_id TEXT NOT NULL,
      pt_sequence INTEGER NOT NULL,
      pt_lat REAL NOT NULL,
      pt_lon REAL NOT NULL,
      PRIMARY KEY (feed_id, shape_id, pt_sequence)
    );

    CREATE TABLE IF NOT EXISTS realtime_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      observed_at TEXT NOT NULL,
      source TEXT NOT NULL,
      vehicle_id TEXT,
      source_route_id TEXT,
      source_trip_id TEXT,
      stop_id TEXT,
      delay_sec INTEGER,
      lat REAL,
      lon REAL,
      status TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rt_obs_route ON realtime_observations(source_route_id, observed_at);

    CREATE TABLE IF NOT EXISTS data_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL,
      url TEXT NOT NULL,
      data_type TEXT NOT NULL,
      official_status TEXT NOT NULL,
      licence TEXT NOT NULL,
      attribution TEXT NOT NULL,
      last_success_at TEXT,
      last_error TEXT,
      feed_version TEXT,
      service_start TEXT,
      service_end TEXT,
      checksum TEXT,
      status TEXT NOT NULL,
      coverage_notes TEXT NOT NULL,
      verified_endpoint TEXT NOT NULL,
      rate_limit_policy TEXT NOT NULL,
      freshness_threshold_sec INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS geocode_cache (
      query_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      response_json TEXT NOT NULL,
      cached_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journeys (
      journey_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      service_date TEXT NOT NULL,
      requested_time TEXT NOT NULL,
      origin_json TEXT NOT NULL,
      destination_json TEXT NOT NULL,
      plan_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_journeys_created_at ON journeys(created_at);

    CREATE TABLE IF NOT EXISTS provider_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint TEXT NOT NULL,
      city TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      started_at_ms INTEGER NOT NULL,
      finished_at_ms INTEGER NOT NULL,
      http_status INTEGER,
      ok INTEGER NOT NULL,
      freshness_ok INTEGER,
      source_updated INTEGER,
      fetched INTEGER,
      alert_count INTEGER,
      cache_max_age_sec INTEGER,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_provider_polls_city_finished ON provider_polls(city, finished_at_ms DESC);

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      city TEXT NOT NULL,
      provider_incident_id TEXT NOT NULL,
      agency TEXT NOT NULL,
      type TEXT NOT NULL,
      kind TEXT,
      severity REAL,
      provider_status TEXT,
      place TEXT NOT NULL,
      direction TEXT,
      text TEXT NOT NULL,
      start_ts INTEGER,
      end_ts INTEGER,
      source_url TEXT,
      route_ids_json TEXT NOT NULL,
      normalized_routes_json TEXT NOT NULL,
      stop_ids_json TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      vehicles_json TEXT NOT NULL,
      geometry_json TEXT,
      parsed_geometry_json TEXT,
      content_hash TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_changed_at TEXT NOT NULL,
      lifecycle_state TEXT NOT NULL,
      missed_fresh_polls INTEGER NOT NULL DEFAULT 0,
      end_reassessed_at TEXT,
      is_replay INTEGER NOT NULL DEFAULT 0,
      raw_json TEXT NOT NULL,
      UNIQUE(provider, city, provider_incident_id)
    );
    CREATE INDEX IF NOT EXISTS idx_incidents_city_state_replay ON incidents(city, is_replay, lifecycle_state);

    CREATE TABLE IF NOT EXISTS incident_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      at TEXT NOT NULL,
      is_replay INTEGER NOT NULL DEFAULT 0,
      details_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_incident_events_incident ON incident_events(incident_id, id DESC);

    CREATE TABLE IF NOT EXISTS route_alias_map (
      provider_route_id TEXT NOT NULL,
      gtfs_route_id TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
      gtfs_short_name TEXT NOT NULL,
      feed_id TEXT NOT NULL,
      method TEXT NOT NULL,
      variant_kind TEXT NOT NULL DEFAULT 'primary',
      verified_at TEXT NOT NULL,
      PRIMARY KEY (provider_route_id, gtfs_route_id)
    );
    CREATE INDEX IF NOT EXISTS idx_route_alias_gtfs ON route_alias_map(gtfs_route_id);

    CREATE TABLE IF NOT EXISTS unmapped_provider_routes (
      provider_route_id TEXT PRIMARY KEY,
      normalized_token TEXT NOT NULL,
      sample_incident_id TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS monitored_journeys (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      origin_json TEXT NOT NULL,
      destination_json TEXT NOT NULL,
      itinerary_json TEXT NOT NULL,
      service_date TEXT NOT NULL,
      planned_departure_ts INTEGER NOT NULL,
      planned_arrival_ts INTEGER NOT NULL,
      state TEXT NOT NULL,
      boarded_leg_index INTEGER,
      last_known_lat REAL,
      last_known_lon REAL,
      last_position_at TEXT,
      consent_at TEXT NOT NULL,
      expires_at_ts INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      parent_id TEXT,
      is_replay INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_monitored_journeys_state_exp ON monitored_journeys(state, expires_at_ts);

    CREATE TABLE IF NOT EXISTS impact_assessments (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES monitored_journeys(id) ON DELETE CASCADE,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      leg_index INTEGER NOT NULL,
      leg_id TEXT NOT NULL,
      confidence TEXT NOT NULL,
      incident_lifecycle_state TEXT NOT NULL,
      incident_content_hash TEXT NOT NULL,
      summary TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      assessed_at TEXT NOT NULL,
      notified_at TEXT,
      dismissed_at TEXT,
      superseded_at TEXT,
      UNIQUE(journey_id, incident_id, leg_index)
    );
    CREATE INDEX IF NOT EXISTS idx_impact_assessments_journey ON impact_assessments(journey_id, confidence);

    CREATE TABLE IF NOT EXISTS road_speed_anomalies (
      id TEXT PRIMARY KEY,
      segment_id TEXT NOT NULL UNIQUE,
      from_stop_name TEXT NOT NULL,
      to_stop_name TEXT NOT NULL,
      length_m REAL NOT NULL,
      speed_now_kmph REAL NOT NULL,
      speed_typical_kmph REAL NOT NULL,
      free_flow_kmph REAL NOT NULL,
      buses_last_hour INTEGER NOT NULL,
      congestion REAL NOT NULL,
      congestion_basis TEXT NOT NULL,
      severity TEXT NOT NULL,
      coords_json TEXT NOT NULL,
      observed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bus_deviation_events (
      id TEXT PRIMARY KEY,
      dedup_key TEXT NOT NULL UNIQUE,
      route_id TEXT NOT NULL,
      source_route_id TEXT NOT NULL,
      route_short_name TEXT NOT NULL,
      trip_id TEXT,
      shape_id TEXT,
      vehicle_ids_json TEXT NOT NULL,
      corroboration_type TEXT NOT NULL,
      confidence_tier TEXT NOT NULL,
      off_route_meters REAL NOT NULL,
      moved_meters REAL NOT NULL,
      terminal_distance_meters REAL NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      status TEXT NOT NULL,
      evidence_summary TEXT NOT NULL,
      first_detected_at TEXT NOT NULL,
      last_observed_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bus_deviations_status ON bus_deviation_events(status, route_id);

    CREATE TABLE IF NOT EXISTS overpass_construction_ways (
      id TEXT PRIMARY KEY,
      osm_type TEXT NOT NULL,
      osm_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      highway_tag TEXT NOT NULL,
      construction_tag TEXT,
      note TEXT,
      centroid_lat REAL NOT NULL,
      centroid_lon REAL NOT NULL,
      coords_json TEXT NOT NULL,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS disruption_signals (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      confidence_tier TEXT NOT NULL,
      title TEXT NOT NULL,
      place TEXT NOT NULL,
      severity TEXT NOT NULL,
      route_tokens_json TEXT NOT NULL,
      start_iso TEXT,
      end_iso TEXT,
      centroid_lat REAL,
      centroid_lon REAL,
      payload_json TEXT NOT NULL,
      is_replay INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_disruption_signals_kind ON disruption_signals(kind, is_replay);

    CREATE TABLE IF NOT EXISTS source_health_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL,
      status TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      http_status INTEGER,
      item_count INTEGER,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_source_health_source ON source_health_snapshots(source_id, id DESC);

    CREATE TABLE IF NOT EXISTS journey_legs_binding (
      journey_id TEXT NOT NULL REFERENCES monitored_journeys(id) ON DELETE CASCADE,
      leg_index INTEGER NOT NULL,
      vehicle_id TEXT,
      trip_id TEXT,
      bound_at TEXT NOT NULL,
      confidence TEXT NOT NULL,
      binding_mode TEXT NOT NULL DEFAULT 'UNBOUND',
      last_known_trip_id TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (journey_id, leg_index)
    );

    CREATE TABLE IF NOT EXISTS journey_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journey_id TEXT NOT NULL REFERENCES monitored_journeys(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      at TEXT NOT NULL,
      details_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_journey_events_journey ON journey_events(journey_id, id DESC);

    CREATE TABLE IF NOT EXISTS journey_companion_state (
      journey_id TEXT PRIMARY KEY REFERENCES monitored_journeys(id) ON DELETE CASCADE,
      active_leg_index INTEGER NOT NULL DEFAULT 0,
      step_state TEXT NOT NULL DEFAULT 'PRE_BOARDING',
      manual_stop_id TEXT,
      manual_stop_name TEXT,
      last_passenger_lat REAL,
      last_passenger_lon REAL,
      last_passenger_accuracy_m REAL,
      last_passenger_loc_at TEXT,
      standby_alternative_json TEXT,
      standby_checked_at TEXT,
      get_ready_triggered_leg INTEGER,
      alarm_enabled INTEGER NOT NULL DEFAULT 1,
      alarm_target_stop_id TEXT,
      alarm_target_stop_name TEXT,
      alarm_stops_before INTEGER,
      updated_at TEXT NOT NULL
    );
  `);

  const companionCols = db
    .prepare(`PRAGMA table_info(journey_companion_state)`)
    .all() as Array<{ name: string }>;
  const existingCols = new Set(companionCols.map((c) => c.name));
  if (!existingCols.has('alarm_enabled')) {
    db.exec(`ALTER TABLE journey_companion_state ADD COLUMN alarm_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  if (!existingCols.has('alarm_target_stop_id')) {
    db.exec(`ALTER TABLE journey_companion_state ADD COLUMN alarm_target_stop_id TEXT`);
  }
  if (!existingCols.has('alarm_target_stop_name')) {
    db.exec(`ALTER TABLE journey_companion_state ADD COLUMN alarm_target_stop_name TEXT`);
  }
  if (!existingCols.has('alarm_stops_before')) {
    db.exec(`ALTER TABLE journey_companion_state ADD COLUMN alarm_stops_before INTEGER`);
  }
}

export function purgeExpiredJourneys(
  retentionHours = getJourneyRetentionHours(),
  nowMs = Date.now()
): {
  deleted: number;
  monitoredDeleted: number;
  remaining: number;
  monitoredRemaining: number;
  cutoffIso: string;
} {
  const db = getDb();
  const safeHours = Number.isFinite(retentionHours) && retentionHours >= 1 ? retentionHours : 24;
  const cutoffIso = new Date(nowMs - safeHours * 3600 * 1000).toISOString();
  const nowSec = Math.floor(nowMs / 1000);

  db.pragma('foreign_keys = ON');
  let deleted = 0;
  let monitoredDeleted = 0;

  const tx = db.transaction(() => {
    const jInfo = db.prepare(`DELETE FROM journeys WHERE created_at <= ?`).run(cutoffIso);
    deleted = jInfo.changes;

    // Cascading DELETE cleans journey_legs_binding, journey_companion_state, journey_events, impact_assessments
    const mInfo = db
      .prepare(`DELETE FROM monitored_journeys WHERE created_at <= ? OR expires_at_ts <= ?`)
      .run(cutoffIso, nowSec);
    monitoredDeleted = mInfo.changes;

    // Defense-in-depth orphan cleanup if foreign_keys was ever disabled externally
    db.prepare(`DELETE FROM journey_legs_binding WHERE journey_id NOT IN (SELECT id FROM monitored_journeys)`).run();
    db.prepare(`DELETE FROM journey_companion_state WHERE journey_id NOT IN (SELECT id FROM monitored_journeys)`).run();
    db.prepare(`DELETE FROM journey_events WHERE journey_id NOT IN (SELECT id FROM monitored_journeys)`).run();
    db.prepare(`DELETE FROM impact_assessments WHERE journey_id NOT IN (SELECT id FROM monitored_journeys)`).run();
  });
  tx();

  const remaining = (db.prepare(`SELECT COUNT(*) as c FROM journeys`).get() as { c: number }).c;
  const monitoredRemaining = (
    db.prepare(`SELECT COUNT(*) as c FROM monitored_journeys`).get() as { c: number }
  ).c;

  return {
    deleted,
    monitoredDeleted,
    remaining,
    monitoredRemaining,
    cutoffIso,
  };
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
