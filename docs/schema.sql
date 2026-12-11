-- ZTransit Target PostgreSQL + PostGIS Schema (Production Reference)
-- Note: Local single-container runtime executes the identical relational structure in SQLite (server/db.ts).

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE feed_versions (
  id SERIAL PRIMARY KEY,
  feed_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  feed_version TEXT NOT NULL,
  service_start TEXT NOT NULL,
  service_end TEXT NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  routes_count INTEGER NOT NULL DEFAULT 0,
  stops_count INTEGER NOT NULL DEFAULT 0,
  trips_count INTEGER NOT NULL DEFAULT 0,
  stop_times_count INTEGER NOT NULL DEFAULT 0,
  shapes_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE agencies (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  source_agency_id TEXT NOT NULL,
  agency_name TEXT NOT NULL,
  agency_url TEXT,
  agency_timezone TEXT NOT NULL,
  agency_lang TEXT
);

CREATE TABLE routes (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  source_route_id TEXT NOT NULL,
  agency_id TEXT REFERENCES agencies(id),
  route_short_name TEXT NOT NULL,
  route_long_name TEXT NOT NULL,
  route_type INTEGER NOT NULL
);

CREATE TABLE stops (
  id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  source_stop_id TEXT NOT NULL,
  stop_code TEXT,
  stop_name TEXT NOT NULL,
  stop_lat DOUBLE PRECISION NOT NULL,
  stop_lon DOUBLE PRECISION NOT NULL,
  location_type INTEGER DEFAULT 0,
  parent_station TEXT,
  geom GEOGRAPHY(POINT, 4326)
);

CREATE INDEX idx_stops_geom ON stops USING GIST(geom);

CREATE TABLE service_calendars (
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

CREATE TABLE calendar_exceptions (
  feed_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  date TEXT NOT NULL,
  exception_type INTEGER NOT NULL,
  PRIMARY KEY (feed_id, service_id, date)
);

CREATE TABLE trips (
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

CREATE TABLE stop_times (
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

CREATE TABLE shape_points (
  feed_id TEXT NOT NULL,
  shape_id TEXT NOT NULL,
  pt_sequence INTEGER NOT NULL,
  pt_lat DOUBLE PRECISION NOT NULL,
  pt_lon DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (feed_id, shape_id, pt_sequence)
);

CREATE TABLE realtime_observations (
  id SERIAL PRIMARY KEY,
  observed_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  vehicle_id TEXT,
  source_route_id TEXT,
  source_trip_id TEXT,
  stop_id TEXT,
  delay_sec INTEGER,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  status TEXT NOT NULL
);

CREATE TABLE data_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  url TEXT NOT NULL,
  data_type TEXT NOT NULL,
  official_status TEXT NOT NULL,
  licence TEXT NOT NULL,
  attribution TEXT NOT NULL,
  last_success_at TIMESTAMPTZ,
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
