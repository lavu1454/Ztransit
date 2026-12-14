import './env.ts';
import { randomUUID } from 'node:crypto';
import type {
  CanonicalRoute,
  CanonicalStop,
  JourneyLeg,
  JourneyOption,
  JourneyPlanResponse,
  LocationCandidate,
  PlaceSuggestResponse,
  RouteDetailResponse,
  RouteDirectionSummary,
  RouteStopItem,
  StopDeparture,
  StopDeparturesResponse,
  SuggestedPlace,
  TrafficSpeedSummary,
  TransitAlert,
  WeatherAdvisory,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import { getReclaimApiBase } from './env.ts';
import {
  formatSecondsToClock,
  getActiveFeedVersions,
  getActiveServiceIdsForDate,
  getChennaiNowSeconds,
  parseGtfsTime,
  toServiceDateYmd,
} from './gtfs.ts';
import { parseIncidentGeometry } from './incidents.ts';
import { attachProcessedSummary, fetchUpstream } from './inspector.ts';
import { fetchCmrlAlerts, getRealtimeSnapshot } from './realtime.ts';

const RECLAIM_API_BASE = getReclaimApiBase();

// Chennai bounding box for geocoding validation
const CHENNAI_VIEWBOX = '79.80,12.60,80.35,13.51';

let lastNominatimCallMs = 0;
let nominatimQueue: Promise<unknown> = Promise.resolve();

let cachedWeather: { fetchedAtMs: number; data: WeatherAdvisory } | null = null;
let cachedTrafficAlerts: { fetchedAtMs: number; alerts: TransitAlert[] } | null = null;
let cachedTrafficSpeeds: { fetchedAtMs: number; summary: TrafficSpeedSummary } | null = null;
let cachedSuggestedPlaces: { cacheKey: string; places: SuggestedPlace[] } | null = null;

function normalizeStopGroupName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(bus\s+stand|bus\s+terminus|b\s+t|r\s+s|rs|bt|depot|stop|metro|station|school)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clearSuggestedPlacesCache(): void {
  cachedSuggestedPlaces = null;
}

/**
 * Compute top Chennai bus hubs strictly from SQLite GTFS (zero hard-coded names).
 * Groups nearby stops that share the same normalized name (within 500m) so opposite-side
 * stops or nearby bays never duplicate, and returns at most 4 real stop records.
 */
export function getSuggestedPlaces(opts?: {
  kind?: 'quick' | 'hub';
  limit?: number;
  maxGroupDistanceM?: number;
}): PlaceSuggestResponse {
  const kind: 'quick' | 'hub' = opts?.kind === 'hub' ? 'hub' : 'quick';
  const limit = Math.min(4, Math.max(1, Math.floor(opts?.limit ?? 4)));
  const maxGroupDist = opts?.maxGroupDistanceM ?? 500;
  const db = getDb();

  const stopTotal = (db.prepare(`SELECT COUNT(*) as c FROM stops WHERE feed_id = 'mtc'`).get() as { c: number }).c;
  const activeFeed = db
    .prepare(`SELECT feed_version, ingested_at FROM feed_versions WHERE feed_id = 'mtc' AND is_active = 1 LIMIT 1`)
    .get() as { feed_version?: string; ingested_at?: string } | undefined;
  const cacheKey = `${stopTotal}:${activeFeed?.feed_version || 'none'}:${activeFeed?.ingested_at || 'none'}:${maxGroupDist}`;

  if (!cachedSuggestedPlaces || cachedSuggestedPlaces.cacheKey !== cacheKey) {
    // Pull top 250 physical MTC stops by serving route count along with their serving route IDs
    const topRows = db
      .prepare(
        `SELECT s.id, s.source_stop_id, s.feed_id, s.stop_name, s.stop_lat, s.stop_lon,
                COUNT(DISTINCT t.route_id) as route_count
         FROM stops s
         JOIN stop_times st ON st.stop_id = s.id
         JOIN trips t ON t.id = st.trip_id
         WHERE s.feed_id = 'mtc'
         GROUP BY s.id
         ORDER BY route_count DESC, s.stop_name ASC
         LIMIT 250`
      )
      .all() as Array<{
      id: string;
      source_stop_id: string;
      feed_id: string;
      stop_name: string;
      stop_lat: number;
      stop_lon: number;
      route_count: number;
    }>;

    const routesByStopStmt = db.prepare(
      `SELECT DISTINCT t.route_id
       FROM stop_times st
       JOIN trips t ON t.id = st.trip_id
       WHERE st.stop_id = ?`
    );

    interface StopCluster {
      normName: string;
      exactLower: string;
      representative: (typeof topRows)[number];
      routeIds: Set<string>;
      stopCount: number;
    }

    const clusters: StopCluster[] = [];

    for (const row of topRows) {
      const exactLower = row.stop_name.trim().toLowerCase();
      const normName = normalizeStopGroupName(row.stop_name) || exactLower;
      const routeRows = routesByStopStmt.all(row.id) as Array<{ route_id: string }>;

      // Merge into an existing cluster if same exact name or same normalized name within maxGroupDist meters
      let matched: StopCluster | undefined;
      for (const c of clusters) {
        const dist = haversineMeters(
          c.representative.stop_lat,
          c.representative.stop_lon,
          row.stop_lat,
          row.stop_lon
        );
        const sameName = c.exactLower === exactLower || c.normName === normName;
        if (sameName && dist <= maxGroupDist) {
          matched = c;
          break;
        }
      }

      if (matched) {
        matched.stopCount += 1;
        for (const rr of routeRows) matched.routeIds.add(rr.route_id);
        if (row.route_count > matched.representative.route_count) {
          matched.representative = row;
        }
      } else {
        const routeSet = new Set<string>();
        for (const rr of routeRows) routeSet.add(rr.route_id);
        clusters.push({
          normName,
          exactLower,
          representative: row,
          routeIds: routeSet,
          stopCount: 1,
        });
      }
    }

    // Deduplicate final display names and keep spatially distinct top hubs
    clusters.sort(
      (a, b) =>
        b.routeIds.size - a.routeIds.size ||
        b.representative.route_count - a.representative.route_count ||
        a.representative.stop_name.localeCompare(b.representative.stop_name)
    );

    const seenNames = new Set<string>();
    const places: SuggestedPlace[] = [];
    for (const c of clusters) {
      const key = c.normName;
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      places.push({
        id: c.representative.id,
        stopId: c.representative.id,
        sourceStopId: c.representative.source_stop_id,
        feedId: c.representative.feed_id,
        name: c.representative.stop_name,
        lat: c.representative.stop_lat,
        lon: c.representative.stop_lon,
        servingRoutesCount: c.routeIds.size,
        groupedStopsCount: c.stopCount,
      });
      if (places.length >= 12) break;
    }

    cachedSuggestedPlaces = { cacheKey, places };
  }

  const sliced = cachedSuggestedPlaces.places.slice(0, limit);
  return {
    kind,
    source: 'SQLite GTFS (MTC)',
    count: sliced.length,
    places: sliced,
  };
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function searchStops(
  query: string,
  opts?: { lat?: number; lon?: number; feedId?: string; limit?: number }
): CanonicalStop[] {
  const db = getDb();
  const limit = Math.min(Math.max(opts?.limit ?? 20, 1), 100);
  const q = (query || '').trim();

  if (opts?.lat !== undefined && opts?.lon !== undefined && !q) {
    const lat = opts.lat;
    const lon = opts.lon;
    const delta = 0.03; // ~3.3 km box
    const rows = db
      .prepare(
        `SELECT * FROM stops
         WHERE stop_lat BETWEEN ? AND ? AND stop_lon BETWEEN ? AND ?
         ${opts.feedId ? 'AND feed_id = ?' : ''}
         LIMIT 250`
      )
      .all(
        ...(opts.feedId
          ? [lat - delta, lat + delta, lon - delta, lon + delta, opts.feedId]
          : [lat - delta, lat + delta, lon - delta, lon + delta])
      ) as Array<Record<string, unknown>>;

    return rows
      .map((r) => ({
        stop: mapStopRow(r),
        dist: haversineMeters(lat, lon, Number(r.stop_lat), Number(r.stop_lon)),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, limit)
      .map((x) => x.stop);
  }

  if (!q) {
    const rows = db
      .prepare(
        `SELECT s.* FROM stops s
         ${opts?.feedId ? 'WHERE s.feed_id = ?' : ''}
         ORDER BY s.stop_name ASC LIMIT ?`
      )
      .all(...(opts?.feedId ? [opts.feedId, limit] : [limit])) as Array<Record<string, unknown>>;
    return rows.map(mapStopRow);
  }

  const exactPrefix = `${q}%`;
  const anywhere = `%${q}%`;
  const rows = db
    .prepare(
      `SELECT * FROM stops
       WHERE (stop_name LIKE ? OR source_stop_id LIKE ? OR stop_code LIKE ?)
       ${opts?.feedId ? 'AND feed_id = ?' : ''}
       ORDER BY
         CASE
           WHEN LOWER(stop_name) = LOWER(?) THEN 0
           WHEN LOWER(stop_name) LIKE LOWER(?) THEN 1
           ELSE 2
         END,
         LENGTH(stop_name) ASC
       LIMIT ?`
    )
    .all(
      ...(opts?.feedId
        ? [anywhere, anywhere, anywhere, opts.feedId, q, exactPrefix, limit]
        : [anywhere, anywhere, anywhere, q, exactPrefix, limit])
    ) as Array<Record<string, unknown>>;

  return rows.map(mapStopRow);
}

export function searchRoutes(
  query: string,
  opts?: { feedId?: string; limit?: number }
): CanonicalRoute[] {
  const db = getDb();
  const limit = Math.min(Math.max(opts?.limit ?? 25, 1), 100);
  const q = (query || '').trim();

  if (!q) {
    const rows = db
      .prepare(
        `SELECT r.*, a.agency_name,
                (SELECT COUNT(*) FROM trips t WHERE t.route_id = r.id) as trips_count
         FROM routes r
         LEFT JOIN agencies a ON r.agency_id = a.id
         ${opts?.feedId ? 'WHERE r.feed_id = ?' : ''}
         ORDER BY trips_count DESC, r.route_short_name ASC
         LIMIT ?`
      )
      .all(...(opts?.feedId ? [opts.feedId, limit] : [limit])) as Array<Record<string, unknown>>;
    return rows.map(mapRouteRow);
  }

  const exactPrefix = `${q}%`;
  const anywhere = `%${q}%`;
  const rows = db
    .prepare(
      `SELECT r.*, a.agency_name,
              (SELECT COUNT(*) FROM trips t WHERE t.route_id = r.id) as trips_count
       FROM routes r
       LEFT JOIN agencies a ON r.agency_id = a.id
       WHERE (r.route_short_name LIKE ? OR r.route_long_name LIKE ? OR r.source_route_id LIKE ?)
       ${opts?.feedId ? 'AND r.feed_id = ?' : ''}
       ORDER BY
         CASE
           WHEN LOWER(r.route_short_name) = LOWER(?) THEN 0
           WHEN LOWER(r.route_short_name) LIKE LOWER(?) THEN 1
           ELSE 2
         END,
         trips_count DESC
       LIMIT ?`
    )
    .all(
      ...(opts?.feedId
        ? [anywhere, anywhere, anywhere, opts.feedId, q, exactPrefix, limit]
        : [anywhere, anywhere, anywhere, q, exactPrefix, limit])
    ) as Array<Record<string, unknown>>;

  return rows.map(mapRouteRow);
}

export async function geocodeOrResolveLocation(query: string): Promise<{
  query: string;
  candidates: LocationCandidate[];
  sourceUsed: string;
}> {
  const q = (query || '').trim();
  if (!q) {
    return { query: q, candidates: [], sourceUsed: 'none' };
  }

  // 1. Check if input is "lat,lon" coordinates
  const coordMatch = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(q);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      const nearby = searchStops('', { lat, lon, limit: 3 });
      const candidates: LocationCandidate[] = [
        {
          id: `coord:${lat.toFixed(5)},${lon.toFixed(5)}`,
          name: nearby[0] ? `Near ${nearby[0].stopName}` : `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
          lat,
          lon,
          kind: 'geocoded_place',
          source: 'Coordinates',
          confidence: 'exact',
          subtitle: nearby[0] ? `Nearest stop: ${nearby[0].stopName}` : 'Selected map coordinate',
        },
        ...nearby.map((s) => ({
          id: s.id,
          feedId: s.feedId,
          sourceStopId: s.sourceStopId,
          name: s.stopName,
          lat: s.stopLat,
          lon: s.stopLon,
          kind: 'gtfs_stop' as const,
          source: `GTFS (${s.feedId.toUpperCase()})`,
          confidence: 'high' as const,
          subtitle: `Stop ${s.sourceStopId}`,
        })),
      ];
      return { query: q, candidates, sourceUsed: 'coordinates+gtfs' };
    }
  }

  // 2. Local GTFS stops first
  const localStops = searchStops(q, { limit: 6 });
  if (localStops.length > 0) {
    const exactMatch = localStops.some((s) => s.stopName.toLowerCase() === q.toLowerCase());
    const candidates: LocationCandidate[] = localStops.map((s, idx) => ({
      id: s.id,
      feedId: s.feedId,
      sourceStopId: s.sourceStopId,
      name: s.stopName,
      lat: s.stopLat,
      lon: s.stopLon,
      kind: 'gtfs_stop',
      source: `Local GTFS (${s.feedId.toUpperCase()})`,
      confidence: exactMatch && idx === 0 ? 'exact' : localStops.length === 1 ? 'high' : 'ambiguous',
      subtitle: `Stop ID ${s.sourceStopId} · ${s.feedId.toUpperCase()}`,
    }));
    return { query: q, candidates, sourceUsed: 'local_gtfs' };
  }

  // 3. Reclaim Transit Stops/Landmarks endpoint (has Chennai neighborhoods like "T. Nagar", "Central")
  const reclaimUrl = `${RECLAIM_API_BASE}/transit/v1/stops?system=mtc&q=${encodeURIComponent(q)}&limit=5`;
  const reclaimRes = await fetchUpstream<{
    places?: Array<{
      name: string;
      kind: string;
      lat: number;
      lon: number;
      stop_ids?: string[];
      trips_a_day?: number;
    }>;
  }>(reclaimUrl, { feature: 'geocode_reclaim_stops', sourceId: 'reclaim_transit_api', timeoutMs: 8000 });

  if (reclaimRes.ok && reclaimRes.data?.places && reclaimRes.data.places.length > 0) {
    const candidates: LocationCandidate[] = reclaimRes.data.places.map((p, idx) => ({
      id: `reclaim:${p.name}:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`,
      name: p.name,
      lat: p.lat,
      lon: p.lon,
      kind: p.kind === 'stop' ? 'gtfs_stop' : 'reclaim_place',
      source: 'Reclaim Transit Places',
      confidence: idx === 0 && reclaimRes.data!.places!.length === 1 ? 'high' : 'ambiguous',
      subtitle: `${p.kind}${p.trips_a_day ? ` · ${p.trips_a_day} trips/day` : ''}`,
      stopIds: p.stop_ids,
      tripsADay: p.trips_a_day,
    }));
    attachProcessedSummary(reclaimRes.inspectorId, { candidatesFound: candidates.length });
    return { query: q, candidates, sourceUsed: 'reclaim_transit_stops' };
  }

  // 4. Geoapify / LocationIQ (if configured) -> Nominatim (cached in SQLite, 1 req/s)
  const db = getDb();
  const cacheKey = `chennai:${q.toLowerCase()}`;
  const cached = db
    .prepare(`SELECT provider, response_json FROM geocode_cache WHERE query_key = ?`)
    .get(cacheKey) as { provider: string; response_json: string } | undefined;

  if (cached) {
    return {
      query: q,
      candidates: JSON.parse(cached.response_json) as LocationCandidate[],
      sourceUsed: `${cached.provider} (cached)`,
    };
  }

  const geoapifyKey = process.env.GEOAPIFY_API_KEY;
  if (geoapifyKey) {
    const gUrl = `https://api.geoapify.com/v1/geocode/search?text=${encodeURIComponent(
      `${q}, Chennai, Tamil Nadu, India`
    )}&filter=rect:${CHENNAI_VIEWBOX}&limit=5&apiKey=${encodeURIComponent(geoapifyKey)}`;
    const gRes = await fetchUpstream<{
      features?: Array<{ properties: { formatted: string; lat: number; lon: number; name?: string } }>;
    }>(gUrl, { feature: 'geocode_geoapify', timeoutMs: 8000 });
    if (gRes.ok && gRes.data?.features?.length) {
      const candidates: LocationCandidate[] = gRes.data.features.map((f, i) => ({
        id: `geoapify:${f.properties.lat.toFixed(5)},${f.properties.lon.toFixed(5)}`,
        name: f.properties.name || f.properties.formatted,
        lat: f.properties.lat,
        lon: f.properties.lon,
        kind: 'geocoded_place',
        source: 'Geoapify',
        confidence: i === 0 && gRes.data!.features!.length === 1 ? 'high' : 'ambiguous',
        subtitle: f.properties.formatted,
      }));
      db.prepare(`INSERT OR REPLACE INTO geocode_cache (query_key, provider, response_json, cached_at) VALUES (?, 'geoapify', ?, ?)`)
        .run(cacheKey, JSON.stringify(candidates), new Date().toISOString());
      return { query: q, candidates, sourceUsed: 'geoapify' };
    }
  }

  const locationIqKey = process.env.LOCATIONIQ_API_KEY;
  if (locationIqKey) {
    const lUrl = `https://us1.locationiq.com/v1/search?key=${encodeURIComponent(
      locationIqKey
    )}&q=${encodeURIComponent(`${q}, Chennai`)}&viewbox=${CHENNAI_VIEWBOX}&bounded=1&format=json&limit=5`;
    const lRes = await fetchUpstream<Array<{ display_name: string; lat: string; lon: string }>>(lUrl, {
      feature: 'geocode_locationiq',
      timeoutMs: 8000,
    });
    if (lRes.ok && Array.isArray(lRes.data) && lRes.data.length > 0) {
      const candidates: LocationCandidate[] = lRes.data.map((item, i) => ({
        id: `locationiq:${item.lat},${item.lon}`,
        name: item.display_name.split(',')[0],
        lat: Number(item.lat),
        lon: Number(item.lon),
        kind: 'geocoded_place',
        source: 'LocationIQ',
        confidence: i === 0 && lRes.data!.length === 1 ? 'high' : 'ambiguous',
        subtitle: item.display_name,
      }));
      db.prepare(`INSERT OR REPLACE INTO geocode_cache (query_key, provider, response_json, cached_at) VALUES (?, 'locationiq', ?, ?)`)
        .run(cacheKey, JSON.stringify(candidates), new Date().toISOString());
      return { query: q, candidates, sourceUsed: 'locationiq' };
    }
  }

  // Fallback: Nominatim with strict 1 req/sec serialization
  const nomCandidates = await enqueueNominatim(async () => {
    const nUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      `${q}, Chennai, Tamil Nadu`
    )}&viewbox=${CHENNAI_VIEWBOX}&bounded=1&format=jsonv2&limit=5`;
    const nRes = await fetchUpstream<
      Array<{ place_id: number; name?: string; display_name: string; lat: string; lon: string }>
    >(nUrl, { feature: 'geocode_nominatim', sourceId: 'nominatim_osm', timeoutMs: 8000 });
    if (!nRes.ok || !Array.isArray(nRes.data)) return [];
    const list: LocationCandidate[] = nRes.data.map((item, i) => ({
      id: `nominatim:${item.place_id}`,
      name: item.name || item.display_name.split(',')[0],
      lat: Number(item.lat),
      lon: Number(item.lon),
      kind: 'geocoded_place',
      source: 'OpenStreetMap Nominatim',
      confidence: i === 0 && nRes.data!.length === 1 ? 'high' : 'ambiguous',
      subtitle: item.display_name,
    }));
    attachProcessedSummary(nRes.inspectorId, { results: list.length });
    return list;
  });

  if (nomCandidates.length > 0) {
    db.prepare(
      `INSERT OR REPLACE INTO geocode_cache (query_key, provider, response_json, cached_at) VALUES (?, 'nominatim', ?, ?)`
    ).run(cacheKey, JSON.stringify(nomCandidates), new Date().toISOString());
  }

  return {
    query: q,
    candidates: nomCandidates,
    sourceUsed: nomCandidates.length > 0 ? 'nominatim' : 'none',
  };
}

function enqueueNominatim<T>(fn: () => Promise<T>): Promise<T> {
  const next = nominatimQueue.then(async () => {
    const elapsed = Date.now() - lastNominatimCallMs;
    if (elapsed < 1050) {
      await new Promise((r) => setTimeout(r, 1050 - elapsed));
    }
    lastNominatimCallMs = Date.now();
    return fn();
  });
  nominatimQueue = next.catch(() => undefined);
  return next;
}

export function getStopDetail(canonicalStopId: string): CanonicalStop | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM stops WHERE id = ?`).get(canonicalStopId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const routesRows = db
    .prepare(
      `SELECT DISTINCT r.id, r.source_route_id, r.route_short_name, r.route_long_name, r.route_type
       FROM stop_times st
       JOIN trips t ON st.trip_id = t.id
       JOIN routes r ON t.route_id = r.id
       WHERE st.stop_id = ?
       ORDER BY r.route_short_name ASC
       LIMIT 60`
    )
    .all(canonicalStopId) as Array<Record<string, unknown>>;

  const stop = mapStopRow(row);
  stop.routesServing = routesRows.map((r) => ({
    routeId: String(r.id),
    sourceRouteId: String(r.source_route_id),
    shortName: String(r.route_short_name),
    longName: String(r.route_long_name),
    routeType: Number(r.route_type),
  }));
  return stop;
}

export async function getStopDepartures(
  canonicalStopId: string,
  opts?: { date?: string; fromTime?: string; windowMin?: number }
): Promise<StopDeparturesResponse | null> {
  const stop = getStopDetail(canonicalStopId);
  if (!stop) return null;

  const db = getDb();
  const ymd = toServiceDateYmd(opts?.date);
  const windowMin = Math.min(Math.max(opts?.windowMin ?? 90, 15), 360);
  const todayYmd = toServiceDateYmd();
  const isToday = ymd === todayYmd;

  let startSec = getChennaiNowSeconds() - 300; // include 5 min recent for ghost bus visibility
  if (opts?.fromTime) {
    const parsed = parseGtfsTime(
      opts.fromTime.length === 5 ? `${opts.fromTime}:00` : opts.fromTime
    );
    if (parsed) startSec = parsed.seconds;
  }
  const endSec = startSec + windowMin * 60;

  const activeFeed = getActiveFeedVersions().find((f) => f.feedId === stop.feedId);
  const feedVersion = activeFeed?.feedVersion || 'unknown';
  const activeServices = getActiveServiceIdsForDate(stop.feedId, ymd);

  const calendarActive = activeServices.size > 0;
  const calendarNote = calendarActive
    ? `Active GTFS service IDs on ${ymd}: ${Array.from(activeServices).join(', ')} (feed valid ${activeFeed?.serviceStart || '?'}–${activeFeed?.serviceEnd || '?'})`
    : `No GTFS service calendar active on ${ymd} (feed window ${activeFeed?.serviceStart || '?'}–${activeFeed?.serviceEnd || '?'})`;

  // Only fetch MTC realtime if this stop is an MTC stop and viewing today
  let rtSnapshot = null;
  if (stop.feedId === 'mtc' && isToday) {
    rtSnapshot = await getRealtimeSnapshot(false);
  }

  const departures: StopDeparture[] = [];
  if (calendarActive) {
    const placeholders = Array.from(activeServices).map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT st.trip_id, st.departure_time, st.departure_seconds, st.stop_sequence,
                t.source_trip_id, t.direction_id, t.trip_headsign, t.service_tier,
                r.id as canonical_route_id, r.source_route_id, r.route_short_name, r.route_long_name
         FROM stop_times st
         JOIN trips t ON st.trip_id = t.id
         JOIN routes r ON t.route_id = r.id
         WHERE st.stop_id = ?
           AND t.service_id IN (${placeholders})
           AND st.departure_seconds BETWEEN ? AND ?
         ORDER BY st.departure_seconds ASC
         LIMIT 80`
      )
      .all(canonicalStopId, ...Array.from(activeServices), startSec, endSec) as Array<
      Record<string, unknown>
    >;

    const nowSec = getChennaiNowSeconds();

    for (const row of rows) {
      const sourceTripId = String(row.source_trip_id);
      const sourceRouteId = String(row.source_route_id);
      const schedSec = Number(row.departure_seconds);
      const schedHhmm = formatSecondsToClock(schedSec);

      let predictedDeparture: string | null = null;
      let delaySec: number | null = null;
      let vehicleId: string | null = null;
      let vehicleCaps = null;
      let status: StopDeparture['status'] = 'SCHEDULED';
      let observedAt: string | null = null;
      let matchEvidence = 'Published static GTFS schedule';

      if (rtSnapshot && rtSnapshot.feedStatus !== 'UNAVAILABLE') {
        const tu = rtSnapshot.tripUpdatesByTripId.get(sourceTripId);
        const vp = rtSnapshot.vehiclesByTripId.get(sourceTripId);

        if (vp) {
          vehicleId = vp.vehicleId;
          vehicleCaps = vp.capabilities;
          observedAt = vp.observedAtIso;
          status = vp.status === 'STALE' ? 'STALE' : 'LIVE';
          matchEvidence = vp.matchEvidence;
        }

        if (tu) {
          const stu =
            tu.stopTimeUpdates.find((s) => s.stopId === stop.sourceStopId) ||
            tu.stopTimeUpdates.find((s) => s.departureDelay !== null || s.arrivalDelay !== null);
          if (stu) {
            delaySec = stu.departureDelay ?? stu.arrivalDelay ?? null;
            if (delaySec !== null) {
              predictedDeparture = formatSecondsToClock(schedSec + delaySec);
            } else if (stu.departureTime) {
              const dt = new Date(stu.departureTime * 1000);
              predictedDeparture = dt.toLocaleTimeString('en-GB', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              });
            }
            if (!vp) {
              vehicleId = tu.vehicleId;
              status = rtSnapshot.feedStatus === 'STALE' ? 'STALE' : 'PREDICTED';
              observedAt = tu.timestamp ? new Date(tu.timestamp * 1000).toISOString() : rtSnapshot.fetchedAtIso;
              matchEvidence = `Matched GTFS-RT TripUpdate for trip_id ${sourceTripId}`;
            }
          }
        }
      }

      // Ghost-bus indicator (evidence-backed only!):
      // Only evaluated when today's RT feed is LIVE & healthy, trip is within [-5m, +15m] of now, and neither VP nor TU matches.
      let isGhostBus = false;
      let ghostBusEvidence: string | null = null;
      if (
        isToday &&
        rtSnapshot &&
        rtSnapshot.feedStatus === 'LIVE' &&
        status === 'SCHEDULED' &&
        schedSec >= nowSec - 300 &&
        schedSec <= nowSec + 900
      ) {
        isGhostBus = true;
        ghostBusEvidence = `Scheduled at ${schedHhmm}, within active window, but 0 matched VehiclePositions or TripUpdates in live feed (${rtSnapshot.vehicles.length} vehicles active)`;
      }

      departures.push({
        tripId: String(row.trip_id),
        sourceTripId,
        routeId: String(row.canonical_route_id),
        sourceRouteId,
        routeShortName: String(row.route_short_name),
        headsign: String(row.trip_headsign || row.route_long_name || sourceRouteId),
        directionId: Number(row.direction_id || 0),
        serviceTier: row.service_tier ? String(row.service_tier) : null,
        scheduledDeparture: schedHhmm,
        scheduledSeconds: schedSec,
        predictedDeparture,
        delaySec,
        vehicleId,
        vehicleCapabilities: vehicleCaps,
        status,
        source: status === 'SCHEDULED' ? `GTFS (${stop.feedId})` : 'Reclaim GTFS-RT + GTFS',
        observedAt,
        matchEvidence,
        isGhostBus,
        ghostBusEvidence,
      });
    }
  }

  return {
    stop,
    serviceDate: ymd,
    timezone: 'Asia/Kolkata',
    feedVersion,
    calendarActive,
    calendarNote,
    realtimeFeedStatus:
      stop.feedId !== 'mtc'
        ? 'UNAVAILABLE'
        : !isToday
          ? 'SCHEDULED'
          : rtSnapshot?.feedStatus || 'UNAVAILABLE',
    realtimeFeedAgeSec: rtSnapshot?.feedAgeSec ?? null,
    realtimeMessage:
      stop.feedId !== 'mtc'
        ? 'No live GPS feed available for this agency; showing verified GTFS schedule'
        : !isToday
          ? 'Showing static GTFS schedule for selected future/past date'
          : rtSnapshot?.statusMessage || 'Realtime feed unavailable; showing static GTFS schedule',
    departures,
    source: `ZTransit GTFS (${stop.feedId})`,
  };
}

export function getRouteDetail(canonicalRouteId: string): RouteDetailResponse | null {
  const db = getDb();
  let routeRow = db
    .prepare(
      `SELECT r.*, a.agency_name,
              (SELECT COUNT(*) FROM trips t WHERE t.route_id = r.id) as trips_count
       FROM routes r
       LEFT JOIN agencies a ON r.agency_id = a.id
       WHERE r.id = ?`
    )
    .get(canonicalRouteId) as Record<string, unknown> | undefined;

  if (!routeRow) {
    routeRow = db
      .prepare(
        `SELECT r.*, a.agency_name,
                (SELECT COUNT(*) FROM trips t WHERE t.route_id = r.id) as trips_count
         FROM routes r
         LEFT JOIN agencies a ON r.agency_id = a.id
         WHERE r.source_route_id = ? OR UPPER(r.route_short_name) = UPPER(?)
         LIMIT 1`
      )
      .get(canonicalRouteId, canonicalRouteId) as Record<string, unknown> | undefined;
  }
  if (!routeRow) return null;

  const route = mapRouteRow(routeRow);
  const feedVersion =
    getActiveFeedVersions().find((f) => f.feedId === route.feedId)?.feedVersion || 'unknown';

  const dirSummaryRows = db
    .prepare(
      `SELECT t.direction_id,
              COUNT(*) as trips_count,
              MAX(t.trip_headsign) as headsign
       FROM trips t
       WHERE t.route_id = ?
       GROUP BY t.direction_id
       ORDER BY t.direction_id ASC`
    )
    .all(route.id) as Array<{ direction_id: number; trips_count: number; headsign: string | null }>;

  const directions: RouteDirectionSummary[] = [];

  for (const dirRow of dirSummaryRows) {
    const repTrip = db
      .prepare(
        `SELECT t.id, t.shape_id, t.trip_headsign,
                (SELECT COUNT(*) FROM stop_times st WHERE st.trip_id = t.id) as stop_cnt
         FROM trips t
         WHERE t.route_id = ? AND t.direction_id = ?
         ORDER BY stop_cnt DESC
         LIMIT 1`
      )
      .get(route.id, dirRow.direction_id) as
      | { id: string; shape_id: string | null; trip_headsign: string | null; stop_cnt: number }
      | undefined;

    const timesBounds = db
      .prepare(
        `SELECT MIN(st.departure_seconds) as first_sec, MAX(st.departure_seconds) as last_sec
         FROM stop_times st
         JOIN trips t ON st.trip_id = t.id
         WHERE t.route_id = ? AND t.direction_id = ? AND st.stop_sequence = 0`
      )
      .get(route.id, dirRow.direction_id) as { first_sec: number | null; last_sec: number | null } | undefined;

    let stops: RouteStopItem[] = [];
    let shape: Array<[number, number]> = [];

    if (repTrip) {
      const stopRows = db
        .prepare(
          `SELECT st.stop_id, s.source_stop_id, s.stop_name, s.stop_lat, s.stop_lon,
                  st.stop_sequence, st.arrival_time, st.departure_time, st.departure_seconds
           FROM stop_times st
           JOIN stops s ON st.stop_id = s.id
           WHERE st.trip_id = ?
           ORDER BY st.stop_sequence ASC`
        )
        .all(repTrip.id) as Array<Record<string, unknown>>;

      const startSec = stopRows.length > 0 ? Number(stopRows[0].departure_seconds) : 0;
      stops = stopRows.map((sr) => ({
        stopId: String(sr.stop_id),
        sourceStopId: String(sr.source_stop_id),
        stopName: String(sr.stop_name),
        stopLat: Number(sr.stop_lat),
        stopLon: Number(sr.stop_lon),
        stopSequence: Number(sr.stop_sequence),
        arrivalTime: String(sr.arrival_time),
        departureTime: String(sr.departure_time),
        minFromStart: Math.round((Number(sr.departure_seconds) - startSec) / 60),
      }));

      if (repTrip.shape_id) {
        const shpRows = db
          .prepare(
            `SELECT pt_lat, pt_lon FROM shape_points
             WHERE feed_id = ? AND shape_id = ?
             ORDER BY pt_sequence ASC`
          )
          .all(route.feedId, repTrip.shape_id) as Array<{ pt_lat: number; pt_lon: number }>;
        shape = shpRows.map((p) => [p.pt_lat, p.pt_lon]);
      }
    }

    directions.push({
      directionId: Number(dirRow.direction_id),
      headsign: repTrip?.trip_headsign || dirRow.headsign || route.routeLongName,
      tripsCount: Number(dirRow.trips_count),
      firstDeparture: timesBounds?.first_sec != null ? formatSecondsToClock(timesBounds.first_sec) : '--:--',
      lastDeparture: timesBounds?.last_sec != null ? formatSecondsToClock(timesBounds.last_sec) : '--:--',
      shapeId: repTrip?.shape_id || null,
      stops,
      shape,
    });
  }

  return {
    route,
    directions,
    feedVersion,
    source: `GTFS (${route.feedId.toUpperCase()})`,
    status: 'SCHEDULED',
  };
}

export function sliceShapeBetweenStops(
  shape: Array<[number, number]>,
  boardLat: number | null,
  boardLon: number | null,
  alightLat: number | null,
  alightLon: number | null
): Array<[number, number]> {
  if (shape.length < 2 || boardLat === null || boardLon === null || alightLat === null || alightLon === null) {
    return shape;
  }
  let bestStart = 0;
  let bestStartDist = Infinity;
  let bestEnd = shape.length - 1;
  let bestEndDist = Infinity;

  for (let i = 0; i < shape.length; i++) {
    const d1 = haversineMeters(boardLat, boardLon, shape[i][0], shape[i][1]);
    if (d1 < bestStartDist) {
      bestStartDist = d1;
      bestStart = i;
    }
    const d2 = haversineMeters(alightLat, alightLon, shape[i][0], shape[i][1]);
    if (d2 < bestEndDist) {
      bestEndDist = d2;
      bestEnd = i;
    }
  }

  if (bestStart <= bestEnd) {
    return shape.slice(bestStart, bestEnd + 1);
  }
  return shape.slice(bestEnd, bestStart + 1).reverse();
}

interface ReclaimPlanRaw {
  from?: { name: string; lat: number; lon: number };
  to?: { name: string; lat: number; lon: number };
  time?: { leave_after?: string; timezone?: string };
  options?: Array<{
    label?: string;
    leave: string;
    arrive: string;
    total_min: number;
    walk_min: number;
    wait_min: number;
    ride_min: number;
    changes: number;
    legs: Array<{
      walk_min?: number;
      walk_m?: number;
      role?: string;
      bus?: string;
      towards?: string;
      board?: string;
      board_stop_id?: string;
      board_at?: string;
      alight?: string;
      alight_stop_id?: string;
      arrive_at?: string;
      stops?: number;
      every_min?: number;
      other_routes_same_stretch?: string[];
    }>;
  }>;
  error?: string;
}

export async function planJourney(params: {
  from: LocationCandidate;
  to: LocationCandidate;
  date?: string;
  time?: string;
}): Promise<JourneyPlanResponse> {
  const db = getDb();
  const ymd = toServiceDateYmd(params.date);
  const requestedTime =
    params.time && /^\d{2}:\d{2}$/.test(params.time)
      ? params.time
      : formatSecondsToClock(getChennaiNowSeconds());

  // Pass lat,lon coordinates to Reclaim /plan for unambiguous spatial routing!
  const fromArg = `${params.from.lat.toFixed(6)},${params.from.lon.toFixed(6)}`;
  const toArg = `${params.to.lat.toFixed(6)},${params.to.lon.toFixed(6)}`;
  const url = `${RECLAIM_API_BASE}/transit/v1/plan?system=mtc&from=${encodeURIComponent(
    fromArg
  )}&to=${encodeURIComponent(toArg)}&time=${encodeURIComponent(requestedTime)}&max=5`;

  const [planRes, weather, traffic] = await Promise.all([
    fetchUpstream<ReclaimPlanRaw>(url, {
      feature: 'journey_plan',
      sourceId: 'reclaim_transit_api',
      timeoutMs: 12000,
    }),
    getChennaiWeatherAdvisory().catch(() => null),
    getTrafficSpeedSummary().catch(() => null),
  ]);

  const planId = randomUUID();

  if (!planRes.ok || !planRes.data || !Array.isArray(planRes.data.options)) {
    return {
      planId,
      origin: params.from,
      destination: params.to,
      serviceDate: ymd,
      requestedTime,
      timezone: 'Asia/Kolkata',
      source: 'Reclaim Transit API (/transit/v1/plan)',
      status: 'UNAVAILABLE',
      message:
        planRes.error ||
        planRes.data?.error ||
        'Journey planner is currently unavailable or returned no options for these locations.',
      options: [],
      rainAdvisory: weather,
      trafficSummary: traffic,
    };
  }

  const getStopBySrc = db.prepare(`SELECT * FROM stops WHERE feed_id = 'mtc' AND source_stop_id = ?`);
  const getRouteBySrc = db.prepare(
    `SELECT * FROM routes WHERE feed_id = 'mtc' AND (source_route_id = ? OR route_short_name = ?) LIMIT 1`
  );

  const options: JourneyOption[] = planRes.data.options.map((opt, idx) => {
    const journeyId = `${planId}-opt-${idx + 1}`;
    const legs: JourneyLeg[] = opt.legs.map((leg, legIdx) => {
      const legId = `${journeyId}-leg-${legIdx + 1}`;
      if (leg.walk_min !== undefined && !leg.bus) {
        return {
          legId,
          mode: 'WALK',
          role: leg.role || 'transfer',
          walkMin: leg.walk_min,
          walkMeters: leg.walk_m,
          status: 'SCHEDULED',
        };
      }

      const routeRow = leg.bus ? (getRouteBySrc.get(leg.bus, leg.bus) as Record<string, unknown> | undefined) : undefined;
      const canonicalRouteId = routeRow ? String(routeRow.id) : null;
      const boardRow = leg.board_stop_id
        ? (getStopBySrc.get(leg.board_stop_id) as Record<string, unknown> | undefined)
        : undefined;
      const alightRow = leg.alight_stop_id
        ? (getStopBySrc.get(leg.alight_stop_id) as Record<string, unknown> | undefined)
        : undefined;

      const boardLat = boardRow ? Number(boardRow.stop_lat) : null;
      const boardLon = boardRow ? Number(boardRow.stop_lon) : null;
      const alightLat = alightRow ? Number(alightRow.stop_lat) : null;
      const alightLon = alightRow ? Number(alightRow.stop_lon) : null;

      let shapeCoords: Array<[number, number]> | undefined;
      let intermediateStops: RouteStopItem[] | undefined;

      if (canonicalRouteId) {
        const rd = getRouteDetail(canonicalRouteId);
        const boardNameLower = String(leg.board || (boardRow ? boardRow.stop_name : '') || '')
          .trim()
          .toLowerCase();
        const alightNameLower = String(leg.alight || (alightRow ? alightRow.stop_name : '') || '')
          .trim()
          .toLowerCase();

        if (rd && rd.directions.length > 0) {
          let matchedDir = rd.directions[0];
          for (const dir of rd.directions) {
            const bIdx = dir.stops.findIndex((s) => s.sourceStopId === leg.board_stop_id);
            const aIdx = dir.stops.findIndex((s) => s.sourceStopId === leg.alight_stop_id);
            if (bIdx !== -1 && aIdx !== -1 && bIdx <= aIdx) {
              matchedDir = dir;
              intermediateStops = dir.stops.slice(bIdx, aIdx + 1);
              break;
            }
          }
          // Sister stop-name fallback on representative direction if exact sourceStopId differs across side/platform
          if (!intermediateStops && boardNameLower && alightNameLower) {
            for (const dir of rd.directions) {
              const bIdx = dir.stops.findIndex(
                (s) =>
                  s.sourceStopId === leg.board_stop_id ||
                  s.stopName.trim().toLowerCase() === boardNameLower
              );
              const aIdx = dir.stops.findIndex(
                (s, i) =>
                  i >= Math.max(0, bIdx) &&
                  (s.sourceStopId === leg.alight_stop_id ||
                    s.stopName.trim().toLowerCase() === alightNameLower)
              );
              if (bIdx !== -1 && aIdx !== -1 && bIdx <= aIdx) {
                matchedDir = dir;
                intermediateStops = dir.stops.slice(bIdx, aIdx + 1);
                break;
              }
            }
          }
          if (matchedDir.shape.length > 0) {
            shapeCoords = sliceShapeBetweenStops(
              matchedDir.shape,
              boardLat,
              boardLon,
              alightLat,
              alightLon
            );
          }
        }

        // Exact SQLite trip-variant lookup when the representative longest trip didn't include this board->alight pair (e.g. short-turn or alternate via variant)
        if ((!intermediateStops || intermediateStops.length === 0) && (leg.board_stop_id || boardNameLower) && (leg.alight_stop_id || alightNameLower)) {
          const parsedBoard = leg.board_at
            ? parseGtfsTime(leg.board_at.length === 5 ? `${leg.board_at}:00` : leg.board_at)
            : null;
          const targetDepSec = parsedBoard ? parsedBoard.seconds : getChennaiNowSeconds();
          const bId = leg.board_stop_id || '__none__';
          const aId = leg.alight_stop_id || '__none__';

          const variantTrip = db
            .prepare(
              `SELECT t.id, t.feed_id, t.shape_id, b.stop_sequence as b_seq, a.stop_sequence as a_seq
               FROM trips t
               JOIN stop_times b ON b.trip_id = t.id
               JOIN stops bs ON bs.id = b.stop_id
               JOIN stop_times a ON a.trip_id = t.id
               JOIN stops as_ ON as_.id = a.stop_id
               WHERE t.route_id = ?
                 AND b.stop_sequence < a.stop_sequence
                 AND (bs.source_stop_id = ? OR (? != '' AND LOWER(bs.stop_name) = ?))
                 AND (as_.source_stop_id = ? OR (? != '' AND LOWER(as_.stop_name) = ?))
               ORDER BY
                 CASE WHEN bs.source_stop_id = ? AND as_.source_stop_id = ? THEN 0 ELSE 1 END ASC,
                 ABS(b.departure_seconds - ?) ASC
               LIMIT 1`
            )
            .get(
              canonicalRouteId,
              bId,
              boardNameLower,
              boardNameLower,
              aId,
              alightNameLower,
              alightNameLower,
              bId,
              aId,
              targetDepSec
            ) as
            | { id: string; feed_id: string; shape_id: string | null; b_seq: number; a_seq: number }
            | undefined;

          if (variantTrip) {
            const stopRows = db
              .prepare(
                `SELECT st.stop_id, s.source_stop_id, s.stop_name, s.stop_lat, s.stop_lon,
                        st.stop_sequence, st.arrival_time, st.departure_time, st.departure_seconds
                 FROM stop_times st
                 JOIN stops s ON st.stop_id = s.id
                 WHERE st.trip_id = ?
                   AND st.stop_sequence BETWEEN ? AND ?
                 ORDER BY st.stop_sequence ASC`
              )
              .all(variantTrip.id, variantTrip.b_seq, variantTrip.a_seq) as Array<Record<string, unknown>>;

            if (stopRows.length > 0) {
              const baseSec = Number(stopRows[0].departure_seconds);
              intermediateStops = stopRows.map((sr) => ({
                stopId: String(sr.stop_id),
                sourceStopId: String(sr.source_stop_id),
                stopName: String(sr.stop_name),
                stopLat: Number(sr.stop_lat),
                stopLon: Number(sr.stop_lon),
                stopSequence: Number(sr.stop_sequence),
                arrivalTime: String(sr.arrival_time),
                departureTime: String(sr.departure_time),
                minFromStart: Math.round((Number(sr.departure_seconds) - baseSec) / 60),
              }));
            }

            if (variantTrip.shape_id && (!shapeCoords || shapeCoords.length === 0)) {
              const shpRows = db
                .prepare(
                  `SELECT pt_lat, pt_lon FROM shape_points
                   WHERE feed_id = ? AND shape_id = ?
                   ORDER BY pt_sequence ASC`
                )
                .all(variantTrip.feed_id, variantTrip.shape_id) as Array<{ pt_lat: number; pt_lon: number }>;
              if (shpRows.length > 0) {
                shapeCoords = sliceShapeBetweenStops(
                  shpRows.map((p) => [p.pt_lat, p.pt_lon] as [number, number]),
                  boardLat,
                  boardLon,
                  alightLat,
                  alightLon
                );
              }
            }
          }
        }
      }

      return {
        legId,
        mode: 'BUS',
        routeShortName: leg.bus,
        canonicalRouteId,
        headsign: leg.towards,
        boardStopName: leg.board || (boardRow ? String(boardRow.stop_name) : undefined),
        boardStopId: leg.board_stop_id,
        boardCanonicalStopId: boardRow ? String(boardRow.id) : null,
        boardLat,
        boardLon,
        boardAt: leg.board_at,
        alightStopName: leg.alight || (alightRow ? String(alightRow.stop_name) : undefined),
        alightStopId: leg.alight_stop_id,
        alightCanonicalStopId: alightRow ? String(alightRow.id) : null,
        alightLat,
        alightLon,
        arriveAt: leg.arrive_at,
        stopsCount: leg.stops,
        everyMin: leg.every_min ?? null,
        otherRoutesSameStretch: leg.other_routes_same_stretch || [],
        shapeCoords,
        intermediateStops,
        status: 'SCHEDULED',
      };
    });

    return {
      journeyId,
      label: opt.label,
      leaveTime: opt.leave,
      arriveTime: opt.arrive,
      totalMin: opt.total_min,
      walkMin: opt.walk_min,
      waitMin: opt.wait_min,
      rideMin: opt.ride_min,
      changes: opt.changes,
      legs,
      status: 'SCHEDULED',
    };
  });

  attachProcessedSummary(planRes.inspectorId, {
    planId,
    optionsCount: options.length,
    from: params.from.name,
    to: params.to.name,
  });

  const result: JourneyPlanResponse = {
    planId,
    origin: params.from,
    destination: params.to,
    serviceDate: ymd,
    requestedTime,
    timezone: 'Asia/Kolkata',
    source: 'Reclaim Transit API (/transit/v1/plan) + GTFS Shapes',
    status: options.length > 0 ? 'SCHEDULED' : 'UNAVAILABLE',
    message:
      options.length === 0
        ? 'No public bus itinerary found between these stops at this time.'
        : undefined,
    options,
    rainAdvisory: weather,
    trafficSummary: traffic,
  };

  // Persist normalized plan + options so /api/journeys/:id resolves cleanly
  const insJourney = db.prepare(`
    INSERT OR REPLACE INTO journeys (journey_id, created_at, service_date, requested_time, origin_json, destination_json, plan_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    insJourney.run(
      planId,
      nowIso,
      ymd,
      requestedTime,
      JSON.stringify(params.from),
      JSON.stringify(params.to),
      JSON.stringify(result)
    );
    for (const opt of options) {
      insJourney.run(
        opt.journeyId,
        nowIso,
        ymd,
        requestedTime,
        JSON.stringify(params.from),
        JSON.stringify(params.to),
        JSON.stringify(opt)
      );
    }
  });
  tx();

  return result;
}

export function getJourneyOptionById(journeyId: string): {
  option: JourneyOption | null;
  origin?: LocationCandidate;
  destination?: LocationCandidate;
  serviceDate?: string;
} {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM journeys WHERE journey_id = ?`).get(journeyId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return { option: null };
  const parsed = JSON.parse(String(row.plan_json));
  if (parsed && Array.isArray(parsed.options)) {
    return {
      option: parsed.options[0] || null,
      origin: JSON.parse(String(row.origin_json)),
      destination: JSON.parse(String(row.destination_json)),
      serviceDate: String(row.service_date),
    };
  }
  return {
    option: parsed as JourneyOption,
    origin: JSON.parse(String(row.origin_json)),
    destination: JSON.parse(String(row.destination_json)),
    serviceDate: String(row.service_date),
  };
}

export async function getAllAlerts(): Promise<{
  alerts: TransitAlert[];
  statusMessage: string;
}> {
  const nowMs = Date.now();
  if (cachedTrafficAlerts && nowMs - cachedTrafficAlerts.fetchedAtMs < 30000) {
    return { alerts: cachedTrafficAlerts.alerts, statusMessage: 'Cached (30s)' };
  }

  const [reclaimRes, cmrlRes] = await Promise.all([
    fetchUpstream<{
      freshness?: { source_updated?: number; fetched?: number; ok?: boolean };
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          id?: string;
          city?: string;
          agency?: string;
          type?: string;
          severity?: number;
          status?: string;
          place?: string;
          text?: string;
          start?: number;
          end?: number | null;
          source_url?: string | null;
          route_ids?: string[];
        };
      }>;
    }>(`${RECLAIM_API_BASE}/transit/v1/alerts?city=chennai&kind=alerts&limit=50`, {
      feature: 'alerts_chennai',
      sourceId: 'reclaim_transit_api',
      timeoutMs: 10000,
    }),
    fetchCmrlAlerts(),
  ]);

  const alerts: TransitAlert[] = [];
  if (reclaimRes.ok && reclaimRes.data?.features) {
    for (const f of reclaimRes.data.features) {
      const p = f.properties || {};
      const parsedGeom = parseIncidentGeometry(f.geometry);
      const coords = f.geometry?.coordinates;
      const fallbackLon = coords && coords.length >= 2 ? Number(coords[0]) : null;
      const fallbackLat = coords && coords.length >= 2 ? Number(coords[1]) : null;
      alerts.push({
        id: String(p.id || randomUUID()),
        source: 'Reclaim Chennai Traffic & MTC Alerts',
        agency: String(p.agency || 'Greater Chennai Traffic Police / MTC'),
        city: String(p.city || 'chennai'),
        alertType: String(p.type || 'alert'),
        severity: typeof p.severity === 'number' ? p.severity : null,
        status: String(p.status || 'active'),
        place: String(p.place || 'Chennai'),
        text: String(p.text || ''),
        startIso: p.start ? new Date(p.start * 1000).toISOString() : null,
        endIso: p.end ? new Date(p.end * 1000).toISOString() : null,
        sourceUrl: p.source_url || null,
        lon: parsedGeom?.centroidLon ?? fallbackLon,
        lat: parsedGeom?.centroidLat ?? fallbackLat,
        routeIds: Array.isArray(p.route_ids) ? p.route_ids : [],
        dataStatus: 'LIVE',
      });
    }
    attachProcessedSummary(reclaimRes.inspectorId, { chennaiAlerts: alerts.length });
  }

  alerts.push(...cmrlRes.alerts);
  if (alerts.length > 0 || reclaimRes.ok) {
    cachedTrafficAlerts = { fetchedAtMs: nowMs, alerts };
  }

  return {
    alerts,
    statusMessage: reclaimRes.ok
      ? `${alerts.length} active alert(s) (${cmrlRes.message})`
      : `Reclaim alerts unavailable (${reclaimRes.error}); ${cmrlRes.message}`,
  };
}

export async function getTrafficSpeedSummary(): Promise<TrafficSpeedSummary> {
  const nowMs = Date.now();
  if (cachedTrafficSpeeds && nowMs - cachedTrafficSpeeds.fetchedAtMs < 60000) {
    return cachedTrafficSpeeds.summary;
  }

  const res = await fetchUpstream<{
    city?: string;
    fleet?: string;
    median_kmph_now?: number;
    now_window_min?: number;
    median_kmph_by_hour?: number[];
    slowest_hour?: number;
    fastest_hour?: number;
    freshness?: { source_updated?: number; ok?: boolean };
  }>(`${RECLAIM_API_BASE}/transit/v1/alerts?city=chennai&kind=speeds`, {
    feature: 'traffic_speeds',
    sourceId: 'reclaim_transit_api',
    timeoutMs: 10000,
  });

  if (!res.ok || !res.data) {
    return {
      city: 'chennai',
      fleet: 'MTC buses',
      medianKmphNow: null,
      nowWindowMin: null,
      medianKmphByHour: [],
      slowestHour: null,
      fastestHour: null,
      sourceUpdatedIso: null,
      status: 'UNAVAILABLE',
      source: 'Reclaim Traffic Speeds API',
    };
  }

  const summary: TrafficSpeedSummary = {
    city: res.data.city || 'chennai',
    fleet: res.data.fleet || 'MTC buses',
    medianKmphNow: res.data.median_kmph_now ?? null,
    nowWindowMin: res.data.now_window_min ?? null,
    medianKmphByHour: Array.isArray(res.data.median_kmph_by_hour) ? res.data.median_kmph_by_hour : [],
    slowestHour: res.data.slowest_hour ?? null,
    fastestHour: res.data.fastest_hour ?? null,
    sourceUpdatedIso: res.data.freshness?.source_updated
      ? new Date(res.data.freshness.source_updated * 1000).toISOString()
      : null,
    status: 'LIVE',
    source: 'Reclaim Traffic Speeds API (MTC GPS fleet)',
  };
  attachProcessedSummary(res.inspectorId, { medianKmphNow: summary.medianKmphNow });
  cachedTrafficSpeeds = { fetchedAtMs: nowMs, summary };
  return summary;
}

export async function getChennaiWeatherAdvisory(): Promise<WeatherAdvisory> {
  const nowMs = Date.now();
  if (cachedWeather && nowMs - cachedWeather.fetchedAtMs < 600000) {
    return cachedWeather.data;
  }

  const url =
    'https://api.open-meteo.com/v1/forecast?latitude=13.0827&longitude=80.2707&current=temperature_2m,precipitation,rain,weather_code,wind_speed_10m&hourly=precipitation_probability,precipitation&forecast_days=1&timezone=Asia%2FKolkata';
  const res = await fetchUpstream<{
    current?: {
      time?: string;
      temperature_2m?: number;
      precipitation?: number;
      rain?: number;
      weather_code?: number;
      wind_speed_10m?: number;
    };
    hourly?: {
      precipitation_probability?: number[];
    };
  }>(url, { feature: 'weather_open_meteo', sourceId: 'open_meteo', timeoutMs: 8000 });

  if (!res.ok || !res.data?.current) {
    return {
      latitude: 13.0827,
      longitude: 80.2707,
      observedAtIso: new Date().toISOString(),
      temperatureC: null,
      precipitationMm: null,
      rainMm: null,
      windSpeedKmh: null,
      weatherCode: null,
      nextHoursMaxPrecipProb: null,
      advisoryLevel: 'none',
      advisoryText: 'Weather forecast temporarily unavailable.',
      source: 'Open-Meteo',
      status: 'UNAVAILABLE',
    };
  }

  const c = res.data.current;
  const probs = res.data.hourly?.precipitation_probability || [];
  const hourNow = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(
      new Date()
    )
  );
  const nextSlice = probs.slice(hourNow, hourNow + 4);
  const maxProb = nextSlice.length > 0 ? Math.max(...nextSlice) : null;
  const rainNow = c.rain ?? c.precipitation ?? 0;

  let advisoryLevel: WeatherAdvisory['advisoryLevel'] = 'none';
  let advisoryText = `Clear/dry walking conditions (${c.temperature_2m ?? '--'}°C, ${rainNow} mm rain)`;
  if (rainNow > 0.2) {
    advisoryLevel = 'rain_alert';
    advisoryText = `Active rain in Chennai (${rainNow} mm). Allow extra buffer for walking legs and shelter at stops.`;
  } else if (maxProb !== null && maxProb >= 50) {
    advisoryLevel = 'watch';
    advisoryText = `Rain likely within 4 hours (${maxProb}% peak probability). Consider covered stops or Metro transfer.`;
  }

  const advisory: WeatherAdvisory = {
    latitude: 13.0827,
    longitude: 80.2707,
    observedAtIso: c.time ? `${c.time}:00+05:30` : new Date().toISOString(),
    temperatureC: c.temperature_2m ?? null,
    precipitationMm: c.precipitation ?? null,
    rainMm: c.rain ?? null,
    windSpeedKmh: c.wind_speed_10m ?? null,
    weatherCode: c.weather_code ?? null,
    nextHoursMaxPrecipProb: maxProb,
    advisoryLevel,
    advisoryText,
    source: 'Open-Meteo (api.open-meteo.com)',
    status: 'LIVE',
  };

  attachProcessedSummary(res.inspectorId, {
    tempC: advisory.temperatureC,
    rainMm: advisory.rainMm,
    advisoryLevel: advisory.advisoryLevel,
  });
  cachedWeather = { fetchedAtMs: nowMs, data: advisory };
  return advisory;
}

function mapStopRow(r: Record<string, unknown>): CanonicalStop {
  return {
    id: String(r.id),
    feedId: String(r.feed_id),
    sourceStopId: String(r.source_stop_id),
    stopCode: r.stop_code ? String(r.stop_code) : null,
    stopName: String(r.stop_name),
    stopLat: Number(r.stop_lat),
    stopLon: Number(r.stop_lon),
    locationType: Number(r.location_type || 0),
    parentStation: r.parent_station ? String(r.parent_station) : null,
  };
}

function mapRouteRow(r: Record<string, unknown>): CanonicalRoute {
  return {
    id: String(r.id),
    feedId: String(r.feed_id),
    sourceRouteId: String(r.source_route_id),
    routeShortName: String(r.route_short_name),
    routeLongName: String(r.route_long_name),
    routeType: Number(r.route_type),
    agencyId: String(r.agency_id || ''),
    agencyName: String(r.agency_name || r.feed_id),
    tripsCount: r.trips_count !== undefined ? Number(r.trips_count) : undefined,
  };
}
