import './env.ts';
import type {
  CanonicalStop,
  DataStatus,
  LiveBusStopTimelineItem,
  LiveBusTrackerResponse,
  LiveStopBusesResponse,
  LiveStopBusItem,
  LiveVehicle,
  RouteDirectionSummary,
  RouteStopItem,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import { getAlarmLostMin, getFixFreshSec, getReclaimApiBase } from './env.ts';
import { formatSecondsToClock } from './gtfs.ts';
import { listStoredIncidents } from './incidents.ts';
import { attachProcessedSummary, fetchUpstream } from './inspector.ts';
import {
  type DecodedTripUpdate,
  getRealtimeSnapshot,
  type RealtimeSnapshot,
} from './realtime.ts';
import {
  getRouteDetail,
  getStopDepartures,
  getStopDetail,
  haversineMeters,
  searchStops,
} from './transitService.ts';

const RECLAIM_API_BASE = getReclaimApiBase();
const LIVE_STOP_CACHE_TTL_MS = 20_000;
const STALE_FIX_CUTOFF_SEC = getAlarmLostMin() * 60;
const FRESH_FIX_CUTOFF_SEC = getFixFreshSec();

interface ReclaimLiveBusRaw {
  at?: string;
  route?: string;
  towards?: string;
  route_id?: string;
  stop_id?: string;
  bus?: string;
  trip?: string;
  in_min?: number | null;
  ac?: boolean;
  electric?: boolean;
  low_floor?: boolean;
  service?: string;
  working?: string;
}

interface ReclaimStopDeparturesRaw {
  live?: {
    feed_age_s?: number;
    buses?: ReclaimLiveBusRaw[];
  };
}

interface StopCacheEntry {
  fetchedAtMs: number;
  feedAgeSec: number | null;
  liveBuses: ReclaimLiveBusRaw[];
}

const stopDeparturesLiveCache = new Map<string, StopCacheEntry>();

export function clearLiveBusTrackerCacheForTest(): void {
  stopDeparturesLiveCache.clear();
}

function normalizeRouteToken(r: string | null | undefined): string {
  return String(r || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function formatUnixToIstHHMM(unixSec: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(unixSec * 1000));
}

async function fetchReclaimLiveBusesForStop(stopName: string): Promise<StopCacheEntry> {
  const key = stopName.trim().toLowerCase();
  const nowMs = Date.now();
  const cached = stopDeparturesLiveCache.get(key);
  if (cached && nowMs - cached.fetchedAtMs < LIVE_STOP_CACHE_TTL_MS) {
    return cached;
  }

  const qs = new URLSearchParams({
    system: 'mtc',
    stop: stopName,
    window_min: '60',
  });
  const url = `${RECLAIM_API_BASE}/transit/v1/departures?${qs.toString()}`;
  const res = await fetchUpstream<ReclaimStopDeparturesRaw>(url, {
    feature: 'live_stop_buses',
    sourceId: 'reclaim_transit_api',
    timeoutMs: 8000,
    retries: 0,
  });

  if (!res.ok || !res.data) {
    if (cached && nowMs - cached.fetchedAtMs < LIVE_STOP_CACHE_TTL_MS * 4) {
      return cached;
    }
    return { fetchedAtMs: nowMs, feedAgeSec: null, liveBuses: [] };
  }

  const liveBuses = Array.isArray(res.data.live?.buses) ? res.data.live!.buses! : [];
  const feedAgeSec = typeof res.data.live?.feed_age_s === 'number' ? res.data.live.feed_age_s : null;
  attachProcessedSummary(res.inspectorId, {
    stop: stopName,
    liveBuses: liveBuses.length,
  });

  const entry: StopCacheEntry = { fetchedAtMs: nowMs, feedAgeSec, liveBuses };
  stopDeparturesLiveCache.set(key, entry);
  return entry;
}

function resolveCanonicalRoute(routeToken: string | null | undefined): {
  id: string;
  shortName: string;
  longName: string;
} | null {
  const clean = String(routeToken || '').trim();
  if (!clean) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, route_short_name, route_long_name
       FROM routes
       WHERE feed_id = 'mtc'
         AND (UPPER(route_short_name) = UPPER(?) OR UPPER(source_route_id) = UPPER(?))
       LIMIT 1`
    )
    .get(clean, clean) as { id: string; route_short_name: string; route_long_name: string } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    shortName: row.route_short_name,
    longName: row.route_long_name,
  };
}

function looksLikeRawStopCode(val: string | null | undefined): boolean {
  const s = String(val || '').trim();
  if (!s) return true;
  return /^(mtc:|cmrl:)?(S\d+|STOP[_-]?\d+|\d{3,})$/i.test(s);
}

function resolveStopNameBySourceId(sourceStopId: string | null | undefined): string | null {
  const raw = String(sourceStopId || '').trim();
  if (!raw) return null;
  const clean = raw.replace(/^(mtc:|cmrl:)/i, '');
  const db = getDb();
  const row = db
    .prepare(
      `SELECT stop_name
       FROM stops
       WHERE feed_id = 'mtc' AND (source_stop_id = ? OR stop_code = ? OR id = ? OR source_stop_id = ?)
       LIMIT 1`
    )
    .get(raw, raw, raw, clean) as { stop_name: string } | undefined;
  if (row?.stop_name && !looksLikeRawStopCode(row.stop_name)) {
    return row.stop_name;
  }
  return looksLikeRawStopCode(raw) ? null : raw;
}

function findNearestDbStopName(lat: number | null | undefined, lon: number | null | undefined): string | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT stop_name, stop_lat, stop_lon
       FROM stops
       WHERE feed_id = 'mtc' AND ABS(stop_lat - ?) < 0.008 AND ABS(stop_lon - ?) < 0.008
       LIMIT 40`
    )
    .all(lat, lon) as Array<{ stop_name: string; stop_lat: number; stop_lon: number }>;
  let bestName: string | null = null;
  let bestDist = Infinity;
  for (const r of rows) {
    if (looksLikeRawStopCode(r.stop_name)) continue;
    const d = haversineMeters(lat, lon, r.stop_lat, r.stop_lon);
    if (d < bestDist) {
      bestDist = d;
      bestName = r.stop_name;
    }
  }
  return bestDist <= 1200 ? bestName : null;
}

function sanitizeStopLabel(raw: string | null | undefined, lat?: number | null, lon?: number | null): string | null {
  if (raw) {
    const resolved = resolveStopNameBySourceId(raw);
    if (resolved) return resolved;
  }
  return findNearestDbStopName(lat, lon);
}

function getNextStopFromTripUpdate(
  tu: DecodedTripUpdate | undefined,
  nowSec: number
): { stopId: string; stopName: string | null; etaMin: number; clockTime: string; prevStopName: string | null } | null {
  if (!tu || tu.stopTimeUpdates.length === 0) return null;
  const stus = [...tu.stopTimeUpdates].sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));
  for (let i = 0; i < stus.length; i++) {
    const stu = stus[i];
    const t = stu.arrivalTime ?? stu.departureTime;
    if (stu.stopId && t && t >= nowSec - 30) {
      const prev = i > 0 ? stus[i - 1] : null;
      return {
        stopId: stu.stopId,
        stopName: resolveStopNameBySourceId(stu.stopId),
        prevStopName: prev?.stopId ? resolveStopNameBySourceId(prev.stopId) : null,
        etaMin: Math.max(0, Math.round((t - nowSec) / 60)),
        clockTime: formatUnixToIstHHMM(t),
      };
    }
  }
  return null;
}

function resolveBestStopForQuery(stopQuery: string): CanonicalStop | null {
  const q = stopQuery.trim();
  if (!q) return null;
  const db = getDb();

  // Include well-known Chennai alias for T. Nagar <-> Thyagaraya Nagar
  const aliases = /^t\.?\s*nagar$/i.test(q) ? [q, 'T. Nagar', 'Thyagaraya Nagar', 'T.Nagar'] : [q];

  const candidateIds = new Set<string>();
  for (const term of aliases) {
    const found = searchStops(term, { feedId: 'mtc', limit: 10 });
    for (const s of found) candidateIds.add(s.id);
  }
  if (candidateIds.size === 0) return null;

  const ids = Array.from(candidateIds);
  const placeholders = ids.map(() => '?').join(',');
  // Pick the busiest matching stop (most scheduled stop_times / routes) so "T. Nagar" or "Broadway" hits the main hub, not a side street
  const ranked = db
    .prepare(
      `SELECT s.id, s.stop_name, COUNT(st.trip_id) as trip_cnt
       FROM stops s
       LEFT JOIN stop_times st ON st.stop_id = s.id
       WHERE s.id IN (${placeholders})
       GROUP BY s.id
       ORDER BY
         CASE WHEN LOWER(s.stop_name) = LOWER(?) THEN 0 ELSE 1 END ASC,
         CASE WHEN LOWER(s.stop_name) LIKE '%terminus%' OR LOWER(s.stop_name) LIKE '%b.t%' OR LOWER(s.stop_name) LIKE '%bus stand%' THEN 0 ELSE 1 END ASC,
         trip_cnt DESC
       LIMIT 1`
    )
    .get(...ids, q) as { id: string } | undefined;

  return ranked ? getStopDetail(ranked.id) : getStopDetail(ids[0]);
}

function getSisterPlatformSourceIds(stop: CanonicalStop): Set<string> {
  const ids = new Set<string>([stop.sourceStopId]);
  const db = getDb();
  // Opposite-direction platforms at the exact same stop name or within ~120m
  const rows = db
    .prepare(
      `SELECT source_stop_id, stop_lat, stop_lon
       FROM stops
       WHERE feed_id = 'mtc'
         AND (
           LOWER(stop_name) = LOWER(?)
           OR (ABS(stop_lat - ?) < 0.0014 AND ABS(stop_lon - ?) < 0.0014)
         )
       LIMIT 10`
    )
    .all(stop.stopName, stop.stopLat, stop.stopLon) as Array<{
    source_stop_id: string;
    stop_lat: number;
    stop_lon: number;
  }>;
  for (const r of rows) {
    if (haversineMeters(stop.stopLat, stop.stopLon, r.stop_lat, r.stop_lon) <= 140) {
      ids.add(r.source_stop_id);
    }
  }
  return ids;
}

/**
 * Resolve a stop by canonical ID or text query, and return all available buses
 * arriving soon (live GPS buses with exact "In X min" first, then honest GTFS timetable fallback).
 */
export async function getLiveBusesAtStop(params: {
  stopId?: string;
  stopQuery?: string;
  routeFilter?: string;
  injectedRt?: RealtimeSnapshot;
}): Promise<LiveStopBusesResponse | null> {
  let stop: CanonicalStop | null = null;
  if (params.stopId) {
    stop = getStopDetail(params.stopId);
  }
  if (!stop && params.stopQuery) {
    stop = resolveBestStopForQuery(params.stopQuery);
  }
  if (!stop) return null;

  const sisterSourceStopIds = getSisterPlatformSourceIds(stop);
  const nowSec = Math.floor(Date.now() / 1000);
  const [rtSnapshot, reclaimLive, gtfsDeps] = await Promise.all([
    params.injectedRt ? Promise.resolve(params.injectedRt) : getRealtimeSnapshot(false),
    fetchReclaimLiveBusesForStop(stop.stopName).catch(() => ({
      fetchedAtMs: Date.now(),
      feedAgeSec: null,
      liveBuses: [] as ReclaimLiveBusRaw[],
    })),
    getStopDepartures(stop.id, { windowMin: 60 }).catch(() => null),
  ]);

  const byVehicle = new Map<string, LiveVehicle>();
  for (const v of rtSnapshot.vehicles) {
    byVehicle.set(v.vehicleId, v);
  }

  const routeFilterNorm = params.routeFilter ? normalizeRouteToken(params.routeFilter) : '';
  const liveItems: LiveStopBusItem[] = [];
  const seenVehicleIds = new Set<string>();
  const liveRouteKeys = new Set<string>();

  // 1. Primary live arrivals from Reclaim /transit/v1/departures (rich "in_min", towards, bus features)
  for (const lb of reclaimLive.liveBuses) {
    const routeName = String(lb.route || lb.working || '').trim();
    if (!routeName) continue;
    if (routeFilterNorm && normalizeRouteToken(routeName) !== routeFilterNorm) continue;

    const vid = lb.bus ? String(lb.bus) : null;
    if (vid && seenVehicleIds.has(vid)) continue;

    const liveVeh = vid ? byVehicle.get(vid) || null : null;
    const fixAgeSec = liveVeh?.fixAgeSec ?? reclaimLive.feedAgeSec ?? null;
    if (fixAgeSec !== null && fixAgeSec > STALE_FIX_CUTOFF_SEC) continue;

    const routeMeta = resolveCanonicalRoute(routeName);
    const serviceClass = liveVeh?.capabilities?.service || lb.service || null;
    const ladiesOnly = /ladies/i.test(String(serviceClass || ''));
    const inMin = typeof lb.in_min === 'number' ? Math.max(0, Math.round(lb.in_min)) : null;
    const tu = liveVeh?.sourceTripId ? rtSnapshot.tripUpdatesByTripId.get(liveVeh.sourceTripId) : undefined;
    const nextFromTu = getNextStopFromTripUpdate(tu, nowSec);
    let stopsAway: number | null = null;
    if (tu && tu.stopTimeUpdates.length > 0 && nextFromTu) {
      const stus = [...tu.stopTimeUpdates].sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));
      const curIdx = stus.findIndex((s) => s.stopId === nextFromTu.stopId);
      const userIdx = stus.findIndex((s) => s.stopId && sisterSourceStopIds.has(s.stopId));
      if (curIdx >= 0 && userIdx >= curIdx) {
        stopsAway = userIdx - curIdx + (curIdx > 0 ? 1 : 0);
      }
    }
    const cleanNextCap = sanitizeStopLabel(liveVeh?.capabilities?.nextStop, liveVeh?.lat, liveVeh?.lon);
    const currentStopName = nextFromTu?.prevStopName || cleanNextCap || nextFromTu?.stopName || null;
    const nextStopName = nextFromTu?.stopName || cleanNextCap || null;

    if (vid) seenVehicleIds.add(vid);
    liveRouteKeys.add(normalizeRouteToken(routeName));

    liveItems.push({
      id: vid ? `veh:${vid}` : `reclaim:${routeName}:${lb.at || inMin || liveItems.length}`,
      vehicleId: vid,
      tripId: liveVeh?.sourceTripId || null,
      routeShortName: routeMeta?.shortName || routeName,
      canonicalRouteId: routeMeta?.id || liveVeh?.canonicalRouteId || null,
      towards: String(lb.towards || routeMeta?.longName || routeName).trim(),
      inMin,
      clockTime: lb.at || (inMin !== null ? formatUnixToIstHHMM(nowSec + inMin * 60) : null),
      isLive: true,
      status: fixAgeSec !== null && fixAgeSec > FRESH_FIX_CUTOFF_SEC ? 'STALE' : 'LIVE',
      fixAgeSec,
      lat: liveVeh?.lat ?? null,
      lon: liveVeh?.lon ?? null,
      currentStopName,
      nextStopName,
      ac: Boolean(liveVeh?.capabilities?.ac ?? lb.ac),
      electric: Boolean(liveVeh?.capabilities?.electric ?? lb.electric),
      lowFloor: Boolean(liveVeh?.capabilities?.lowFloor ?? lb.low_floor),
      ladiesOnly,
      serviceClass,
      source: 'MTC Live GPS',
      stopsAway,
    });
  }

  // 2. Supplement directly from GTFS-RT TripUpdates serving this stop or its opposite-side platform
  if (rtSnapshot.feedStatus !== 'UNAVAILABLE') {
    for (const [tripId, tu] of rtSnapshot.tripUpdatesByTripId.entries()) {
      const stu = tu.stopTimeUpdates.find((s) => s.stopId && sisterSourceStopIds.has(s.stopId));
      if (!stu) continue;
      const arrTime = stu.arrivalTime ?? stu.departureTime;
      if (!arrTime || arrTime < nowSec - 60 || arrTime > nowSec + 3600) continue;

      const vid = tu.vehicleId || null;
      if (vid && seenVehicleIds.has(vid)) continue;

      const liveVeh = vid ? byVehicle.get(vid) || null : null;
      const fixAgeSec =
        liveVeh?.fixAgeSec ?? (tu.timestamp ? Math.max(0, nowSec - tu.timestamp) : null);
      if (fixAgeSec !== null && fixAgeSec > STALE_FIX_CUTOFF_SEC) continue;

      const routeName = liveVeh?.sourceRouteId || liveVeh?.capabilities?.working || tu.routeId || '';
      if (!routeName) continue;
      if (routeFilterNorm && normalizeRouteToken(routeName) !== routeFilterNorm) continue;

      const routeMeta = resolveCanonicalRoute(routeName);
      const inMin = Math.max(0, Math.round((arrTime - nowSec) / 60));
      const serviceClass = liveVeh?.capabilities?.service || null;
      const nextFromTu = getNextStopFromTripUpdate(tu, nowSec);
      let stopsAway: number | null = null;
      if (nextFromTu) {
        const stus = [...tu.stopTimeUpdates].sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));
        const curIdx = stus.findIndex((s) => s.stopId === nextFromTu.stopId);
        const userIdx = stus.findIndex((s) => s.stopId && sisterSourceStopIds.has(s.stopId));
        if (curIdx >= 0 && userIdx >= curIdx) {
          stopsAway = userIdx - curIdx + (curIdx > 0 ? 1 : 0);
        }
      }
      const cleanNextCap = sanitizeStopLabel(liveVeh?.capabilities?.nextStop, liveVeh?.lat, liveVeh?.lon);
      const currentStopName = nextFromTu?.prevStopName || cleanNextCap || nextFromTu?.stopName || null;
      const nextStopName = nextFromTu?.stopName || cleanNextCap || null;

      if (vid) seenVehicleIds.add(vid);
      liveRouteKeys.add(normalizeRouteToken(routeName));

      liveItems.push({
        id: vid ? `veh:${vid}` : `tu:${tripId}`,
        vehicleId: vid,
        tripId,
        routeShortName: routeMeta?.shortName || routeName,
        canonicalRouteId: routeMeta?.id || liveVeh?.canonicalRouteId || null,
        towards: routeMeta?.longName || routeName,
        inMin,
        clockTime: formatUnixToIstHHMM(arrTime),
        isLive: true,
        status: fixAgeSec !== null && fixAgeSec > FRESH_FIX_CUTOFF_SEC ? 'STALE' : 'LIVE',
        fixAgeSec,
        lat: liveVeh?.lat ?? null,
        lon: liveVeh?.lon ?? null,
        currentStopName,
        nextStopName,
        ac: Boolean(liveVeh?.capabilities?.ac),
        electric: Boolean(liveVeh?.capabilities?.electric),
        lowFloor: Boolean(liveVeh?.capabilities?.lowFloor),
        ladiesOnly: /ladies/i.test(String(serviceClass || '')),
        serviceClass,
        source: 'MTC Live GPS',
        stopsAway,
      });
    }
  }

  // Sort live buses by soonest arrival first
  liveItems.sort((a, b) => (a.inMin ?? 999) - (b.inMin ?? 999));

  // 3. Honest GTFS timetable fallback for upcoming scheduled departures (only routes not already live, or if few live buses)
  const scheduledItems: LiveStopBusItem[] = [];
  if (gtfsDeps && gtfsDeps.departures.length > 0) {
    const seenSched = new Set<string>();
    for (const dep of gtfsDeps.departures) {
      if (routeFilterNorm && normalizeRouteToken(dep.routeShortName) !== routeFilterNorm) continue;
      if (dep.vehicleId && seenVehicleIds.has(dep.vehicleId)) continue;
      const routeNorm = normalizeRouteToken(dep.routeShortName);
      if (liveRouteKeys.has(routeNorm) && liveItems.length >= 6) continue;
      const schedKey = `${routeNorm}|${dep.scheduledDeparture}`;
      if (seenSched.has(schedKey)) continue;
      seenSched.add(schedKey);

      scheduledItems.push({
        id: `sched:${dep.tripId}:${dep.scheduledDeparture}`,
        vehicleId: null,
        tripId: dep.sourceTripId,
        routeShortName: dep.routeShortName,
        canonicalRouteId: dep.routeId,
        towards: dep.headsign || dep.routeShortName,
        inMin: null,
        clockTime: dep.scheduledDeparture,
        isLive: false,
        status: 'SCHEDULED',
        fixAgeSec: null,
        lat: null,
        lon: null,
        currentStopName: null,
        nextStopName: null,
        ac: false,
        electric: false,
        lowFloor: false,
        ladiesOnly: false,
        serviceClass: dep.serviceTier || null,
        source: 'GTFS Timetable',
      });
      if (scheduledItems.length >= 12) break;
    }
  }

  const buses = [...liveItems.slice(0, 30), ...scheduledItems];

  return {
    mode: 'stop',
    stop,
    routeQuery: params.routeFilter || null,
    routeLongName: null,
    fetchedAtIso: new Date().toISOString(),
    feedStatus: liveItems.length > 0 ? 'LIVE' : rtSnapshot.feedStatus,
    feedAgeSec: reclaimLive.feedAgeSec ?? rtSnapshot.feedAgeSec ?? null,
    liveCount: liveItems.length,
    scheduledCount: scheduledItems.length,
    buses,
  };
}

/**
 * Find all live buses currently running on a given bus number (e.g., "21G", "5C", "29C").
 */
export async function getLiveBusesOnRoute(
  routeQuery: string,
  injectedRt?: RealtimeSnapshot
): Promise<LiveStopBusesResponse | null> {
  const clean = routeQuery.trim();
  if (!clean) return null;

  const routeDetail = getRouteDetail(clean);
  const targetNorm = normalizeRouteToken(routeDetail?.route.routeShortName || clean);
  const rtSnapshot = injectedRt || (await getRealtimeSnapshot(false));
  const nowSec = Math.floor(Date.now() / 1000);

  const matchingVehicles = rtSnapshot.vehicles.filter((v) => {
    if (v.fixAgeSec > STALE_FIX_CUTOFF_SEC) return false;
    return (
      normalizeRouteToken(v.sourceRouteId) === targetNorm ||
      normalizeRouteToken(v.capabilities?.working) === targetNorm
    );
  });

  const liveItems: LiveStopBusItem[] = matchingVehicles
    .map((v) => {
      const tu = v.sourceTripId ? rtSnapshot.tripUpdatesByTripId.get(v.sourceTripId) : undefined;
      const nextFromTu = getNextStopFromTripUpdate(tu, nowSec);
      const exactDir =
        v.sourceTripId && !v.sourceTripId.startsWith('new-')
          ? loadExactTripDirection(v.sourceTripId)
          : null;
      const dir =
        exactDir ||
        (routeDetail && routeDetail.directions.length > 0
          ? pickBestDirectionForVehicle(routeDetail.directions, v, tu, null)
          : null);
      const nearestStop =
        dir && dir.stops.length > 0 ? findNearestStopOnRoute(dir.stops, v.lat, v.lon) : null;
      let currentStopIdx = nearestStop ? nearestStop.index : -1;
      if (dir && dir.stops.length > 0 && nextFromTu && currentStopIdx >= 0) {
        const nextIdx = dir.stops.findIndex((s) => s.sourceStopId === nextFromTu.stopId);
        if (nextIdx > 0 && Math.abs(nextIdx - 1 - currentStopIdx) <= 4) {
          currentStopIdx = nextIdx - 1;
        } else if (nextIdx === 0) {
          currentStopIdx = 0;
        }
      }
      const matchedCurStop =
        dir && currentStopIdx >= 0 && dir.stops[currentStopIdx]
          ? dir.stops[currentStopIdx]
          : nearestStop?.stop || null;
      const matchedNextStop =
        dir && currentStopIdx >= 0 && currentStopIdx + 1 < dir.stops.length
          ? dir.stops[currentStopIdx + 1]
          : null;
      const cleanCap = sanitizeStopLabel(v.capabilities?.nextStop, v.lat, v.lon);
      const serviceClass = v.capabilities?.service || null;

      return {
        id: `veh:${v.vehicleId}`,
        vehicleId: v.vehicleId,
        tripId: v.sourceTripId || null,
        routeShortName:
          routeDetail?.route.routeShortName ||
          v.sourceRouteId ||
          v.capabilities?.working ||
          clean.toUpperCase(),
        canonicalRouteId: routeDetail?.route.id || v.canonicalRouteId || null,
        towards: dir?.headsign || routeDetail?.route.routeLongName || clean.toUpperCase(),
        inMin: nextFromTu?.etaMin ?? null,
        clockTime: nextFromTu?.clockTime ?? null,
        isLive: true,
        status: v.fixAgeSec > FRESH_FIX_CUTOFF_SEC ? ('STALE' as DataStatus) : ('LIVE' as DataStatus),
        fixAgeSec: v.fixAgeSec,
        lat: v.lat,
        lon: v.lon,
        currentStopName: matchedCurStop?.stopName || nextFromTu?.prevStopName || cleanCap || null,
        nextStopName: nextFromTu?.stopName || matchedNextStop?.stopName || cleanCap || null,
        ac: Boolean(v.capabilities?.ac),
        electric: Boolean(v.capabilities?.electric),
        lowFloor: Boolean(v.capabilities?.lowFloor),
        ladiesOnly: /ladies/i.test(String(serviceClass || '')),
        serviceClass,
        source: 'MTC Live GPS',
      };
    })
    .sort((a, b) => (a.fixAgeSec ?? 999) - (b.fixAgeSec ?? 999));

  if (!routeDetail && liveItems.length === 0) return null;

  return {
    mode: 'route',
    stop: null,
    routeQuery: routeDetail?.route.routeShortName || clean.toUpperCase(),
    routeLongName: routeDetail?.route.routeLongName || null,
    fetchedAtIso: new Date().toISOString(),
    feedStatus: liveItems.length > 0 ? 'LIVE' : rtSnapshot.feedStatus,
    feedAgeSec: rtSnapshot.feedAgeSec ?? null,
    liveCount: liveItems.length,
    scheduledCount: 0,
    buses: liveItems.slice(0, 30),
    directions: routeDetail?.directions,
  };
}

function findNearestStopOnRoute(
  stops: RouteStopItem[],
  lat: number,
  lon: number
): { index: number; stop: RouteStopItem; distM: number } | null {
  if (stops.length === 0) return null;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < stops.length; i++) {
    const d = haversineMeters(lat, lon, stops[i].stopLat, stops[i].stopLon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { index: bestIdx, stop: stops[bestIdx], distM: bestDist };
}

function pickBestDirectionForVehicle(
  directions: RouteDirectionSummary[],
  vehicle: LiveVehicle,
  tu: DecodedTripUpdate | undefined,
  userStop: CanonicalStop | null
): RouteDirectionSummary | null {
  if (directions.length === 0) return null;
  if (directions.length === 1) return directions[0];

  // 1. Score by how many TripUpdate stopIds appear in this direction's stops
  if (tu && tu.stopTimeUpdates.length > 0) {
    const tuStopIds = new Set(tu.stopTimeUpdates.map((s) => s.stopId));
    let bestDir = directions[0];
    let bestHits = -1;
    for (const d of directions) {
      let hits = 0;
      for (const s of d.stops) {
        if (tuStopIds.has(s.sourceStopId)) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestDir = d;
      }
    }
    if (bestHits > 0) return bestDir;
  }

  // 2. If userStop is known, prefer the direction containing userStop where the bus is at or before userStop
  if (userStop) {
    for (const d of directions) {
      const userIdx = d.stops.findIndex(
        (s) => s.stopId === userStop.id || s.sourceStopId === userStop.sourceStopId
      );
      if (userIdx >= 0) {
        const nearest = findNearestStopOnRoute(d.stops, vehicle.lat, vehicle.lon);
        if (nearest && nearest.index <= userIdx) return d;
      }
    }
    const withUserStop = directions.find((d) =>
      d.stops.some((s) => s.stopId === userStop.id || s.sourceStopId === userStop.sourceStopId)
    );
    if (withUserStop) return withUserStop;
  }

  // 3. Fallback: direction with nearest stop to vehicle
  let bestDir = directions[0];
  let bestDist = Infinity;
  for (const d of directions) {
    const nearest = findNearestStopOnRoute(d.stops, vehicle.lat, vehicle.lon);
    if (nearest && nearest.distM < bestDist) {
      bestDist = nearest.distM;
      bestDir = d;
    }
  }
  return bestDir;
}

function loadExactTripDirection(sourceTripId: string): RouteDirectionSummary | null {
  const db = getDb();
  const trip = db
    .prepare(
      `SELECT id, feed_id, direction_id, shape_id, trip_headsign
       FROM trips
       WHERE feed_id = 'mtc' AND source_trip_id = ?
       LIMIT 1`
    )
    .get(sourceTripId) as
    | { id: string; feed_id: string; direction_id: number; shape_id: string | null; trip_headsign: string | null }
    | undefined;
  if (!trip) return null;

  const stopRows = db
    .prepare(
      `SELECT st.stop_id, s.source_stop_id, s.stop_name, s.stop_lat, s.stop_lon,
              st.stop_sequence, st.arrival_time, st.departure_time, st.departure_seconds
       FROM stop_times st
       JOIN stops s ON st.stop_id = s.id
       WHERE st.trip_id = ?
       ORDER BY st.stop_sequence ASC`
    )
    .all(trip.id) as Array<Record<string, unknown>>;

  if (stopRows.length === 0) return null;

  const startSec = Number(stopRows[0].departure_seconds);
  const stops: RouteStopItem[] = stopRows.map((sr) => ({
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

  let shape: Array<[number, number]> = [];
  if (trip.shape_id) {
    const shpRows = db
      .prepare(
        `SELECT pt_lat, pt_lon FROM shape_points
         WHERE feed_id = ? AND shape_id = ?
         ORDER BY pt_sequence ASC`
      )
      .all(trip.feed_id, trip.shape_id) as Array<{ pt_lat: number; pt_lon: number }>;
    shape = shpRows.map((p) => [p.pt_lat, p.pt_lon]);
  }

  return {
    directionId: trip.direction_id,
    headsign: trip.trip_headsign || stops[stops.length - 1]?.stopName || '',
    tripsCount: 1,
    firstDeparture: formatSecondsToClock(startSec),
    lastDeparture: formatSecondsToClock(Number(stopRows[stopRows.length - 1].departure_seconds)),
    shapeId: trip.shape_id,
    stops,
    shape,
  };
}

/**
 * Track a single live MTC bus: returns its exact live GPS coordinates, route polyline,
 * and a Chalo-style ordered stop-by-stop timeline showing passed stops, where the bus is now,
 * and live arrival minutes at every upcoming stop.
 */
export async function getLiveBusTracker(params: {
  vehicleId: string;
  userStopId?: string;
  destStopId?: string;
  routeHint?: string;
  injectedRt?: RealtimeSnapshot;
}): Promise<LiveBusTrackerResponse | null> {
  const rtSnapshot = params.injectedRt || (await getRealtimeSnapshot(false));
  const vehicle = rtSnapshot.vehicles.find((v) => v.vehicleId === params.vehicleId);
  if (!vehicle) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const userStop = params.userStopId ? getStopDetail(params.userStopId) : null;
  const destStop = params.destStopId ? getStopDetail(params.destStopId) : null;
  const tu = vehicle.sourceTripId
    ? rtSnapshot.tripUpdatesByTripId.get(vehicle.sourceTripId)
    : undefined;

  const routeToken =
    vehicle.sourceRouteId || vehicle.capabilities?.working || params.routeHint || '';
  const routeDetail = routeToken ? getRouteDetail(routeToken) : null;

  // Resolve exact ordered stops + polyline for this bus's active trip/direction
  let direction: RouteDirectionSummary | null =
    vehicle.sourceTripId && !vehicle.sourceTripId.startsWith('new-')
      ? loadExactTripDirection(vehicle.sourceTripId)
      : null;

  if (!direction && routeDetail && routeDetail.directions.length > 0) {
    direction = pickBestDirectionForVehicle(routeDetail.directions, vehicle, tu, userStop);
  }

  let stops: RouteStopItem[] = direction?.stops || [];

  // Fallback for extra/unscheduled trips when GTFS direction stops are unavailable:
  // reconstruct ordered stops directly from TripUpdate.stopTimeUpdates + local stops table
  if (stops.length === 0 && tu && tu.stopTimeUpdates.length > 0) {
    const db = getDb();
    const stopLookup = db.prepare(
      `SELECT id, source_stop_id, stop_name, stop_lat, stop_lon
       FROM stops
       WHERE feed_id = 'mtc' AND source_stop_id = ?
       LIMIT 1`
    );
    const derivedStops: RouteStopItem[] = [];
    for (let i = 0; i < tu.stopTimeUpdates.length; i++) {
      const stu = tu.stopTimeUpdates[i];
      if (!stu.stopId) continue;
      const row = stopLookup.get(stu.stopId) as
        | { id: string; source_stop_id: string; stop_name: string; stop_lat: number; stop_lon: number }
        | undefined;
      if (!row) continue;
      derivedStops.push({
        stopId: row.id,
        sourceStopId: row.source_stop_id,
        stopName: row.stop_name,
        stopLat: row.stop_lat,
        stopLon: row.stop_lon,
        stopSequence: stu.stopSequence || i,
        arrivalTime: stu.arrivalTime ? formatUnixToIstHHMM(stu.arrivalTime) : '',
        departureTime: stu.departureTime ? formatUnixToIstHHMM(stu.departureTime) : '',
        minFromStart: i * 4,
      });
    }
    stops = derivedStops;
  }

  // Map TripUpdate live ETAs by sourceStopId
  const stuByStopId = new Map<string, { etaMin: number | null; clockTime: string | null; arrTime: number | null }>();
  if (tu) {
    for (const stu of tu.stopTimeUpdates) {
      if (!stu.stopId) continue;
      const t = stu.arrivalTime ?? stu.departureTime;
      stuByStopId.set(stu.stopId, {
        arrTime: t,
        etaMin: t !== null ? Math.max(0, Math.round((t - nowSec) / 60)) : null,
        clockTime: t !== null ? formatUnixToIstHHMM(t) : null,
      });
    }
  }

  // Locate where the bus currently is along the stop list
  let currentStopIdx = -1;
  if (stops.length > 0) {
    const nearest = findNearestStopOnRoute(stops, vehicle.lat, vehicle.lon);
    currentStopIdx = nearest ? nearest.index : 0;

    // Refine with TripUpdate's first upcoming stop if available
    if (tu && tu.stopTimeUpdates.length > 0) {
      const nextUpcoming = tu.stopTimeUpdates.find((s) => {
        const t = s.arrivalTime ?? s.departureTime;
        return t !== null && t >= nowSec - 30;
      });
      if (nextUpcoming) {
        const nextIdx = stops.findIndex((s) => s.sourceStopId === nextUpcoming.stopId);
        if (nextIdx > 0 && Math.abs(nextIdx - 1 - currentStopIdx) <= 4) {
          currentStopIdx = nextIdx - 1;
        } else if (nextIdx === 0) {
          currentStopIdx = 0;
        }
      }
    }
  }

  // Build ordered timeline (match opposite-side sister platforms for userStop / destStop too)
  // Smoothly propagate last known live anchor / TripUpdate prediction so EVERY upcoming stop has accurate etaMin + clockTime
  const userStopSourceIds = userStop ? getSisterPlatformSourceIds(userStop) : null;
  const destStopSourceIds = destStop ? getSisterPlatformSourceIds(destStop) : null;
  let userStopIdx = -1;
  let destStopIdx = -1;
  let lastAnchorUnix = nowSec;
  let lastAnchorMinFromStart = currentStopIdx >= 0 ? (stops[currentStopIdx]?.minFromStart ?? 0) : 0;
  let hasLiveAnchor = Boolean(tu && tu.stopTimeUpdates.length > 0);

  const stopsTimeline: LiveBusStopTimelineItem[] = stops.map((s, idx) => {
    const isUserStop = Boolean(
      userStop &&
        (s.stopId === userStop.id ||
          s.sourceStopId === userStop.sourceStopId ||
          userStopSourceIds?.has(s.sourceStopId))
    );
    const isDestinationStop = Boolean(
      destStop &&
        (s.stopId === destStop.id ||
          s.sourceStopId === destStop.sourceStopId ||
          destStopSourceIds?.has(s.sourceStopId))
    );
    if (isUserStop && userStopIdx < 0) userStopIdx = idx;
    if (isDestinationStop && destStopIdx < 0) destStopIdx = idx;

    const status: 'PASSED' | 'CURRENT' | 'UPCOMING' =
      idx < currentStopIdx ? 'PASSED' : idx === currentStopIdx ? 'CURRENT' : 'UPCOMING';

    const stuInfo = stuByStopId.get(s.sourceStopId);
    let etaMin: number | null = status === 'PASSED' ? null : stuInfo?.etaMin ?? null;
    let clockTime: string | null = status === 'PASSED' ? null : stuInfo?.clockTime ?? null;
    let timingSource: 'EXPECTED' | 'TIMETABLE' = stuInfo ? 'EXPECTED' : hasLiveAnchor ? 'EXPECTED' : 'TIMETABLE';

    if (status === 'CURRENT') {
      if (stuInfo?.arrTime) {
        lastAnchorUnix = Math.max(nowSec, stuInfo.arrTime);
        lastAnchorMinFromStart = s.minFromStart ?? lastAnchorMinFromStart;
        etaMin = Math.max(0, Math.round((lastAnchorUnix - nowSec) / 60));
        clockTime = formatUnixToIstHHMM(lastAnchorUnix);
      } else {
        lastAnchorUnix = nowSec;
        lastAnchorMinFromStart = s.minFromStart ?? lastAnchorMinFromStart;
        etaMin = 0;
        clockTime = formatUnixToIstHHMM(nowSec);
        timingSource = 'EXPECTED';
      }
    } else if (status === 'UPCOMING') {
      if (stuInfo?.arrTime) {
        lastAnchorUnix = stuInfo.arrTime;
        lastAnchorMinFromStart = s.minFromStart ?? lastAnchorMinFromStart;
        hasLiveAnchor = true;
        timingSource = 'EXPECTED';
      } else if (currentStopIdx >= 0) {
        const stopMin = s.minFromStart ?? lastAnchorMinFromStart + 2;
        const deltaMin = Math.max(1, stopMin - lastAnchorMinFromStart);
        if (deltaMin <= 180) {
          const estUnix = lastAnchorUnix + deltaMin * 60;
          lastAnchorUnix = estUnix;
          lastAnchorMinFromStart = stopMin;
          etaMin = Math.max(0, Math.round((estUnix - nowSec) / 60));
          clockTime = formatUnixToIstHHMM(estUnix);
        }
      }
    }

    return {
      stopId: s.stopId,
      sourceStopId: s.sourceStopId,
      stopName: resolveStopNameBySourceId(s.sourceStopId) || s.stopName,
      stopLat: s.stopLat,
      stopLon: s.stopLon,
      stopSequence: s.stopSequence,
      status,
      etaMin,
      clockTime,
      timingSource,
      isUserStop,
      isDestinationStop,
    };
  });

  const currentItem = currentStopIdx >= 0 ? stopsTimeline[currentStopIdx] : null;
  const nextItem =
    currentStopIdx >= 0 && currentStopIdx + 1 < stopsTimeline.length
      ? stopsTimeline[currentStopIdx + 1]
      : null;

  const stopsAwayFromUserStop =
    userStopIdx >= 0 && currentStopIdx >= 0 ? Math.max(0, userStopIdx - currentStopIdx) : null;
  const userTimelineItem = userStopIdx >= 0 ? stopsTimeline[userStopIdx] : null;

  const stopsAwayFromDestStop =
    destStopIdx >= 0 && currentStopIdx >= 0 ? Math.max(0, destStopIdx - currentStopIdx) : null;
  const destTimelineItem = destStopIdx >= 0 ? stopsTimeline[destStopIdx] : null;

  // Check active verified traffic incidents touching this route
  const routeNorm = normalizeRouteToken(routeDetail?.route.routeShortName || routeToken);
  const activeAlerts = listStoredIncidents({ includeCleared: false, includeReplay: false, limit: 100 })
    .filter(
      (inc) =>
        inc.normalizedRoutes.some((r) => normalizeRouteToken(r) === routeNorm) ||
        inc.routeIds.some((r) => normalizeRouteToken(r) === routeNorm)
    )
    .slice(0, 2)
    .map((inc) => ({
      id: inc.id,
      headline: inc.text || inc.type,
      place: inc.place,
      severity: inc.severity !== null ? String(inc.severity) : 'info',
    }));

  const serviceClass = vehicle.capabilities?.service || null;

  return {
    fetchedAtIso: new Date().toISOString(),
    feedStatus: rtSnapshot.feedStatus,
    vehicle: {
      vehicleId: vehicle.vehicleId,
      tripId: vehicle.sourceTripId || null,
      routeShortName: routeDetail?.route.routeShortName || routeToken || 'MTC',
      canonicalRouteId: routeDetail?.route.id || vehicle.canonicalRouteId || null,
      workingRoute: vehicle.capabilities?.working || null,
      towards:
        direction?.headsign ||
        routeDetail?.route.routeLongName ||
        routeToken ||
        'Chennai MTC',
      lat: vehicle.lat,
      lon: vehicle.lon,
      bearing: vehicle.bearing,
      fixAgeSec: vehicle.fixAgeSec,
      status: vehicle.fixAgeSec > FRESH_FIX_CUTOFF_SEC ? 'STALE' : 'LIVE',
      ac: Boolean(vehicle.capabilities?.ac),
      electric: Boolean(vehicle.capabilities?.electric),
      lowFloor: Boolean(vehicle.capabilities?.lowFloor),
      ladiesOnly: /ladies/i.test(String(serviceClass || '')),
      serviceClass,
      currentStopName:
        currentItem?.stopName || sanitizeStopLabel(vehicle.capabilities?.nextStop, vehicle.lat, vehicle.lon) || null,
      nextStopName:
        nextItem?.stopName || sanitizeStopLabel(vehicle.capabilities?.nextStop, vehicle.lat, vehicle.lon) || null,
      stopsAwayFromUserStop,
      etaMinToUserStop: userTimelineItem?.etaMin ?? null,
      etaClockToUserStop: userTimelineItem?.clockTime ?? null,
      stopsAwayFromDestStop,
      etaMinToDestStop: destTimelineItem?.etaMin ?? null,
      etaClockToDestStop: destTimelineItem?.clockTime ?? null,
    },
    userStop,
    destStop,
    routeDirection: direction,
    stopsTimeline,
    activeAlerts,
  };
}
