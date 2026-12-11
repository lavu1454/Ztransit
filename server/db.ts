import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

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
  `);
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
