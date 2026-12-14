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

---

## 9. Multi-Source Real-Time Traffic, Bus Deviation, Construction & Coverage Endpoints

See [`docs/multi-source-audit-report.md`](./multi-source-audit-report.md) for the complete Phases A–I multi-source audit, two-pass live verification evidence (`docs/samples/live-audit-results.json`), the verified Island Grounds → IOC LC2A/Broadway case study, optional keyed provider matrix (TomTom / HERE / Google), and Render Free persistence assessment.

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/traffic/speeds` | `GET` | Returns road-segment speed telemetry derived from live MTC bus GPS (`reclaim_traffic_speeds`). Supports `bbox`, `band`, `min_samples`, `anomalies_only=true`, and `limit`. |
| `/api/traffic/near` | `GET` | Queries live road-segment speeds within `radius` meters of `lat`/`lon` (max `10000` m), with `feedStatus` and average speed summary. |
| `/api/deviations` | `GET` | Lists MTC GTFS-RT bus GPS operational deviations (`INFERRED`, strictly separated from official advisories). Supports `route`, `tier`, `only_active`, and `limit`. |
| `/api/construction` | `GET` | Lists long-term Chennai construction & roadwork sites sourced from OpenStreetMap Overpass (`osm_overpass_construction`), degrading honestly to `STALE`/`UNAVAILABLE` when public Overpass mirrors rate-limit or time out. Supports `bbox` and `limit`. |
| `/api/disruptions` | `GET` | Unified, deduplicated, corroborated multi-source disruption feed merging Reclaim official advisories, CMRL GTFS-RT service alerts, inferred MTC bus GPS deviations, severe road-segment slowdowns, and OSM construction. Supports `include_replay`, `kind`, `tier`, `route`, `bbox`, and `limit`. |
| `/api/coverage` | `GET` | Returns the Chennai real-time corridor coverage matrix, live provider freshness/status, GTFS network summary (MTC + CMRL), documented blind spots (including Island Grounds ↔ IOC LC2A bridge work), and optional keyed credential diagnostics. |

---

## 10. Live Journey Companion Endpoints (v1)

All companion endpoints require an active journey bearer token (`Authorization: Bearer <token>`, `x-monitor-token`, or `?token=` for `EventSource` SSE). Tokens are stored exclusively as SHA-256 hashes in SQLite and kept strictly in React memory on the client (never written to `localStorage`).

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/journeys/:id/start` | `POST` | Starts a consent-gated Live Journey Companion session from a planned journey (`consentAccepted: true` required). Returns `{ token, journeyId, snapshot }` and logs `JOURNEY_STARTED`. |
| `/api/journeys/:id/companion` | `GET` | Aggregated companion snapshot: step state, active leg, bus/trip binding, tracking confidence (`HIGH`/`MEDIUM`/`LOW`/`NONE`), boarding candidates (shared 20s departures cache), remaining stops, transfer risk, remaining-leg disruption impacts, reliability (when `n >= 5`), and warnings. |
| `/api/journeys/:id/at-stop` | `POST` | Marks passenger as arrived at boarding stop (`WAITING_AT_STOP`) and refreshes live boarding candidates. |
| `/api/journeys/:id/board` | `POST` | Binds the passenger to a chosen bus (`mode: "VEHICLE"`, `{ vehicleId, tripId }`) or route-level tracking (`mode: "ROUTE_ONLY"`), transitions to `BOARDED`/`IN_TRANSIT`, and syncs `boarded_leg_index` so passed legs stop alerting. |
| `/api/journeys/:id/manual-stop` | `POST` | Manual passenger actions (`action`: `PICK_STOP`, `MISSED_BUS`, `NEXT_LEG`, `ARRIVED`) for GPS-free stop tracking, missed-bus recovery, transfer advancement, or trip completion. |
| `/api/journeys/:id/location` | `POST` | Optional opt-in passenger phone GPS update (`{ lat, lon, accuracyM }`). Flags `POOR_GPS_ACCURACY` when `accuracyM > 150` m and never auto-snaps stops on poor fixes. |
| `/api/journeys/:id/alternatives` | `POST` | Generates and verifies forward-only alternative bus journeys from the next valid stop via `generateAndVerifyAlternatives`, saving the top standby alternative. |
| `/api/journeys/:id/accept-alternative` | `POST` | Switches to a passenger-confirmed alternative (`{ option }`), bumps journey `version`, marks previous version `COMPLETED`, deletes ALL old `journey_legs_binding` rows, and returns the new `{ token, previousJourneyId, snapshot }`. |
| `/api/journeys/:id/end` | `POST` | Ends tracking (`{ reason: "COMPLETED" | "CANCELLED" }`), deletes bus bindings, scrubs stored passenger GPS coordinates, and stops all alerts immediately. |
| `/api/journeys/:id/stream` | `GET` | Token-authenticated SSE stream pushing `companion:snapshot` updates with 25-second heartbeats; client automatically falls back to 20s polling if disconnected. |

---

## 11. Simple Public App Thin Aggregation Endpoints (Phases 2–7)

Built atop the companion, incident, route-mapping, and GTFS layers without duplicating business logic.

| Endpoint | Method | Parameters / Body | Real Sample / Response Shape & Status Codes |
| :--- | :--- | :--- | :--- |
| `/api/places/suggest` | `GET` | `kind=quick\|hub`, `limit` (`1..4`, clamped) | `{ "kind": "hub", "source": "SQLite GTFS (grouped by nearby same-name stops)", "count": 4, "places": [{ "name": "Parrys Corner", "servingRoutesCount": 200, "groupedStopsCount": 14 }] }`. Zero hard-coded lists. |
| `/api/journeys/:id/status` | `GET` / `POST` | Header `Authorization: Bearer <token>` (or `POST` body `{ sharedJourney }` for restart auto-restore) | `{ "snapshot": {...}, "alarm": { "enabled": true, "status": "ON\|STALE_WARN\|PAUSED\|OFF", "pauseReason": null\|"BUS_NOT_SEEN"\|"TRACKING_LOST"\|"FEED_UNAVAILABLE"\|"MANUAL_MODE", "staleWarnSec": 360, "lostMin": 15 }, "skippedStop": { "skipped": false, "stopName": null }, "speedHint": null\|{...}, "deviationHint": null, "ghostNote": false, "longRunningDiversionNote": null, "pollIntervalSec": 20 }`. Returns `404` if missing/expired, `503` if upstream unavailable. |
| `/api/journeys/:id/alarm` | `POST` | Bearer token + `{ enabled, targetStopId?, targetStopName?, stopsBefore? }` | Updates `journey_companion_state` alarm target and returns fresh `JourneyStatusResponse` (`200`), `401` without token, `404` if expired. |
| `/api/journeys/:id/dismiss` | `POST` | Bearer token + `{ assessmentId? }` | Suppresses repeat banner notifications for an unchanged incident (`{ "ok": true, ...snapshot }`). |
| `/api/journeys/:id/backup` | `GET` | Bearer token | Runs `fetchCompanionAlternatives` (forward-only `MAX_REPLAN_CALLS=4`, verifying destination stop & incident exclusion). Returns `{ "journeyId": "...", "alternative": {...}\|null, "candidatesChecked": 3, "rejectedCount": 1, "messageCode": "FOUND"\|"NO_SUITABLE_ALTERNATIVE", "isReplay": false }`. |
| `/api/journeys/:id/accept` | `POST` | Bearer token + `{ option }` | Creates `version+1` (`acceptedAlternativeOf`), clears all old `journey_legs_binding` rows, rebinds alarm & watching, returns `{ token, previousJourneyId, snapshot, status }` (`200`), or `400`/`404`. |
| `/api/buses/search` | `GET` | `q` (bus number or stop name) | Searches MTC GTFS `routes` (limit 8) and `stops` (limit 12) together: `{ "query": "21G", "routes": [...], "stops": [...] }`. |
| `/api/buses/:vehicle/track` | `GET` | Path `:vehicle`, optional `stopId`, `destStopId`, `route` | Returns `LiveBusTrackerResponse` with stop timeline, ETA kind, active alerts (`200`), `404` if vehicle not sending live signal, `503` on upstream failure. |

---

## 12. Required Provider Attributions & Licences Summary

- **Transit & Road Incidents**: Greater Chennai Traffic Police (`@ChennaiTraffic`) and Metropolitan Transport Corporation (`@MtcChennai`) via [Reclaim Chennai](https://reclaimchennai.city) (`api.reclaim.city`, `maps.reclaim.city`, `metro.reclaim.city`). Public read-only endpoints; CMRL GTFS static data `ODbL`; MTC static GTFS derived from Chennai One MTC feed (`reclaimchennai/ChennaiGTFS`).
- **Map Geocoding & Construction Overlays**: OpenStreetMap contributors (`ODbL`) via Nominatim (`1 req/s` throttled, cached in SQLite) and Overpass API.
- **Weather Forecast**: [Open-Meteo](https://open-meteo.com/) Forecast API (`CC BY 4.0`), 10-minute server cache.
- **Map Tiles**: OpenStreetMap standard tiles (`ODbL`), or optional server-proxied CARTO / MapTiler tiles when configured via `.env`.


