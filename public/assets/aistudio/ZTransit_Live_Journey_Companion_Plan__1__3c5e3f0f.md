# ZTransit — Live Journey Companion
## Feature Research, Logical Workflow and Build Plan (v1)

> For the AI development agent. Work phase by phase on a feature branch. Inspect first. Do not break existing features. Report real build/test output after every phase.

---

## 0. Rules for the agent

1. **Inspect before editing.** Report what exists: planner, journey store (`TransitContext`), SQLite schema, realtime decoder, incident engine, alerts matcher, Live/Stops pages, API Inspector. Separate "already exists" from "missing".
2. **Real data only.** No invented ETAs, positions, bus numbers, fares or stop progress. Never show scheduled or estimated values as live GPS.
3. **One shared journey record.** No screen keeps its own copy of the journey. All screens read it from the journey store and change it only through the journey state manager. After a reroute, nothing may keep tracking the old bus.
4. **Aggregate on the backend.** The companion screen gets one snapshot from one backend endpoint, so every part of the screen is consistent.
5. **Preserve everything that works** (routes, APIs, tests, design system "ZTransit Clearway", status badges). Add; do not rewrite.
6. **Honest labels.** Every value carries LIVE / PREDICTED / SCHEDULED / STALE / UNAVAILABLE / UNMATCHED with colour + icon + text, plus source and age.
7. **Passenger screens must be simple and readable (Section 11).** Translate all API data into plain language through a central copy layer; keep the glance layer uncluttered; put raw/diagnostic data in a separate developer area.
8. All thresholds are configuration with starting values to calibrate, not facts.
9. Secrets stay in `.env`. Build in phases and stop at each gate.

---

## 1. Purpose

After a passenger chooses a journey, ZTransit keeps guiding them: where to board, whether a matching bus is approaching, when it arrives, which stops remain, when to get ready to get off, whether the journey is disrupted, and how to recover without starting over.

Product principle: **"Never leave the passenger guessing, and never pretend to know more than the data says."**

---

## 2. Verified data facts (source: https://api.reclaim.city/docs/, read 13 Dec 2026)

| Fact | Consequence for design |
|---|---|
| TripUpdates give, at each stop still ahead, the arrival time and the `delay` where known, in `stop_sequence` order. For MTC the predicted arrivals are MTC's own | **Use the feed's stop-level predictions.** Do not compute ETAs from scratch. Validate them; compute only a clearly labelled fallback |
| MTC bus positions refresh about every 3 minutes | "Approaching" is a statement with up to minutes of lag; always show fix age |
| Feed header `timestamp` = when the feed was generated; `vehicle.timestamp` = that bus's own position time; `trip_update.timestamp` = the position the prediction was worked from | Use bus-level timestamps for freshness, not just the feed header |
| Position older than 15 min: in VehiclePositions without a trip, and no trip update. Older than 45 min: dropped from the feed | Hard cut-offs for UNMATCHED / unavailable |
| Trip matching is an inference: timetable trip whose times at the bus's next three stops are within 30 min of its predicted arrivals; buses of a route share trips one each | The bus matched to a trip may not be "the passenger's scheduled bus". Show match confidence |
| Extra buses without a timetable trip are published as `schedule_relationship: NEW`, `trip_id` starting `new-`, with stop_id and arrival times but **no stop_sequence** | Support NEW trips in tracking; stops-remaining must be derived by stop order on the route, labelled |
| `delay` is given only against the matched trip's timetable | Never show delay for unmatched buses |
| `departures?system=&stop=&time=&window_min=&route=&to=` returns timetable, frequency and live predicted arrivals near now; `to` keeps buses that continue to a place, with their arrival there | Core of the boarding assistant |
| `buses?system=&bus=` / `&route=` / `&lat=&lon=` returns real GPS of buses with service type, AC, electric, fix age | Vehicle identity and "which bus is that" |
| `vehicles_info.json`: `ac`, `electric`, `low_floor`, `service` (e.g. Express, Deluxe, Small bus, Ladies only, Premium), `route`/`working` (route number shown on the bus where it differs from the timetable), `status` (`waiting_for_next_trip`, `in_depot`, `no_trip`), `trip` (`scheduled`/`new`/`none`) | "Look for this bus" card |
| `live/now.json` = estimated positions between fixes, rewritten every 5 s; "estimates, not GPS"; no CORS on `live/` | Optional smooth animation only, labelled ESTIMATED; read via backend |
| `plan` is RAPTOR over the **weekday** timetable. Phase 0 of the incident work confirmed `plan` supports only `system=mtc` (no Metro) | Bus-only itineraries. Metro journeys need a custom planner (out of scope) |
| No fare data found in the Reclaim docs | Do not show fares |
| Rate limit 120 req/min per address on transit and traffic APIs; descriptive User-Agent; attribution to reclaimchennai.city | One shared backend poller; never one upstream poll per user |

Browser facts (MDN/W3C): Geolocation `watchPosition()` needs HTTPS and explicit user permission; the Screen Wake Lock is released when the page loses visibility and must be re-requested on `visibilitychange`; wake lock is HTTPS-only. **Therefore the companion is designed for an open, visible screen. It does not promise background tracking.**

---

## 3. Logical corrections applied to the original idea

| Original idea | Problem | Correction |
|---|---|---|
| "Calculate stop-level ETAs" | The feed already provides them for MTC | Use feed predictions; validate against trip, stop sequence, freshness |
| "Which stop am I at now?" | The bus feed knows bus positions, not the passenger | Use (a) the passenger's phone location with permission, (b) the bound bus's progress after "I'm on this bus", (c) a manual "Pick my stop" fallback. Show which method is in use |
| "Is my bus approaching?" | The matched bus may not be the passenger's | Show "a bus on this route", "your bus" only after binding; show match confidence |
| Assume every bus has predictions | Missing when position is stale/unmatched | Fall back to SCHEDULED, labelled; never invent |
| Reroute "without starting over" | Replanning from the original origin sends people backwards | Replan from the next valid stop ahead or current position |
| Bus + Metro planner | Reclaim planner has no Metro | Deferred; needs a custom planner and a separate data check |
| Fare assistant | No fare source | Deferred until an official fare source is verified |
| Background alerts "get ready to get off" | Browsers limit background location, wake lock and timers | In-app only for v1; background push is a later phase (needs service worker, HTTPS, stored subscriptions) |
| History/dashboard | Privacy | Local-only history, with delete, optional |

---

## 4. Journey Companion state machine

Journey-level states (reuse the existing journey state manager; extend, don't duplicate): `PLANNED → ACTIVE → REROUTED → COMPLETED | CANCELLED | EXPIRED`, `PAUSED`.

Companion step states for the current leg:
`PRE_BOARDING` → `WAITING_AT_STOP` → `BOARDED` → `IN_TRANSIT` → `APPROACHING_ALIGHT` → `AT_ALIGHT_STOP` → (`TRANSFER_WALK` → `WAITING_AT_STOP` for the next leg) → `ARRIVED`.
Interrupt states: `DISRUPTED` (incident impact), `CONNECTION_AT_RISK`, `MISSED_BUS`, `TRACKING_LOST`.

Transitions are triggered only by evidence or explicit user action:
- `PRE_BOARDING → WAITING_AT_STOP`: user taps "I'm at the stop" or location is within `AT_STOP_RADIUS_M` of the boarding stop.
- `WAITING_AT_STOP → BOARDED`: user taps "I'm on this bus" (choose from candidate buses) or "I'm on the bus" without a bus ID.
- `BOARDED → IN_TRANSIT`: first valid progress evidence after boarding.
- `IN_TRANSIT → APPROACHING_ALIGHT`: remaining stops ≤ `GET_READY_STOPS` or predicted time to alight ≤ `GET_READY_MIN` (only when predictions are valid).
- Evidence loss → `TRACKING_LOST` with a clear message and a manual "Pick my stop" fallback; never a silent freeze.
- Journey completion/cancel/expiry stops all tracking and monitoring.

---

## 5. Tracking confidence (explicit, shown to the user)

| Level | Condition | UI wording |
|---|---|---|
| HIGH | Passenger bound to a vehicle, matched GTFS trip, vehicle fix age ≤ `FIX_FRESH_SEC`, valid stop predictions ahead | "Tracking your bus · updated Ns ago" |
| MEDIUM | Matched trip with predictions, but fix older than fresh limit (MTC refreshes ~3 min, so normal fixes can be minutes old) | "Last seen X min ago · prediction may be off" |
| LOW | Route-level only (not bound, or trip match uncertain, or `new-` trip) | "A bus on route 11M is about X min away (predicted)" |
| NONE | No usable live data (stale > 15 min, unmatched, feed unavailable) | "Live data unavailable — showing timetable (SCHEDULED)" |

Hard rules: fix age > 15 min → no trip and no prediction (per provider); do not display a "bus is approaching" statement at NONE; do not show delay for unmatched buses.

---

## 6. Boarding binding (key logic)

The planner's leg gives route + boarding stop + scheduled departure. The live bus that serves it is not guaranteed to be the scheduled trip.

1. For the boarding stop, request live candidates (`departures` with `route`, `to` = alighting stop, plus buses near the stop). Rank by predicted arrival at the boarding stop and by arrival at the alighting stop.
2. Show the next 2–3 candidates with: route number shown on bus (`route`/`working` if present), service class (Express/Deluxe/Ladies only…), AC/electric/low-floor, vehicle number, predicted arrival, status badge.
3. The passenger confirms "I'm on this bus" → **bind** `vehicle_id` + `trip_id` to the journey leg. Without a choice, bind at route level only (LOW confidence).
4. If the bound trip changes (matcher reassigns buses), detect it via `trip_id` change; notify "Tracking switched/lost", fall back to route level; never silently follow another bus.
5. Wrong-bus check: if the bound bus's route/direction diverges from the leg's route, show "This bus is not going to your stop" only when evidence is clear (route mismatch), not on small GPS noise.

---

## 7. Progress, ETA and "get ready"

- **Remaining stops** = stops between the bus's current/next stop and the alighting stop, by `stop_sequence` on the matched trip. For `new-` trips (no stop_sequence) derive order from the route direction and label as "derived".
- **Arrival at alighting stop** = the feed's predicted `arrival.time` for that stop on the bound trip (PREDICTED). If missing: timetable time (SCHEDULED). Never both mixed.
- **Delay** shown only against the matched trip.
- **Get-ready alert:** when remaining stops ≤ `GET_READY_STOPS` (default config) or predicted minutes ≤ `GET_READY_MIN`; escalate once at the stop before. In-app (visual and optional audio), de-duplicated, only while the page is visible (re-acquire wake lock on `visibilitychange`).
- **Passenger location (optional):** with permission, use `watchPosition()` to confirm "you are near stop X" (distance to stop within accuracy radius). Show accuracy; if accuracy is poor, say so. If denied, use bound-bus progress or manual pick.
- **Transfers:** compare predicted arrival at the transfer stop with the next leg's predicted/scheduled departure plus a minimum transfer buffer (config). If at risk → `CONNECTION_AT_RISK` with alternatives (next bus on the same route, or replan from the transfer stop).

---

## 8. Disruption and recovery integration

Reuse the incident engine from `ZTransit_Incident_Rerouting_Plan.md` (do not duplicate): confidence-scored matching with route mapping, time overlap and geometry; lifecycle states; consent-based monitoring.
- Starting a journey = consent to monitor; stopping/ending = stop monitoring.
- Check only the **remaining legs**; never alert about a segment already passed.
- Banner in the companion: "Possible disruption on your journey", impact likely/possible, delay unknown. [Keep original] [View alternatives].
- Alternatives start from the next valid stop (or current position), are bus-only (planner supports `system=mtc`), and are verified with the same matcher. Never auto-switch.
- Accepting creates a new journey version; the companion rebinds to the new leg; old bus tracking stops; incident monitoring follows the new itinerary; history records the change.
- Missed bus (`MISSED_BUS`): detect when the bound/predicted bus passes the boarding stop or the passenger reports it; offer the next buses on the same route (`departures`) and replanned options.

---

## 9. Backend contract (aggregation)

One endpoint serves the companion screen so every part is consistent:

`GET /api/journeys/:id/companion` returns:
`{ journey: {id, version, state}, activeLeg: {index, route, boardStop, alightStop, scheduled times}, binding: {vehicleId?, tripId?, confidence}, tracking: {level, vehicle: {position, bearing, fixAgeSec, status label}, source, fetchedAt}, progress: {nextStop, remainingStops, derived: bool, predictedArrivalAtAlight, delaySec?, label}, boarding: {candidates[]}, impacts[], alternatives[], freshness: {...}, warnings[] }`

Other endpoints (suggested names): `POST /api/journeys/:id/start`, `POST /api/journeys/:id/board` (vehicle or route-level), `POST /api/journeys/:id/at-stop`, `POST /api/journeys/:id/location` (optional, not stored beyond the journey window), `POST /api/journeys/:id/accept-alternative`, `POST /api/journeys/:id/end`.
Rules: one shared upstream poller (never per-user upstream polling); cache per provider limits; every upstream call visible in the API Inspector; timestamps from vehicle/trip-update level.
Optional: SSE `GET /api/journeys/:id/stream` with heartbeats and re-fetch on reconnect.

Data: extend, do not alter, existing tables: `journey_legs_binding(journey_id, leg_index, vehicle_id, trip_id, bound_at, confidence)`, `journey_events(journey_id, event, at, details_json)`, plus the incident-engine tables. Location is not persisted beyond the active journey window. Journey tokens/consent/expiry/deletion follow the incident plan.

---

## 10. Innovation layer (each uses data we have; no fabrication)

1. **Confidence-first guidance.** Every instruction shows its evidence: "Predicted by MTC feed · bus last seen 2 min ago". Local commuter research found inaccurate route information and buses not arriving at indicated times among the top complaints of the official app; honest uncertainty is the differentiator.
2. **"Right bus?" card.** Before boarding, show what to look for: route number shown on the bus (`route`/`working` where it differs from the timetable), service class (Express, Deluxe, Ladies only, Premium…), AC/electric/low-floor. Reduces boarding mistakes.
3. **Boarding binding with wrong-bus warning.** Passenger confirms the bus; ZTransit follows that vehicle and warns only on clear route/direction mismatch.
4. **Honest "tracking lost" recovery.** When data drops, the companion switches to manual stop picking and timetable, and says so — instead of freezing.
5. **Standby Plan B.** While travelling, keep one pre-verified alternative ready (respecting rate limits), so recovery is one tap.
6. **Reliability memory.** Show "this route usually runs X min late around this hour" from stored TripUpdate observations, only with sample size n ≥ configured minimum and method shown.
7. **Accessible and ladies-only filters** for boarding candidates, using `low_floor`/`wheelchair_accessible` and the `Ladies only` service class where present.
8. **Share-my-trip link (later, opt-in).** Expiring, revocable link showing route progress and ETA to a friend; no exact phone location unless the user chooses. Needs a privacy review first.
9. **Offline-aware.** Last known itinerary and timetable cached; SCHEDULED label offline.

Prioritise 1–4 and 7 for the first release; they need no new data.

---

## 11. Simplicity, readability and comfort (mandatory for every module)

Goal: an ordinary commuter, in a hurry, outdoors, one-handed, with limited English, understands every screen without help. Raw API data is **never** shown directly to the public.

### 11.1 Research basis
- Progressive disclosure (Nielsen Norman Group): show only the few most important options first; offer the rest on request. This improves learnability, efficiency and error rate for novices and experts.
- Plain-language guidance from several public-sector style guides: short sentences (ideally 15-20 words, under 25 maximum), paragraphs under 6 sentences, one idea per sentence, active voice, simple common words, important information first, lists over long sentences, reading level around grade 8 or lower for English public content (some guides recommend grade 6).
- Our own accessibility rules: 16px minimum body text, 44px touch targets, status = colour + icon + text.
These are guidelines for English text; Tamil copy must be reviewed by a fluent speaker, not machine-translated and left unchecked.

### 11.2 Three layers of information (progressive disclosure)
1. **Glance layer (default screen):** the one thing to do next plus 2-4 facts. Nothing else.
2. **Detail layer (tap "Details"):** full stop list, alternative itineraries, delay history, alert text, match explanation.
3. **Developer layer (separate "For developers" area, not in the main passenger navigation):** API Inspector, raw JSON/protobuf, feed hashes, rate-limit headers, source registry. It stays available for the project review and the assignment ("display actual API response data") but is never mixed into passenger screens. Link it from the footer and the Data Sources page.

### 11.3 Screen density limits
- One primary action per screen (one filled button). Secondary actions are text buttons.
- Companion glance screen: at most 1 instruction sentence, 1 status badge, 3 facts (e.g., minutes, stops left, next stop), 1 primary button. Alerts appear as a single banner, never a stack. If there are several, show a count with "See all".
- Lists: show the next 3 items, then "Show more". Stops: next 3 and the alighting stop; the full list behind "All stops".
- Maps: show only the selected journey and its live bus by default; extra layers (all alerts, all buses, weather) are toggles, off by default.
- No more than 2 status badges visible per card. Show source/freshness as a small line ("Updated 20 s ago"), full source details in the Detail layer.
- White space: consistent 8px spacing scale, enough padding that cards do not touch; avoid tables on mobile (use stacked rows).

### 11.4 Translate data into human language (content rules)
Never show field names, IDs, enum values, coordinates, GTFS terms or timestamps in raw form. Use a central copy layer (`copy.ts` + Tamil/English dictionaries) so all screens use identical wording. Examples:

| Raw data | Show the passenger |
|---|---|
| `status: LIVE`, fix age 25 s | "Live - updated 25 seconds ago" |
| `PREDICTED`, +4 min | "Expected at 3:42 PM (about 4 min late)" |
| `SCHEDULED`, no live | "Timetable: 3:38 PM. Live tracking not available" |
| `STALE`, 9 min | "Last seen 9 minutes ago. Position may have changed" |
| `UNMATCHED` / `new-` trip | "A bus on this route. We can't link it to your timetable trip" |
| `stop_sequence` diff = 4 | "4 stops to go" |
| route_ids, severity, kind | "Road diversion near Victoria Hostel Road" + plain sentence from the alert text |
| `CLEARED_INFERRED` | "No longer listed as active. We can't confirm the road is clear" |
| match confidence MEDIUM | "Your route may be affected" |
| match confidence HIGH | "Your route is likely affected" |
| empty/no data | what happened + what to do: "We couldn't get live bus data. Showing the timetable instead." |
| HTTP 429/503 | "Live data is busy right now. Trying again in a moment." with a Retry button |

Rules: sentences 15-20 words (hard limit 25); active voice; times in 12-hour IST with AM/PM; durations as "12 min"; distances in m/km rounded; stop and route names exactly as in data (never invented); no jargon (no "GTFS", "protobuf", "trip_id", "headsign", "confidence score" in passenger text); no ALL-CAPS paragraphs; no abbreviations without explanation (e.g., "AC" is fine, "LFC" is not unless the data uses it and a tooltip explains).
Alert text from the provider may be long or messy: show a cleaned one-line summary built from structured fields (type, place, time window) and put the original text and source link behind "Read the full notice".

### 11.5 Plain-language error, empty and loading states
- Every state states: what happened, what it means for the journey, what to do next, and offers one button.
- Loading uses skeletons that match the final layout; no spinners longer than 2 seconds without text.
- Never blame the user. Never show stack traces, codes or "undefined/null".

### 11.6 Guidance for first-time and hurried users
- Companion starts with a single card: "Board bus 11M at [stop]". "Right bus?" help is one tap ("What to look for").
- Use words for status plus a simple icon; avoid abbreviations; keep labels consistent across all pages (same word for the same thing: "Live", "Expected", "Timetable").
- Tamil/English toggle persists; both languages have the same structure and length limits.
- Large primary button at thumb reach on mobile; sticky bottom action bar for the main action.
- Undo and Back always available; no hidden gestures required.
- Optional short "How this works" sheet on first use (dismissible, shown once) explaining LIVE vs Expected vs Timetable in 3 lines.

### 11.7 Comfort and safety
- Calm Clearway palette; red only for real disruption/errors; no flashing; subtle 150-220ms motion; respect reduced motion.
- Dark mode for night use; high contrast outdoors; avoid cognitive overload during travel: no more than one notification at a time, no repeated alerts for unchanged incidents; no sound by default (opt-in).
- Do not require location; if the user denies it, everything still works with manual stop picking.
- Do not auto-switch routes or take actions without consent.

### 11.8 UX acceptance checklist (each module must pass before its phase is done)
- A first-time user can finish the main task of the module in under 3 taps/steps after reaching it, without instructions (test with 3-5 real people not on the project; record observations).
- No raw field names, IDs, codes or JSON on any passenger screen (automated grep/test on rendered text plus manual review).
- Every sentence in passenger copy is under 25 words; average under 20; checked by script, and reviewed for Tamil by a fluent reader.
- Density limits in 11.3 respected at 360px, 768px and 1280px widths.
- Every state (loading, empty, error, offline, stale, unavailable) has plain wording and a next step.
- Keyboard and screen-reader pass: labels, focus order, aria-live status.
- Developer layer is reachable but absent from the passenger primary navigation.

---

## 12. Phases and gates

**Phase 0 — Inspect and prove data (no code changes).**
Report existing journey store, leg model (does each leg carry GTFS route_id/trip_id/stop_ids?), realtime decoder outputs, SQLite tables, incident engine status. Then test with real data: for a real MTC journey, fetch vehicle positions, trip updates and `departures`; record which fields exist (stop_time_updates, stop_sequence, delay, timestamps), % of buses on the route that have a matched trip and predictions, fix-age distribution, `new-` trip share, and how often the trip match changes during a 30-min observation. Save real samples to `docs/samples/`.
Gate: honest report; decide HIGH/MEDIUM confidence thresholds from evidence.

**Phase 1 — Shared journey state.** Extend the journey store/state manager and persistence (browser + backend as appropriate). Gate test: selecting a journey opens details with exactly the same route, stops, times and transfers.

**Phase 2 — Live tracking service.** Backend companion aggregator: vehicle matching, binding, confidence levels, predictions, fallback to schedule, freshness. Gate: tracks a real bus; handles stale, missing and mismatched data without errors.

**Phase 3 — Companion UI (apply Section 11 fully).** Boarding card, tracking card, remaining stops, get-ready alert, arrival, manual fallbacks, optional location. Gate: end-to-end on real data at mobile and desktop widths with keyboard use.

**Phase 4 — Disruption integration.** Connect the incident engine to the active journey (remaining legs only), alternatives from the next valid stop, accept → rebind. Gate: replayed incident (labelled REPLAY) → alert → verified alternative → accept → tracking continues on the new itinerary and old tracking stops.

**Phase 5 — Lifecycle.** Boarding, transfers, missed connection, completion, cancel, expiry, cleanup, optional local history. Gate: completed journeys never trigger old alerts; a new journey does not overwrite an unrelated active one.

**Phase 6 — Docs and Postman.** Update API documentation, add companion endpoints to the Postman collection with tests, demo runbook.

Defer: Metro multimodal planner, fares, background push, share-my-trip, dashboard beyond local history.

---

## 13. Test matrix

| Test | Expectation |
|---|---|
| Bus position stale mid-trip (>3 min / >15 min) | Confidence drops; SCHEDULED fallback; no "approaching" claim |
| Trip match changes for the bound bus | Detect, notify, fall back to route level |
| `new-` trip, no stop_sequence | Tracking works with derived order, labelled |
| Passenger boards a different bus | Binding updates or wrong-bus warning only on clear evidence |
| Predictions missing for alighting stop | Show scheduled time, labelled |
| Delay shown for unmatched bus | Never |
| GPS denied / poor accuracy | Manual stop picking; no false "you are at" |
| Tab hidden, then visible | Wake lock re-acquired; state refreshed |
| Offline | Cached itinerary and SCHEDULED labels |
| Transfer at risk | Alert and alternatives |
| Missed bus | Next buses offered |
| Disruption on remaining leg | Banner; passed legs ignored |
| Incident on a leg already passed | No alert |
| Accept alternative | Version bump; old bus tracking stops; monitoring follows new itinerary |
| Journey completed/cancelled/expired | No more tracking or alerts |
| Two journeys | Independent; no overwrite |
| Upstream 429/5xx/timeouts | Backoff; UNAVAILABLE; no crash |
| Rate limits with many users | One shared poller; per-user requests hit our cache |
| Existing planner/stops/live/alerts pages | Still work (regression) |
| Rendered passenger text scan | No raw IDs, field names, JSON, coordinates, `undefined`/`null` |
| Copy length check | Sentences under 25 words; average under 20; Tamil reviewed |
| Density check at 360/768/1280px | Glance layer within limits (11.3) |
| Usability test with 3-5 outside users | Main task done unaided; confusion points logged and fixed |
| Developer layer | Reachable, but not in passenger navigation |

---

## 14. Final report the agent must produce

Repository inspection findings (existing vs missing); Phase 0 evidence with real samples; per-phase real build/test output; thresholds chosen and why; list of unverified items; stated limitations (3-minute MTC refresh, inferred trip matching, no background tracking, bus-only alternatives, no fares).
