# ZTransit Usability Audit & Plain-Language Intelligence Report

**Branch:** `feat/incident-monitoring`  
**Audit Scope:** Full application usability audit, deterministic plain-language explanation layer, bilingual English (`en`) & Tamil (`ta`) parity, map scannability, progressive disclosure, and passenger workflow simplification across all screens.

---

## 1. Executive Summary

Prior to this upgrade, ZTransit already operated real Chennai transit and traffic data pipelines (MTC GTFS-RT vehicle feeds, Reclaim Chennai road speeds and official alerts, bus GPS deviation detection, OpenStreetMap Overpass roadwork tags, and multi-source rerouting verification). However, the user interface exposed raw engineering output directly to passengers—including uppercase enum tokens (`VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES`, `UNAVAILABLE`, `NOT_RETURNED`), raw stop-segment fallbacks (`Unknown stop → Broadway`), 5-indicator poller diagnostics, duplicate simultaneous monitoring alert banners, raw ISO timestamps, and English-only screens outside the planner.

This upgrade introduces a **deterministic, evidence-based Plain-Language Explanation Engine** (`shared/explanations.ts`) and reusable **`PassengerExplanationCard`** (`src/components/PassengerExplanationCard.tsx`) across the entire application so ordinary Chennai commuters can immediately understand:
1. **What happened** (in everyday English or Tamil)
2. **Where** (without leaking raw `"Unknown stop → X"` strings or coordinates)
3. **Journey impact** (honest about what is known vs. unknown—never inventing delay minutes)
4. **Supporting evidence** (concise passenger bullets)
5. **Freshness** (Chennai IST clock time, e.g., `10:30 AM` instead of ISO timestamps)
6. **Certainty** (clearly separating official announcements from live-bus inferences and partial coverage)
7. **Uncertainty & Next action** (explicit next step, plus expandable `"View details"` / `"விவரங்களைப் பார்க்க"` for technical evidence)

---

## 2. Prioritized Usability Audit (Before vs. After)

| Priority | Area / Screen | Before (Usability Problem) | After (Implemented Fix) |
| :--- | :--- | :--- | :--- |
| **P0** | **Journey Monitoring (`JourneyMonitorPanel`)** | Showed duplicate simultaneous alerts (both a consolidated disruption banner AND `RouteVerificationDetailPanel`), plus 5-indicator poller metadata in the primary view. | Unified into a single prioritized `PassengerExplanationCard` (`buildPrimaryMonitorExplanation`). Technical poller & source diagnostics tucked into expandable `"View monitoring & source details"`. |
| **P0** | **Rerouting Alternatives (`AlternativeCard`)** | Exposed raw verification codes and dense multi-source blocks without clear passenger comparison or next-step guidance. | Plain-language 5-state badges, time-difference comparison (`+6 min later` / `Same scheduled arrival`), honest uncertainty caveats, and expandable technical verification details. |
| **P0** | **Tamil (`ta`) Language Coverage** | Only `PlannerPage` and `Layout` supported Tamil; `AlertsPage`, `LivePage`, `RoutesPage`, `StopsPage`, `SourcesPage`, `InspectorPage`, `LocationSearchInput`, `JourneyMonitorPanel`, and `TransitMap` were English-only. | Full English + Tamil support across every page, search input, status label, explanation card, map popup, map legend, and footer. |
| **P1** | **Location Search (`LocationSearchInput`)** | Required manual button click/Enter to search, displayed raw `lat, lon` coordinates in autocomplete rows, and had English-only prompts. | 350ms debounced auto-search (`>=3` characters) with stale-response race guard, human tags (`Bus Stop`, `Metro Station`, `Chennai Area`) replacing raw coordinates, `>=44px` touch targets, and full EN/TA copy. |
| **P1** | **Raw `"Unknown stop → X"` & API Errors** | Speed anomalies with missing origin stop names surfaced `"Unknown stop → Koyambedu"`; unavailable sources displayed raw `"OSM Overpass Construction Tags (UNAVAILABLE)"`. | `describeRoadStretch` produces `"On the road leading towards Koyambedu"` (EN) / `"Koyambedu நோக்கிச் செல்லும் சாலையில்"` (TA). `explainUnavailableSourceNotice` translates degraded feeds into honest plain-language warnings. |
| **P1** | **Map Overlays (`TransitMap`)** | English-only Leaflet popups with raw ISO timestamps and no legend explaining red/amber/blue lines and markers. | Bilingual plain-language Leaflet popups formatted in Chennai IST time + explicit scannable **Map Legend** directly below the map. |
| **P1** | **Disruptions & Alerts (`AlertsPage`)** | Mixed technical poller diagnostics, replay controls, and raw stored/live duplicate alerts at the top of the page. | Passenger-first `PassengerExplanationCard` sections (Official Announcements, Possible Bus Detours, Slower Traffic Roads, Mapped Roadworks), deduplicated stored vs. live items, sanitized official links, and expandable technical diagnostics. |
| **P2** | **Planner (`PlannerPage`)** | Displayed `"MTC Fleet Median Road Speed"` jargon and technical journey alert snippets. | Plain-language city pace via `explainCityRoadSpeed`, `PassengerExplanationCard` for route alerts, honest timetable/live stop timeline, and `>=44px` controls. |
| **P2** | **Live Buses, Routes, Stops (`LivePage`, `RoutesPage`, `StopsPage`)** | Exposed raw GTFS/GPS column labels, ISO timestamps, and raw coordinates in stop lists. | Plain passenger labels, Chennai IST times, human-readable vehicle features, coordinates removed from primary stop scan lines, and expandable technical GPS evidence. |
| **P2** | **Sources & API Inspector (`SourcesPage`, `InspectorPage`)** | Opened directly with SHA-256 checksums, commercial API pricing tables, and raw JSON logs without explaining audience or passenger relevance. | `SourcesPage` leads with `"What ZTransit can and cannot verify"` and friendly live status (checksums & commercial APIs tucked in expandable details). `InspectorPage` displays a clear developer-tool audience notice with passenger back-links. |
| **P2** | **Typography & Status Badges (`index.html`, `DataStatusLabel`)** | System fallback fonts for Tamil and pulsing status dots that risked visual noise and accessibility fatigue. | Loaded `Plus Jakarta Sans`, `Noto Sans Tamil`, and `JetBrains Mono`; removed pulsing animation; added plain-language EN/TA tooltips and icons to `DataStatusLabel`. |

---

## 3. Plain-Language Explanation Engine & Honesty Guardrails

Implemented in `shared/explanations.ts` (zero LLM calls, 100% deterministic, zero added latency, zero hallucination risk):

- **Core Explanation Builders**: `explainSpeedAnomaly`, `explainBusDeviation`, `explainOfficialIncident`, `explainTransitAlert`, `explainOsmConstruction`, `explainRouteVerification`, `explainAlternativeCode`, `explainAlternativeCandidate`, `explainCityRoadSpeed`, `explainIncidentFeedSummary`, `describeRoadStretch`, `explainDataStatus`, `explainFeedStatus`, `explainUnavailableSourceNotice`, `explainConfidenceTier`.
- **Hard Guardrails (`validateExplanationFidelity` & `getSafeExternalUrl`)**:
  1. Never invent specific delay durations (e.g., `"15 minute delay"`) when upstream telemetry does not provide delay minutes.
  2. Never upgrade inferred signals (live GPS deviation, bus speed drop, OSM map tag) to `CONFIRMED` or `REPORTED` / `"officially confirmed"`.
  3. Never claim a route or road is clear when required sources are `STALE` or `UNAVAILABLE` (negated uncertainty such as `"we can't confirm whether this route is clear"` is explicitly permitted and verified).
  4. Never suppress an active disruption by assigning `severity: 'clear'`.
  5. Reject non-`http(s)` external links (`javascript:`, `data:`) before rendering source links.

---

## 4. Twelve Passenger Scenario Evaluations (Strictly Separated by Verification Method)

To maintain strict scientific and product honesty, results are separated into **Automated Tests**, **Live Real-Data Validation**, **Heuristic / Design Inspection**, and **Human Usability Testing**.

### A. Automated Verification Results
- **Test Suite (`npm test`)**: **42 / 42 tests passed** (0 failed, 0 skipped), including 9 new test groups in `tests/explanations.test.ts` covering all 14 real-evidence explanation scenarios in both English (`en`) and Tamil (`ta`), `"Unknown stop → X"` suppression, URL sanitization, and `validateExplanationFidelity` violation detection.
- **TypeScript & Build (`npm run lint` + `npm run build`)**: **0 TypeScript errors** (`tsc --noEmit`) and clean production Vite bundle build.
- **Contrast Verification (`node scripts/verify-contrast.mjs`)**: **38 / 38 color token pairs passed WCAG 2.2 AA** across both light and dark themes (minimum 4.5:1 text contrast, 3.0:1 UI/focus contrast).

### B. Live Real-Data Validation Results (`http://127.0.0.1:3000`)
Validated live against the running ZTransit server and real upstream Chennai transit/traffic APIs:
- **Frontend Asset Check**: `GET /` returned `200 OK` with `Plus Jakarta Sans` and `Noto Sans Tamil` webfont links present.
- **Live Upstream APIs Checked**:
  - `GET /api/incidents?state=all`: `200 OK` (14ms, `feedStatus: CURRENT`, 0 active incidents at check time)
  - `GET /api/alerts`: `200 OK` (340ms, 2 live alerts)
  - `GET /api/traffic/speeds`: `200 OK` (36ms, `CURRENT`, 17 real Chennai road-speed anomalies, city median `22.4 km/h`)
  - `GET /api/deviations`: `200 OK` (45ms, `LIVE`, 0 active multi-vehicle deviations at check time)
  - `GET /api/construction`: `200 OK` (52ms, `UNAVAILABLE` — OSM Overpass temporarily unreachable; surfaced honestly to passengers)
  - `GET /api/coverage`: `200 OK` (1,135 MTC routes, 2,127 live GTFS-RT vehicles)
  - `GET /api/realtime/vehicles?limit=50`: `200 OK` (50 live vehicles returned)
- **Live End-to-End Planner, Monitoring & Rerouting**:
  - `POST /api/journeys/plan` (**Island Grounds → IOC**): `200 OK` (1,558ms, 3 verified options)
  - `POST /api/journeys/plan` (**Guindy → Chennai Central**): `200 OK` (1,399ms, 4 verified options)
  - `POST /api/monitor` (`consentAccepted: true`) → `POST /api/monitor/:token/alternatives` → `DELETE /api/monitor/:token`: `201` / `200` (5,466ms, **14 live rerouting candidates checked**: 9 `VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES`, 5 `UNVERIFIED_INSUFFICIENT_COVERAGE`, followed by clean session deletion).
- **Live Explanation Fidelity Check**:
  - **80 / 80 real live explanations** (34 road-speed anomaly explanations + 4 live transit alert explanations + 14 live journey route verifications + 28 live rerouting candidate explanations across `en` and `ta`) passed `validateExplanationFidelity` with **0 violations** and **0 `"Unknown stop →"` leaks**.
  - Example live output (EN, real Ennore road slowdown): *"Live bus data shows vehicles moving much more slowly than normal between Post Office Ennore and Ennore E.T.P.S.. We detected slower traffic, but the exact cause and additional travel time are unknown."*
  - Example live degraded-source notice (EN/TA when live OSM Overpass was unavailable): *"We couldn't check construction information from one of our roadwork sources right now. Some disruptions may not be included."* / *"எங்களது சாலைப் பணி மூலங்களில் ஒன்றிலிருந்து கட்டுமானத் தகவலை இப்போது சரிபார்க்க முடியவில்லை. சில இடையூறுகள் இதில் சேர்க்கப்படாமல் இருக்கலாம்."*

### C. Scenario-by-Scenario Matrix (12 Passenger Scenarios)

| # | Passenger Scenario | Automated Test | Live Real-Data Check | Heuristic / UX Inspection | Human Usability Testing |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | **First-time commute search (Guindy → Central)** | Covered (route/stop tests + contrast) | Live plan returned 4 options (1,399ms) | Debounced autocomplete, `Bus Stop`/`Chennai Area` tags, no raw coords | Not yet tested (0 humans) |
| 2 | **Moderate road congestion on route** | Passed EN + TA (`tests/explanations.test.ts`) | Verified across 17 live Chennai anomalies (0 violations) | Plain speed comparison without invented delay minutes | Not yet tested (0 humans) |
| 3 | **Severe road congestion on route** | Passed EN + TA (`tests/explanations.test.ts`) | Verified on live `SEVERE` Ennore stretch | High-severity card + uncertainty note + next action | Not yet tested (0 humans) |
| 4 | **Clear route within checked sources** | Passed EN + TA (`tests/explanations.test.ts`) | Verified on live Guindy→Central & Island Grounds→IOC | Honest caveat about unreported local delays | Not yet tested (0 humans) |
| 5 | **Unreported bus detour (GPS deviation)** | Passed EN + TA + deviation detector tests | Endpoint live (`200 OK`); 0 active deviations during check window | Explicitly labeled `"unconfirmed"` / not upgraded to official | Not yet tested (0 humans) |
| 6 | **Official diversion / road closure / construction** | Passed EN + TA + incident lifecycle tests | Live `/api/alerts` (2 alerts) & `/api/incidents` (`CURRENT`) verified | Sanitized official source link + expandable technical details | Not yet tested (0 humans) |
| 7 | **Stale or unavailable source (e.g. OSM Overpass down)** | Passed EN + TA (`tests/explanations.test.ts`) | Verified live when OSM Overpass returned `UNAVAILABLE` | Never claims route is guaranteed clear; friendly explanation shown | Not yet tested (0 humans) |
| 8 | **Conflicting sources (live bus vs. official feed)** | Passed EN + TA (`tests/explanations.test.ts`) | Covered via multi-source verification engine | Explicitly explains when live bus data disagrees with official alerts | Not yet tested (0 humans) |
| 9 | **Missing stop name (`Unknown stop → X`)** | Passed EN + TA (`describeRoadStretch`) | 0 leaks across 80 live explanations | Replaced with `"On the road leading towards X"` | Not yet tested (0 humans) |
| 10 | **Active journey monitoring & consent** | Passed consent/SSE/lifecycle tests | Live `POST /api/monitor` enforced `consentAccepted: true` (`400` without, `201` with) | Single prioritized alert card; no duplicate banner; active-tab note | Not yet tested (0 humans) |
| 11 | **Rerouting comparison (Island Grounds → IOC)** | Passed all 5 verification codes EN + TA | Live rerouting checked 14 candidates (9 clear, 5 partial) | Clear time delta, honest coverage badge, expandable evidence | Not yet tested (0 humans) |
| 12 | **Full Tamil commuter journey across all screens** | Passed EN + TA explanation assertions | Live EN + TA verification & alternative outputs validated | `Noto Sans Tamil` loaded; every page, popup, and legend localized | Not yet tested (0 humans) |

### D. Human Usability Testing Status & Ready-to-Run Protocol
- **Human Participants Tested in This Environment:** **0 human participants.** No human commuter interviews, eye-tracking, or moderated usability sessions were conducted in this automated engineering environment.
- **Recommended Next Step (Moderated Commuter Study — 6–8 Chennai MTC/CMRL Riders, half EN / half TA)**:
  1. *Task 1 (Comprehension)*: Ask participants to plan a trip from Island Grounds to IOC and explain in their own words what the route status card means and whether delays are guaranteed.
  2. *Task 2 (Uncertainty Trust)*: Show an unconfirmed bus detour card (`INFERRED`) vs. an official road closure (`REPORTED`) and verify commuters correctly distinguish official vs. detected signals.
  3. *Task 3 (Rerouting Decision)*: Present a `VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES` vs. `UNVERIFIED_INSUFFICIENT_COVERAGE` alternative and observe whether participants understand why one is marked partially checked.
  4. *Task 4 (Tamil Naturalness)*: Have native Tamil speakers review `src/i18n.ts` and `shared/explanations.ts` phrasing on a 375px mobile viewport for natural everyday Chennai Tamil readability.

---

## 5. Honest Remaining Limitations

1. **No Real Human User Study Yet**: All verification to date is automated, live-API, and heuristic. Native Tamil copy polish and real-world mobile legibility under sunlight should be validated with Chennai commuters.
2. **External Data Coverage Blind Spots**: OpenStreetMap Overpass frequently rate-limits or goes temporarily unavailable (observed live during validation), and unannounced local street blockages where buses lack working GPS cannot be detected until reported or observed by multiple moving buses.
3. **No Exact Delay-Minute Prediction for Traffic Incidents**: Upstream Chennai incident and road-speed feeds do not publish authoritative delay-minute estimates; ZTransit intentionally refrains from guessing delay minutes.
4. **Active-Tab Monitoring**: Journey monitoring uses browser SSE/polling while the tab is open rather than background push notifications.
