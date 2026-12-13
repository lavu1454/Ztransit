# INTERNSHIP PROJECT REPORT
## ZTransit – Chennai Public Transport Assistant
**Project Developer:** ZTransit Development Team  
**Institution / Assignment:** Z3Connect Internship Product Development Assignment  
**Target Domain:** Public Transport Assistance & Realtime Mobility  
**Primary Region:** Chennai, Tamil Nadu (MTC Buses & CMRL Metro)  

---

## 1. Project Overview

### What ZTransit Is and Its Purpose
**ZTransit** is a production-grade, full-stack public transport assistant designed specifically for Chennai, India. It empowers daily commuters, tourists, and transit researchers to seamlessly plan journeys, inspect bus and metro routes, look up date-aware stop timetables, monitor live vehicle GPS telemetry, and review traffic/weather advisories.

### The Real-World Problem It Solves
Navigating public transport in a bustling metropolitan city like Chennai involves navigating multiple transit operators (Chennai Metropolitan Transport Corporation - MTC buses, and Chennai Metro Rail Limited - CMRL metro), fragmented schedules, and unpredictable traffic or weather conditions. Commuters often struggle to find optimal multi-leg routes, verify whether a bus is actually running on time, or ascertain if a vehicle features air conditioning or accessibility accommodations. 

ZTransit solves this by unifying static GTFS (General Transit Feed Specification) schedules with live GTFS-Realtime vehicle feeds, intelligent geocoding, and open-source weather/traffic data into a single, highly responsive, accessible web application.

### How It Helps Users Plan Journeys
Users can enter any origin and destination across Chennai (such as *T. Nagar* to *Central*), select their desired departure time, and instantly receive ranked itinerary options detailing walking segments, bus/metro ride durations, transfer counts, intermediate stops, and matched live GPS vehicles.

---

## 2. Assignment Requirements and Deliverables

The project successfully fulfills all requirements outlined in the Z3Connect internship assignment:

1. **Working Application**: A fully operational React 19 + TypeScript SPA backed by an Express + SQLite backend running on Node.js.
2. **GitHub Repository**: Structured source code complete with unit tests (`tests/ztransit.test.ts`), documentation, and CI readiness.
3. **API Research and Integration Documentation**: Detailed technical documentation located in `docs/api-integration.md` covering all upstream REST and GTFS-RT endpoints.
4. **Postman Testing Collection**: A comprehensive Postman collection located in `postman/ZTransit.postman_collection.json` containing live requests, expected responses, and error tests.
5. **Project Demonstration**: Fully verifiable end-to-end workflows demonstrating geocoding, itinerary planning, route geometry rendering, live bus tracking, and upstream API inspection.

---

## 3. Application Modules

ZTransit is organized into 7 dedicated modules, each addressing a core commuter need:

| Module Name | Route | Purpose & Functionality |
|---|---|---|
| **Journey Planner** | `/` (`PlannerPage`) | Computes multi-leg transit itineraries combining walking, MTC buses, and CMRL metro based on user origin, destination, and departure time. Features "Use my location", origin/destination swap, and expandable journey stop timelines ("Follow My Journey"). |
| **Routes & Corridors** | `/routes` (`RoutesPage`) | Searches all imported MTC and Metro routes, displays headsigns, ordered stop sequences, trip counts, agency metadata, and observed delay reliability statistics. |
| **Stops & Timetable** | `/stops` (`StopsPage`) | Looks up individual bus and metro stops across Chennai, rendering date-aware departure boards with countdown timers (*ArrivalCountdown*), scheduled vs. predicted times, and geolocation "Near Me" support. |
| **Live Fleet Telemetry** | `/live` (`LivePage`) | Streams real-time MTC vehicle GPS updates (`vehicle_positions.pb`), filtering vehicles by route, AC, electric, or low-floor capabilities alongside live feed age and match evidence. |
| **Alerts & Advisories** | `/alerts` (`AlertsPage`) | Aggregates Chennai traffic/transit disruption alerts alongside Open-Meteo rain advisories and MTC fleet median speed distributions by hour. |
| **API Inspector** | `/inspector` (`InspectorPage`) | A developer and evaluator tool that captures live upstream HTTP requests, latencies, status codes, cache headers, raw JSON/decoded protobuf payloads, and processed ZTransit outputs. |
| **Data Sources** | `/sources` (`SourcesPage`) | Displays the verified data source registry, static GTFS feed version hashes, service windows, record counts, licenses, and attribution notices. |

---

## 4. Third-Party API Integrations

ZTransit integrates genuine third-party and open-data APIs without relying on paid subscriptions or Google Cloud services:

| API / Provider | Type | Authentication | Key Features & Request Parameters |
|---|---|---|---|
| **Reclaim Transit API** | REST API | None (Free public API) | `POST /transit/v1/plan` (Itinerary computation), traffic summaries, alerts. Endpoint: `https://api.reclaim.city` |
| **Reclaim MTC GTFS-RT** | GTFS-Realtime | None (Keyless) | Protobuf feeds for `vehicle_positions.pb`, `trip_updates.pb`, and JSON `vehicles_info.json` (`https://maps.reclaim.city`) |
| **Reclaim CMRL Alerts** | GTFS-Realtime | None (Keyless) | Metro service alerts protobuf (`https://metro.reclaim.city/rt/chennai/service_alerts.pb`) |
| **Open-Meteo Weather** | REST API | None (Keyless) | Chennai precipitation & temperature forecast for rain advisories (`https://api.open-meteo.com/v1/forecast`) |
| **OpenStreetMap Nominatim** | REST API | User-Agent required | Geocoding fallback search bounded to Chennai bbox (`https://nominatim.openstreetmap.org/search`) |
| **CARTO / MapTiler** | Map Tiles | Server-proxied (Optional) | Raster map tiles rendered securely through server proxy (`/api/tiles/{z}/{x}/{y}.png`) |

### Why Selected Services Were Preferable
All selected providers are free, public, keyless (or server-proxy protected), and specifically curated for Indian urban transit (Chennai MTC/CMRL), ensuring students and evaluators can run the project instantly without billing accounts.

---

## 5. Real Data Sources

ZTransit guarantees strict data integrity by distinguishing between confirmed observations and static schedules:
- **Static GTFS Archives**: Downloaded and ingested into SQLite (`data/ztransit.db`), providing `4,128` stops, `1,138` routes, and `51,000+` trips.
- **GTFS-Realtime Feeds**: Polled every 15 seconds by the backend, decoding protocol buffer messages and matching vehicle positions against static route/trip identifiers.
- **Freshness & Stale Handling**: Vehicles and feeds are evaluated against strict thresholds (`180s`). Stale or unmatched data is explicitly labeled (`STALE`, `UNAVAILABLE`, `UNMATCHED`) and never misrepresented as live.

---

## 6. Innovations and Technical Implementation

1. **Strict Realtime Freshness & Ghost-Bus Guard**: Prevents stale GPS fixes from appearing live and detects phantom trips.
2. **Server-Side Protobuf Decoding & API Inspector**: Decodes binary GTFS-RT `.pb` feeds on the server and logs all upstream interactions for transparency.
3. **Bilingual Support**: Full English and Tamil (`தமிழ்`) interface copy.
4. **Accessible Design Token System**: WCAG 2.2 AA compliant light/dark semantic tokens verified via automated contrast scripts (`38/38` pairs passed).

---

## 7. API Documentation and Postman

- **API Documentation (`docs/api-integration.md`)**: Comprehensive developer guide detailing methods, URLs, parameters, response schemas, rate limits, and error handling.
- **Postman Collection (`postman/ZTransit.postman_collection.json`)**: Pre-configured collection of requests for health checks, geocoding, route searches, stop departures, journey planning, and real-time vehicle snapshots.

---

## 8. Challenges and Solutions

- **Challenge 1: Binary Protobuf Handling**: GTFS-Realtime `.pb` payloads required robust binary buffering and decoding. *Solution*: Integrated `gtfs-realtime-bindings` on the Node backend with custom inspection logging.
- **Challenge 2: Local SQLite Concurrency**: Multiple rapid API calls during testing could cause database locking. *Solution*: Enabled SQLite WAL mode and set `busy_timeout = 5000`.

---

## 9. Conclusion and Demonstration

ZTransit successfully demonstrates how modern web technologies and open transit APIs can be combined into a professional mobility tool. Evaluators can demonstrate end-to-end journey planning, live MTC bus tracking, route inspection, and upstream API inspection live in the application.
