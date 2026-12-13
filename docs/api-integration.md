# ZTransit API Integration Reference

All upstream endpoints listed below were verified against live servers on **2026-12-11** and **2026-12-12** (Phase 0 Chennai traffic capture). Verification status is recorded per endpoint (`VERIFIED` or `UNAVAILABLE`).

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
- **Rate Limits & Caching**: `Cache-Control: public, max-age=10`. ZTransit caches snapshots for `15000 ms` (`ZTRANSIT_RT_POLL_MS`).
- **Errors**: On `429`, `503`, or timeout, ZTransit preserves cached identifiers/stale fallback and marks realtime as `STALE` or `UNAVAILABLE` without crashing.

---

## 3. Reclaim Transit API v1 (`/transit/v1/stops`, `/transit/v1/plan`, `/transit/v1/alerts`)

- **Status**: `VERIFIED` against `https://api.reclaim.city/docs/` and `https://api.reclaim.city/transit/v1/openapi.json`
- **Provider & Attribution**: Reclaim City (`https://api.reclaim.city`, `https://maps.reclaim.city/connect/`).
- **Authentication**: None required (read-only public API, open CORS).
- **Rate Limits & Caching**: **120 requests/minute per IP**; responses include `Cache-Control: public, max-age=15` (`30s` on traffic speeds).
- **Planner Limitation (Verified)**: `/transit/v1/plan` is a timetable planner with **no avoid/exclude route or stretch parameter**. Disruption-aware rerouting uses a generate-then-verify pipeline (`server/rerouting.ts`).

### 3a. `GET /transit/v1/stops` (Landmark & Stop Lookup)
- **Parameters**: `system=mtc`, `q` (search string), `limit` (`1..25`; ZTransit uses `5`).

### 3b. `GET /transit/v1/plan` (Journey Planning)
- **Parameters**: `system=mtc`, `from`, `to`, `time` (`HH:MM` IST), `max` (`1..6`; ZTransit uses `5`).

### 3c. `GET /transit/v1/alerts` (Legacy Summary Alerts & Fleet Speeds)
- **Parameters**: `city=chennai`, `kind=alerts` or `kind=speeds`, `limit` (`1..100`).

---

## 3d. Reclaim Traffic API v1 (`/traffic/v1/chennai/alerts*`) — Incident Monitoring Poller

- **Status**: `VERIFIED` (Phase 0 live Chennai capture on **2026-12-12**)
- **Purpose**: Structured GeoJSON road-incident feed (accidents, breakdowns, closures, diversions, road works, waterlogging, traffic jams) sourced from Greater Chennai Traffic Police (`@ChennaiTraffic`) and MTC (`@MtcChennai`) via `reclaimchennai.city`.
- **Auth**: None required; ZTransit sends descriptive `User-Agent` (`ZTRANSIT_USER_AGENT`).
- **Endpoints**:
  - `GET https://api.reclaim.city/traffic/v1/chennai/alerts` (active by default; supports `state=active|upcoming|all`, `type`, `route`, `bbox`, `lat/lon/radius`, `limit`)
  - `GET https://api.reclaim.city/traffic/v1/chennai/alerts/history` (`since`, `until`, `type`, `route`, `bbox`, `offset`, `limit` up to `5000`; Chennai history begins July 2026)
- **Caching & Polling**: `Cache-Control: public, max-age=30`. ZTransit runs a single backend `IncidentPoller` (`INCIDENT_POLL_SEC=60` default), honors `Cache-Control` `max-age` and HTTP `429` `Retry-After` with exponential backoff + jitter, and logs every poll in API Inspector (`feature = traffic_chennai_alerts`).
- **5-Indicator Freshness Model** (`server/incidents.ts`):
  1. `freshness.ok` (`boolean` — whether provider refresh succeeded; `false` means last good copy → `STALE`, clearing paused)
  2. `freshness.source_updated` (Unix seconds when provider data last changed; unchanged with `ok: true` remains `CURRENT`)
  3. `freshness.fetched` (Unix seconds when provider served/fetched upstream)
  4. `last_successful_poll` (ZTransit's last valid HTTP 200 poll; exceeding `FEED_MAX_POLL_AGE_SEC=300` marks `UNAVAILABLE`)
  5. `first_seen_at` (ZTransit's first local detection timestamp per incident)
- **Lifecycle State Machine**:
  - `NEW` → `ACTIVE` → `NOT_RETURNED` ("No longer returned as active — clearance not confirmed") → `CLEARED_INFERRED` / `EXPIRED` ("Reported incident no longer listed as active"), with `REAPPEARED → ACTIVE`.
  - Moving out of `NOT_RETURNED` to `CLEARED_INFERRED` requires `CLEAR_MISSED_POLLS` (`2` default) consecutive **qualifying** polls (`ok === true && freshness.ok === true`) **plus** verification against `GET /traffic/v1/chennai/alerts?state=all`. Passing `end` timestamps while still returned emit `END_PASSED_REASSESS` only (never premature clearance).
- **Geometry & Attribution**: Parses `Point`, `LineString`, `MultiLineString`, and `GeometryCollection` (`[lon, lat]` GeoJSON converted to `[lat, lon]`). UI and API preserve `Greater Chennai Traffic Police (@ChennaiTraffic), MTC (@MtcChennai) via reclaimchennai.city` attribution and `source_url` links.

---

## 4. Reclaim CMRL Service Alerts (GTFS-RT)

- **Status**: `VERIFIED`
- **Endpoint**: `GET https://metro.reclaim.city/rt/chennai/service_alerts.pb` (and `status.json`)
- **Format**: GTFS-Realtime `FeedMessage` protobuf (`Alerts` entity).

---

## 5. Open-Meteo Weather Forecast

- **Status**: `VERIFIED`
- **Endpoint**: `GET https://api.open-meteo.com/v1/forecast` (Chennai `13.0827, 80.2707`, 10-minute server cache, CC BY 4.0).

---

## 6. OpenStreetMap Nominatim (Geocoding Fallback)

- **Status**: `VERIFIED`
- **Endpoint**: `GET https://nominatim.openstreetmap.org/search` (Chennai bounded `viewbox`, 1 req/sec serialized limiter, cached in SQLite `geocode_cache`, compliant `User-Agent`).

---

## 7. CUMTA Open Data Portal (`opendata.cumta.org` / `test.cumta.org`)

- **Status**: `UNAVAILABLE` (verified unreachable from runtime; recorded honestly in `data_sources`).

---

## 8. ZTransit Incident, Route-Mapping, Monitoring, Rerouting & SSE Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/incidents/feed-status` | `GET` | Returns the 5 freshness indicators, `CURRENT`/`STALE`/`UNAVAILABLE` state, active/not-returned counts, silence notice, and attribution. |
| `/api/incidents` | `GET` | Lists tracked SQLite incidents (`city`, `state`, `type`, `bbox`, `include_cleared`, `include_replay`, `include_events`). Replay rows excluded unless `include_replay=true` and `ENABLE_REPLAY=true`. |
| `/api/admin/route-mapping` | `GET` | Returns provider `route_ids` → GTFS mapping coverage (`mappedPct`), matched variants, and `unmapped_provider_routes` diagnostics. |
| `/api/admin/route-mapping/sync` | `POST` | Re-runs compound token splitting & exact/normalized/alias mapping against stored incidents. |
| `/api/monitor` | `POST` | Starts private journey monitoring (requires `consentAccepted: true`). Stores SHA-256 token hash only; returns random 64-hex token and initial impact assessment. |
| `/api/monitor/:token` | `GET` | Returns monitored journey state, feed freshness, impacts, and consolidated banner. `404` if missing/expired. |
| `/api/monitor/:token/impacts` | `GET` | Returns passenger-visible `HIGH`/`MEDIUM` impacts (filters `LOW` diagnostic proximity matches) and evidence. |
| `/api/monitor/:token/boarded` | `POST` | Records `"I've boarded"` (`legIndex`) and optional coordinates to prevent alerts/replans behind the passenger. |
| `/api/monitor/:token/pause` / `resume` / `cancel` / `dismiss` | `POST` | Lifecycle & banner dismissal controls without deleting audit history; `dismiss` suppresses repeated banners for unchanged alerts. |
| `/api/monitor/:token` | `DELETE` | Hard-deletes the monitored journey and its assessments immediately. |
| `/api/monitor/:token/alternatives` | `POST` | Runs forward-only `generateAndVerifyAlternatives` (`MAX_REPLAN_CALLS=4`), verifies every candidate leg, separates `uncertainAlternatives`, and reports rejected reasons. |
| `/api/monitor/:token/accept` | `POST` | Passenger-confirmed switch: marks `v1` `COMPLETED`, creates `v2` (`parent_id = v1.id`), issues new token, and immediately assesses `v2`. |
| `/api/monitor/:token/stream` | `GET` | Token-authenticated SSE stream sending `connected`, `impact:updated`, `incident:lifecycle`, `journey:updated`, and 25s heartbeat comments. |
| `/api/dev/replay` (`POST` / `DELETE`) | `POST` / `DELETE` | Gated by `ENABLE_REPLAY=true` in production (`403` otherwise). Injects isolated `REPLAY — not live` GeoJSON fixtures (`reclaim_traffic_replay`). |
