# ZTransit — Real-World Chennai Public Transport Assistant

ZTransit is a full-stack Chennai public transport application built on verified static GTFS archives, GTFS-Realtime protobuf telemetry, live journey planning, incident-aware journey monitoring with verification-based rerouting, traffic/metro alerts, and open weather/geocoding APIs. Every route, stop, schedule, bus location, and traffic incident is fetched from real sources with explicit freshness, matching evidence, and source attribution.

## Architecture

- **Frontend**: React 19, TypeScript, React Router, Tailwind CSS v4, Leaflet (OpenStreetMap / CARTO / MapTiler), Server-Sent Events (`EventSource`)
- **Backend**: Node.js + Express (`server.ts`) serving `/api/*` REST & SSE endpoints, a single-instance background `IncidentPoller` (`server/incidents.ts`), and Vite/static frontend on `PORT` (`3000` local, `10000` Render)
- **Database**: SQLite (`better-sqlite3` in WAL mode) persisting versioned GTFS tables, `provider_polls`, `incidents`, `incident_events`, `route_alias_map`, `unmapped_provider_routes`, `monitored_journeys` (hashed random tokens, 24h auto-expiry), `impact_assessments`, `realtime_observations`, `data_sources`, and `geocode_cache`

## Verified Data Sources & Core Capabilities

- **Static GTFS**: Reclaim Chennai MTC (`mtc.zip`, 1,135 routes, 3,834 stops, 51,743 trips) & CMRL Metro (`chennai-metro.zip`, 3 lines, 294 stops, 749 trips)
- **Live Bus Telemetry**: Reclaim MTC GTFS-Realtime (`vehicle_positions.pb`, `trip_updates.pb`, `vehicles_info.json`, `status.json`)
- **Journey Planning**: Reclaim Transit API (`/transit/v1/plan`)
- **Chennai Road Incidents & Speeds**: Reclaim Traffic API v1 (`/traffic/v1/chennai/alerts`) with 5-indicator freshness (`CURRENT` / `STALE` / `UNAVAILABLE`), lifecycle tracking (`NEW` → `ACTIVE` → `NOT_RETURNED` → `CLEARED_INFERRED` | `EXPIRED`), `Point` / `LineString` / `GeometryCollection` parsing, and GTFS route mapping (`99.42%` mapped on Phase 0 historical capture)
- **Journey Monitoring & Rerouting**: Explicit-consent private token monitoring, forward-only segment impact assessment (`HIGH`/`MEDIUM` vs diagnostic `LOW`), bounded `generateAndVerifyAlternatives` rerouting (`MAX_REPLAN_CALLS=4`), passenger-confirmed versioning (`v1` → `v2`), and live SSE push (`/api/monitor/:token/stream`)
- **Weather & Geocoding**: Open-Meteo Chennai forecast; local GTFS stops → optional Geoapify/LocationIQ → OpenStreetMap Nominatim (bounded to Chennai, 1 req/s, cached)

## Environment Configuration (`.env.example`)

All defaults are configurable via `.env`:
- **Poller & Freshness**: `INCIDENT_POLL_SEC=60`, `FEED_MAX_POLL_AGE_SEC=300`, `CLEAR_MISSED_POLLS=2`, `SOURCE_SILENCE_WINDOW_SEC=86400`, `ENABLE_REPLAY=false` (`ENABLE_REPLAY=true` enables clearly labelled `REPLAY — not live` demo tools)
- **Monitoring & Rerouting**: `MONITOR_LEAD_MIN=45`, `MONITOR_TAIL_MIN=30`, `JOURNEY_RETENTION_HOURS=24`, `GEOMETRY_BUFFER_M=150`, `MAX_REPLAN_CALLS=4`
- **Identity & Mapping**: `ZTRANSIT_USER_AGENT`, optional server-side `CARTO_API_KEY` / `MAPTILER_API_KEY` (falls back cleanly to OpenStreetMap tiles)

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Run verification suite (type-check, unit + SSE + rerouting tests, production build):

```bash
npm run lint
npm test
npm run build
```

## Honest Limitations

- **Source Publication Delay**: ZTransit detects incidents only after `@ChennaiTraffic` / `@MtcChennai` posts are published and refreshed by Reclaim City (`occurrence → police post → provider placement/cache → ZTransit poll`).
- **Coverage Depends on Source Posts**: Unreported traffic jams or secondary streets not posted by authorities will not appear.
- **No Fabricated Delay / Clearance Claims**: Incident alerts report `Delay: unknown` and `Likely affected / May be affected`; absence after consecutive qualifying polls + `state=all` check is worded `"Reported incident no longer listed as active"`, never `"confirmed cleared"` or `"road open"`.
- **In-App SSE Delivery**: Live push notifications operate while a tab is open (with reconnect + 60s polling fallback); closed-app Web Push is deferred.

## Documentation & Testing

- `docs/api-integration.md` — Per-API integration guide, verified parameters, 5-indicator freshness, lifecycle rules, and ZTransit REST/SSE reference
- `docs/api-research.md` — Free-vs-paid provider comparison and Phase 0 live Chennai capture proof
- `docs/demo-runbook.md` — End-to-end walkthrough for live & `REPLAY — not live` Chennai monitoring/rerouting demos
- `docs/schema.sql` — PostgreSQL + PostGIS target schema
- `postman/ZTransit.postman_collection.json` & `postman/ZTransit.postman_environment.json` — Postman collection and environment covering all upstream & ZTransit endpoints
