# ZTransit — Real-World Chennai Public Transport Assistant

ZTransit is a full-stack Chennai public transport application built on verified static GTFS archives, GTFS-Realtime protobuf telemetry, live journey planning, traffic/metro alerts, and open weather/geocoding APIs. Every route, stop, schedule, bus location, and alert is fetched from real sources with explicit freshness, matching evidence, and source attribution.

## Architecture

- **Frontend**: React 19, TypeScript, React Router, Tailwind CSS v4, Leaflet (OpenStreetMap / CARTO / MapTiler)
- **Backend**: Node.js + Express (`server.ts`) serving both `/api/*` endpoints and Vite/static frontend on port `3000`
- **Database**: SQLite (`better-sqlite3` in WAL mode) for local relational persistence of versioned GTFS feeds, `realtime_observations` delay history, `data_sources` registry, and `geocode_cache`, paired with PostgreSQL + PostGIS target schema in `docs/schema.sql`

## Verified Data Sources

- **Static GTFS**: Reclaim Chennai MTC (`mtc.zip`, 1,135 routes, 3,834 stops, 51,743 trips) & CMRL Metro (`chennai-metro.zip`, 3 lines, 294 stops, 749 trips)
- **Live Bus Telemetry**: Reclaim MTC GTFS-Realtime (`vehicle_positions.pb`, `trip_updates.pb`, `vehicles_info.json`, `status.json`)
- **Journey Planning**: Reclaim Transit API (`/transit/v1/plan`)
- **Alerts & Speeds**: Reclaim Chennai Traffic Police & MTC Diversions (`/transit/v1/alerts`), MTC Fleet Road Speeds (`kind=speeds`), CMRL GTFS-RT Alerts (`service_alerts.pb`)
- **Weather Advisory**: Open-Meteo Chennai forecast
- **Geocoding**: Local GTFS stops first -> optional Geoapify/LocationIQ -> OpenStreetMap Nominatim (bounded to Chennai, 1 req/s, cached)

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Run tests and typechecking:

```bash
npm run lint
npm test
npm run build
```

## Documentation

- `docs/api-integration.md` — Per-API integration guide, verified parameters, real sample responses, rate limits, and licences
- `docs/api-research.md` — Free-vs-paid provider comparison and selection rationale
- `docs/demo-runbook.md` — Step-by-step walkthrough using real Chennai stops and routes from the imported database
- `docs/schema.sql` — PostgreSQL + PostGIS target schema
- `postman/ZTransit.postman_collection.json` & `postman/ZTransit.postman_environment.json` — Postman collection and environment covering every upstream and ZTransit endpoint
