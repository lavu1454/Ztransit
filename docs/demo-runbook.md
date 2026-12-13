# ZTransit Demo Runbook (Live Chennai Transit + Incident-Aware Monitoring & Rerouting)

All stops, routes, and coordinates below were verified directly against the imported Chennai MTC (`chennai-one-2026-10-17+loopfix-2026-12-06`) and CMRL (`chennai-one-2026-10-17+cumta`) SQLite GTFS databases, and Reclaim City Traffic API v1 (`/traffic/v1/chennai/alerts`).

## Prerequisites & Deployment Environment Notes

1. Start the server locally (`ENABLE_REPLAY=true npm run dev` to enable the clearly labelled **`REPLAY — not live`** demo tools) or verify production health (`GET /api/health`).
2. Verify `/api/health` returns `stopsCount >= 4128` (`3834` MTC + `294` CMRL), `routesCount >= 1138`, and `gtfsReady: true`.
3. **Local Persistent SQLite vs. Render Free Plan Behavior**:
   - **Local (`data/ztransit.db`)**: GTFS tables, route mappings, stored incidents, and monitored journeys persist across restarts; `IncidentPoller` resumes automatically without duplicating incidents or notifications.
   - **Render Free Web Service**: Ephemeral container filesystem without persistent disk. On startup/wake, ZTransit auto-downloads and re-ingests GTFS (`mtc.zip`, `chennai-metro.zip`), initializes schema, starts the 60s `IncidentPoller`, and syncs route mappings automatically; browser `localStorage` tokens for pre-sleep sessions will report session expiration (`404`) cleanly if container storage wiped on restart.
   - **Replay Guard**: In production (`NODE_ENV=production`), `ENABLE_REPLAY` defaults to disabled (`403` on `/api/dev/replay`) unless explicitly set `ENABLE_REPLAY=true`.

---

## Walkthrough 1: Disambiguated Journey Plan (`T. Nagar` -> `M.G.R. Central`)
1. Open the **Planner** tab (`/`).
2. In **Origin**, select `Pondy Bazaar` (`mtc:S01027`, `13.0402, 80.2335`).
3. In **Destination**, select `M.G.R. Central` (or search `Marina Beach` to exercise Nominatim geocoding fallback).
4. Click **Find Routes**.
   - **Expected**: Reclaim `/transit/v1/plan` returns real itineraries, sliced GTFS `shape_points` are drawn on the Leaflet map, and live matched buses appear on the map and in **Matched Live Buses**.
5. Toggle **AC** or **Electric** filters above the map to verify `vehicles_info.json` capability filtering.
6. Switch the top-right language button to **தமிழ்** and confirm UI labels update without clearing your selected journey.

---

## Walkthrough 2: Route Details, Ordered Stops & Delay Analytics (`21G`)
1. Click **Bus 21G** from a journey leg or open **Routes** (`/routes`) and search `21G`.
2. Inspect `mtc:21G` (`ISLAND GROUND To KILAMBAKKAM BUS TERMINUS`):
   - **Expected**: Ordered stop list, sliced geometry, and persisted `realtime_observations` reliability counter (`n / 5` minimum threshold).

---

## Walkthrough 3: Date-Aware Departure Board & Ghost-Bus Indicator (`mtc:S01027`)
1. Open **Stops** (`/stops`) and select `Pondy Bazaar (S01027)`.
2. Inspect departures: live matched trips show **LIVE** or **PREDICTED**; unmatched scheduled departures during a `LIVE` window show **Ghost-bus watch**.
3. Change the **Service date** to a future date (e.g. `2026-12-20`) and confirm the board switches cleanly to **SCHEDULED**.

---

## Walkthrough 4: Live Traffic Poller, 5-Indicator Freshness, Route Mapping & API Inspector
1. Open **Alerts** (`/alerts`):
   - Inspect **Chennai Traffic Poller Status & 5-Indicator Freshness** (`freshness.ok`, `source_updated`, `fetched`, `last_successful_poll`, tracked counts, and attribution). Confirm `CURRENT` status (color + icon + text) when `ok: true`, even if `source_updated` hasn't changed recently.
   - Inspect **Tracked Incident Lifecycle** cards (`NEW`, `ACTIVE`, `NOT_RETURNED`, `CLEARED_INFERRED`) and red road-stretch/point overlays on the map.
2. Open **API Inspector** (`/inspector`):
   - Inspect **Provider Route ID -> GTFS Route Mapping Coverage** (`99.42%` across real Phase 0 tokens; e.g., `517/520` mapped; unmapped tokens such as `578T`, `133`, `P570S` listed transparently).
   - Select filter **Chennai Traffic Alerts Poller** (`traffic_chennai_alerts`) and click **Run Live Probe** to view the raw GeoJSON `FeatureCollection` alongside ZTransit's parsed summary.
3. Open **Sources** (`/sources`) to confirm GTFS SHA-256 checksums, Reclaim Chennai Traffic attribution, and CUMTA's honest `UNAVAILABLE` status.

---

## Walkthrough 5: Incident-Aware Journey Monitoring, Verified Rerouting & Lifecycle Follow-Up (`REPLAY — not live`)

Real traffic accidents may not happen during a live demo window. Use gated Replay mode (`ENABLE_REPLAY=true`) — every replay banner, badge, and map overlay is strictly labelled **`REPLAY — not live`** and isolated from live Chennai alerts.

1. **Plan a Bus Journey Involving Route `21G`** (e.g., **Broadway / Island Ground** -> **T. Nagar / Guindy**, or select any itinerary containing **Bus `21G`** on the Planner).
2. **Start Private Consent-Gated Monitoring**:
   - In the **Monitor this journey for traffic disruptions** box below Travel Conditions, check the consent box and click **Replay Demo Monitor (REPLAY — not live)**.
   - **Expected**:
     - Backend hashes the 32-byte random token with SHA-256 (returns token to `localStorage`; no name, phone, or account stored).
     - Status strip shows **`ACTIVE MONITORING · v1`**, **`FEED CURRENT`**, **`REPLAY — not live`**, and **`Live stream connected`** (SSE `/api/monitor/:token/stream`).
     - Notice **Relevant alerts only** toggle above the map defaults ON when a journey is selected.
3. **Trigger Real Historical Chennai Incident Fixture**:
   - Open **Alerts** (`/alerts`) in a second tab (or before starting replay) and click **Seed Chennai Historical Replay (21G / 47D)** in the `REPLAY — not live` panel. This injects the real Phase 0 historical captures (`Victoria Hostel Road (Chepauk)` Point and `Pinjala Subramanian Street` `GeometryCollection` intersecting `21G`).
   - **Expected on Planner**:
     - Without refreshing the page, SSE pushes `impact:updated` to `<JourneyMonitorPanel>`.
     - One consolidated plain-language banner appears: **"Possible disruption on your journey"** · `Impact: Likely affected (HIGH)` · **`Delay: unknown`** · `[View alternatives]` `[Keep original]` `[Dismiss]`. (No raw `route_ids`, GeoJSON, or fake delay minutes are shown; full evidence and `source_url` links live in the expandable **Freshness & evidence details** drawer.)
4. **Compare & Accept a Verified Bypass Alternative**:
   - Click **View alternatives**.
   - **Expected**: Backend calls `generateAndVerifyAlternatives` (`MAX_REPLAN_CALLS <= 4`), rejects any candidate still using `21G` or intersecting the incident stretch, separates `STALE`/`UNAVAILABLE`/proximity options into `Uncertain`, and lists verified clean routes labelled **"Checked against reported incidents — no reported incident found"** with arrival time delta (`+X min` / `-X min`), transfers, and walking minutes.
   - Click **Accept alternative** on the top verified bypass option.
   - **Expected**: `POST /api/monitor/:token/accept` marks `v1` `COMPLETED`, switches the active journey and map route to **`v2` (`parentId = v1.id`)**, and immediately monitors `v2` over SSE.
5. **Follow-Up Lifecycle Transition (`NOT_RETURNED` -> `CLEARED_INFERRED`)**:
   - On **Alerts** (`/alerts`), click **Simulate 2 Fresh Empty Polls (CLEARED_INFERRED)** (or trigger 1 empty poll first for `NOT_RETURNED`).
   - **Expected**: After 1 qualifying miss, active journeys receive `NOT_RETURNED` ("No longer returned as active — clearance not confirmed"). After 2 consecutive qualifying misses, `incident:lifecycle` pushes **"Reported incident no longer listed as active — original route may be usable again"** (never claiming confirmed clearance or "road open").
6. **Hard Delete & Privacy Check**:
   - Click **Delete journey** on `<JourneyMonitorPanel>`.
   - **Expected**: `DELETE /api/monitor/:token` hard-deletes the row and assessments from SQLite and clears browser `localStorage`.
