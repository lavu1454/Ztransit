# ZTransit — Disruption-Aware Journey Monitoring and Rerouting
## Build Plan for the Existing Application (research-corrected v2)

> Give this file to the AI development agent. Work phase by phase. Do not skip the Phase 0 data proof.

---

## 0. Rules for the AI agent

1. **Inspect the repository first.** Report: existing traffic/alert endpoints, how journeys are planned, how realtime is polled, how SQLite is used, whether any journey persistence, scheduler or notification code exists. Do not assume. Do not modify code until the report is written.
2. **Preserve everything that works** (routes, APIs, state, database logic, tests, design system). Add; do not rewrite.
3. **Real data only.** No fabricated incidents, delays, ETAs, fares, or "safe route" claims. Replayed history must be labelled REPLAY and never shown as live.
4. **Never state more than the evidence supports.** "Reported incident", "likely affects", "checked against reported incident data". Never "safe", "confirmed delay" or "cleared" unless confirmed.
5. **Build in verified phases.** After each phase run build, type-check and tests, and report real output. Stop at each phase gate.
6. **Secrets stay in `.env`.** Add new settings to `.env.example`.
7. **Everything tunable is configuration** (poll interval, buffers, windows). Defaults below are starting values to be calibrated, not facts.
8. Show data freshness and source attribution on every incident UI element. Every status = colour + icon + text label.

---

## 1. Goal and honest promise

Detect a **newly reported** road incident (accident, breakdown, closure, diversion, waterlogging, works) as soon as the data provider publishes it, decide whether it affects a passenger's monitored journey, and offer a practical alternative journey the passenger can accept.

**What we promise:** near-real-time alerts within minutes of the incident being **published by the source**.
**What we do not promise:** detecting an accident before it is reported, instant (seconds) alerts, or complete Chennai coverage.

Delay chain (only the last stages are ours):
`occurrence → police/source report → provider placement → provider cache → ZTransit poll → ZTransit matching → re-plan → notification`
Store these timestamps separately: `start` (provider's incident time), `source_updated`, `fetched`, `first_seen_at` (our detection), `notified_at`.

---

## 2. Verified provider facts (Reclaim City Traffic API, from its public docs)

Source: https://api.reclaim.city/docs/ (read on 12 Dec 2026). Marked **DOC** = documented; **UNTESTED** = needs live Chennai test in Phase 0.

| Fact | Status |
|---|---|
| `GET /traffic/v1/{city}/alerts` — alerts in force now, newest first; params `state` (`active` default, `upcoming`, `all`), `type`, `route`, `bbox`, `lat/lon/radius`, `limit` | DOC |
| Types include `accident`, `breakdown`, `diversion`, `closure`, `works`, `waterlogging`, `congestion`, `tree_fall`, `event`, `other` | DOC |
| Each alert is a GeoJSON Feature: Point, or `GeometryCollection` of point + road stretch | DOC |
| Properties include `id`, `agency`, `type`, `kind`, `severity`, `status`, `place`, `direction`, `text`, `start`, `end`, `source_url`, `route_ids`, `stop_ids`, `tags`, `vehicles` | DOC (shown in a Hyderabad example; Chennai shape UNTESTED) |
| `end` = time the police gave, **or an expected clearing time by type** when none given. It is NOT confirmed clearance | DOC |
| `freshness` block: `source_updated` = when underlying data last changed; `ok:false` = last refresh failed, you are receiving the last good copy | DOC |
| `GET /traffic/v1/{city}/alerts/history` with `since`, `until`, `type`, `route`, `bbox`, `lat/lon/radius`, `offset`, `limit` (up to 5000). Chennai history starts **July 2026** | DOC |
| `route` filter uses "the city map's route numbers"; example `route_ids` values are compound, e.g. `"16A/20P"` | DOC (Chennai format UNTESTED) |
| Times are Unix seconds; coordinates are `[longitude, latitude]` | DOC |
| Alerts come from police posts; place may be wrong when a post is vague | DOC |
| Transit planner `plan?system=&from=&to=&time=&arrive_by=` has **no documented avoid/exclude parameter** | DOC |
| Limits: 120 requests/min per address (transit API); confirm traffic API limit, caching, terms and User-Agent request on the docs page before production | Re-confirm |
| Each source retains its owner's terms; storing/redistributing data and historical replay must be confirmed | **Open policy question** |

---

## 3. Verified review of the identified gaps

| # | Gap | Verdict | Fix in this plan |
|---|---|---|---|
| 1 | `source_updated` not advancing is treated as stale | **Valid bug.** Docs define it as "last changed", not "last checked". Unchanged data can be current | Section 4.2 multi-indicator freshness model |
| 2 | Two missed polls = cleared | **Valid.** `end` is an expected time; absence can mean removal, failed refresh, or dataset change | Section 4.3 lifecycle with UNKNOWN state and evidence rules |
| 3 | Route ID comparison assumed | **Valid.** IDs are the city map's numbers and can be compound (`16A/20P`); GTFS IDs may differ | Section 4.4 mapping table built and tested in Phase 0/2 before matching |
| 4 | Geometry matching under-specified | **Valid** (engineering) | Section 4.5 ordered checks and confidence scoring |
| 5 | No passenger-state check | **Valid.** A saved journey for tomorrow or one already passed must not alert as current | Section 4.6 journey state machine and time window |
| 6 | Privacy/ownership of saved journeys | **Valid** | Section 4.7 token, consent, expiry, deletion |
| 7 | Reroute logic is not traffic-aware | **Valid.** The planner has no exclusion parameter | Section 4.8 generate-then-verify rerouting |
| 8 | Data storage/replay policy | **Valid open question** | Section 9 policy checklist (confirm before publishing) |
| 9 | Scope too large for one day | **Agree** | Section 7 MVP: one complete scenario |
| 10 | Missing tests | **Valid** | Section 8 test matrix |

Unverified in this pass (do not state as fact in the demo): Google traffic layer not being a structured incident feed; TomTom recommending Orbis for new integrations; any provider's terms on data storage.

---

## 4. Design

### 4.1 Data model (SQLite, new migration; do not alter existing tables)

- `provider_polls(id, endpoint, started_at, finished_at, http_status, ok, source_updated, fetched, alert_count, error)`
- `incidents(id PK = provider id, city, type, kind, severity, provider_status, place, text, start_ts, end_ts, source_url, route_ids_json, stop_ids_json, geometry_json, first_seen_at, last_seen_at, last_changed_at, lifecycle_state, missed_fresh_polls, is_replay, raw_json)`
- `incident_events(id, incident_id, event, at, details_json)` — NEW, UPDATED, NOT_RETURNED, REAPPEARED, CLEARED_INFERRED, EXPIRED
- `route_alias_map(provider_route_id, gtfs_route_id, method, verified_at)` and `unmapped_provider_routes(provider_route_id, first_seen_at, count)`
- `monitored_journeys(id, token_hash, itinerary_json, planned_departure, planned_arrival, state, consent_at, expires_at, version, parent_id, created_at)`
- `impact_assessments(id, journey_id, incident_id, leg_index, confidence, evidence_json, assessed_at, notified_at, dismissed_at)`

### 4.2 Freshness model (fixes Gap 1)

Keep five indicators, never collapse them:

| Indicator | Meaning |
|---|---|
| `freshness.ok` | Did the provider's latest source refresh succeed |
| `freshness.source_updated` | When the underlying data last changed |
| `freshness.fetched` | When the provider fetched/served the data |
| `last_successful_poll` (ours) | Last time our backend got a valid response |
| `first_seen_at` (ours) | When we first detected an incident |

Feed status rules:
- `ok:false` → **STALE (last good copy)**. Do not use for clearing decisions.
- Our poll failing/timeouts, or `last_successful_poll` older than `FEED_MAX_POLL_AGE` → **UNAVAILABLE**.
- `ok:true` and `source_updated` unchanged → **CURRENT**. Show "Source last changed X ago" as information only. Do not show a stale warning.
- Optional `SOURCE_SILENCE_WINDOW` (long, configurable): show a neutral note "No new reports from the source since X", not an error.
- Only polls with `ok:true` and a valid HTTP 200 count as **qualifying polls** for lifecycle decisions.

### 4.3 Incident lifecycle (fixes Gap 2)

States: `NEW → ACTIVE → NOT_RETURNED (status unknown) → CLEARED_INFERRED | EXPIRED`, with `REAPPEARED → ACTIVE`.

Rules:
1. NEW on first sighting in a qualifying poll; ACTIVE afterwards while returned.
2. If an ACTIVE incident is missing from a **qualifying** poll, mark `NOT_RETURNED` and increment `missed_fresh_polls`. Non-qualifying polls never increment it.
3. While `NOT_RETURNED`, keep it on affected journeys, labelled "No longer returned as active — clearance not confirmed".
4. Evidence to move to `CLEARED_INFERRED`: at least `CLEAR_MISSED_POLLS` consecutive qualifying misses **and** a check of `alerts?state=all` / history that does not show it as active (test exact behaviour in Phase 0). Passenger wording: "Reported incident no longer listed as active." Never "cleared" or "road open".
5. `EXPIRED` only when `end` has passed **and** it has been absent for the configured period. `end` triggers reassessment, never proof.
6. If it reappears, return to ACTIVE and log REAPPEARED.
7. On CLEARED_INFERRED/EXPIRED, reassess monitored journeys: offer "your original route may be usable again" with the same wording rules.

### 4.4 Route mapping (fixes Gap 3)

Phase 0/2 deliverable before any route-based matching:
1. Pull real Chennai alerts (`state=all`, plus history since 2026-07-01).
2. Extract every distinct `route_ids` value; split compound values on `/`; trim; normalise case/whitespace.
3. Map to GTFS `route_short_name` (and `route_id`) with ordered methods: exact, normalised, alias. Store method in `route_alias_map`.
4. Log every unmapped value in `unmapped_provider_routes`; publish the mapped percentage.
5. Check direction and route variants; map to all matching GTFS routes, not just one.
6. Only mapped routes may contribute HIGH confidence.

### 4.5 Impact matching (fixes Gap 4)

For each bus leg of a monitored journey (boarding stop → alighting stop, planned time window), run in order:
1. Time overlap between the incident (`start`, `end` as expected window) and the leg's expected time window. **Required gate.**
2. Route mapping (4.4).
3. Affected `stop_ids` that lie **within the passenger's boarding-to-alighting stop range**.
4. Incident geometry (point/line) intersecting the **shape slice between boarding and alighting**, within `GEOMETRY_BUFFER_M` (configurable; calibrate with history).
5. Direction check when `direction` is provided.

Confidence:
- **HIGH:** time overlap + mapped route + (stop in range OR geometry intersects slice).
- **MEDIUM:** time overlap + (mapped route only OR geometry only).
- **LOW:** proximity only — logged for analysis, never shown as an alert.
A route-ID match alone is never HIGH. Store the evidence for each assessment (`evidence_json`). Do not tell a passenger about delay; only "likely affected / may be affected".

### 4.6 Journey state and travel window (fixes Gap 5)

States: `PLANNED, ACTIVE, PAUSED, COMPLETED, CANCELLED, EXPIRED`.
- Monitor only journeys with explicit consent whose window is `[departure − MONITOR_LEAD, arrival + MONITOR_TAIL]`.
- A journey for another day is never alerted as "current". Outside its window it is dormant.
- Remaining-segment check: only legs not yet passed can be affected. "Passed" is inferred from schedule time, or from an explicit "I'm on the bus / I've boarded" action, or optional geolocation. If position is unknown, say so and reassess only legs whose scheduled start is in the future.
- Replan origin: the next valid boarding stop at or after now, or the user's nearest valid stop. Never replan from a stop already behind the passenger.
- Completed/expired journeys stop being monitored automatically.

### 4.7 Privacy and ownership (Section 3 concern)

- Explicit "Monitor this journey for disruptions" action with a plain explanation. "Stop monitoring" and "Delete journey" always available.
- Access via an unguessable random token (e.g. 32 random bytes), stored hashed; token kept in the browser. Never sequential IDs. No endpoint lists journeys without the token.
- No names, phone numbers or accounts. Store the minimum itinerary data. Set `expires_at` (default: end of travel window + 24 h; configurable) and purge.
- Explain: clearing browser storage loses access to the journey; the backend then expires it.
- Do not expose stored itineraries or locations through public endpoints.

### 4.8 Rerouting (fixes the planner limitation)

The Reclaim planner is a timetable planner with no incident-exclusion parameter. Therefore:
`generate candidate itineraries → verify each against incidents → rank valid ones`.
1. Origin = valid current position (4.6). Time = now (or user's chosen time).
2. Generate a **small** candidate set: planner at the same time; at most a few nearby alternative origin stops within a walking limit; a later departure only if offered as an explicit "leave later" option with its time cost shown. Cap total planner calls per reroute (`MAX_REPLAN_CALLS`) and respect rate limits.
3. Run the 4.5 matcher on every bus leg of every candidate (same logic as the original).
4. Reject candidates with HIGH/MEDIUM impact. Candidates with no assessment are "no reported incident found" — never "safe". Keep uncertain ones in a separate group.
5. A candidate that reuses the affected leg is not an alternative. A different route ID alone is not verification.
6. Rank: earliest arrival, fewer transfers, reasonable walking. Show arrival/duration change versus the original.
7. If none passes: keep the original, say so, and show what was checked.
8. **Never change the journey automatically.** Passenger chooses Keep original / Accept alternative. Accepting creates a new journey version (`parent_id`) and keeps monitoring it.
9. Metro/CMRL options come from the planner when it returns them; no Metro incident matching in MVP.

### 4.9 Polling and rate limits

- One backend poller for the city (not per user). Default `INCIDENT_POLL_SEC=60` (configurable; the provider caches responses, so polling faster than its cache gives no benefit).
- Descriptive User-Agent. Timeout, retry with backoff, jitter, 429 handling. Log every call in the API Inspector.
- Guard against duplicate pollers (single-instance lock). Persist `last_successful_poll`; on restart, resume and catch up without duplicating incidents or notifications.
- If the host sleeps, show "Monitoring paused" and catch up on wake.
- Deduplicate by provider `id`; update when `text`, `end`, `severity` or geometry change; avoid repeated banners for unchanged incidents.
- Delivery: in-app banner/feed via SSE (Section 10b) with polling fallback. No background push in MVP.

### 4.10 Passenger UX

Plain language only — no `route_ids`, GeoJSON or severity scores shown.

- Banner: "Possible disruption on your journey" · "Reported traffic incident · source updated 4:42 PM" · "Your bus route may be affected" · Impact: likely/possible · Delay: unknown · [Keep original] [View alternative].
- Alternative card: route summary, duration, arrival change, transfers, walking, label "Checked against reported incidents" · [Accept] [Go back].
- Separate "incident detected" from "delay confirmed". Never show a fake ETA or delay.
- Show only incidents relevant to the selected journey by default (map toggle for all).
- Dismiss and "Stop monitoring" controls; no repeated banners for the same unchanged incident.
- Source, freshness and lifecycle labels available in a details drawer. Status badges use colour + icon + text.
- Optional measured context only if backend provides it: "Bus speeds on this stretch are X% below usual (MTC buses)". Label as bus speed, not general traffic.

---

## 5. New backend endpoints (names are suggestions)

- `GET /api/incidents?state=&type=&bbox=` — stored incidents with lifecycle and freshness.
- `GET /api/incidents/feed-status` — all five freshness indicators.
- `POST /api/monitor` (consent) → returns token; `GET /api/monitor/:token`; `DELETE /api/monitor/:token`; `POST /api/monitor/:token/boarded`.
- `GET /api/monitor/:token/impacts` — assessments with evidence and confidence.
- `POST /api/monitor/:token/alternatives` — generate and verify candidates.
- `POST /api/monitor/:token/accept` — create new journey version.
- `GET /api/admin/route-mapping` — mapped/unmapped provider routes (also shown in the API Inspector).
- `POST /api/dev/replay` — replay stored history, flagged `is_replay`, disabled in production.

---

## 6. Phases and gates

**Phase 0 — Prove the data (no feature code).**
Call Chennai `alerts?state=all`, `alerts?state=active`, `alerts/history?since=2026-07-01`. Record: status, timestamps, `freshness` values, count by type, how many have `route_ids`/`stop_ids`/geometry, route-ID format, how a cleared alert looks in `state=all`/history. Save real responses to `docs/samples/`. Compare against GTFS.
Gate: report coverage honestly (alerts per week, % with route/stop IDs, % mappable). If Chennai volume or mapping is too low, tell the user before building further.

**Phase 1 — Poller, freshness and incident store.** Implement 4.2, 4.3 tables and poller. Gate: tests for freshness and lifecycle rules pass; Inspector shows polls.

**Phase 2 — Route mapping.** Implement 4.4. Gate: mapped percentage reported; unmapped list visible.

**Phase 3 — Journey monitoring and impact matcher.** 4.5–4.7. Gate: one saved test journey correctly matched using a real incident from history (labelled REPLAY).

**Phase 4 — Alternatives.** 4.8. Gate: a real itinerary list, verified per leg, original-affected candidates rejected.

**Phase 5 — UI.** 4.10 using the existing design system. Gate: full flow works end to end with loading/empty/error/offline states.

**Phase 6 — Lifecycle follow-up.** Reassessment on NOT_RETURNED/CLEARED_INFERRED; journey completion/expiry.

**Phase 7 — Docs and Postman.** Update `docs/api-integration.md`, `docs/api-research.md`, Postman collection (provider endpoints and new ZTransit endpoints), and a demo runbook.

### One-day MVP target
One complete scenario only: real/replayed incident → saved bus journey → HIGH-confidence match → verified alternative → passenger compares and accepts → updated itinerary shown.
Defer: closed-app push notifications, multi-user scale, Metro incident matching, congestion-based delay, second provider, fuzzy deduplication, advanced ranking, automatic switching.

---

## 7. Demo honesty

Real accidents may not occur during a demo. Use the history replay, clearly labelled **REPLAY — not live**, and also show the live poller status, freshness indicators and a live API Inspector entry.

---

## 8. Test matrix

| Test | Purpose |
|---|---|
| `source_updated` unchanged, `ok=true` | No false stale warning |
| `ok=false` with old data | Marked STALE (last good copy); no clearing decisions |
| Poll timeout / HTTP 429 / 5xx | Backoff, UNAVAILABLE state, no crash |
| Provider schema change | Validation fails gracefully |
| Compound route IDs (`A/B`) | Split and map correctly |
| Provider route ID not in GTFS | Logged as unmapped; no HIGH confidence |
| Incident near route but on another road | No false alert |
| Point incident vs long road stretch | Geometry handled; GeometryCollection parsed |
| Direction mismatch | Downgraded/ignored |
| Incident outside travel window | No alert |
| Journey tomorrow | Dormant, no "current" alert |
| Passenger already passed the segment | No alert; no backward replan |
| Incident missing from one fresh poll | NOT_RETURNED, still shown, not cleared |
| Incident missing during non-qualifying polls | No counting |
| Incident reappears | Back to ACTIVE, no duplicate banner |
| `end` passes while still returned | Reassess only |
| Planner returns the affected route | Candidate rejected |
| Planner returns no alternative | Original kept, explained |
| Alternative has different route ID but affected stop | Still rejected |
| Two incidents on one journey | One consolidated alert |
| Accepted alternative later affected | Reassessed |
| Poller restart / host sleep | Resumes, no duplicates or lost journeys |
| Token access | Other tokens cannot read a journey; delete works; expiry purges |
| Replay mode | Always labelled; never mixed with live |

---

## 9. Policy checklist (confirm before publishing)

- May incident records and raw provider responses be stored persistently?
- Is historical replay permitted? Is redistribution to end users permitted?
- Attribution required (provider and original traffic authority; link `source_url`)?
- Rate limit and caching for the traffic API; descriptive User-Agent; contact the provider for sustained high-volume use.
- Any commercial-use restriction.
Keep attribution visible in the UI and on the Data Sources page.

---

## 10. Optional second source (not in MVP)

TomTom Traffic Incident Details: TomTom's pricing page lists **2.5K free requests per month** for this API, no credit card needed (re-confirm current figure and terms). That is roughly one request every 17 minutes if spread evenly, so it is **NOT a polling feed**. Use it only as an on-demand cross-check, for example when a monitored journey is active and a HIGH/MEDIUM Reclaim match exists, with a hard monthly budget counter and a stop at 80% of quota.
Requires an API key in `.env` (`TOMTOM_API_KEY`, server-side only). Needs its own Chennai live test (which fields are returned, whether Chennai returns usable records, timestamp meaning), field mapping, and a storage/usage terms check. Do not store raw TomTom responses long-term until terms are confirmed. Do not integrate until verified. HERE Traffic is unverified (pricing, terms, Chennai quality); do not integrate.

Unverified claims from other research (do not rely on them): "ETag/304 support", "5-15 s refresh for traffic alerts", bus anomaly flags "g"/"o", TomTom and HERE storage-term durations, HERE pricing.

---

## 10b. In-app delivery with Server-Sent Events (SSE)

Add `GET /api/monitor/:token/stream` (SSE) so an open browser tab receives impact and lifecycle events from the backend without polling. Rules: authenticate with the monitor token; send heartbeat comments; the client reconnects and re-fetches `/impacts` to recover missed events; no duplicate banners for the same assessment (use `impact_assessments.notified_at`); SSE works only while the app is open. Background push (service worker, HTTPS, stored subscriptions) is deferred.

---

## 11. Final report the agent must produce

Repository inspection findings; Phase 0 evidence; per-phase real build/test output; mapped-route percentage; list of unverified items; limitations stated plainly (publication delay, coverage depends on police posts, no delay estimate, replay vs live).
