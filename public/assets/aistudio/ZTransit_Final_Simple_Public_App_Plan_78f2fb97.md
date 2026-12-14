# ZTransit — Simple Public App: Final Merged Plan
## "You Travel. ZTransit Watches."

> This file replaces `implementation_plan.md` and the earlier Companion/Incident drafts for the passenger experience. It keeps every innovation (disruption awareness, detour check, get-off alarm, backup bus) but makes them invisible until they help. Hand it to the AI agent. Work in phases on a feature branch. Inspect first.

---

## 0. Rules for the agent

1. **Inspect the repository first** and report existing vs missing: journey store, `journeys` table, planner, realtime decoder, alerts matcher, incident engine/lifecycle tables (if any), deviation detector (verify it really exists), Live/Stops/Routes pages, tests. Do not assume.
2. **Preserve all working backend endpoints, database logic, tests and the "Clearway" design tokens.** Change the passenger UI and add thin aggregation endpoints; do not rewrite working logic.
3. **Real data only. No hard-coded transit facts.** Quick routes, hub chips, stop names, bus numbers, times and counts must come from the database or live feeds at run time. Configuration (thresholds, intervals) is allowed.
4. **Say only what the data proves** (Section 6). Never "road clear", "safe", "verified detour" or "no suitable... " claims the evidence cannot support.
5. **Passenger screens never show raw IDs, field names, JSON, codes or jargon.** All wording comes from one copy layer (EN + Tamil).
6. **One shared journey state** drives every screen (Section 5). No screen keeps its own copy.
7. **Build in phases with gates.** After each phase run type-check, build, tests and report real output. One phase per session (the agent's quota is limited).
8. Secrets in `.env`; update `.env.example`.
9. Everything numeric is configuration with a starting value to calibrate with real data, not a fact.

---

## 1. Product promise (the one unique idea)

**You Travel. ZTransit Watches.**
Know where your bus is. Know when to get off. Know what to do if your journey changes.

ZTransit follows the journey in the background (while the app is open), tells the passenger only what matters, and offers a **checked** backup bus when the journey is affected. Not a chatbot, not 12 features: one flow — **Plan → Track → Get off — with a safety net.**

Honest positioning: other apps already show live buses and routes (e.g., Chalo lists live tracking, arrival times, route options and service updates). ZTransit's difference is the watching, the get-off alert and the checked backup, built on Chennai-specific police diversion alerts and MTC bus speeds. Do not make claims about competitors in the UI.

---

## 2. Review of the two inputs — gaps and broken workflows found

| # | Finding | Source | Resolution in this plan |
|---|---|---|---|
| 1 | "Road clear" status is a false assurance; data only knows reported diversions and observed bus speeds | implementation_plan | Section 6: "No reported detour" wording; silence when normal |
| 2 | "Road truth on every bus" overpromises | implementation_plan | Show only when it affects the decision |
| 3 | "Unreported GPS detour detector" unproven; GPS refreshes ~3 min; may be authorised diversion, short-turn, variant or GPS error | both | Section 7.3: validated rule, wording "Possible route deviation" only; off by default until tested |
| 4 | "Live GPS (4 min)" mislabels a prediction as GPS | implementation_plan | Section 6: Live / Expected / Timetable |
| 5 | "Zero personal data on server" is inaccurate: planning already saves the plan and options in SQLite `journeys` | implementation_plan vs Phase 0 report | Section 5.4: describe truthfully; purge after configurable hours; no accounts or identifiers |
| 6 | Quick-route chips ("T. Nagar → Guindy"…) are hard-coded | implementation_plan | Section 10: data-driven chips; show after focus, max 4 |
| 7 | Plan → Live Buses hand-off passes stops/route but does not say which bus the passenger is on | implementation_plan | Section 5.3 and 4.3: auto-list buses that reach the destination; one-tap "I'm on this bus" |
| 8 | Alarm needs a stop tap even when the journey already knows the destination | implementation_plan | Alarm defaults to the journey's destination stop; free-tap only when browsing a bus |
| 9 | Alarm works only while the app is open/visible (wake lock is released when the page is hidden); plan says "silently watch" | both | Visible status chip "Alarm on — keep ZTransit open"; paused/off states with reasons |
| 10 | Backup bus "serving the user's stop or corridor" may not reach the destination | both | Section 8: backup must complete the remaining journey, verified; else "No suitable alternative found right now." |
| 11 | Alerts as a mandatory third tab | review | Alerts become contextual banners + a bell; city feed secondary |
| 12 | Footer "More" hard to find on mobile | review | Compact More/Settings icon in the header |
| 13 | Permanent weather/traffic cards | both | Show only when they affect the journey |
| 14 | Full stop-by-stop ETA and always-visible map | both | Next stop + destination first; "All stops" and "Map" on demand |
| 15 | "Bus moving normally" on every bus adds clutter | review | Shown only on the tracked bus, only with a fresh position |
| 16 | Target audience mentions Metro, but the planner supports `system=mtc` only | implementation_plan | No Metro journeys promised; CMRL service alerts only |
| 17 | "Notifications" permission suggested; background push not supported in v1 | review | Ask only for location (optional) and sound is enabled by the user's own tap; no notification permission in v1 |
| 18 | Dropped features: AC/electric/low-floor, "Right bus?", reliability, possible-ghost-bus | implementation_plan | Kept, but quietly (Section 12) |
| 19 | No phases, no docs, no Postman, no data credit line | implementation_plan | Sections 13-15 |
| 20 | Font change to Plus Jakarta Sans + mono bus numbers (looks technical) | implementation_plan | Keep Inter + Noto Sans Tamil, tabular numerals |
| 21 | Comparative claims about Chalo/Google in the plan | implementation_plan | Removed |
| 22 | 15 s refresh and "instant load" stated as guarantees | implementation_plan | Targets only; respect provider caching and ~3-min MTC position refresh |

---

## 3. Navigation (simple and discoverable)

- **Two main destinations:** **Plan** and **Buses** (live buses/stops/bus-number search). Bottom bar on mobile, top bar on desktop.
- **Bell icon (header):** shows a dot/count only when something affects the **selected journey**; opens that journey's alert first, then "City road updates" (the secondary feed, filter chips: All, Detours, Traffic, Slow roads).
- **More (header icon, not footer):** Settings (language EN/தமிழ், theme, reduce motion), "Routes & stops directory", **About our data**, **For developers** (API Inspector, feed health, samples). A small data-credit line stays visible on every screen.
- No intro splash. Loading uses skeletons.
- Selecting a journey in Plan opens its tracking directly; the passenger never searches twice.

---

## 4. Screens (what the passenger sees)

### 4.1 Plan
- One question: "Where do you want to go?" Destination box; origin defaults to "Near me" (location asked only when tapped) or typed.
- Search suggestions from the local stop/route database; address search (Nominatim) only on pressing Search (no autocomplete on Nominatim).
- Optional quick chips (max 4) generated from data (Section 10). Recent places from the device.
- Weather/traffic banner appears only when it affects the trip window (e.g., rain likely during the journey) and disappears otherwise.

### 4.2 Journey options
Each option: bus number(s), "Leave in X min", boarding stop, arrival time, duration, transfers/walk in one short line. At most one small status line, shown only when relevant ("Detour reported near X" / "Traffic slower than usual"). One primary button: **Track my bus**. Rank by arrival time; no stacked badges.

### 4.3 Track my bus (the core screen)
Top: one sentence of what to do next, then 3 facts.
- Before boarding: "Board 11M at Pondy Bazaar. About 6 min away." Show the next 2-3 buses that reach the destination (from the departures list filtered to the destination), each with bus number, Expected/Timetable time, small chips (AC, low-floor, service type). Primary: **I'm on this bus** (optional step; tracking works at route level without it).
- After boarding: "4 stops to go. Next: T. Nagar. Get off at Central." Secondary: **All stops** (expand) and **Map** (toggle).
- **Alarm switch:** "Alert me 2 stops before Central" — defaults to the journey's destination stop. Status chip always visible: *Alarm on - keep ZTransit open* / *Alarm paused - bus not seen for X min* / *Alarm off*.
- One banner at most for disruption (4.4). Calm "Moving normally" only on the tracked bus when its position is fresh.

### 4.4 Disruption awareness and backup (retained innovation)
While the app is open, the client asks the backend for the journey's status on a short interval (config). If the remaining journey is affected:
- One banner: "Detour reported near Victoria Hostel Road. Your bus may be delayed." Buttons: **See another bus** / **Keep my bus**.
- "See another bus" shows ONE verified option (Section 8): bus number, where to board, where to get off, estimated arrival. If none: "No suitable alternative found right now."
- Accepting switches the shared journey to the new version; tracking, alarm and watching all follow it; the old bus is no longer tracked. Declining dismisses the banner for that unchanged incident.
- When an incident is no longer listed as active: "That detour is no longer listed as active." (never "cleared"/"road open").

### 4.5 Arrive
"You've arrived at Central." Alarm and watching stop automatically; journey ends; optional on-device history (with delete).

### 4.6 Buses tab (browse without a plan)
One search box: stop name or bus number. Results: bus number, towards, "4 min" with label, small chips. Tap a bus: same Track screen. If the user is browsing (no planned journey), tapping a stop in "All stops" sets the alarm target.

### 4.7 City road updates (secondary)
Plain two-line cards (what, where, which buses, until when) with "Why am I seeing this?" and "Read the original notice". Tapping a card focuses it on the map; long road stretches are drawn as lines (render `GeometryCollection`/`LineString`/`MultiLineString`, not only points).

---

## 5. Shared journey state (no broken workflow)

### 5.1 Journey record (single source of truth)
`{ journeyId, version, status: PLANNED|ACTIVE|REROUTED|COMPLETED|CANCELLED|EXPIRED, itinerary (legs, route, board/alight stops, times), activeLeg, binding {vehicleId?, tripId?} , alarm {enabled, targetStopId, stopsBefore}, watching {enabled, lastCheckedAt}, acceptedAlternativeOf? }`
Stored via the existing `journeys` persistence; the client keeps `journeyId` + minimal copy in `localStorage`.

### 5.2 Rules
- Plan selection → Track opens with the same route, stops, times and transfers.
- Selecting a bus sets `binding`; selecting a stop sets `alarm.targetStopId`.
- A disruption message always references the **selected journey's** remaining legs only.
- Accepting a backup creates `version+1`; every screen re-reads; watching and alarm rebind.
- Completing/cancelling stops watching and alarm. Planning a new trip never overwrites an unrelated ACTIVE journey (ask "Switch to the new trip?").
- Reload/reopen: the app restores the active journey from `localStorage`; if the server lost it, it re-registers from the stored itinerary.

### 5.3 Binding (kept minimal)
- Auto: list buses that reach the destination (departures with `route` and `to` filters) ranked by arrival.
- Manual: "I'm on this bus" binds `vehicleId + tripId`; otherwise route-level only and the wording says "a bus on route 11M".
- If the trip match changes for the bound bus, show "We lost track of your bus. Showing route-level times." and fall back; never silently follow another bus.

### 5.4 Privacy statement (accurate)
The server saves planned journeys (origin/destination coordinates, itinerary) in SQLite to serve status checks. No accounts, names or phone numbers. Journeys are purged after a configurable number of hours after completion/expiry. Live location from the phone is optional, used on the device, and not stored. The app says this in one plain sentence in "About our data". Detection and alerts run **while the app is open**; there are no background push alerts in v1.

---

## 6. Plain-language message catalogue (single copy layer, EN + Tamil)

| Situation | Passenger sees | Rule / evidence |
|---|---|---|
| Fresh bus position, no flags | "Moving normally" (tracked bus only) | Position age within `FIX_FRESH_SEC`; matched trip; no deviation flag |
| Normal case | Nothing | Silence = no reported problem |
| Observed bus speeds well below typical on the route's corridor | "Traffic is slower than usual" | MTC observed speed vs typical below `SLOW_RATIO` for the corridor; label is about MTC bus speeds |
| Matched police diversion/closure alert (HIGH or MEDIUM) | "Detour reported near X" | Time overlap + mapped route + geometry on the remaining leg (HIGH); route+time only = MEDIUM, worded "may affect" |
| Bus off its usual path (validated, Section 7.3) | "Possible route deviation" | Only after N consecutive off-route fixes; never "wrong detour" |
| Prediction from the feed | "Expected 3:42 PM" | Feed predicted arrival |
| Timetable only | "Timetable 3:38 PM" | No live data |
| Live position age | "Live - updated 25 seconds ago" | Vehicle timestamp |
| Old position | "Last seen 9 minutes ago" | Beyond stale limit |
| No live data | "Live data isn't available. Showing the timetable." | Fallback |
| Unmatched/new trip | "A bus on this route. We can't link it to your timetable trip." | Match status |
| Incident disappeared | "No longer listed as active. We can't confirm the road is clear." | Lifecycle inference |
| No reported detour (only where the user asked, e.g., on "Why am I seeing this?") | "No reported detour on this route right now" | Never "road clear" or "safe" |
| No backup | "No suitable alternative found right now." | Verification failed |
| Alarm | "Alarm on - keep ZTransit open" / "Alarm paused - bus not seen for X min" / "Alarm off" | Section 9 |
| Upstream busy | "Live data is busy right now. Trying again in a moment." + Retry | 429/503 |

Writing rules: sentences 15-20 words (max 25), active voice, common words, times in 12-hour IST, durations "12 min", no jargon (no GTFS/trip/protobuf/ID/confidence). Tamil copy reviewed by a fluent speaker. Provider alert text appears cleaned to one line with the original behind "Read the original notice".

---

## 7. Detection logic (internal; keep strict)

### 7.1 Freshness (do not confuse unchanged with stale)
Keep five indicators: `ok`, `source_updated`, `fetched`, our `last_successful_poll`, our `first_seen_at`. `ok:false` = STALE last-good copy; `ok:true` with unchanged `source_updated` is current. Only qualifying polls (HTTP 200, `ok:true`) count for lifecycle.

### 7.2 Incident match (reuse the incident engine)
Time overlap (required) + mapped route (provider route numbers, split on `/`, normalised, unmapped logged) + geometry intersecting the shape slice between the passenger's boarding and alighting stops (configurable buffer) + direction where given. **Stop IDs are not used for HIGH** (provider stop IDs did not match GTFS in testing). Only remaining legs are assessed. Long-running `standing`/`scheduled` diversions are shown once as a quiet note, not as new alerts; new/`unplanned` ones raise the banner. Lifecycle: ACTIVE → NOT_RETURNED → CLEARED_INFERRED/EXPIRED only after consecutive qualifying misses; `end` only triggers reassessment; history/`state=all` are not clearance evidence.

### 7.3 Possible route deviation (OFF until validated)
Feature flag `ENABLE_DEVIATION_HINT=false`. Before enabling: verify the existing detector exists; replay real fixes of MTC buses over several days; measure false positives. Rule: bus position farther than `DEVIATION_DISTANCE_M` from the trip's shape for `DEVIATION_MIN_FIXES` consecutive **fresh** fixes, bus matched to the trip, not a `new-` trip, and no matching official diversion explains it. Wording: "Possible route deviation" only. If an official diversion matches, show "Official diversion reported" instead.

### 7.4 Traffic slower than usual
From the traffic speeds endpoint (observed MTC bus speeds, typical/free-flow values). Show only for corridors on the passenger's remaining route and only when below `SLOW_RATIO`. Never convert it into a delay number unless computed from feed delays.

---

## 8. Backup bus (verified, never manufactured)

Trigger: HIGH/MEDIUM impact on a remaining leg, or an explicit "See another bus".
1. Origin = next valid boarding stop at/after now (or the passenger's current stop); destination = original destination. Never replan from a stop already behind the passenger.
2. Candidates = planner results (`system=mtc`, a small number of calls, `MAX_REPLAN_CALLS`), optionally one nearby origin stop within a walking limit.
3. For every bus leg of every candidate run the same impact matcher. Reject candidates whose legs are affected, or that reuse the affected leg. A different route number alone is not verification.
4. A candidate is valid only if it **reaches the destination**; validate with the planner leg stops (not "serves the same stop").
5. Show one best option: bus number, board here, get off there, estimated arrival (Expected or Timetable). Wording: "Checked against reported detours" (never "safe"). If none: "No suitable alternative found right now."
6. Never switch automatically. Accepting creates a new journey version (5.2). Bus-only (no Metro itineraries from this planner).

---

## 9. Get-off alarm (honest and simple)

- Switch: "Alert me 2 stops before [stop]" (`ALARM_STOPS_BEFORE` configurable). Target defaults to the journey's destination stop; in Buses browsing the passenger taps a stop.
- Tracks progress from the bound bus's trip updates/positions (remaining stops by `stop_sequence` on the matched trip; for `new-` trips derive order from the route direction and label "approximate"). Optional phone location (permission asked only when the passenger enables it) confirms nearness.
- Chime and a clear on-screen message when the threshold is reached; second reminder at the previous stop. Sound starts from the passenger's own tap on the alarm switch (test on iOS Safari and Android Chrome); provide a visible fallback if sound is blocked.
- Works while the page is visible. The screen wake lock is released when the page is hidden and must be re-requested when visible; the app explains this in one line and does not promise background alarms.
- States: **On / Paused (reason) / Off**. Pause when: bus not seen for `ALARM_LOST_MIN`, bound trip changed, feed unavailable. When paused, offer "Use my location" or "Pick my stop" fallback.
- Skipped/cancelled stop: if the target stop disappears from remaining stop predictions, say "This bus may not stop at [stop]" and offer the backup flow.
- No notification permission requested in v1.

---

## 10. No hard-coding (data-driven rules)

- Quick chips: popular destinations computed from the database (e.g., stops with the most serving routes, within a configured top-N), resolved to real stop IDs; max 4; shown on focus.
- Hub chips in Buses: the same query; shown after focus.
- Bus numbers, stop names, counts, times, fares: from data only. No fares (no verified source).
- Service dates and timezone from feed metadata (Asia/Kolkata).
- Thresholds (`FIX_FRESH_SEC`, `SLOW_RATIO`, `DEVIATION_*`, `ALARM_*`, `MAX_REPLAN_CALLS`, `POLL_*`, retention hours) from config, defaults documented, calibrated with real data.

---

## 11. Backend (thin aggregation, reuse existing endpoints)

Existing endpoints stay. Add (names suggestive; adapt to the codebase):
- `GET /api/journeys/:id/status` → `{ journey, activeLeg, binding, tracking {label, fixAge, source}, nextStop, stopsRemaining, destinationEta {value, kind: expected|timetable}, impacts[] (plain codes → copy layer), watching {lastCheckedAt}, alarm {state, reason?}, freshness }`
- `POST /api/journeys/:id/board` (bind vehicle or route-level), `POST /api/journeys/:id/alarm`, `GET /api/journeys/:id/backup`, `POST /api/journeys/:id/accept`, `POST /api/journeys/:id/end`
- `GET /api/buses/search?q=` (stops and bus numbers together), `GET /api/buses/:vehicle/track`
- `GET /api/places/suggest?kind=quick|hub`
One shared upstream poller (no per-user upstream polling); respect 120 requests/min and provider caching; every upstream call visible in the API Inspector; descriptive User-Agent; provider attribution.
Replay mode (incident history): developer area only, behind `ENABLE_REPLAY=true`, labelled REPLAY.

---

## 12. Where each innovation lives (nothing removed, just quiet)

| Innovation | Where the passenger meets it |
|---|---|
| Disruption awareness | Status line on journey options; one banner on Track; bell badge; "City road updates" |
| Detour check | "Detour reported near X" only when it matters; "Why am I seeing this?" |
| Rerouting / backup bus | "See another bus" in the banner |
| Get-off alarm | One switch on Track |
| Right bus? | Chips on bus rows (route number shown on the bus, service type, AC, electric, low-floor) + "What to look for" in Details |
| Route reliability | In Details: "Usually about X min late around this hour (based on N trips)" only with enough samples |
| Possible ghost bus | In Details: "No live bus seen for this timetable trip" (evidence, never a claim) |
| API Inspector / sources | More → For developers / About our data |
| Tamil/English | Settings toggle persisted, full coverage |
| Accessibility filters | Chips: low-floor, AC, Ladies-only service where present |

---

## 13. Phases and gates (one phase per session)

**Phase 0 — Inspect and prove (no code changes).** Report existing vs missing (including whether a deviation detector exists and what the `journeys` table stores). Test real data: for a real route, check predictions, match rate, fix ages, `new-` trip share, trip-match stability, speeds/typical values. Record real samples in `docs/samples/`. Gate: honest report and chosen thresholds.
**Phase 1 — Shell and copy layer.** 2 tabs, bell, header More, data-credit line, EN/TA copy layer, remove splash and permanent cards. Gate: all existing pages still reachable; no raw IDs on passenger screens.
**Phase 2 — Plan and options.** Search, data-driven chips, simple options, "Track my bus" hand-off with shared journey state. Gate: same route/stops/times on Plan and Track.
**Phase 3 — Track my bus.** Binding, next stop, stops remaining, labels, All stops, Map toggle, fallbacks. Gate: tracks a real bus; handles stale/missing/mismatched data.
**Phase 4 — Alarm.** States, location option, fallbacks, wake-lock handling. Gate: works with the page open on a phone; honest states otherwise.
**Phase 5 — Watching and alerts.** Incident matching on remaining legs, lifecycle, banner, bell, City road updates with line geometry, long-diversion rules. Gate: replayed real incident (labelled REPLAY) flows to a banner.
**Phase 6 — Backup bus.** Verification, accept → new version, rebind. Gate: affected candidates rejected; "No suitable alternative" works.
**Phase 7 — Optional hints.** Traffic slower than usual; deviation hint only if validated; reliability and ghost-bus notes.
**Phase 8 — Docs, Postman, demo, usability.** Update `docs/api-integration.md` and `docs/api-research.md`; add new endpoints to the Postman collection with tests; demo runbook; run usability tests with 3-5 outside people; fix confusion points.

---

## 14. Test matrix (additions)

| Test | Expectation |
|---|---|
| Rendered text scan | No raw IDs, field names, JSON, `undefined`/`null` on passenger screens |
| Sentence length check | Under 25 words; average under 20; Tamil reviewed |
| Density at 360/768/1280px | One primary button per screen; one banner; next 3 stops |
| Plan → Track | Same journey on both; no re-search |
| Binding changes / lost | Honest fallback message |
| Prediction vs GPS labels | Predictions never labelled Live GPS |
| Stale feed / 429 / 5xx | Plain message + Retry; timetable fallback |
| Alarm: page hidden then visible | Wake lock re-requested; state updated |
| Alarm: bus lost / skipped stop | Paused with reason / "may not stop" |
| Alarm sound blocked | Visible fallback |
| Incident on passed leg | No alert |
| Long-running diversion | Quiet note, not repeated banner |
| Backup reaches destination | Only then shown; else "No suitable alternative found right now." |
| Backup uses affected leg | Rejected |
| Accept backup | Version+1; old tracking stops; watching follows new |
| Two journeys | Independent; no overwrite without confirm |
| Complete/cancel | Watching and alarm stop; purge scheduled |
| Reload | Active journey restored |
| Developer area | Reachable via More; absent from passenger tabs |
| Existing tests (54+) and contrast (38/38) | Still pass |
| Hard-coded data scan | No literal stop/route/bus names in chips or copy |
| Usability with 3-5 outsiders | Main task unaided; issues logged and fixed |

---

## 15. Deliverables

Working app; GitHub branch/PR; `docs/api-integration.md` (per API: purpose, auth, parameters, real sample, limits, errors, licence); `docs/api-research.md` (free-vs-paid comparison, reasons); Postman collection + environment with tests including new endpoints (run with Newman); demo runbook (real Chennai journey, live and REPLAY, API Inspector walkthrough); attribution (Reclaim: cite the original department and link reclaimchennai.city; OpenStreetMap; Open-Meteo; map tile provider).

---

## 16. Final report the agent must produce
Repository inspection results; Phase 0 evidence; per-phase real build/test output; thresholds chosen and why; unverified items; stated limits (MTC positions refresh ~3 minutes; trip matching is inferred; alerts only while the app is open; bus-only alternatives; no fares; diversion data depends on police posts).
