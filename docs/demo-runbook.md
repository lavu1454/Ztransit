# ZTransit Demo Runbook (Verified Real Chennai Journeys)

All stops, routes, and coordinates below were verified directly against the imported Chennai MTC (`chennai-one-2026-10-17+loopfix-2026-12-06`) and CMRL (`chennai-one-2026-10-17+cumta`) SQLite GTFS databases.

## Prerequisites
1. Start the server (`npm run dev`).
2. Verify `/api/health` returns `stopsCount >= 4128` (`3834` MTC + `294` CMRL) and `routesCount >= 1138`.

## Walkthrough 1: Disambiguated Journey Plan (`T. Nagar` -> `M.G.R. Central`)
1. Open the **Planner** tab (`/`).
2. In **Origin**, type `Pondy Bazaar` and click **Find**.
   - Confirm one of the canonical GTFS stops (e.g., `mtc:S01027`, `13.0402, 80.2335`).
3. In **Destination**, type `M.G.R. Central` and click **Find** (or type `Marina Beach` to exercise the OpenStreetMap Nominatim geocoding fallback!).
4. Click **Find Routes**.
   - **Expected**: Reclaim `/transit/v1/plan` returns real itineraries (e.g. `11M` or `11G` from `Pondy Bazaar` to `Pallavan Salai`), sliced GTFS `shape_points` are drawn on the Leaflet map, and live matched buses for that route appear on the map and in the **Matched Live Buses** drawer.
5. Toggle **AC** or **Electric** filters above the map to verify `vehicles_info.json` capability filtering.
6. Switch the top-right language button to **தமிழ்** and confirm UI labels update without clearing your selected journey.

## Walkthrough 2: Route Details, Ordered Stops & Delay Analytics (`21G`)
1. Click **Bus 21G** from a journey leg or navigate to **Routes** (`/routes`) and search `21G`.
2. Inspect `mtc:21G` (`ISLAND GROUND To KILAMBAKKAM BUS TERMINUS`):
   - **Expected**: Direction 0 shows 51 ordered stops and 277 shape points; Direction 1 shows 50 ordered stops and 294 shape points.
   - **Reliability Box**: Shows the exact persisted count of `realtime_observations` (`n / 5` minimum threshold) and calculation method.

## Walkthrough 3: Date-Aware Departure Board & Ghost-Bus Indicator (`mtc:S01027`)
1. Click **Pondy Bazaar** (`mtc:S01027`) on the route stop list or open **Stops** (`/stops`) and select `Pondy Bazaar (S01027)`.
2. Inspect departures:
   - Live matched trips show **LIVE** or **PREDICTED** with `delaySec` and vehicle ID.
   - Scheduled trips with no matching vehicle/update in the active window (when RT feed is `LIVE`) are flagged with **Ghost-bus watch** and explicit evidence.
3. Change the **Service date** to a future date (e.g. `2026-12-20`) and confirm the board switches cleanly to **SCHEDULED** without mixing today's live GPS onto a future date.

## Walkthrough 4: Alerts, Speeds, Weather & Mandatory API Inspector
1. Open **Alerts** (`/alerts`) to inspect active Chennai Traffic Police / MTC diversion alerts (including affected route IDs), CMRL Metro alert status, MTC fleet hourly speeds (`km/h`), and Open-Meteo rain advisory.
2. Open **API Inspector** (`/inspector`), click **Run Live Probe**, and inspect raw JSON and decoded GTFS-Realtime protobuf (`vehicle_positions.pb`, `trip_updates.pb`, `service_alerts.pb`) side-by-side with HTTP status, latency (ms), cache headers, and ZTransit's processed summary.
3. Open **Sources** (`/sources`) to confirm GTFS SHA-256 checksums, service validity (`20260101 -> 20271231`), and CUMTA's honest `UNAVAILABLE` status.
