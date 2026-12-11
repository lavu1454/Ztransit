# ZTransit — Real-World Chennai Public Transport Assistant
## Product Requirements, Data Sources, Architecture, and End-to-End Workflow

> **Project rule:** ZTransit must be a real-data, integrated, interactive transport application. It is not a mockup, toy demo, or presentation-only prototype. Every implemented feature must use verified live or published data, communicate through defined interfaces, and report its actual data status. Never fabricate buses, routes, stops, schedules, arrival times, vehicle locations, alerts, or API results.

---

## 1. Instructions to the AI Development Agent

Act as a senior full-stack engineer, transit-data engineer, system architect, QA engineer, and product developer.

Build **ZTransit**, a Chennai public-transport assistant that helps a user:

- Search for real bus stops, routes, and destinations.
- Explore route details and ordered stops.
- View published schedules where valid schedule data exists.
- Plan journeys between real locations.
- See live vehicle positions or predictions only when genuine data is available and correctly matched.
- View a journey and its relevant transit information on an interactive map.
- Understand transfers, walking segments, schedule/live distinctions, alerts, and data freshness.
- Receive graceful, truthful fallbacks when a data source is unavailable or does not cover a requested journey.

### Non-negotiable rules

1. **Real data only.** Do not create dummy records, sample buses, fake routes, fake timetable entries, simulated live locations, fabricated alerts, or placeholder results that look real.
2. **No hard-coded transit facts.** Do not hard-code route names, stop names, stop counts, bus counts, service dates, schedules, vehicle IDs, arrival times, or API response data. These must come from verified feeds/APIs and be stored or fetched dynamically.
3. **Configuration is allowed; transit facts are not.** API base URLs, environment variable names, feature flags, polling intervals, schema mappings, and application settings may be configured. Actual transit content must be data-driven.
4. **Do not pretend an API is working.** Test every selected endpoint and record its response, status, timestamp, format, and limitations. Mark it `VERIFIED`, `TESTED`, `PROPOSED`, or `UNVERIFIED`.
5. **No broken module chain.** Each module must use shared IDs, documented contracts, and backend services. Do not build isolated pages that each fetch unrelated data or invent their own identifiers.
6. **Do not silently substitute fake data.** If a live feed fails, show valid static schedule data if available and clearly label it. If static data is unavailable, show a truthful unavailable/error state.
7. **Respect source attribution, licences, usage policies, and rate limits.** Review the current licence and terms for every dataset/API before production use.
8. **Do not hard-code current dates or service calendars.** Read service validity and timezone from feed metadata and source data.
9. **Keep secrets out of source code.** Use environment variables and `.env.example`; never commit API keys or credentials.
10. **Build in verified phases.** Do not generate the entire application in one untested pass. Implement, run, validate, and connect each phase before proceeding.

---

## 2. Product Goal

Create a cohesive application where the user can search a real Chennai origin and destination, receive valid public-transport journey options, inspect the route and stops, view schedule information, and see relevant live data when a real feed supports it.

The product must distinguish clearly between:

- **LIVE:** actual reported real-time vehicle or trip data, with source and timestamp.
- **PREDICTED:** an arrival estimate or vehicle position explicitly identified as estimated by the source/system.
- **SCHEDULED:** published timetable information derived from a valid static transit feed.
- **STALE:** real-time data exists but is too old to trust as current.
- **UNAVAILABLE:** the relevant source does not provide the requested information or is temporarily failing.
- **UNMATCHED:** a live vehicle/update cannot safely be linked to the selected GTFS trip/route.

Never display an estimated or scheduled value as a live GPS observation.

---

## 3. Free / Open Data and API Sources Discussed

These are candidate sources to investigate and integrate. **The agent must re-check availability, current endpoint behavior, licences, data coverage, and usage rules at implementation time.** A URL in this document is not proof that a particular endpoint is currently healthy.

### 3.1 Reclaim.city — Chennai MTC GTFS and Realtime

**Documentation / API catalogue**
- Reclaim Transit API docs: https://api.reclaim.city/docs/
- OpenAPI specification: https://api.reclaim.city/transit/v1/openapi.json
- GTFS feed catalogue: https://maps.reclaim.city/gtfs/feeds.json
- Static Chennai MTC GTFS ZIP: https://maps.reclaim.city/gtfs/mtc.zip
- GTFS download pattern documented by catalogue: `https://maps.reclaim.city/gtfs/{feed_id}.zip` (resolve the actual feed ID from the catalogue; do not assume IDs for other agencies).

**Realtime feed endpoints to verify**
- Vehicle positions JSON: https://maps.reclaim.city/mapsv2/rt/vehicle_positions.json
- Trip updates JSON: https://maps.reclaim.city/mapsv2/rt/trip_updates.json
- Feed status JSON: https://maps.reclaim.city/mapsv2/rt/status.json
- Vehicle information JSON: https://maps.reclaim.city/mapsv2/rt/vehicles_info.json
- Realtime protobuf versions may also be available; confirm exact current endpoint paths in the official Reclaim documentation before using them.

**Transit API**
- Base path documented as: `https://api.reclaim.city/transit/v1/`
- Use the API documentation/OpenAPI to confirm exact operations and parameters for systems, stops, departures, journey planning, routes, buses, and alerts.
- Do not invent endpoint paths or request parameters. Generate the client from the current OpenAPI or implement from verified documentation.

**Important caveats**
- Reclaim is a community/third-party data service, not an official MTC live API. State the source accurately.
- The Chennai MTC realtime feed may be derived from public tracking sources. Validate its actual coverage and quality.
- A realtime bus is not automatically part of the selected journey. Match it to a trip/route only when identifiers and evidence support the match.
- Reclaim documentation has described rate limits and caching behavior (including a limit around 120 requests/minute per address and short caching). Re-check current limits before implementation; cache appropriately and handle `429`/`503`.
- Live feeds may be updated periodically. Use a configurable, respectful polling interval, based on source documentation and response headers/status. Do not poll aggressively.
- Estimated vehicle positions, if supplied, must be labelled **estimated**, not GPS/live.
- Read the feed catalogue for source, licence, checksum, feed version, and service dates. Do not hard-code counts or validity dates.

### 3.2 Reclaimchennai — India GTFS Repository

- Repository: https://github.com/reclaimchennai/India_GTFS
- Chennai feed/catalogue/download details are maintained in the repository and associated Reclaim feed catalogue.
- Use the repository and catalogue to inspect the actual Chennai feed, metadata, source attribution, licence, checksum, and service window.
- Prefer reproducible feed releases/catalogue entries over manually copied transit facts.
- Do not assume a repository file path or dataset version without checking the current repository.

### 3.3 CUMTA — Chennai Unified Metropolitan Transport Authority Open Data

- Official portal: https://opendata.cumta.org/
- Use it to inspect official static transit datasets for Chennai, including MTC, Metro, and suburban rail where available.
- Treat this as a **static/open-data source unless a documented realtime API is found and tested**. Do not claim it provides live bus GPS merely because it publishes transit datasets.
- Compare data coverage, freshness, licensing, identifiers, and service dates against other sources. Do not merge datasets blindly if identifiers or calendars differ.

### 3.4 OpenStreetMap (OSM) — Map and Geographic Context

- Project: https://www.openstreetmap.org/
- Use OSM-compatible mapping data/tiles for map display according to the selected tile provider's current usage and attribution rules.
- Add visible OpenStreetMap attribution where required.
- Do not assume the public OSM tile service is a free unlimited production tile API. Select a provider with terms suitable for the application and configure it properly.
- OSM can provide geographic context and some transit-related mapping, but it must not replace verified GTFS schedules or realtime feeds.

### 3.5 Nominatim — Geocoding

- Documentation and usage policy: https://nominatim.org/
- Use Nominatim only for supported geocoding requests, with the required identification, attribution, and strict usage policy.
- Do not implement rapid autocomplete or bulk geocoding against the public Nominatim service unless its policy explicitly permits the use.
- Cache valid results and use a configurable geocoding provider/service adapter.
- Prefer searching the local GTFS stop database first; use geocoding for user-entered addresses/places that are not transit stop names.

### 3.6 Third-party / public demonstrator

- Chennai Bus Tracker: https://chennaibus.live/
- This may help inspect how community realtime data is presented and how source caveats are communicated.
- It is **not automatically an API source**. Do not scrape it or treat it as the application's data backend unless a supported, permitted API is documented and verified.

### Source integration policy

For each source, maintain a data-source registry containing:
- Source name and owner/provider
- Dataset/API URL
- Data type (static GTFS, GTFS-Realtime, geocoding, map tiles, journey planning)
- Licence/terms and attribution text
- Last successful fetch timestamp
- Feed version/service dates/checksum where applicable
- Current health/status
- Known coverage and limitations
- Verified endpoint/request format
- Rate limits/cache policy
- Data freshness threshold
- Whether source is official, third-party, estimated, or community-maintained

Do not add another API just because it is free. Confirm that it actually covers the required Chennai use case and has a documented, permitted interface.

---

## 4. Recommended Technical Architecture

Use a **backend-centred architecture**. The frontend must call ZTransit backend endpoints, not independently fetch multiple transit providers in each screen.

### Frontend
- React
- TypeScript
- Vite
- React Router or an equivalent route system
- A reusable component/state approach (choose and document one)
- Leaflet for interactive maps, with a compliant OSM tile provider
- Accessible responsive UI for desktop and mobile layouts

### Backend
- Python
- FastAPI
- Pydantic request/response validation
- Async HTTP client for source APIs
- A dedicated GTFS ingestion/validation service
- GTFS-Realtime protobuf parsing where protobuf feeds are used
- Shared service layer for search, schedule, planning, realtime, maps, and alerts

### Database
- PostgreSQL
- PostGIS for spatial queries, if geographic search/nearest-stop calculations require it
- Versioned GTFS data tables
- Latest realtime state plus optional historical observations
- Persistent data-source health and feed-version metadata

A small local development environment may use SQLite temporarily only if clearly documented and migrations are provided for PostgreSQL. The production-target data model must remain consistent.

### Engineering essentials
- OpenAPI documentation from FastAPI
- `.env` configuration and `.env.example`
- Docker Compose for repeatable local services if appropriate
- Alembic or a clearly defined database migration strategy
- Unit, integration, and end-to-end tests
- Structured logs, request IDs, health checks, source status checks
- Caching, retries with backoff, timeouts, rate-limit handling
- Git feature branches and small verified commits

---

## 5. Shared Data Model and Identifier Rules

All modules must use canonical database IDs and verified source IDs. Do not invent transit identifiers or rely on display names as primary keys.

Core entities should include, as supported by verified feeds:

- `Agency`
- `Route`
- `Stop`
- `Trip`
- `StopTime`
- `ServiceCalendar`
- `CalendarException`
- `ShapePoint`
- `FeedVersion`
- `FeedStatus`
- `LiveVehicle`
- `TripUpdate`
- `StopPrediction`
- `TransitAlert`
- `RealtimeObservation`
- `Journey`
- `JourneyLeg`
- `JourneyStop`
- `GeocodingResult` (with source and cache metadata)

### Data integrity rules

- Preserve original source IDs alongside internal database IDs.
- Apply foreign-key constraints wherever data relationships are known.
- Validate that trips reference valid routes and service calendars.
- Validate stop times and stop sequences before publishing a feed import.
- Validate that shape points are ordered and associated with the correct shape.
- Track feed version and ingestion timestamp.
- Keep source timestamps and fetch timestamps separately.
- Use explicit timezone handling for Chennai/India (Asia/Kolkata) and GTFS service-day rules.
- GTFS times may extend beyond `24:00:00`; parse them correctly rather than treating them as invalid clock times.
- If a live record cannot be matched confidently, retain its source identity and display it as unmatched only where useful; never attach it to an unrelated trip.

---

## 6. The Connected, Interactive User Workflow

Every screen/module must be driven by the same shared application state and backend data contracts.

### Workflow A — Search and resolve a journey

1. User enters an origin and destination, or selects a stop/place on the map.
2. Frontend sends the query to the ZTransit backend.
3. Backend searches the imported GTFS stop/route database first.
4. If the input is an address or place rather than a transit stop, backend calls the configured geocoding adapter under its usage rules.
5. Backend returns candidate locations with canonical IDs, coordinates, source, and confidence/ambiguity information.
6. User confirms the intended origin/destination if the result is ambiguous.
7. The selected origin and destination become shared journey context used by the planner, schedule, map, realtime, and alert modules.

**Acceptance criteria**
- Search results come from verified GTFS/geocoding data.
- No fake suggestions are shown.
- Unknown place names produce a clear no-result state.
- The app never silently picks a wrong location when several matches are plausible.

### Workflow B — Journey planning

1. Planner receives resolved origin/destination coordinates or stop IDs, requested departure/arrival time, date, and supported travel preferences.
2. It calls a verified Reclaim Transit API planning operation or another genuinely configured journey planner.
3. Exact endpoint, request schema, and response schema must be confirmed from current documentation and tested first.
4. If using OpenTripPlanner (OTP), build and configure it with licensed, valid GTFS/OSM inputs and document its operational requirements. Do not claim OTP is running unless it is actually configured and tested.
5. Backend normalizes the returned itinerary into ZTransit `Journey` and `JourneyLeg` records.
6. Each transit leg must reference real route/trip/stop identifiers where provided.
7. Walking legs, transfers, stop order, and times must be retained from the planner response rather than invented.
8. The frontend displays selectable journey options.
9. Selecting an option updates the shared journey context and triggers the schedule, map, realtime, and alert modules to load information for **that exact journey**.

**Fallback**
- If no valid journey planner is available, do not create a fake itinerary. Explain that journey planning is unavailable and still allow route/stop/schedule exploration where the data supports it.

### Workflow C — Route and stop details

1. User selects a route from search results or a journey leg.
2. Backend retrieves route metadata, direction/heads-sign if supplied, ordered stops, trips, and shape from GTFS.
3. Frontend renders route details and stops in correct order.
4. Selecting a stop opens its detail panel and shares its canonical `stop_id` with the schedule module.
5. Map highlights the selected route and its verified stop sequence.

**Acceptance criteria**
- Route details come from imported GTFS/source API data.
- Stops are ordered by actual stop sequence.
- Missing shape data is handled without drawing an invented route line.

### Workflow D — Timetable and departure board

1. User selects a real stop and date/time.
2. Backend checks the GTFS service calendar and exceptions for that date.
3. Backend retrieves valid scheduled stop times for active trips.
4. Backend requests/reads matching realtime trip updates if the feed is healthy.
5. Backend merges only records with defensible trip/route/stop matching.
6. Response includes scheduled time, predicted/updated time when supplied, delay if validly calculable, source, timestamp, and data-status label.
7. Frontend displays a departure board with clear scheduled/live distinction.
8. User can select a departure/trip; that selection updates journey context and the map.

**Fallback**
- Static schedule available + realtime unavailable: show schedule and a clear “Live updates unavailable” message.
- No valid schedule for selected date: show that no timetable data was found for that service date.
- Do not assume weekday service or current service validity without checking GTFS calendar/feed metadata.

### Workflow E — Live vehicle tracking

1. Realtime ingestion service fetches the verified positions/trip-update/status/vehicle-info endpoints at a permitted configurable interval.
2. Backend checks source health, timestamp, age, and payload validity.
3. It parses JSON or GTFS-Realtime protobuf according to the verified source format.
4. It matches vehicles and trip updates to static GTFS entities using source IDs and documented matching rules.
5. Frontend requests live data for the selected route/trip/journey, not an unrelated citywide list by default.
6. Map shows relevant vehicles only when the matching evidence is adequate.
7. Every vehicle/estimate includes status, last-updated time, and source where possible.
8. Stale or unmatched records are visibly labelled or excluded from journey-specific tracking.

**Never**
- Generate a moving marker to simulate a bus.
- Interpolate a bus position and label it GPS/live.
- Match a vehicle to a route based only on a similar name or nearby location.
- Claim a vehicle is cancelled, delayed, or approaching unless the source data supports that claim.

### Workflow F — Interactive map

The map must be connected to the current search/journey/route/stop selection.

- Search result selected → map centres on that real stop/place.
- Route selected → map displays its verified shape and ordered stops.
- Journey selected → map displays the journey legs, transfers, walking segments, and selected transit route data where supported.
- Stop selected → stop detail and departure board open using the same canonical stop ID.
- Live bus data available and matched → relevant vehicle markers appear with freshness status.
- User selects a vehicle marker → show verified vehicle/trip/source/time details.
- Realtime data unavailable → map remains useful with static route/stop information and a clear status message.
- Layer toggles must reflect actual available data; do not show empty/fake layers as if they contain live data.

### Workflow G — Alerts, disruption, and journey insights

1. Alerts are ingested only from a verified alert endpoint/feed.
2. Backend stores source, affected agency/route/stop/trip (when provided), active period, text, and timestamp.
3. Backend matches alerts to the user's selected journey only when the source identifiers or documented geographic/route criteria support the match.
4. Frontend displays relevant alerts and links each alert to affected journey/route/stop.
5. Delay insight may be shown only when based on actual trip-update data.
6. Route reliability analytics may be introduced only after collecting enough real historical observations and documenting the calculation method.

**Do not invent** disruption notices, delay warnings, reliability percentages, “crowded” status, or cancellation notices.

### Workflow H — Data freshness and transparency

Every data-driven screen must show an appropriate source/freshness state.

Recommended labels:
- `LIVE`
- `PREDICTED`
- `SCHEDULED`
- `STALE`
- `UNAVAILABLE`
- `UNMATCHED`

Display:
- Source/provider
- Last update or observation time
- Whether the displayed time/location is scheduled, reported, or estimated
- A brief explanation when live data is unavailable

Do not create an arbitrary trust score or percentage. A future data-trust score must be derived from documented freshness, coverage, and match-quality rules.

---

## 7. Backend API Contracts (ZTransit-Owned Endpoints)

The frontend should use stable ZTransit endpoints. The backend can change its upstream provider without breaking UI modules.

Suggested endpoint groups (final paths and schemas must be documented and implemented consistently):

- `GET /api/health` — app/database health
- `GET /api/data-sources/status` — current provider health, last fetch, and limitations
- `GET /api/search/stops?q=...` — real stop search
- `GET /api/search/routes?q=...` — real route search
- `GET /api/geocode?q=...` — permitted geocoding adapter
- `GET /api/stops/{stop_id}` — stop details
- `GET /api/stops/{stop_id}/departures?date=...` — schedule + supported realtime updates
- `GET /api/routes/{route_id}` — route metadata and ordered stops
- `GET /api/routes/{route_id}/shape` — verified shape data, if present
- `POST /api/journeys/plan` — journey planner request
- `GET /api/journeys/{journey_id}` — normalized itinerary
- `GET /api/journeys/{journey_id}/realtime` — realtime information matched to that journey
- `GET /api/journeys/{journey_id}/alerts` — verified relevant alerts
- `GET /api/realtime/vehicles?route_id=...&trip_id=...` — filtered and matched realtime data
- `GET /api/map/features?...` — map features from selected verified data
- `GET /api/feeds/status` — static/realtime ingestion status

Use typed request/response schemas, consistent errors, pagination where needed, validation, and OpenAPI docs. These paths are proposed application endpoints, not third-party API paths.

---

## 8. Module Integration Rules

All modules must share these common concepts:

- Canonical `stop_id`, `route_id`, `trip_id`, and `agency_id`
- Selected origin and destination
- Selected journey and journey-leg IDs
- Selected route/stop/trip
- Service date and timezone
- Data-source status and timestamps
- Consistent API response/error format

### Required shared event/state behavior

When a user selects or changes:
- **Origin/destination:** invalidate the previous journey and refresh journey options.
- **Journey option:** refresh route legs, timetable details, map, realtime, and relevant alerts.
- **Route:** refresh route shape, stop list, and route-related realtime/alerts.
- **Stop:** refresh stop detail and departures; centre map on the stop.
- **Trip/departure:** refresh trip detail and matched vehicle/updates if available.
- **Date/time:** refresh schedule and planner results; never reuse a schedule for a different service date.
- **Realtime toggle:** show/hide real available realtime overlays, but do not change the underlying scheduled itinerary.
- **Data-source failure:** update the relevant status panel and use only valid fallback data.

Avoid duplicated logic in components. Put transit rules and provider normalization in backend services.

---

## 9. Data Ingestion and Update Pipeline

### Static GTFS pipeline

1. Read current feed catalogue and source metadata.
2. Download the chosen feed from a verified source.
3. Record URL, fetch timestamp, checksum, feed version, licence, and service dates.
4. Validate archive contents and required GTFS files.
5. Parse agency, routes, stops, trips, stop times, calendar, calendar exceptions, and shapes when available.
6. Validate relationships, IDs, coordinates, stop sequence, and service calendars.
7. Import into staging tables or a versioned dataset.
8. Run integrity checks.
9. Activate the new feed version only if validation passes.
10. Preserve the last valid dataset if an import fails.
11. Expose active feed version and service validity in data-source status.

### Realtime pipeline

1. Check feed status/health.
2. Fetch only verified endpoints at configured intervals.
3. Parse and validate payload.
4. Record source timestamp and fetch timestamp.
5. Match to static GTFS IDs when possible.
6. Store latest valid observations and optional history.
7. Mark stale data based on documented/configured freshness rules.
8. Expose data through backend APIs with source and status metadata.
9. Handle timeouts, malformed data, `429`, `503`, and provider outages without crashing the app.

### Geocoding pipeline

1. Search GTFS stops locally first.
2. Geocode only user-entered place/address queries when necessary.
3. Respect provider policy, request limits, and attribution.
4. Cache appropriate results.
5. Return ambiguity and source metadata.
6. Do not store sensitive location history without a clear need, consent, and privacy policy.

---

## 10. UX Requirements

The application should feel like one connected product, not separate pages assembled together.

Suggested screens:
1. **Journey Planner** — origin, destination, date/time, results, transfer details.
2. **Interactive Map** — selected route/journey, stops, supported realtime markers, data status.
3. **Routes** — search, route detail, ordered stops, shape.
4. **Stops & Departures** — stop details, date-aware timetable, realtime distinction.
5. **Live Tracking** — available real vehicle data, source/freshness, filters.
6. **Alerts & Service Status** — verified alerts and source health.
7. **Data Sources / About** — provider attribution, feed version, service dates, update times, caveats.

UX rules:
- Loading, empty, error, stale, and offline states must be designed for every data-driven module.
- Keep user selections when switching tabs.
- Use a shared selected journey/route/stop state.
- A selection in one module should update related modules automatically.
- Avoid dead buttons, nonfunctional filters, static screenshots, and decorative fake map markers.
- Any control shown in the UI must perform its documented action.
- Do not claim “live” unless the current response is backed by fresh, actual realtime data.

---

## 11. Development Phases and Acceptance Gates

### Phase 0 — Source verification (must happen before feature coding)

Deliver:
- Endpoint inventory and source status (`VERIFIED`, `TESTED`, `PROPOSED`, `UNVERIFIED`)
- Real response samples saved locally (sanitized if needed)
- Current GTFS catalogue entry, version, checksum, service dates, licence
- Realtime status and actual payload examples
- API coverage and limitations
- Current rate-limit/cache requirements
- A clear source-to-feature mapping

**Gate:** No source may be described as integrated until a real request succeeds and its response is parsed.

### Phase 1 — Data foundation

Implement:
- Backend project structure
- Database schema and migrations
- GTFS download/validation/import
- Feed version/status service
- Search stops/routes using imported real data

**Gate:** Search results must be verifiable against the imported source; database relationships and service dates pass tests.

### Phase 2 — Route and schedule

Implement:
- Route details, ordered stops, shape if available
- Date-aware schedule queries
- Service calendar and exception handling
- Stop departure board

**Gate:** Timetable output must match source GTFS for tested stops/trips/dates.

### Phase 3 — Journey planning

Implement:
- Verified planner integration (Reclaim Transit API or configured OTP)
- Origin/destination resolution
- Journey normalization and leg IDs
- Transfer/walking/transit detail
- No-result and provider-failure handling

**Gate:** At least several end-to-end journeys must be tested against actual provider responses. Do not manufacture journeys if the planner is unavailable.

### Phase 4 — Realtime integration

Implement:
- Feed health/status
- Vehicle positions and trip updates
- Parsing and matching
- Freshness status
- Realtime overlay and selected-journey integration

**Gate:** Every displayed live vehicle/update must have source evidence, timestamp, and defensible matching. Unmatched records cannot be presented as the selected bus.

### Phase 5 — Interactive frontend and map

Implement:
- Search and journey planner UI
- Shared state/context
- Map, route/stop selection
- Schedule panels
- Realtime overlays
- Alert panels
- Source/freshness indicators

**Gate:** A user selection in one module updates the related modules without stale or contradictory data.

### Phase 6 — Alerts and insights

Implement only verified alert sources and evidence-backed insights.

**Gate:** Every alert/delay is traceable to a source record. Reliability analytics require sufficient real historical data and a documented methodology.

### Phase 7 — Hardening and release

Implement:
- Unit/integration/E2E tests
- API error and outage tests
- Data validation tests
- Accessibility/responsive layout
- Security and secret management
- Logging/monitoring
- README, architecture docs, API docs, setup instructions
- Attribution and privacy disclosures
- Deployment instructions

**Gate:** No critical broken flow, no fake transit data, no undocumented external dependency, and no UI action that does nothing.

---

## 12. Required Testing

### Unit tests
- GTFS parsing and `24:00:00+` service times
- Service calendar/date exceptions
- Stop sequence and shape ordering
- Realtime timestamp/freshness rules
- Matching logic
- API schema validation
- Provider error normalization

### Integration tests
- GTFS download → validation → database import → stop/route search
- Stop selection → date-aware departures
- Journey planner response → normalized journey → route/map data
- Realtime feed → parser → match → journey-specific response
- Alert feed → relevant journey/route/stop filtering
- Provider outage → correct fallback and status

### End-to-end tests
- Search real origin and destination
- Select a real journey
- Open a journey leg and route details
- Select a stop and view its departures
- Open map and confirm it displays the selected journey/route
- View realtime status and ensure only matched data is shown
- Test when realtime is unavailable
- Change date/time and confirm schedule/planner refresh
- Test ambiguous geocoding and no-result states

Use actual source data in integration tests where permitted, and record sanitized fixtures from real responses. Fixtures are for automated testing only; do not seed them as user-facing live transit data.

---

## 13. Agent Deliverables and Working Method

Before coding:
1. Read this document fully.
2. Inspect the current repository and existing files. Do not overwrite working code blindly.
3. Verify the actual APIs and data feeds.
4. Produce a concise implementation plan, source verification report, architecture, schema, and API contracts.
5. Identify any source gaps that block a feature and state them honestly.

During coding:
1. Work one phase at a time.
2. Implement a complete vertical slice, not disconnected modules.
3. Run tests and show actual results before declaring a phase complete.
4. Keep frontend/backend contracts synchronized.
5. Use real data and source metadata.
6. Document any deviation or unavailable capability.
7. Ask before introducing a paid API, new external service, or major architecture change.
8. Do not delete or replace existing project files without inspecting them and explaining the change.

For each phase, report:
- Files created/changed
- Exact implementation
- API/data source used
- How it connects to other modules
- Commands to run
- Tests executed and actual pass/fail output
- Known limitations
- Next dependency/phase
## 14. Required Deliverables (assignment)
1. Working app; 2. GitHub repo (README, LICENSE, .env.example, no secrets);
3. docs/api-integration.md: per API – purpose, auth, parameters, sample real request/response, rate limits, errors, licence;
4. docs/api-research.md: free-vs-paid comparison, free-plan limits, reason for each choice;
5. postman/ZTransit.postman_collection.json + environment: every upstream API and every ZTransit endpoint, with tests for status and schema;
6. docs/demo-runbook.md: step-by-step demo with real Chennai journeys chosen from the imported DB.

## 15. API Inspector (mandatory)
A page that shows, for any feature, the upstream request, raw JSON/decoded protobuf, status, latency and rate-limit headers, next to the processed ZTransit output.

## 16. Additional verified sources (verify each before use)
- Reclaim Traffic API /traffic/v1/chennai (police alerts, MTC speeds); CMRL Metro alerts (GTFS-RT Alerts).
- Realtime protobuf: /mapsv2/rt/vehicle_positions.pb, trip_updates.pb; status.json; vehicles_info.json (AC/electric/low-floor).
- Geocoding adapter order: local GTFS stops -> Geoapify or LocationIQ (key from env) -> Nominatim (1 req/s, no autocomplete).
- Tiles: MapTiler (key from env) with attribution. Weather: Open-Meteo. Walking: openrouteservice.
- Check CUMTA host (opendata.cumta.org vs test.cumta.org).

## 17. Innovation features (data-backed only)
- Store every TripUpdate delay from day one; show route reliability only with the sample size and method displayed.
- Bus-type filters from vehicles_info. Traffic-alert overlay on planned routes. Ghost-bus indicator (scheduled trip with no matched vehicle, labelled with evidence).
- Tamil/English UI. Rain advisory from Open-Meteo.

## 18. Scope control
OpenTripPlanner is out of scope. Use Reclaim /plan. Work one phase per session; stop and report real test output after each.

### First task for the agent

**Do not start by generating the whole UI or seeding fake data.**

Start by:
1. Inspecting the repository.
2. Verifying the current Reclaim GTFS catalogue and Chennai MTC feed.
3. Testing documented realtime endpoints and Reclaim Transit API operations.
4. Checking CUMTA dataset availability and current metadata.
5. Confirming OSM tile provider and Nominatim usage rules.
6. Saving actual response samples and documenting their schemas.
7. Producing a verified source-to-feature matrix and integration architecture.
8. Identifying which features can genuinely work from the verified data today and which need another source.
9. Then implement Phase 1 with real GTFS ingestion and search.

**Final product standard:** ZTransit must be an honest, data-driven, interactive public transport application. If a capability is not supported by verified data, expose that limitation clearly instead of faking it.
