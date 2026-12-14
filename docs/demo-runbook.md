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

---

## Walkthrough 6: Live Journey Companion (v1 — Boarding to Alighting)

1. **Plan & Start**:
   - Plan any MTC bus journey in **Planner** (`/`) and select an option.
   - Click **Start live companion** on the selected journey card (navigates to `/companion` sharing the same journey via `TransitContext`).
   - Confirm consent and click **Start live companion**.
   - **Expected**: Dismissible 3-line **How this works** sheet explains **Live** vs **Expected** vs **Timetable**. Glance layer displays 1 clear instruction, 1 status badge, 3 key facts (Arrival in 12h IST AM/PM, Stops left, Board at), and 1 sticky thumb-reachable primary CTA (`I'm at the stop`).
2. **Right Bus? ("What to look for") & Boarding**:
   - Tap **I'm at the stop**.
   - Inspect **What to look for** showing up to 3 approaching buses with board sign, AC/Electric/Low-floor/Ladies-only tags, and interactive **Low-floor** and **Ladies only** filter buttons.
   - Tap **I'm on this bus** on a listed bus (vehicle-level binding) or **I'm on the bus (not listed)** (route-level binding).
3. **Calm Riding, Manual Fallback & Progressive Disclosure**:
   - Notice the map displays only the active leg and bound bus by default (no city-wide alert clutter).
   - Expand **Details, stops & tools** to view upcoming stops, test **Pick my stop** (works without GPS), optionally toggle **Phone GPS**, **Stop chime**, or **Keep awake** (Screen Wake Lock).
4. **Disruptions, Alternatives & Clean End**:
   - Tap **Check alternatives** to inspect verified alternative buses and optionally **Switch to this journey** (bumps journey version and clears old bus bindings immediately).
   - Tap **End journey** (or **Cancel tracking**): stops SSE, clears bindings, scrubs passenger GPS, and saves a local-only entry with an explicit delete button.
5. **Developer Layer Separation**:
   - Confirm **API Inspector** is not in the primary top navigation bar for passengers, and remains accessible via **For developers: API Inspector** in the Footer and inside **Sources** (`/sources`).

---

## Walkthrough 7: Simple Public App End-to-End Demo ("You Travel. ZTransit Watches.")

1. **Two Main Destinations + Header Bell & More**:
   - Open `/` (**Plan**) and confirm only two primary navigation items exist (**Plan** and **Buses**), plus the **Bell** icon (journey alerts) and **More** menu (`⋮`) in the top header, and a persistent attribution line at the bottom.
   - Open **More** → verify Language (`English` / `தமிழ்`), Theme (`Light` / `Dark`), Reduce motion, **Routes & stops directory**, **About our data** (truthful 24-hour retention & honest limits), and **For developers** (`API Inspector`, `Feed health & coverage`, `Live fleet explorer`).
2. **Destination-First Plan & Data-Driven Hubs (`/`)**:
   - Tap the **Destination** field: see up to 4 **Busy bus hubs** loaded dynamically from SQLite (`GET /api/places/suggest?kind=quick&limit=4`). Origin stays clean (**Near me**) and asks geolocation only when explicitly tapped.
   - Pick an origin and destination (e.g. a stop served by `21G` -> `Guindy` / `M.G.R. Central`), then click **Find buses**.
   - Confirm clean arrival-ranked options with at most one quiet status line (only when relevant) and primary button **Track my bus**.
3. **Unified Track My Bus & Get-Off Alarm (`/buses`)**:
   - Click **Track my bus** — navigates directly to **Buses** (`/buses`) in active Track view (no re-search, no consent wall).
   - View 1 hero sentence, 3 key facts (`Arrival`, `Stops to go`, `Board at` / `Next stop`), candidate buses reaching the destination, and one-tap **I'm on this bus**.
   - Toggle **Alert me 2 stops before [stop]** ON: verify chime starts from user tap, Screen Wake Lock activates while open, and status badge shows **Alarm on - keep ZTransit open** (warning at `>= 360s` stale signal, pausing at `>= 900s` with **Use my location** and **Pick my stop** fallbacks).
   - Tap **What to look for** / **All stops** / **Map** toggles on demand; confirm `"No reported detour on this route right now"` appears only inside **What to look for** (never `"road clear"`).
4. **Incident Replay (`REPLAY — not live`), Bell Badge & Verified Backup Switch**:
   - Start local server with `ENABLE_REPLAY=true npm run dev`.
   - Open **More → For developers → API Inspector** (`/inspector`) in another tab and click **Seed Replay Sample (REPLAY — not live)** in the gated Developer Replay panel.
   - Return to `/buses` (Track view) and wait for the 20s `/api/journeys/:id/status` poll (or refocus the tab):
     - Header **Bell** displays count badge and clicking it highlights the journey's alert first + link to **City road updates** (`/alerts`).
     - A single plain banner appears: `"Detour reported near ..."` with **See another bus** and **Keep my bus**.
   - Click **See another bus**: backend runs `GET /api/journeys/:id/backup` rejecting affected routes/legs and validating destination reachability, showing one verified option labelled `"Checked against reported detours"` (or `"No suitable alternative found right now."`).
   - Click **Switch to this bus**: bumps journey `version`, clears old bus bindings, and keeps watching + alarm locked to the new trip.
   - Click **Clear Replay** in `/inspector` and confirm `"No longer listed as active. We can't confirm the road is clear."` / bell clears on next poll.
5. **Browse Buses Without a Plan (`/buses` after ending trip)**:
   - Tap **I've arrived** or **End trip** (saves optional device history with **Remove** / **Clear all**).
   - Search a bus number (e.g. `21G`) or stop name in the **Buses** search box (`GET /api/buses/search`), pick a live bus (`GET /api/buses/:vehicle/track`), open **All stops**, and tap any stop to arm the browse-mode get-off alarm.
6. **City Road Updates (`/alerts`)**:
   - Open via **Bell → City road updates**. Filter by **All / Detours / Traffic / Slow roads**, tap a card to focus its `LineString` / `GeometryCollection` / `Point` on the map, and expand **Why am I seeing this?** or **Read the original notice**.


