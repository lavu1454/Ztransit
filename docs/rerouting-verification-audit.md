# ZTransit Final Real-World Rerouting Verification & Coverage Hardening Audit

**Branch**: `feat/incident-monitoring`  
**Audit Date**: 2026-12-13  
**Scope**: Complete end-to-end passenger journey planning, monitoring, disruption detection, multi-source alternative verification, alternative switching (`v2`), SSE/polling reliability, and infrastructure realities.

---

## 1. Independent Audit Findings (7 Concrete Defects Found & Fixed)

An independent code audit of `server/rerouting.ts`, `server/monitoring.ts`, `server/incidents.ts`, `server/routeMapping.ts`, `server/multiSource.ts`, `server/trafficSpeeds.ts`, `server/busDeviations.ts`, `server.ts`, `src/components/JourneyMonitorPanel.tsx`, and `src/pages/PlannerPage.tsx` identified 7 concrete verification and UX defects — all resolved:

1. **Unmapped bus routes & missing GTFS road shapes silently passed as clear** (`server/rerouting.ts`):
   - *Before*: Candidate bus legs with an unmapped `canonicalRouteId` or missing GTFS shape geometry (`shapeCoords.length < 3`) passed verification with no penalty.
   - *Fix*: Added `checkBusLegRouteMapping()` and shape presence gating. Unmapped routes or missing corridor shapes now fail closed to `UNVERIFIED_INSUFFICIENT_COVERAGE`.
2. **Long-running construction with uncertain or passed `endTs` was silently dropped** (`server/monitoring.ts`, `server/rerouting.ts`):
   - *Before*: Incidents whose initial `endTs` had passed were excluded by `timeOverlap` even while remaining `ACTIVE` in the feed, and OSM Overpass construction ways were not checked during rerouting.
   - *Fix*: Added `isLongRunningConstructionIncident()`, exposed `endReassessedAt` on `StoredIncidentRecord`, treated active long-running construction / reassessed incidents as open-ended (`effectiveEndOpen`), and added OSM Overpass construction way corridor checks to rerouting.
3. **Metro and walking legs skipped completely** (`server/rerouting.ts`, `server.ts`):
   - *Before*: `if (leg.mode !== 'BUS') continue` allowed Metro and long walking legs to pass as verified clear without checking CMRL service alerts or disclosing missing live train/pedestrian coverage.
   - *Fix*: `POST /api/monitor/:token/alternatives` now passes live CMRL alerts from `getAllAlerts()`. Matched CMRL alerts classify a candidate as `KNOWN_DISRUPTION`; Metro legs without live train telemetry and walking legs `>= 10 min` (or `>= 700 m`) explicitly classify as `UNVERIFIED_INSUFFICIENT_COVERAGE`.
4. **Road-speed corridor coverage and moderate slowdowns were unchecked** (`server/rerouting.ts`):
   - *Before*: Rerouting only checked `SEVERE` anomalies without verifying whether the candidate corridor actually had measured bus-probe speed coverage (`busesLastHour >= 3`).
   - *Fix*: Added `getRawSpeedSegmentsInMemory()` corridor coverage checking. Corridors with zero qualifying road-speed samples when the speed feed is `CURRENT` are flagged as `UNVERIFIED_INSUFFICIENT_COVERAGE`.
5. **Affected candidates were silently discarded** (`server/rerouting.ts`):
   - *Before*: Candidates with disruptions were dropped via `continue`, leaving passengers with no ranked risk-labeled fallback options when every alternative was affected.
   - *Fix*: All checked candidates are now returned with full structured `CandidateAlternativeVerification` in `alternatives`, `uncertainAlternatives`, `affectedAlternatives`, and `allCandidates`. When zero verified-clear options exist, ZTransit keeps the original journey and surfaces the best available options with explicit risk labels.
6. **False-clear green banner & missing auto-reroute in passenger UI** (`src/components/JourneyMonitorPanel.tsx`):
   - *Before*: Displayed `"No reported incidents currently match your remaining bus legs."` even when the traffic feed was `STALE`/`UNAVAILABLE` or when multi-source telemetry flagged an inferred bus diversion/severe congestion. Alternatives also required a manual click to generate.
   - *Fix*: Replaced false-clear green state with honest degraded/telemetry warning states, added automatic alternative generation upon disruption detection (`autoFetchedKeyRef`), added `feed:status` SSE event handling, upgraded `AlternativeCard` to display 5-state badges + conflicts + unverified segments + expandable evidence, added post-switch `v2` confirmation notice, and sanitized external incident links to `http:`/`https:`.
7. **Failed live traffic polls did not notify SSE clients** (`server/incidents.ts`, `server/monitoring.ts`):
   - *Before*: `ingestTrafficAlertsPoll()` skipped `incidentIngestedListeners` when `fetchOk` was false, leaving connected SSE clients without a `feed:status` degradation event.
   - *Fix*: Failed polls now emit listeners and `reassessAllMonitoredJourneys()` broadcasts `event: feed:status` whenever `feedStatus !== 'CURRENT'`.

---

## 2. Five-State Candidate Alternative Verification Model

Every candidate returned by `POST /api/monitor/:token/alternatives` carries a `verificationCode: AlternativeVerificationCode` and a full `verification: CandidateAlternativeVerification` object (`shared/types.ts`). States `B`, `C`, `D`, and `E` are **never** presented as `A`:

| State | Code | Meaning & Rules |
|---|---|---|
| **A** | `VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES` | No known/likely conflicts found across fresh primary sources, all bus routes mapped in GTFS, corridor shapes present, measured speed coverage present, and no unverified Metro/long-walk legs. Still bounded to checked sources — never claims universal clearance. |
| **B** | `KNOWN_DISRUPTION` | Overlaps an active official traffic incident (`HIGH`/`MEDIUM`), reuses an affected route/stretch, or matches an active CMRL Metro service alert. |
| **C** | `LIKELY_DISRUPTION` | Overlaps an active sustained MTC bus GPS operational diversion (`INFERRED`), a `SEVERE` road-speed slowdown, or an OSM Overpass construction way. |
| **D** | `UNVERIFIED_INSUFFICIENT_COVERAGE` | No confirmed conflict, but at least one bus route is unmapped, GTFS shape is missing, corridor lacks qualifying bus-probe speed coverage (`busesLastHour < 3`), or candidate relies on Metro/long walking segments without live coverage. |
| **E** | `STALE_SOURCE_UNAVAILABLE` | Primary traffic alerts feed is `STALE`/`UNAVAILABLE`, or required live telemetry feeds are degraded/unavailable — cannot verify clear. |

---

## 3. Strict Separation of Verification Results

### A. Automated Mocked & Unit Tests (`npm test` — 33/33 Passed)
- `tests/reroutingHardening.test.ts` (4 test suites covering all **14 hidden & unreported diversion scenarios** using the real **Island Grounds → IOC** corridor as a non-hardcoded test fixture):
  1. Original route construction alert + shared affected stretch rejection (`KNOWN_DISRUPTION`) + long-running construction with uncertain/passed `endTs`
  2. Alternative on different road with insufficient speed coverage + unmapped candidate route + Metro/Walk missing coverage (`UNVERIFIED_INSUFFICIENT_COVERAGE`) + CMRL alert escalation (`KNOWN_DISRUPTION`)
  3. Unreported bus GPS deviation (`LIKELY_DISRUPTION`) + 1-poll GPS glitch rejection (`VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES`) + severe speed slowdown with zero official alerts (`LIKELY_DISRUPTION`)
  4. Stale/unavailable traffic API (`STALE_SOURCE_UNAVAILABLE` + SSE `feed:status` push) + empty planner / all-disrupted fallbacks + post-switch `v2` invalidation on new disruption
- Existing 29 tests across `tests/ztransit.test.ts`, `tests/incidents.test.ts`, `tests/routeMapping.test.ts`, `tests/monitoring.test.ts`, `tests/rerouting.test.ts`, `tests/lifecycleSse.test.ts`, and `tests/multiSource.test.ts`: **all passing (33/33 total)**.

### B. Local Integration Tests
- Verified SQLite persistence (`monitored_journeys`, `incidents`, `route_mapping_verified`, `road_speed_anomalies`, `bus_deviation_events`), SHA-256 token lookup, consent validation (`400` without consent), hard deletion (`404` post-delete), SSE auth + event framing (`connected`, `impact:update`, `feed:status`), and TypeScript compilation (`npm run lint` + `npm run build`).

### C. Two-Pass Live External API Verification (`npx tsx scripts/verify-live-apis.ts`)
- **PASS 1**: `25/28` live upstream endpoints OK
- **PASS 2** (after 2.5s interval): `25/28` live upstream endpoints OK
- Key live observations recorded in `docs/samples/live-audit-results.json`:
  - `reclaim_traffic_alerts_active`: HTTP 200, **2 live active Chennai incidents** (`ok: true`)
  - `reclaim_traffic_alerts_history`: HTTP 200, **13 historical incidents**
  - `reclaim_traffic_speeds`: HTTP 200, **5,000 road segments** (`4,375` with `>= 3` buses/hr), **15 anomalies (7 SEVERE)**, city median `22.7 km/h`
  - `reclaim_traffic_speeds_island_ioc_bbox`: HTTP 200, **493 segments** (`384` with `>= 3` buses/hr)
  - `mtc_rt_vehicle_positions`: HTTP 200, **2,100 live MTC buses** (`1,508` on-trip, `0` with non-zero reported speed — confirming displacement-based movement detection is required)
  - `cmrl_rt_service_alerts`: HTTP 200, `0` active CMRL alerts
  - `osm_overpass_construction`: **Timed out (10s abort)** on both passes — ZTransit accurately reported `OSM Overpass Construction Tags (UNAVAILABLE)` in live verification responses rather than faking construction coverage
  - `opencity_chennai` (`HTTP 403`) and `cumta_opendata` (`fetch failed`): unavailable upstream, not relied upon

### D. Real End-to-End Live Chennai Workflow Tests (Against `http://127.0.0.1:3000`, Zero Mocks)
Executed full HTTP + SSE workflow (`search → plan → monitor → impacts → SSE connected → alternatives → accept v2 → delete → verify 404`) across 3 live Chennai corridors:
1. **Island Grounds → IOC** (`13.0775, 80.2820` → `13.1369, 80.2813`):
   - Live Reclaim planner returned real MTC routes (`56D + 44CT`, `15 + 44CT`, `44`, `44A`, `2C + 157 + 44`, `28BCT + 44CT`).
   - `2C + 157 + 44` (15-min walk) and `28BCT + 44CT` (10-min walk) classified `UNVERIFIED_INSUFFICIENT_COVERAGE` with pedestrian caveats; bus-only corridors with measured probe speeds classified `VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES` while reporting `OSM Overpass: UNAVAILABLE` in `sourceFreshness`.
   - Accepting candidate created `v2` (`HTTP 201`) and immediately reassessed; `DELETE` returned `200` and subsequent `GET` returned `404`.
2. **Panagal Park (T. Nagar) → Broadway** (Live Active Disruption — `Pinjala Subramanian Street`):
   - Planner returned `BUS 11M + BUS 21G` (31 min) with live multi-source verdict **`Confirmed disruption` (`CONFIRMED`)**: matched live `HIGH` official incident at Pinjala Subramanian Street (`11M`), `1` live road-speed anomaly, and `2` live inferred MTC bus GPS deviations (including Route `21G` `288m` off scheduled shape and Route `25`).
   - `POST /api/monitor/:token/alternatives` checked **17 live candidates** across 4 planner queries: rejected `11G` and `13` as `KNOWN_DISRUPTION`, flagged `M27 + 17D + 21G` as `LIKELY_DISRUPTION`, returned `verifiedClear: 0`, `affected: 17`, kept original journey, ranked `LIKELY_DISRUPTION` ahead of `KNOWN_DISRUPTION`, and surfaced risks transparently.
   - Switching created `v2` (`HTTP 201`) and immediately reassessed (`reassessedImpacts: 1`).
3. **Vandalur → Tambaram**:
   - Checked 8 live candidates (`5 VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES`, `2 UNVERIFIED_INSUFFICIENT_COVERAGE` due to 16-min walk, `1 KNOWN_DISRUPTION`/`LIKELY_DISRUPTION`), SSE connected with `multiSourceVerification`, switched to `v2`, cleaned up cleanly.

### E. Explicitly Unverified / Out-of-Scope Behaviors
- **Closed-app / background OS push notifications**: Not implemented (no Web Push / VAPID / FCM worker).
- **Real-time multi-hour Render Free cold-start & sleep recovery in production**: Not deployed to Render during this audit per project rules (analyzed structurally in Section 4).
- **Live field verification on physical MTC buses** along Island Grounds → IOC at the exact hour of construction: Cannot be verified without physical on-street telemetry or an official MTC diversion bulletin when OSM Overpass times out and MTC does not publish detour polygons.

---

## 4. Infrastructure & Monitoring Reliability Assessment

| Scenario | Actual Verified Behavior | Limitations & Honest Disclosure |
|---|---|---|
| **App open in active tab** | Live SSE stream (`/api/monitor/:token/stream`) receives `connected`, `impact:update`, and `feed:status` pushes as background pollers ingest new data. | Monitoring only delivers UI alerts while the web app is open in a browser tab. |
| **SSE disconnect / network drop** | `JourneyMonitorPanel` automatically falls back to polling `/api/monitor/:token/impacts` every 30s and reconnects SSE on recovery. | Up to 30s delay while in fallback polling mode. |
| **Browser refresh / tab reload** | Active `monitorToken` is stored in `localStorage` (`ztransit_active_monitor_token`); reloading restores the monitored journey state from SQLite via `GET /api/monitor/:token/impacts`. | Clearing site storage loses the bearer token (server only stores SHA-256 hash, so token cannot be recovered). |
| **Node server restart (local disk)** | SQLite database (`data/ztransit.db`) preserves monitored journeys, versions, and stored incidents across restarts; pollers resume automatically on boot. | In-memory SSE clients disconnect and reconnect/poll automatically; in-memory bus deviation movement history rebuilds over 2–3 GTFS-RT polls (~45–60s). |
| **Render Free tier sleep (15-min idle)** | Render Free spins down idle web services after ~15 minutes of no incoming HTTP traffic. | **Background incident polling pauses while asleep**, and ephemeral container disk resets on redeploy/restart (wiping `data/ztransit.db` unless attached to a persistent disk or external database). |
| **SQLite file reset / ephemeral disk wipe** | Existing `monitorToken` in browser `localStorage` receives `HTTP 404` on `/api/monitor/:token/impacts`; UI handles missing journey gracefully without crashing. | Active monitoring sessions do not survive an ephemeral filesystem wipe on Render Free. |
| **Token expiration / auto-completion** | Journeys automatically transition to `COMPLETED` after arrival window and purge on retention expiry (`24h` post-arrival). | Expired tokens return `HTTP 404`. |
| **Closed browser / locked phone screen** | **No background alerts are sent.** | ZTransit does **not** promise closed-app background notifications; users are informed in the monitoring consent panel that monitoring works while the app stays open. |

---

## 5. Concise Manual Test Procedure (Complete Passenger Journey)

1. **Start & Verify Health**: Run `npm run dev` (port 3000) and confirm `GET /api/health` returns `{"ok": true, "gtfsReady": true}`.
2. **Plan a Journey**: Open `/` → enter Origin (e.g., `Island Ground` or `Panagal Park`) and Destination (e.g., `IOC` or `Broadway`) → click **Plan Journey**. Confirm each option displays its multi-source verification badge and any unavailable-source notes (e.g., OSM Overpass).
3. **Start Consent-Based Monitoring**: Select an option → open **Monitor This Journey** → check the explicit consent box → click **Start Live Monitoring**. Confirm the monitor badge appears and persists across a browser refresh (`F5`).
4. **Inspect Live Impact & Auto-Alternatives**:
   - On a disrupted corridor (e.g., `Panagal Park → Broadway` during an active T. Nagar alert, or using `/api/dev/replay` in local dev), confirm the panel flags the disruption and **automatically fetches & verifies alternatives** without displaying a false-clear banner.
   - Expand an alternative card's **Verification details** to inspect its 5-state code (`VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES`, `KNOWN_DISRUPTION`, `LIKELY_DISRUPTION`, `UNVERIFIED_INSUFFICIENT_COVERAGE`, or `STALE_SOURCE_UNAVAILABLE`), route mapping ratio, source freshness, and any known conflicts or unverified segments.
5. **Switch & Continue Monitoring (`v2`)**: Click **Switch to this route** (or **Switch anyway (risks noted)** if all options have caveats). Confirm the `v2` confirmation notice appears, immediate reassessment runs, and monitoring continues on the new journey.
6. **Stop & Verify Cleanup**: Click **Stop & Delete Monitoring** and verify refreshing the page shows no residual active session.
