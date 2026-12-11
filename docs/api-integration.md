# ZTransit API Integration Reference

All upstream endpoints listed below were verified against live servers on **2026-12-11** before implementation. Verification status is recorded per endpoint (`VERIFIED` or `UNAVAILABLE`).

---

## 1. Reclaim Static GTFS Feeds (`mtc.zip`, `chennai-metro.zip`)

- **Status**: `VERIFIED`
- **Purpose**: Canonical Chennai MTC bus & CMRL Metro stops, routes, trips, stop times, service calendars, and route shapes.
- **Auth**: None required (public HTTPS download).
- **Catalogue Endpoint**: `GET https://maps.reclaim.city/gtfs/feeds.json`
- **Download Endpoints**:
  - `GET https://maps.reclaim.city/gtfs/mtc.zip` (14,500,760 bytes, sha256 `7f0ab891de62bf1ab0829b08634b4e1257a3fc60a50a68338ecf015e07e384f8`)
  - `GET https://maps.reclaim.city/gtfs/chennai-metro.zip` (139,709 bytes, sha256 `66670912e1e42533485993795e6504bd849618e60ec05132e5ee4cb6bcd97805`)
- **Service Window**: `20260101` to `20271231` (`Asia/Kolkata`)
- **Rate Limits & Caching**: Cached locally in SQLite keyed by `sha256`. Only re-downloaded on manual refresh.
- **Errors**: `503` or network failure preserves the previously active feed version in `feed_versions`.
- **Licence**: `chennai-metro.zip` is `ODbL`; `mtc.zip` is derived from Chennai One MTC feed (`reclaimchennai/ChennaiGTFS`).

---

## 2. Reclaim MTC GTFS-Realtime Feeds

- **Status**: `VERIFIED`
- **Purpose**: Live bus GPS positions (`vehicle_positions.pb`), predicted stop arrival/departure updates (`trip_updates.pb`), fleet metadata (`vehicles_info.json`), and feed health (`status.json`).
- **Auth**: None required.
- **Endpoints**:
  - `GET https://maps.reclaim.city/mapsv2/rt/status.json`
  - `GET https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb` (Protobuf `transit_realtime.FeedMessage`, ~224 KB)
  - `GET https://maps.reclaim.city/mapsv2/rt/trip_updates.pb` (Protobuf `transit_realtime.FeedMessage`, ~734 KB)
  - `GET https://maps.reclaim.city/mapsv2/rt/vehicles_info.json` (AC, electric, low-floor, service tier, depot)
- **Sample `status.json` Response (captured 2026-12-11)**:
```json
{
  "network": "mtc",
  "generated_iso": "2026-12-11T14:02:24+05:30",
  "ok": true,
  "vehicles": 2415,
  "on_trip": 1558,
  "trip_updates": 1689,
  "input_age_s": 7,
  "newest_fix_age_s": 15,
  "static_feed_version": "chennai-one-2026-10-17+loopfix-2026-12-06"
}
```
- **Rate Limits & Caching**: `Cache-Control: public, max-age=10`. ZTransit caches snapshots for `15000 ms` (`ZTRANSIT_RT_POLL_MS`).
- **Errors**: On `429`, `503`, or timeout, ZTransit marks realtime as `UNAVAILABLE` and falls back to static GTFS schedules.
- **Caveat**: Third-party community feed derived from public tracking; not an official MTC enterprise API.

---

## 3. Reclaim Transit API v1 (`/transit/v1/stops`, `/transit/v1/plan`, `/transit/v1/alerts`)

- **Status**: `VERIFIED` against `https://api.reclaim.city/docs/` and `https://api.reclaim.city/transit/v1/openapi.json`
- **Provider & Attribution**: Reclaim City (`https://api.reclaim.city`, `https://maps.reclaim.city/connect/`). Attribution displayed in ZTransit Sources & Planner: *"Journey planning, traffic alerts & bus road speeds via api.reclaim.city"*.
- **Authentication**: None required (read-only public API, open CORS).
- **Rate Limits & Caching**: **120 requests/minute per IP**; responses include `Cache-Control: public, max-age=15` (`30s` on traffic speeds). ZTransit caches traffic alerts (`30s`) and road speeds (`60s`) server-side to stay well below rate limits.
- **HTTP Error Handling**:
  - `400 Bad Request` (`{ "error": "..." }`): missing/invalid query parameter. ZTransit logs the error in API Inspector and surfaces a clear error/empty state.
  - `429 Too Many Requests` / `503 Service Unavailable`: `fetchUpstream()` (`server/inspector.ts`) retries with exponential backoff (`400ms`), marks `reclaim_transit_api` as `UNAVAILABLE` in `data_sources`, and returns graceful `UNAVAILABLE` status without crashing or fabricating itineraries.

### 3a. `GET /transit/v1/stops` (Landmark & Stop Lookup)
- **Parameters**: `system=mtc`, `q` (search string), `limit` (`1..25`; ZTransit uses `5`).
- **Sample Request**: `GET https://api.reclaim.city/transit/v1/stops?system=mtc&q=T.%20Nagar&limit=3`
- **Sample Response Excerpt (captured 2026-12-11)**:
```json
{
  "system": "mapsv2",
  "query": "T. Nagar",
  "places": [
    {
      "name": "Thiyagaraya Nagar",
      "kind": "landmark",
      "lat": 13.03859,
      "lon": 80.23358,
      "stop_ids": [],
      "trips_a_day": 2961
    }
  ]
}
```

### 3b. `GET /transit/v1/plan` (Journey Planning)
- **Parameters**:
  - `system=mtc` (or `mapsv2`)
  - `from` (required, `"lat,lon"`, stop id, or place name)
  - `to` (required, `"lat,lon"`, stop id, or place name)
  - `time` (`HH:MM` IST)
  - `max` (`1..6`; ZTransit uses `5`)
- **Sample Request**: `GET https://api.reclaim.city/transit/v1/plan?system=mtc&from=T.%20Nagar&to=Central&max=2`
- **Sample Response Excerpt (captured 2026-12-11)**:
```json
{
  "system": "mapsv2",
  "time": { "leave_after": "14:03", "timezone": "Asia/Kolkata (IST)" },
  "options": [
    {
      "label": "Best",
      "leave": "14:12",
      "arrive": "14:39",
      "total_min": 27,
      "walk_min": 10,
      "ride_min": 17,
      "changes": 0,
      "legs": [
        { "walk_min": 7, "walk_m": 520, "role": "access" },
        {
          "bus": "11M",
          "towards": "ROYAPURAM B.T",
          "board": "Pondy Bazaar",
          "board_stop_id": "S01027",
          "board_at": "14:19",
          "alight": "Pallavan Salai",
          "alight_stop_id": "S03244",
          "arrive_at": "14:36",
          "stops": 13,
          "every_min": 30
        }
      ]
    }
  ]
}
```

### 3c. `GET /transit/v1/alerts` (Traffic Police / MTC Alerts & Fleet Speeds)
- **Parameters**: `city=chennai`, `kind=alerts` or `kind=speeds`, `limit` (`1..100`; ZTransit uses `50`).
- **Sample Alerts Request**: `GET https://api.reclaim.city/transit/v1/alerts?city=chennai&kind=alerts&limit=5`
- **Sample Alerts Response Excerpt (captured 2026-12-11)**:
```json
{
  "city": "chennai",
  "kind": "alerts",
  "type": "FeatureCollection",
  "count": 2,
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [80.09024, 12.87451] },
      "properties": {
        "id": "mtc_x:2130146882823610401",
        "agency": "Metropolitan Transport Corporation (Chennai)",
        "type": "diversion",
        "place": "Vandalur–Kelambakkam Road near Vandalur Zoo",
        "route_ids": ["18X", "515", "55D", "55K", "566"]
      }
    }
  ]
}
```
- **Sample Speeds Request**: `GET https://api.reclaim.city/transit/v1/alerts?city=chennai&kind=speeds`
- **Sample Speeds Response Excerpt (captured 2026-12-11)**:
```json
{
  "city": "chennai",
  "kind": "speeds",
  "fleet": "MTC buses",
  "median_kmph_now": 19,
  "now_window_min": 60,
  "median_kmph_by_hour": [31.8, 34.4, 35, 36.1, 30.6, 26.1, 24.4, 22.6, 19.8, 18.7, 18.7, 19, 18.8, 19.1, 19.9, 19.5, 18.2, 16.9, 14.8, 15.4, 17.5, 19.5, 21.8, 26.3]
}
```

---

## 4. Reclaim CMRL Service Alerts (GTFS-RT)

- **Status**: `VERIFIED`
- **Endpoint**: `GET https://metro.reclaim.city/rt/chennai/service_alerts.pb` (and `status.json`)
- **Format**: GTFS-Realtime `FeedMessage` protobuf (`Alerts` entity).
- **Rate Limits**: `Cache-Control: public, max-age=10`; ZTransit caches 30s.

---

## 5. Open-Meteo Weather Forecast

- **Status**: `VERIFIED`
- **Purpose**: Current Chennai temperature, precipitation/rain, and next-4-hour rain probability for transit walk advisories.
- **Auth**: None (non-commercial free API, CC BY 4.0).
- **Parameters**: `latitude=13.0827`, `longitude=80.2707`, `current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m`, `hourly=precipitation_probability,precipitation`, `forecast_days=1`, `timezone=Asia/Kolkata`.
- **Sample Request**: `GET https://api.open-meteo.com/v1/forecast?latitude=13.0827&longitude=80.2707&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&hourly=precipitation_probability,precipitation&forecast_days=1`
- **Sample Response Excerpt (captured 2026-12-11)**:
```json
{
  "latitude": 13.110721,
  "longitude": 80.2459,
  "current": {
    "time": "2026-12-11T08:30",
    "temperature_2m": 28.9,
    "precipitation": 0.0,
    "rain": 0.0,
    "weather_code": 3,
    "wind_speed_10m": 11.5
  }
}
```
- **Rate Limits**: Server-side 10-minute cache (`server/transitService.ts`).

---

## 6. OpenStreetMap Nominatim (Geocoding Fallback)

- **Status**: `VERIFIED`
- **Purpose**: Address/landmark fallback geocoding when local GTFS stops and Reclaim places do not match.
- **Auth**: None; requires compliant `User-Agent` header (`ZTransit-Chennai-Assistant/1.0`).
- **Parameters**: `q`, `viewbox=79.80,12.60,80.35,13.51`, `bounded=1`, `format=jsonv2`, `limit=5`.
- **Sample Request**: `GET https://nominatim.openstreetmap.org/search?q=Marina+Beach+Chennai&format=jsonv2&limit=2`
- **Sample Response Excerpt (captured 2026-12-11)**:
```json
[
  {
    "place_id": 249440406,
    "licence": "Data © OpenStreetMap contributors, ODbL 1.0.",
    "lat": "13.0533969",
    "lon": "80.2833328",
    "name": "Marina Beach,Chennai",
    "display_name": "Marina Beach,Chennai, Tamil Nadu, 600005, India"
  }
]
```
- **Rate Limits**: Strictly serialized to max 1 request/second on server, no rapid autocomplete, results persisted in SQLite `geocode_cache`.
- **Licence**: ODbL (© OpenStreetMap contributors).

---

## 7. CUMTA Open Data Portal (`opendata.cumta.org` / `test.cumta.org`)

- **Status**: `UNAVAILABLE` (verified unreachable from runtime on 2026-12-11)
- **Notes**: Documented honestly in the ZTransit Data Sources registry (`status = UNAVAILABLE`). Reclaim's `chennai-suburban` and `chennai-metro` feeds already incorporate CUMTA station coordinates under Government Open Data Licence - India / ODbL.

---

## 8. How External APIs Flow Through the Backend to End-User Features

1. **Static GTFS Ingestion (`server/gtfs.ts` -> SQLite -> `/api/search/*`, `/api/routes/*`, `/api/stops/*`)**:
   Downloads `mtc.zip` & `chennai-metro.zip`, validates required GTFS files, computes SHA-256 checksums, parses `24:00:00+` extended service hours, and stores versioned tables (`routes`, `stops`, `trips`, `stop_times`, `shape_points`, `service_calendars`) in SQLite.
2. **GTFS-Realtime Protobuf Pipeline (`server/realtime.ts` -> `/api/realtime/vehicles`, `/api/stops/:id/departures`)**:
   Fetches binary `.pb` feeds (`vehicle_positions.pb`, `trip_updates.pb`), decodes protobuf via `gtfs-realtime-bindings`, merges vehicle capabilities (`vehicles_info.json`), enforces strict `trip_id`/`route_id` matching and freshness thresholds (`180s`), records `TripUpdate` delays in `realtime_observations`, and labels every item `LIVE`, `PREDICTED`, `SCHEDULED`, `STALE`, `UNAVAILABLE`, or `UNMATCHED`.
3. **Journey Planning & Spatial Enrichment (`server/transitService.ts` -> `POST /api/journeys/plan`)**:
   Resolves origin/destination (local GTFS -> Reclaim places -> cached Nominatim), queries Reclaim `/transit/v1/plan`, normalizes each transit leg to canonical `mtc:` IDs, slices actual GTFS `shape_points` between boarding and alighting stops for Leaflet rendering, and attaches matching live buses, traffic diversions, and Open-Meteo rain advisories.
4. **Live Inspection (`server/inspector.ts` -> `/api/inspector/logs` -> `/inspector`)**:
   Every upstream call logs URL, HTTP status, latency, cache/rate-limit headers, raw JSON or decoded protobuf preview, and processed ZTransit summary for transparent inspection.

