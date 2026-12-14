# ZTransit API Research: Free vs. Paid Provider Comparison & Phase 0 Live Proof

This document records the provider evaluation performed for ZTransit across transit feeds, journey planning, traffic incident feeds, geocoding, map tiles, and weather telemetry, plus the verified **Phase 0 live Chennai Traffic API findings (12 Dec 2026)**.

| Capability | Chosen Free / Open Option | Free Plan Limits | Paid / Commercial Alternative | Why ZTransit Chose This Option |
| :--- | :--- | :--- | :--- | :--- |
| **Chennai Static GTFS** | Reclaim Chennai (`mtc.zip`, `chennai-metro.zip`) | Unlimited archive downloads (cached by SHA-256 locally) | Commercial transit aggregators (Transitland Enterprise, Moovit API) | Directly covers Chennai MTC (1,135 routes) & CMRL Metro with `shapes.txt`, `calendar.txt`, and `service_tier` columns. |
| **Live Bus GPS & TripUpdates** | Reclaim GTFS-Realtime (`vehicle_positions.pb`, `trip_updates.pb`, `vehicles_info.json`) | `max-age=10` edge cache; ~120 req/min on Transit API | Proprietary fleet telematics / Google Transit Partner | Only open verified feed delivering ~2,400 live Chennai MTC GPS fixes plus AC/Electric/Low-floor vehicle metadata. |
| **Journey Planning** | Reclaim Transit API (`/transit/v1/plan`) | ~120 req/min per IP, `max-age=15` cache | Google Routes API ($5–$10 / 1,000 req), Mapbox Matrix | Zero cost, purpose-built for Chennai MTC transfers. **Verified limitation**: no incident-exclusion parameter, so ZTransit implements generate-then-verify rerouting. |
| **Chennai Traffic Incidents** | Reclaim Traffic API (`/traffic/v1/chennai/alerts`, `/alerts/history`) | ~120 req/min per IP, `Cache-Control: max-age=30` | TomTom Traffic Incident Details (2.5K req/mo free, deferred), HERE Traffic (unverified) | Real GeoJSON (`Point` & `GeometryCollection`) incidents from `@ChennaiTraffic` & `@MtcChennai` with `route_ids`, `freshness` block, and history back to July 2026. |
| **Geocoding** | Local GTFS SQLite -> (Optional Geoapify/LocationIQ) -> OSM Nominatim | Nominatim: 1 req/sec, no autocomplete; Geoapify: 3,000 credits/day free | Google Places / Geocoding API ($5 / 1,000 req) | Searching local GTFS stops first resolves 90%+ transit queries at 0 external latency; SQLite cache + 1 req/s limiter keeps Nominatim compliant. |
| **Map Tiles** | OSM / CARTO (`CARTO_API_KEY` proxy) / MapTiler (`MAPTILER_API_KEY` proxy) | OSM public / MapTiler Free 100k loads/mo | Mapbox GL, Google Maps JS | Works out-of-the-box with ODbL fallback and keeps any API keys strictly server-side. |
| **Weather / Rain Advisory** | Open-Meteo Forecast API | 10,000 calls/day free (CC BY 4.0) | OpenWeatherMap, Tomorrow.io | No API key required, fast (<1.1s), provides exact Chennai hourly precipitation probability. |

---

## Phase 0 Live Chennai Data Proof (Verified 2026-12-12)

Before writing feature code, live queries were executed against `https://api.reclaim.city/traffic/v1/chennai/alerts`, `?state=all`, and `/alerts/history?since=2026-07-01`:

1. **Historical Volume & Types**:
   - **581+ historical features** returned for Chennai since July 2026 across `traffic_jam`, `diversion`, `road_closure`, `accident`, `breakdown`, `waterlogging`, `works`, and `tree_fall`.
   - `freshness` block returned `{ ok: true, source_updated, fetched }`, proving `source_updated` reflects when provider data **last changed** (not last polled), validating ZTransit's 5-indicator freshness separation.
2. **Geometry Findings**:
   - Both `Point` and `GeometryCollection` (`Point` + `LineString` road stretches) appear in real Chennai captures (e.g. Victoria Hostel Road Chepauk `Point` and Pinjala Subramanian St `GeometryCollection`). ZTransit parses `Point`, `LineString`, `MultiLineString`, and `GeometryCollection`.
3. **Route ID Mapping vs GTFS (`route_ids`)**:
   - **520 distinct provider route tokens** extracted after splitting compound entries (e.g. `"16A/20P"`, `"21G / 47A"`).
   - **517 / 520 = 99.42% mapped** to canonical MTC GTFS `routes` (`route_short_name` / `source_route_id`) via exact + normalized + alias matching (including case-duplicate GTFS routes such as uppercase/lowercase variants).
   - **3 unmapped tokens** (e.g., `578T`, `133`, `P570S`) are persisted in `unmapped_provider_routes` and **never allowed to trigger `HIGH` confidence**.
4. **`stop_ids` Format Mismatch Finding**:
   - Provider `stop_ids` strings in traffic alerts do **not** reliably match canonical MTC GTFS `stop_id` values (`mtc:Sxxxxx`). Therefore ZTransit **never grants `HIGH` confidence from `stop_ids` alone** and relies primarily on mapped `route_ids` + `GEOMETRY_BUFFER_M` (`150 m`) intersection against sliced GTFS route shapes.
5. **Cleared Incident Behavior (`state=all`)**:
   - `?state=all` returns only `active` + `upcoming` records (cleared records leave the active feed rather than carrying a `cleared` state). Consecutive qualifying misses (`CLEAR_MISSED_POLLS=2`) verified against `?state=all` move an incident to `CLEARED_INFERRED` ("Reported incident no longer listed as active") without claiming road opening confirmation.
6. **Planner Exclusion Finding**:
   - `/transit/v1/plan` has no road/route exclusion argument. ZTransit works around this using `generateAndVerifyAlternatives` (`MAX_REPLAN_CALLS=4`), rejecting candidates that reuse the affected route/segment or intersect the incident geometry, while verifying bypass corridors via GTFS shapes.
7. **Deferred Secondary Source (TomTom / HERE)**:
   - TomTom Traffic Incident Details (~2.5K free req/month) and HERE Traffic are **not integrated** in the MVP because TomTom's monthly budget is unsuitable for polling and storage/redistribution terms remain unverified.
8. **Policy & Licensing Caveats (Must Confirm Before Public Production)**:
   - Confirm Reclaim City terms for persistent SQLite storage of historical traffic features, redistribution to passengers, and historical replay.
   - Maintain visible attribution (`Greater Chennai Traffic Police (@ChennaiTraffic), MTC (@MtcChennai) via reclaimchennai.city`) and original `source_url` links.
   - Respect `120 req/min` IP limits, `Cache-Control: max-age=30`, and descriptive `User-Agent`.

---

## Phase 0 Simple Public App Telemetry Audit & Calibrated Thresholds (Verified 2026-12-13)

Full raw captures stored in `docs/samples/phase0_simple_app_audit.json` and `docs/samples/companion_phase0_evidence.json`:

- **SQLite GTFS Inventory**: `1,138` routes, `4,128` stops, `52,492` trips.
- **Live Fleet Snapshot**: `2,133` active vehicles in feed (`1,436` matched = `67.3%`, `520` unmatched, `47` `new-` extra trips = `4.7%` of matched).
- **Fix Age Distribution (Realtime Bus GPS)**: `p50 = 100 s`, `p75 = 133 s`, `p90 = 369 s`, `p95 = 612 s`, `max = 1,796 s` (second capture: `p50 = 79 s`, `p90 = 381 s`, `p95 = 621 s`).
- **Route `21G` Trip-Match Stability (8s apart)**: `28` vs `29` vehicles; `22/28` unchanged, `6/28` (`21.4%`) changed `trip_id` mid-run — validating the silent `VEHICLE` binding retention when `trip_id` changes within the same `(route_id, direction_id)`.
- **Corridor Speeds**: `5,000` segments fetched (`4,337` qualifying with `min_buses=2`), city median `21.4 km/h`, `39` anomalies (`16` severe).

### Calibrated Configurable Starting Defaults (`.env.example`)

| Config Env Var | Default | Calibration Evidence & Purpose |
| :--- | :--- | :--- |
| `FIX_FRESH_SEC` | `180` | Covers >75% of live bus fixes (`p75 = 133–139 s`); bus GPS beyond 3 min cannot be called fresh. |
| `ALARM_WARN_STALE_SEC` | `360` | Aligns with `p90 = 369–381 s`; warns passenger ("signal hasn't updated for 6 min") before pausing. |
| `ALARM_LOST_MIN` | `15` | `900 s` exceeds `p95` (`612–621 s`), avoiding premature alarm pauses while catching dead feeds. |
| `ALARM_STOPS_BEFORE` | `2` | Gives ~3–5 min get-ready lead time on typical urban MTC spacing. |
| `SLOW_RATIO` | `0.55` | Flags corridors running <=55% of typical speed (verified anomalies ranged `0.08–0.45`). |
| `ENABLE_DEVIATION_HINT` | `false` | Kept `OFF` by default until multi-day live MTC bus replays confirm low false-positive rates (`DEVIATION_DISTANCE_M=280`, `DEVIATION_MIN_FIXES=3`). |
| `POLL_STATUS_SEC` | `20` | Balances timely alarm/disruption polling with Reclaim `120 req/min` and 10–30 s edge caches. |
| `JOURNEY_RETENTION_HOURS` | `24` | Truthfully disclosed in **About our data**; purges planned/completed journeys after 24 hours. |
| `MAX_REPLAN_CALLS` | `4` | Caps backup planner probes so each incident check stays well under rate limits. |

### Documented Operational Limits
- MTC bus GPS positions refresh roughly every ~3 minutes (not sub-second tracking).
- Trip matching is inferred from feeds and can reassign mid-trip.
- Trip watching, Screen Wake Lock, and get-off alarms operate **only while ZTransit stays open** in the foreground (no background push notifications in v1).
- Journey planning & backup verification support **MTC buses only**; CMRL Metro appears as service notices only; no fares are shown.
- Detour alerts depend on Greater Chennai Traffic Police (`@ChennaiTraffic`) and MTC (`@MtcChennai`) posts via Reclaim; absence of a notice is reported as *"No reported detour"*, never *"road clear"*.

