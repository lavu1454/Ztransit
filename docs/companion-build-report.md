# ZTransit — Live Journey Companion (v1) Build & Verification Report

**Branch:** `feat/incident-monitoring` (no push to `main`, no Render deployment)  
**Product Principle:** *"Never leave the passenger guessing, and never pretend to know more than the data says."*

---

## 1. Phase 0 — Codebase Inspection & Live Chennai Feed Evidence

### Existing vs. Added Capabilities
| Capability | Before Implementation | After Implementation |
| :--- | :--- | :--- |
| Journey planning & multi-source verification | Existing (`server/transitService.ts`, `server/multiSource.ts`) | Reused directly with zero duplicate planners |
| Incident polling, route mapping & verified rerouting | Existing (`server/incidents.ts`, `server/monitoring.ts`, `server/rerouting.ts`) | Reused directly; remaining-leg filtering + binding cleanup wired into companion |
| Shared journey state across screens | Planner & monitoring held separate copies | Unified single active companion store in `src/context/TransitContext.tsx` (in-memory bearer token, sanitized offline timetable cache, optional local history with delete) |
| Live boarding candidates, vehicle/route binding, stop progress & get-ready alerts | Missing | Built in `server/companion.ts` + SQLite tables `journey_legs_binding`, `journey_events`, `journey_companion_state` |
| Central plain-language EN + TA companion copy | Partial (`shared/explanations.ts`) | Added dedicated `shared/companionCopy.ts` enforcing <25 words/sentence, 12-hour IST AM/PM, and zero jargon |
| Calm passenger Live Journey Companion UI & developer separation | Missing (`/inspector` was in primary passenger nav) | Built `/companion` (`src/pages/CompanionPage.tsx`), wired `"Start live companion"` from `PlannerPage`, moved `/inspector` out of primary passenger nav to Footer + `SourcesPage` |

### Real Live Chennai Feed Verification (`docs/samples/companion_phase0_evidence.json`)
Measured directly against live Reclaim Chennai MTC feeds before setting thresholds:
- **`vehicle_positions.pb`**: **2,174** active MTC buses; **1,629 (74.9%)** matched to a trip; **91 (5.6%)** `new-` extra trips.
- **Fix-age distribution**: `min = 13s`, `p25 = 50s`, `p50 = 79s`, `p75 = 139s`, `p90 = 381s`, `p95 = 621s`, `max = 1801s`; `447` vehicles > 3m (180s), `265` > 5m (300s), `60` > 15m (900s).
- **`trip_updates.pb`**: **1,629** TripUpdates (`1,538` scheduled with `stop_sequence > 0`; `91` `new-` trips with `stop_sequence === 0` confirmed on every `new-` stop update; 100% include `delay` and `trip_update.timestamp`). Busiest live route `62`: `25/25` (100%) had TripUpdates.
- **`vehicles_info.json`**: **2,174** vehicles (`225 AC`, `486 Electric`, `917 Low-floor`, `654` with service class including `Deluxe`, `Express`, `Express, Small bus`, `Ladies only` [6], `Premium`).
- **Reclaim `/transit/v1/departures`**: Verified live payload shape (`live.feed_age_s`, `live.buses[]` with `at`, `route`, `towards`, `delay_min`, `bus`, `trip`, `in_min`, `ac`, `electric`, and `timetable.departures[]`).

### Data-Driven Configurable Thresholds (`COMPANION_CONFIG` in `server/companion.ts`)
All thresholds are configurable via `ZTRANSIT_COMPANION_*` environment variables (starting points calibrated to Phase 0 live evidence, not hardcoded assumptions):
- `fixFreshSec = 180` (3 min): `p75` of live MTC fixes is `139s`; anything `<= 180s` with scheduled TripUpdates is `HIGH` (`Live`).
- `fixMediumMaxSec = 900` (15 min): matches upstream staleness cutoff; `180s..900s` downgrades to `MEDIUM` (`STALE_FIX`), and `> 900s` drops to `NONE` + `TRACKING_LOST` + `SCHEDULED` (never claims approaching).
- `atStopRadiusM = 150`, `gpsPoorAccuracyM = 150`: prevents false auto-snapping when phone GPS is weak.
- `getReadyStops = 2`, `getReadyMin = 4`: gives calm advance warning before alighting.
- `minTransferBufferMin = 4`: flags `CONNECTION_AT_RISK` when predicted arrival leaves < 4 minutes before the next bus leg.
- `departuresCacheTtlMs = 20000`: shared stop-departures cache so concurrent passengers never trigger per-user upstream polling.
- `reliabilityMinSamples = 5`: route reliability note is hidden unless at least 5 real TripUpdate observations exist.

---

## 2. Verification Results (Real Build, Lint, Automated Tests & Live E2E)

- **TypeScript Lint (`npm run lint` / `tsc --noEmit`)**: **PASS** (0 errors).
- **Production Frontend Build (`npm run build` / `vite build`)**: **PASS**.
- **Automated Test Suite (`npm test` — `tsx --test tests/*.test.ts`)**: **53 / 53 PASS** (including all 11 new Live Journey Companion tests in `tests/companion.test.ts` covering stale bus mid-trip >3m & >15m, trip reassignment, `new-` trip without `stop_sequence`, wrong-bus mismatch vs GPS noise, missing alighting prediction, unmatched bus never showing `delaySec`, poor GPS accuracy + manual `Pick my stop`, transfer `CONNECTION_AT_RISK`, `MISSED_BUS`, remaining-leg disruption + passed-leg ignore + `acceptCompanionAlternative` clearing old bindings, completed/cancelled GPS scrubbing, multi-journey isolation, and Section 11.8 automated copy audit asserting `< 25` words/sentence, avg `< 20`, 12-hour AM/PM clock, and zero technical jargon).
- **WCAG 2.2 AA Contrast Check (`node scripts/verify-contrast.mjs`)**: **38 / 38 PASS**.
- **Live Server E2E Verification (`http://127.0.0.1:3000`)**:
  - Verified `POST /api/journeys/plan` (T. Nagar → Guindy, 5 live options returned) → `POST /api/journeys/:id/start` (`201`) → `GET /api/journeys/:id/companion` (`200`) → `POST /at-stop` (`200`) → `POST /board` (`200`) → `POST /alternatives` (`200`, 10 candidates checked, 9 verified) → `POST /end` (`200`, `COMPLETED`, `passengerLocation: null`).
  - Verified Postman collection JSON validity with the new `"Live Journey Companion (v1)"` folder.

---

## 3. Unverified Items & Honest Limitations

1. **30-Minute Longitudinal Soak Test**: Not executed synchronously during this build session; Phase 0 captured a real live snapshot across 2,174 MTC vehicles, and long-duration soak calibration of `fixFreshSec` / `fixMediumMaxSec` remains recommended under peak Chennai traffic.
2. **Real-World Usability Testing (3–5 Outside Passengers) & Native Tamil Review**: Not yet conducted with human participants; English copy passed automated sentence-length and jargon checks, and Tamil translations are provided across all companion states, but both should be validated with Chennai commuters and a fluent Tamil speaker before public launch.
3. **Out-of-Scope Items (Deferred per Plan)**: Metro multimodal companion guidance, bus fares, background push notifications when the tab is closed, share-my-trip links, and cloud-synced user accounts.
4. **Upstream Data Boundaries**: Buses with GPS turned off, `new-` extra trips lacking `stop_sequence`, or unannounced local diversions cannot be promoted to `HIGH` live confidence; ZTransit explicitly downgrades to `Expected` or `Timetable` and provides manual `"Pick my stop"` tracking.
