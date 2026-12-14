import './env.ts';
import type {
  AlternativeVerificationResponse,
  CompanionBindingMode,
  CompanionBoardingCandidate,
  CompanionEventRecord,
  CompanionPositionMethod,
  CompanionSnapshot,
  CompanionStepState,
  CompanionStopTimelineItem,
  CompanionWarning,
  DataStatus,
  JourneyAlarmInfo,
  JourneyAlarmPauseReason,
  JourneyAlarmStatus,
  JourneyLeg,
  JourneyOption,
  JourneySpeedHint,
  JourneyStatusResponse,
  LiveVehicle,
  LocationCandidate,
  MonitoredJourneyRecord,
  RouteStopItem,
  TrackingConfidenceLevel,
  VerifiedAlternativeOption,
} from '../shared/types.ts';
import { listActiveBusDeviations } from './busDeviations.ts';
import { getDb } from './db.ts';
import {
  getAlarmLostMin,
  getAlarmStopsBefore,
  getAlarmWarnStaleSec,
  getFixFreshSec,
  getPollStatusSec,
  getReclaimApiBase,
  getSlowRatio,
  isDeviationHintEnabled,
} from './env.ts';
import { formatSecondsToClock, getChennaiNowSeconds } from './gtfs.ts';
import { attachProcessedSummary, fetchUpstream } from './inspector.ts';
import {
  createMonitoredJourney,
  getMonitoredJourneyByToken,
  getMonitoredJourneySnapshotById,
  minDistanceGeometryToPolylineMeters,
  notifyActiveJourneyStreams,
  parseIstDateTimeToUnix,
  reassessJourneyById,
  updateMonitoredJourneyControl,
} from './monitoring.ts';
import {
  type DecodedTripUpdate,
  getRealtimeSnapshot,
  getRouteReliabilityFromObservations,
  type RealtimeSnapshot,
} from './realtime.ts';
import {
  acceptMonitoredAlternative,
  generateAndVerifyAlternatives,
  type GenerateAlternativesOptions,
} from './rerouting.ts';
import { listRoadSpeedAnomalies } from './trafficSpeeds.ts';
import { getJourneyOptionById, getRouteDetail, haversineMeters } from './transitService.ts';

const RECLAIM_API_BASE = getReclaimApiBase();

/**
 * Configurable thresholds calibrated from Phase 0 live Chennai feed evidence
 * (MTC vehicle_positions.pb p75 fix age = 139s, ~3-min refresh cadence, 15-min provider cut-off).
 * Backed by .env configuration getters in env.ts.
 */
export const COMPANION_CONFIG = {
  fixFreshSec: Number(process.env.ZTRANSIT_COMPANION_FIX_FRESH_SEC || getFixFreshSec()),
  alarmWarnStaleSec: Number(process.env.ZTRANSIT_COMPANION_ALARM_WARN_STALE_SEC || getAlarmWarnStaleSec()),
  fixMediumMaxSec: Number(process.env.ZTRANSIT_COMPANION_FIX_MEDIUM_MAX_SEC || getAlarmLostMin() * 60),
  atStopRadiusM: Number(process.env.ZTRANSIT_COMPANION_AT_STOP_RADIUS_M || 150),
  getReadyStops: Number(process.env.ZTRANSIT_COMPANION_GET_READY_STOPS || getAlarmStopsBefore()),
  getReadyMin: Number(process.env.ZTRANSIT_COMPANION_GET_READY_MIN || 4),
  minTransferBufferMin: Number(process.env.ZTRANSIT_COMPANION_TRANSFER_BUFFER_MIN || 4),
  gpsPoorAccuracyM: Number(process.env.ZTRANSIT_COMPANION_GPS_POOR_ACCURACY_M || 150),
  departuresCacheTtlMs: Number(process.env.ZTRANSIT_COMPANION_DEP_CACHE_MS || 20000),
  reliabilityMinSamples: Number(process.env.ZTRANSIT_COMPANION_RELIABILITY_MIN_N || 5),
};

interface ReclaimDepartureLiveBus {
  at?: string;
  route?: string;
  towards?: string;
  route_id?: string;
  stop_id?: string;
  delay_min?: number | null;
  bus?: string;
  trip?: string;
  in_min?: number | null;
  ac?: boolean;
  electric?: boolean;
  low_floor?: boolean;
  service?: string;
  working?: string;
  arrive_at?: string;
}

interface ReclaimDeparturesRaw {
  live?: {
    feed_age_s?: number;
    buses?: ReclaimDepartureLiveBus[];
  };
  timetable?: {
    departures?: Array<{
      at?: string;
      route?: string;
      towards?: string;
      ride_to_last_stop_min?: number;
    }>;
  };
}

interface DeparturesCacheEntry {
  fetchedAtMs: number;
  status: DataStatus;
  source: string;
  liveBuses: ReclaimDepartureLiveBus[];
  feedAgeSec: number | null;
}

const departuresCache = new Map<string, DeparturesCacheEntry>();

export function clearCompanionCachesForTest(): void {
  departuresCache.clear();
}

function normalizeRouteToken(r: string | null | undefined): string {
  return String(r || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function looksLikeRawStopCode(val: string | null | undefined): boolean {
  const s = String(val || '').trim();
  if (!s) return true;
  return /^(mtc:|cmrl:)?(S\d+|STOP[_-]?\d+|\d{3,})$/i.test(s);
}

function lookupStopMetaByCode(
  stopIdOrCode: string | null | undefined
): { id: string; sourceStopId: string; stopName: string; lat: number; lon: number } | null {
  const raw = String(stopIdOrCode || '').trim();
  if (!raw) return null;
  const clean = raw.replace(/^(mtc:|cmrl:)/i, '');
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, source_stop_id, stop_name, stop_lat, stop_lon
       FROM stops
       WHERE source_stop_id = ? OR stop_code = ? OR id = ? OR source_stop_id = ?
       LIMIT 1`
    )
    .get(raw, raw, raw, clean) as
    | { id: string; source_stop_id: string; stop_name: string; stop_lat: number; stop_lon: number }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    sourceStopId: row.source_stop_id,
    stopName: row.stop_name,
    lat: row.stop_lat,
    lon: row.stop_lon,
  };
}

function resolveCleanStopName(
  stopIdOrCode: string | null | undefined,
  knownMap?: Map<string, string>
): string | null {
  const raw = String(stopIdOrCode || '').trim();
  if (!raw) return null;
  if (knownMap) {
    const mapped = knownMap.get(raw) || knownMap.get(raw.replace(/^(mtc:|cmrl:)/i, ''));
    if (mapped && !looksLikeRawStopCode(mapped)) return mapped;
  }
  const meta = lookupStopMetaByCode(raw);
  if (meta?.stopName && !looksLikeRawStopCode(meta.stopName)) {
    return meta.stopName;
  }
  return looksLikeRawStopCode(raw) ? null : raw;
}

function findNearestDbStopName(lat: number, lon: number, stops?: RouteStopItem[]): string | null {
  if (stops && stops.length > 0) {
    const nearest = findNearestLegStop(lat, lon, stops);
    if (nearest && nearest.distM <= 1800 && !looksLikeRawStopCode(nearest.stop.stopName)) {
      return nearest.stop.stopName;
    }
  }
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT stop_name, stop_lat, stop_lon
       FROM stops
       WHERE feed_id = 'mtc'
         AND ABS(stop_lat - ?) < 0.008
         AND ABS(stop_lon - ?) < 0.008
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

function getSisterSourceStopIds(
  sourceStopId: string | null | undefined,
  stopName?: string | null
): Set<string> {
  const ids = new Set<string>();
  const cleanId = String(sourceStopId || '').replace(/^mtc:/i, '').trim();
  if (cleanId) ids.add(cleanId);
  const meta = cleanId ? lookupStopMetaByCode(cleanId) : null;
  const targetName = (meta?.stopName || stopName || '').trim();
  if (!targetName) return ids;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT source_stop_id, stop_lat, stop_lon
       FROM stops
       WHERE feed_id = 'mtc' AND LOWER(stop_name) = LOWER(?)
       LIMIT 10`
    )
    .all(targetName) as Array<{ source_stop_id: string; stop_lat: number; stop_lon: number }>;
  for (const r of rows) {
    if (!meta || haversineMeters(meta.lat, meta.lon, r.stop_lat, r.stop_lon) <= 220) {
      ids.add(r.source_stop_id);
    }
  }
  return ids;
}

function formatUnixToIstHHMM(unixSec: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(unixSec * 1000));
}

function findFirstBusLegIndex(legs: JourneyLeg[]): number {
  const idx = legs.findIndex((l) => l.mode === 'BUS');
  return idx >= 0 ? idx : 0;
}

function findNextBusLegIndex(legs: JourneyLeg[], afterIdx: number): number {
  for (let i = afterIdx + 1; i < legs.length; i++) {
    if (legs[i].mode === 'BUS') return i;
  }
  return -1;
}

export function logJourneyEvent(
  journeyId: string,
  event: string,
  details?: Record<string, unknown> | null,
  atIso = new Date().toISOString()
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO journey_events (journey_id, event, at, details_json) VALUES (?, ?, ?, ?)`
  ).run(journeyId, event, atIso, details ? JSON.stringify(details) : null);
}

export function listJourneyEvents(journeyId: string, limit = 25): CompanionEventRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, journey_id, event, at, details_json
       FROM journey_events
       WHERE journey_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(journeyId, limit) as Array<{
    id: number;
    journey_id: string;
    event: string;
    at: string;
    details_json: string | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    journeyId: r.journey_id,
    event: r.event,
    at: r.at,
    details: r.details_json ? (JSON.parse(r.details_json) as Record<string, unknown>) : null,
  }));
}

interface CompanionStateRow {
  journey_id: string;
  active_leg_index: number;
  step_state: CompanionStepState;
  manual_stop_id: string | null;
  manual_stop_name: string | null;
  last_passenger_lat: number | null;
  last_passenger_lon: number | null;
  last_passenger_accuracy_m: number | null;
  last_passenger_loc_at: string | null;
  standby_alternative_json: string | null;
  standby_checked_at: string | null;
  get_ready_triggered_leg: number | null;
  alarm_enabled: number;
  alarm_target_stop_id: string | null;
  alarm_target_stop_name: string | null;
  alarm_stops_before: number | null;
  updated_at: string;
}

interface LegBindingRow {
  journey_id: string;
  leg_index: number;
  vehicle_id: string | null;
  trip_id: string | null;
  bound_at: string;
  confidence: TrackingConfidenceLevel;
  binding_mode: CompanionBindingMode;
  last_known_trip_id: string | null;
  updated_at: string;
}

function ensureCompanionStateRow(journey: MonitoredJourneyRecord, nowIso: string): CompanionStateRow {
  const db = getDb();
  const existing = db
    .prepare(`SELECT * FROM journey_companion_state WHERE journey_id = ?`)
    .get(journey.id) as CompanionStateRow | undefined;
  if (existing) return existing;

  const firstBusIdx = findFirstBusLegIndex(journey.itinerary.legs);
  const firstBusLeg = journey.itinerary.legs[firstBusIdx];
  const initialStep: CompanionStepState =
    journey.state === 'COMPLETED' ? 'ARRIVED' : 'PRE_BOARDING';

  db.prepare(
    `INSERT OR IGNORE INTO journey_companion_state (
      journey_id, active_leg_index, step_state, alarm_enabled, alarm_target_stop_id, alarm_target_stop_name, alarm_stops_before, updated_at
    ) VALUES (?, ?, ?, 1, ?, ?, ?, ?)`
  ).run(
    journey.id,
    firstBusIdx,
    initialStep,
    firstBusLeg?.alightStopId || journey.destination.sourceStopId || null,
    firstBusLeg?.alightStopName || journey.destination.name || null,
    COMPANION_CONFIG.getReadyStops,
    nowIso
  );

  return db
    .prepare(`SELECT * FROM journey_companion_state WHERE journey_id = ?`)
    .get(journey.id) as CompanionStateRow;
}

function getLegBinding(journeyId: string, legIndex: number): LegBindingRow | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM journey_legs_binding WHERE journey_id = ? AND leg_index = ?`)
    .get(journeyId, legIndex) as LegBindingRow | undefined;
  return row || null;
}

async function fetchSharedStopDepartures(params: {
  stopQuery: string;
  routeShortName: string;
  toStopName?: string | null;
  nowMs?: number;
}): Promise<DeparturesCacheEntry> {
  const nowMs = params.nowMs ?? Date.now();
  const key = `${params.stopQuery}|${params.routeShortName}|${params.toStopName || ''}`.toLowerCase();
  const cached = departuresCache.get(key);
  if (cached && nowMs - cached.fetchedAtMs < COMPANION_CONFIG.departuresCacheTtlMs) {
    return cached;
  }

  const qs = new URLSearchParams({
    system: 'mtc',
    stop: params.stopQuery,
    route: params.routeShortName,
    window_min: '60',
  });
  if (params.toStopName) {
    qs.set('to', params.toStopName);
  }

  const url = `${RECLAIM_API_BASE}/transit/v1/departures?${qs.toString()}`;
  const res = await fetchUpstream<ReclaimDeparturesRaw>(url, {
    feature: 'companion_boarding_departures',
    sourceId: 'reclaim_transit_api',
    timeoutMs: 8000,
    retries: 0,
  });

  if (!res.ok || !res.data) {
    // Serve slightly stale cache if available rather than throwing
    if (cached && nowMs - cached.fetchedAtMs < COMPANION_CONFIG.departuresCacheTtlMs * 4) {
      return { ...cached, status: 'STALE' };
    }
    return {
      fetchedAtMs: nowMs,
      status: 'UNAVAILABLE',
      source: 'Reclaim Transit Departures API',
      liveBuses: [],
      feedAgeSec: null,
    };
  }

  const liveBuses = Array.isArray(res.data.live?.buses) ? res.data.live!.buses! : [];
  const feedAgeSec = typeof res.data.live?.feed_age_s === 'number' ? res.data.live.feed_age_s : null;
  attachProcessedSummary(res.inspectorId, {
    stop: params.stopQuery,
    route: params.routeShortName,
    liveCandidates: liveBuses.length,
  });

  const entry: DeparturesCacheEntry = {
    fetchedAtMs: nowMs,
    status: liveBuses.length > 0 ? 'LIVE' : 'SCHEDULED',
    source: 'Reclaim Transit Departures + MTC GTFS-RT',
    liveBuses,
    feedAgeSec,
  };
  departuresCache.set(key, entry);
  return entry;
}

function describeCandidatePosition(params: {
  leg: JourneyLeg;
  liveVeh: LiveVehicle | null;
  tu: DecodedTripUpdate | null;
  boardSisterIds: Set<string>;
  nowSec: number;
  knownMap: Map<string, string>;
}): { currentStopName: string | null; nextStopName: string | null; stopsAway: number | null } {
  const { leg, liveVeh, tu, boardSisterIds, nowSec, knownMap } = params;
  const legStops = leg.intermediateStops || [];
  let nextStopName: string | null = null;
  let currentStopName: string | null = null;
  let stopsAway: number | null = null;

  if (tu && tu.stopTimeUpdates.length > 0) {
    const stus = [...tu.stopTimeUpdates].sort(
      (a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0)
    );
    const futureIdx = stus.findIndex((s) => {
      const t = s.arrivalTime ?? s.departureTime;
      return t === null || t >= nowSec - 30;
    });
    const nextIdx = futureIdx >= 0 ? futureIdx : 0;
    const nextStu = stus[nextIdx];
    const prevStu = nextIdx > 0 ? stus[nextIdx - 1] : null;
    if (nextStu?.stopId) {
      nextStopName = resolveCleanStopName(nextStu.stopId, knownMap);
    }
    if (prevStu?.stopId) {
      currentStopName = resolveCleanStopName(prevStu.stopId, knownMap);
    }
    const boardIdx = stus.findIndex((s) => s.stopId && boardSisterIds.has(s.stopId));
    if (boardIdx >= 0 && boardIdx >= nextIdx) {
      stopsAway = boardIdx - nextIdx + (nextIdx > 0 ? 1 : 0);
    }
  }

  if (liveVeh) {
    if (!currentStopName) {
      currentStopName =
        findNearestDbStopName(liveVeh.lat, liveVeh.lon, legStops) ||
        resolveCleanStopName(liveVeh.capabilities?.nextStop, knownMap);
    }
    if (!nextStopName) {
      nextStopName = resolveCleanStopName(liveVeh.capabilities?.nextStop, knownMap);
    }
  }

  return {
    currentStopName: currentStopName || nextStopName || null,
    nextStopName: nextStopName || currentStopName || null,
    stopsAway,
  };
}

function buildBoardingCandidates(params: {
  leg: JourneyLeg;
  rtSnapshot: RealtimeSnapshot;
  depEntry: DeparturesCacheEntry | null;
  nowSec: number;
}): CompanionBoardingCandidate[] {
  const { leg, rtSnapshot, depEntry, nowSec } = params;
  const targetRouteNorm = normalizeRouteToken(leg.routeShortName);
  const byVehicle = new Map<string, LiveVehicle>();
  for (const v of rtSnapshot.vehicles) {
    byVehicle.set(v.vehicleId, v);
  }

  const knownMap = new Map<string, string>();
  for (const s of leg.intermediateStops || []) {
    if (!looksLikeRawStopCode(s.stopName)) {
      knownMap.set(s.sourceStopId, s.stopName);
    }
  }
  if (leg.boardStopId && leg.boardStopName && !looksLikeRawStopCode(leg.boardStopName)) {
    knownMap.set(leg.boardStopId, leg.boardStopName);
  }
  if (leg.alightStopId && leg.alightStopName && !looksLikeRawStopCode(leg.alightStopName)) {
    knownMap.set(leg.alightStopId, leg.alightStopName);
  }
  const boardSisterIds = getSisterSourceStopIds(leg.boardStopId, leg.boardStopName);
  const alightSisterIds = getSisterSourceStopIds(leg.alightStopId, leg.alightStopName);

  const candidates: CompanionBoardingCandidate[] = [];
  const seenVehicles = new Set<string>();

  // 1. Primary candidates from Reclaim /departures live list enriched with GTFS-RT vehicle & trip info
  if (depEntry && depEntry.liveBuses.length > 0) {
    for (const lb of depEntry.liveBuses) {
      const vid = lb.bus || null;
      const liveVeh = vid ? byVehicle.get(vid) || null : null;
      const fixAgeSec = liveVeh?.fixAgeSec ?? depEntry.feedAgeSec ?? null;
      const isTooOld = fixAgeSec !== null && fixAgeSec > COMPANION_CONFIG.fixMediumMaxSec;
      const tripId = liveVeh?.sourceTripId ?? null;
      const tripKind: 'scheduled' | 'new' | 'none' =
        lb.trip === 'new' || (tripId ? tripId.startsWith('new-') : false)
          ? 'new'
          : lb.trip === 'timetabled' || tripId
            ? 'scheduled'
            : 'none';

      const tu = tripId ? rtSnapshot.tripUpdatesByTripId.get(tripId) || null : null;
      const alightStu =
        tu && alightSisterIds.size > 0
          ? tu.stopTimeUpdates.find((s) => s.stopId && alightSisterIds.has(s.stopId)) || null
          : null;
      const predictedAlightClock =
        alightStu?.arrivalTime
          ? formatUnixToIstHHMM(alightStu.arrivalTime)
          : lb.arrive_at || null;

      // Never show delay for unmatched / new trips
      const delaySec =
        tripKind === 'scheduled' && typeof lb.delay_min === 'number'
          ? Math.round(lb.delay_min * 60)
          : null;

      const serviceClass = liveVeh?.capabilities?.service || lb.service || null;
      const ladiesOnly = /ladies/i.test(String(serviceClass || ''));

      const matchConfidence: TrackingConfidenceLevel = isTooOld
        ? 'NONE'
        : tripKind === 'new' || !tripId
          ? 'LOW'
          : fixAgeSec !== null && fixAgeSec <= COMPANION_CONFIG.fixFreshSec
            ? 'HIGH'
            : 'MEDIUM';

      const posInfo = describeCandidatePosition({
        leg,
        liveVeh,
        tu,
        boardSisterIds,
        nowSec,
        knownMap,
      });

      if (vid) seenVehicles.add(vid);
      candidates.push({
        vehicleId: vid,
        tripId,
        routeShortName: lb.route || leg.routeShortName || '',
        workingRoute: liveVeh?.capabilities?.working || lb.working || null,
        headsign: lb.towards || leg.headsign || null,
        serviceClass,
        ac: Boolean(liveVeh?.capabilities?.ac ?? lb.ac),
        electric: Boolean(liveVeh?.capabilities?.electric ?? lb.electric),
        lowFloor: Boolean(liveVeh?.capabilities?.lowFloor ?? lb.low_floor),
        ladiesOnly,
        predictedBoardClock: lb.at || null,
        predictedBoardTs:
          typeof lb.in_min === 'number' ? nowSec + Math.round(lb.in_min * 60) : null,
        inMin: typeof lb.in_min === 'number' ? Math.max(0, Math.round(lb.in_min)) : null,
        predictedAlightClock,
        delaySec,
        fixAgeSec,
        status: isTooOld ? 'STALE' : 'PREDICTED',
        tripKind,
        matchConfidence,
        source: 'Reclaim MTC Live Departures',
        lat: liveVeh?.lat ?? null,
        lon: liveVeh?.lon ?? null,
        currentStopName: posInfo.currentStopName,
        nextStopName: posInfo.nextStopName,
        stopsAway: posInfo.stopsAway,
      });
    }
  }

  // 2. Supplement from GTFS-RT TripUpdates directly for buses serving this boarding stop (or opposite-side sister platform)
  if (boardSisterIds.size > 0 && rtSnapshot.feedStatus !== 'UNAVAILABLE') {
    for (const [tripId, tu] of rtSnapshot.tripUpdatesByTripId.entries()) {
      const liveVeh = tu.vehicleId ? byVehicle.get(tu.vehicleId) || null : null;
      const routeMatches =
        normalizeRouteToken(tu.routeId) === targetRouteNorm ||
        (liveVeh &&
          (normalizeRouteToken(liveVeh.sourceRouteId) === targetRouteNorm ||
            normalizeRouteToken(liveVeh.capabilities?.working) === targetRouteNorm));
      if (!routeMatches) continue;
      if (tu.vehicleId && seenVehicles.has(tu.vehicleId)) continue;

      const boardStu = tu.stopTimeUpdates.find((s) => s.stopId && boardSisterIds.has(s.stopId));
      if (!boardStu) continue;
      const arrTime = boardStu.arrivalTime ?? boardStu.departureTime;
      if (!arrTime || arrTime < nowSec - 120 || arrTime > nowSec + 5400) continue;

      const fixAgeSec = liveVeh?.fixAgeSec ?? (tu.timestamp ? Math.max(0, nowSec - tu.timestamp) : null);
      if (fixAgeSec !== null && fixAgeSec > COMPANION_CONFIG.fixMediumMaxSec) continue;

      const isNew = tripId.startsWith('new-');
      const alightStu =
        alightSisterIds.size > 0
          ? tu.stopTimeUpdates.find((s) => s.stopId && alightSisterIds.has(s.stopId)) || null
          : null;
      const serviceClass = liveVeh?.capabilities?.service || null;
      const posInfo = describeCandidatePosition({
        leg,
        liveVeh,
        tu,
        boardSisterIds,
        nowSec,
        knownMap,
      });

      if (tu.vehicleId) seenVehicles.add(tu.vehicleId);
      candidates.push({
        vehicleId: tu.vehicleId,
        tripId,
        routeShortName: leg.routeShortName || tu.routeId || '',
        workingRoute: liveVeh?.capabilities?.working || null,
        headsign: leg.headsign || null,
        serviceClass,
        ac: Boolean(liveVeh?.capabilities?.ac),
        electric: Boolean(liveVeh?.capabilities?.electric),
        lowFloor: Boolean(liveVeh?.capabilities?.lowFloor),
        ladiesOnly: /ladies/i.test(String(serviceClass || '')),
        predictedBoardClock: formatUnixToIstHHMM(arrTime),
        predictedBoardTs: arrTime,
        inMin: Math.max(0, Math.round((arrTime - nowSec) / 60)),
        predictedAlightClock: alightStu?.arrivalTime
          ? formatUnixToIstHHMM(alightStu.arrivalTime)
          : null,
        delaySec: isNew ? null : (boardStu.arrivalDelay ?? boardStu.departureDelay ?? null),
        fixAgeSec,
        status: fixAgeSec !== null && fixAgeSec > COMPANION_CONFIG.fixFreshSec ? 'STALE' : 'PREDICTED',
        tripKind: isNew ? 'new' : 'scheduled',
        matchConfidence: isNew
          ? 'LOW'
          : fixAgeSec !== null && fixAgeSec <= COMPANION_CONFIG.fixFreshSec
            ? 'HIGH'
            : 'MEDIUM',
        source: 'MTC GTFS-RT TripUpdates',
        lat: liveVeh?.lat ?? null,
        lon: liveVeh?.lon ?? null,
        currentStopName: posInfo.currentStopName,
        nextStopName: posInfo.nextStopName,
        stopsAway: posInfo.stopsAway,
      });
    }
  }

  // Rank by soonest predicted arrival at boarding stop (then alighting arrival)
  return candidates
    .sort((a, b) => {
      const aMin = a.inMin ?? 9999;
      const bMin = b.inMin ?? 9999;
      return aMin - bMin;
    })
    .slice(0, 6);
}

function findNearestLegStop(
  lat: number,
  lon: number,
  stops: RouteStopItem[]
): { stop: RouteStopItem; index: number; distM: number } | null {
  if (!stops.length) return null;
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < stops.length; i++) {
    const d = haversineMeters(lat, lon, stops[i].stopLat, stops[i].stopLon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return null;
  return { stop: stops[bestIdx], index: bestIdx, distM: Math.round(bestDist) };
}

export interface CompanionBuildOptions {
  nowSec?: number;
  rtSnapshotOverride?: RealtimeSnapshot;
  departuresOverride?: DeparturesCacheEntry | null;
  skipExternalDepartures?: boolean;
}

export async function buildCompanionSnapshotById(
  journeyId: string,
  opts: CompanionBuildOptions = {}
): Promise<CompanionSnapshot | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();

  // Reassess lifecycle & incident impacts first (reuses incident engine, never duplicates)
  reassessJourneyById(journeyId, nowSec);
  const monSnap = getMonitoredJourneySnapshotById(journeyId, nowSec);
  if (!monSnap) return null;

  const { journey } = monSnap;
  const db = getDb();
  const stateRow = ensureCompanionStateRow(journey, nowIso);
  const legs = journey.itinerary.legs;
  const busLegIndices = legs
    .map((l, i) => (l.mode === 'BUS' ? i : -1))
    .filter((i) => i >= 0);

  const activeLegIndex = Math.min(
    Math.max(0, stateRow.active_leg_index),
    Math.max(0, legs.length - 1)
  );
  const activeLeg = legs[activeLegIndex] || null;
  const busLegPos = busLegIndices.indexOf(activeLegIndex);

  const isTerminalJourney =
    journey.state === 'COMPLETED' ||
    journey.state === 'CANCELLED' ||
    journey.state === 'EXPIRED';

  // If terminal, ensure passenger coordinates are scrubbed and no live tracking runs
  if (isTerminalJourney) {
    if (stateRow.last_passenger_lat !== null || stateRow.last_passenger_lon !== null) {
      db.prepare(
        `UPDATE journey_companion_state
         SET last_passenger_lat = NULL, last_passenger_lon = NULL, last_passenger_accuracy_m = NULL, last_passenger_loc_at = NULL, updated_at = ?
         WHERE journey_id = ?`
      ).run(nowIso, journey.id);
    }
  }

  const rtSnapshot: RealtimeSnapshot = isTerminalJourney
    ? {
        fetchedAtMs: nowSec * 1000,
        fetchedAtIso: nowIso,
        feedTimestamp: null,
        feedAgeSec: null,
        feedStatus: 'SCHEDULED',
        statusMessage: 'Journey ended — live tracking stopped.',
        statusJson: null,
        vehicles: [],
        vehiclesByTripId: new Map(),
        tripUpdatesByTripId: new Map(),
        vehiclesInfoCount: 0,
      }
    : opts.rtSnapshotOverride ?? (await getRealtimeSnapshot(false));

  const bindingRow = isTerminalJourney ? null : getLegBinding(journey.id, activeLegIndex);
  const warnings: CompanionWarning[] = [];

  // Fetch boarding candidates when pre-boarding, waiting, or missed bus
  let depEntry: DeparturesCacheEntry | null = null;
  let boardingCandidates: CompanionBoardingCandidate[] = [];
  if (
    !isTerminalJourney &&
    activeLeg &&
    activeLeg.mode === 'BUS' &&
    activeLeg.routeShortName &&
    (stateRow.step_state === 'PRE_BOARDING' ||
      stateRow.step_state === 'WAITING_AT_STOP' ||
      stateRow.step_state === 'MISSED_BUS' ||
      (stateRow.step_state === 'DISRUPTED' && !bindingRow))
  ) {
    if (opts.departuresOverride !== undefined) {
      depEntry = opts.departuresOverride;
    } else if (!opts.skipExternalDepartures && activeLeg.boardStopName) {
      depEntry = await fetchSharedStopDepartures({
        stopQuery: activeLeg.boardStopName,
        routeShortName: activeLeg.routeShortName,
        toStopName: activeLeg.alightStopName || null,
        nowMs: nowSec * 1000,
      });
    }
    boardingCandidates = buildBoardingCandidates({
      leg: activeLeg,
      rtSnapshot,
      depEntry,
      nowSec,
    });
  }

  // Evaluate vehicle binding, trip reassignment, wrong-bus detection, and tracking confidence
  let boundVehicle: LiveVehicle | null = null;
  let boundTripUpdate: DecodedTripUpdate | null = null;
  let bindingMode: CompanionBindingMode = bindingRow?.binding_mode || 'UNBOUND';
  let bindingVehicleId: string | null = bindingRow?.vehicle_id || null;
  let bindingTripId: string | null = bindingRow?.trip_id || null;
  let tripReassigned = false;
  let wrongBusDetected = false;
  let wrongBusActualRoute: string | null = null;
  let trackingLevel: TrackingConfidenceLevel = 'NONE';
  let stepState: CompanionStepState = isTerminalJourney
    ? journey.state === 'COMPLETED'
      ? 'ARRIVED'
      : stateRow.step_state
    : stateRow.step_state;

  const vehicleById = new Map<string, LiveVehicle>();
  for (const v of rtSnapshot.vehicles) {
    vehicleById.set(v.vehicleId, v);
  }

  if (!isTerminalJourney && activeLeg && activeLeg.mode === 'BUS') {
    if (bindingMode === 'VEHICLE' && bindingVehicleId) {
      boundVehicle = vehicleById.get(bindingVehicleId) || null;
      if (boundVehicle) {
        const liveTripId = boundVehicle.sourceTripId;
        const liveRouteNorm = normalizeRouteToken(boundVehicle.sourceRouteId);
        const legRouteNorm = normalizeRouteToken(activeLeg.routeShortName);

        // Wrong-bus check ONLY on clear route mismatch (never small GPS noise)
        if (liveRouteNorm && legRouteNorm && liveRouteNorm !== legRouteNorm) {
          wrongBusDetected = true;
          wrongBusActualRoute = boundVehicle.sourceRouteId;
          warnings.push({
            code: 'WRONG_BUS',
            severity: 'high',
            routeName: activeLeg.routeShortName,
            busRouteName: boundVehicle.sourceRouteId,
          });
        }

        // Trip reassignment check (Amendment 5: stay silently bound if same route + same direction)
        const expectedTripId = bindingRow?.last_known_trip_id || bindingRow?.trip_id;
        if (expectedTripId && liveTripId && liveTripId !== expectedTripId) {
          let keepSilentlyBound = false;
          const tripLookup = db.prepare(
            `SELECT route_id, direction_id FROM trips WHERE feed_id = 'mtc' AND source_trip_id = ? LIMIT 1`
          );
          const prevTripMeta = tripLookup.get(expectedTripId) as
            | { route_id: string; direction_id: number }
            | undefined;
          const nextTripMeta = tripLookup.get(liveTripId) as
            | { route_id: string; direction_id: number }
            | undefined;

          if (
            prevTripMeta &&
            nextTripMeta &&
            prevTripMeta.route_id === nextTripMeta.route_id &&
            prevTripMeta.direction_id === nextTripMeta.direction_id
          ) {
            keepSilentlyBound = true;
          } else if (
            liveTripId.startsWith('new-') &&
            (!liveRouteNorm || !legRouteNorm || liveRouteNorm === legRouteNorm) &&
            !wrongBusDetected
          ) {
            const candidateTu = rtSnapshot.tripUpdatesByTripId.get(liveTripId);
            if (
              candidateTu &&
              activeLeg.alightStopId &&
              candidateTu.stopTimeUpdates.some((s) => s.stopId === activeLeg.alightStopId)
            ) {
              keepSilentlyBound = true;
            }
          }

          if (keepSilentlyBound) {
            bindingTripId = liveTripId;
            boundTripUpdate = rtSnapshot.tripUpdatesByTripId.get(liveTripId) || null;
            db.prepare(
              `UPDATE journey_legs_binding
               SET trip_id = ?, last_known_trip_id = ?, updated_at = ?
               WHERE journey_id = ? AND leg_index = ?`
            ).run(liveTripId, liveTripId, nowIso, journey.id, activeLegIndex);
          } else {
            tripReassigned = true;
            warnings.push({
              code: 'TRIP_REASSIGNED',
              severity: 'medium',
              routeName: activeLeg.routeShortName,
            });
            // Demote binding to route-level when route/direction changed or trip unknown
            bindingMode = 'ROUTE_ONLY';
            bindingTripId = null;
            db.prepare(
              `UPDATE journey_legs_binding
               SET binding_mode = 'ROUTE_ONLY', trip_id = NULL, confidence = 'LOW', updated_at = ?
               WHERE journey_id = ? AND leg_index = ?`
            ).run(nowIso, journey.id, activeLegIndex);
            logJourneyEvent(
              journey.id,
              'TRIP_REASSIGNED',
              { vehicleId: bindingVehicleId, previousTripId: expectedTripId, newTripId: liveTripId },
              nowIso
            );
          }
        } else if (liveTripId) {
          bindingTripId = liveTripId;
          boundTripUpdate = rtSnapshot.tripUpdatesByTripId.get(liveTripId) || null;
        }
      }
    } else if (bindingMode === 'ROUTE_ONLY' || (stepState === 'WAITING_AT_STOP' && boardingCandidates.length > 0)) {
      // Route-level tracking: pick best live candidate on the leg's route
      const topCand = boardingCandidates.find((c) => c.vehicleId && c.matchConfidence !== 'NONE');
      if (topCand?.vehicleId) {
        boundVehicle = vehicleById.get(topCand.vehicleId) || null;
        if (topCand.tripId) {
          boundTripUpdate = rtSnapshot.tripUpdatesByTripId.get(topCand.tripId) || null;
        }
      } else if (bindingMode === 'ROUTE_ONLY' && activeLeg.routeShortName) {
        const legNorm = normalizeRouteToken(activeLeg.routeShortName);
        const routeVeh = rtSnapshot.vehicles.find(
          (v) =>
            normalizeRouteToken(v.sourceRouteId) === legNorm &&
            v.fixAgeSec <= COMPANION_CONFIG.fixMediumMaxSec &&
            Boolean(v.sourceTripId)
        );
        if (routeVeh) {
          boundVehicle = routeVeh;
          boundTripUpdate = routeVeh.sourceTripId
            ? rtSnapshot.tripUpdatesByTripId.get(routeVeh.sourceTripId) || null
            : null;
        }
      }
    }

    // Compute Tracking Confidence strictly per Section 5
    const hasPredictionsAhead = Boolean(
      boundTripUpdate && boundTripUpdate.stopTimeUpdates.length > 0
    );
    const isNewTrip = Boolean(
      boundVehicle?.sourceTripId?.startsWith('new-') ||
        boundTripUpdate?.tripId?.startsWith('new-')
    );
    const vehicleFixAge = boundVehicle?.fixAgeSec ?? null;

    if (rtSnapshot.feedStatus === 'UNAVAILABLE') {
      trackingLevel = 'NONE';
      warnings.push({ code: 'FEED_UNAVAILABLE', severity: 'medium' });
    } else if (!boundVehicle || vehicleFixAge === null || vehicleFixAge > COMPANION_CONFIG.fixMediumMaxSec) {
      // Hard cut-off > 15 min => NONE (never claim approaching; drop trip/predictions)
      trackingLevel = 'NONE';
      boundTripUpdate = null;
      if (bindingMode === 'VEHICLE') {
        warnings.push({
          code: 'TRACKING_LOST',
          severity: 'medium',
          fixAgeSec: vehicleFixAge,
        });
      }
    } else if (!boundVehicle.sourceTripId || boundVehicle.status === 'UNMATCHED') {
      trackingLevel = 'NONE';
      boundTripUpdate = null;
    } else if (bindingMode === 'VEHICLE' && !wrongBusDetected && !tripReassigned) {
      if (isNewTrip) {
        trackingLevel = 'LOW';
      } else if (hasPredictionsAhead && vehicleFixAge <= COMPANION_CONFIG.fixFreshSec) {
        trackingLevel = 'HIGH';
      } else if (hasPredictionsAhead && vehicleFixAge <= COMPANION_CONFIG.fixMediumMaxSec) {
        trackingLevel = 'MEDIUM';
        warnings.push({ code: 'STALE_FIX', severity: 'info', fixAgeSec: vehicleFixAge });
      } else {
        trackingLevel = 'LOW';
      }
    } else {
      // Route-level or not yet bound
      trackingLevel = hasPredictionsAhead || boundVehicle.sourceTripId ? 'LOW' : 'NONE';
    }
  }

  // Evaluate optional passenger phone GPS location
  let passengerLocation: CompanionSnapshot['tracking']['passengerLocation'] = null;
  let legStops: RouteStopItem[] = activeLeg?.intermediateStops ? [...activeLeg.intermediateStops] : [];

  // Recover legStops automatically from SQLite GTFS or TripUpdate when legacy/variant plans lacked intermediateStops
  if (legStops.length === 0 && activeLeg && activeLeg.mode === 'BUS') {
    if (activeLeg.canonicalRouteId && (activeLeg.boardStopId || activeLeg.boardStopName) && (activeLeg.alightStopId || activeLeg.alightStopName)) {
      const rd = getRouteDetail(activeLeg.canonicalRouteId);
      const bName = (activeLeg.boardStopName || '').trim().toLowerCase();
      const aName = (activeLeg.alightStopName || '').trim().toLowerCase();
      if (rd && rd.directions.length > 0) {
        for (const dir of rd.directions) {
          const bIdx = dir.stops.findIndex(
            (s) =>
              s.sourceStopId === activeLeg.boardStopId ||
              (bName && s.stopName.trim().toLowerCase() === bName)
          );
          const aIdx = dir.stops.findIndex(
            (s, i) =>
              i >= Math.max(0, bIdx) &&
              (s.sourceStopId === activeLeg.alightStopId ||
                (aName && s.stopName.trim().toLowerCase() === aName))
          );
          if (bIdx >= 0 && aIdx >= bIdx) {
            legStops = dir.stops.slice(bIdx, aIdx + 1);
            break;
          }
        }
      }
      if (legStops.length === 0) {
        const variantTrip = db
          .prepare(
            `SELECT t.id, b.stop_sequence as b_seq, a.stop_sequence as a_seq
             FROM trips t
             JOIN stop_times b ON b.trip_id = t.id
             JOIN stops bs ON bs.id = b.stop_id
             JOIN stop_times a ON a.trip_id = t.id
             JOIN stops as_ ON as_.id = a.stop_id
             WHERE t.route_id = ?
               AND b.stop_sequence < a.stop_sequence
               AND (bs.source_stop_id = ? OR (? != '' AND LOWER(bs.stop_name) = ?))
               AND (as_.source_stop_id = ? OR (? != '' AND LOWER(as_.stop_name) = ?))
             LIMIT 1`
          )
          .get(
            activeLeg.canonicalRouteId,
            activeLeg.boardStopId || '__none__',
            bName,
            bName,
            activeLeg.alightStopId || '__none__',
            aName,
            aName
          ) as { id: string; b_seq: number; a_seq: number } | undefined;
        if (variantTrip) {
          const rows = db
            .prepare(
              `SELECT st.stop_id, s.source_stop_id, s.stop_name, s.stop_lat, s.stop_lon,
                      st.stop_sequence, st.arrival_time, st.departure_time, st.departure_seconds
               FROM stop_times st
               JOIN stops s ON st.stop_id = s.id
               WHERE st.trip_id = ? AND st.stop_sequence BETWEEN ? AND ?
               ORDER BY st.stop_sequence ASC`
            )
            .all(variantTrip.id, variantTrip.b_seq, variantTrip.a_seq) as Array<Record<string, unknown>>;
          if (rows.length > 0) {
            const baseSec = Number(rows[0].departure_seconds);
            legStops = rows.map((sr) => ({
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
        }
      }
    }
    if (legStops.length === 0 && boundTripUpdate && boundTripUpdate.stopTimeUpdates.length > 0) {
      for (let i = 0; i < boundTripUpdate.stopTimeUpdates.length; i++) {
        const stu = boundTripUpdate.stopTimeUpdates[i];
        if (!stu.stopId) continue;
        const meta = lookupStopMetaByCode(stu.stopId);
        if (!meta) continue;
        legStops.push({
          stopId: meta.id,
          sourceStopId: meta.sourceStopId,
          stopName: meta.stopName,
          stopLat: meta.lat,
          stopLon: meta.lon,
          stopSequence: stu.stopSequence ?? i + 1,
          minFromStart: i * 3,
        });
      }
    }
  }

  if (
    !isTerminalJourney &&
    stateRow.last_passenger_lat !== null &&
    stateRow.last_passenger_lon !== null &&
    stateRow.last_passenger_loc_at
  ) {
    const accuracyM = Math.round(stateRow.last_passenger_accuracy_m ?? 50);
    const poorAccuracy = accuracyM > COMPANION_CONFIG.gpsPoorAccuracyM;
    const nearest = findNearestLegStop(
      stateRow.last_passenger_lat,
      stateRow.last_passenger_lon,
      legStops
    );
    const withinStopRadius =
      !poorAccuracy &&
      nearest !== null &&
      nearest.distM <= Math.max(COMPANION_CONFIG.atStopRadiusM, accuracyM);

    if (poorAccuracy) {
      warnings.push({ code: 'POOR_GPS_ACCURACY', severity: 'info', accuracyM });
    }

    passengerLocation = {
      lat: stateRow.last_passenger_lat,
      lon: stateRow.last_passenger_lon,
      accuracyM,
      atIso: stateRow.last_passenger_loc_at,
      nearStopName: withinStopRadius && nearest ? nearest.stop.stopName : null,
      nearStopDistM: withinStopRadius && nearest ? nearest.distM : null,
      poorAccuracy,
    };
  }

  // Compute progress, remaining stops, stopsTimeline with per-stop ETAs, derived flag, predicted arrival at alight, delay, and get-ready state
  let currentStopId: string | null = null;
  let currentStopName: string | null = null;
  let nextStopId: string | null = null;
  let nextStopName: string | null = null;
  let remainingStops: number | null = null;
  let remainingStopsList: CompanionSnapshot['progress']['remainingStopsList'] = [];
  let stopsTimeline: CompanionStopTimelineItem[] = [];
  let derived = false;
  let predictedArrivalAtAlight: string | null = null;
  let predictedAlightUnix: number | null = null;
  let delaySec: number | null = null;
  let positionMethod: CompanionPositionMethod = 'SCHEDULE_ONLY';
  const scheduledArrivalAtAlight = activeLeg?.arriveAt || null;

  const stopNameBySourceId = new Map<string, string>();
  for (const s of legStops) {
    if (!looksLikeRawStopCode(s.stopName)) {
      stopNameBySourceId.set(s.sourceStopId, s.stopName);
    }
  }
  if (activeLeg?.boardStopId && activeLeg.boardStopName && !looksLikeRawStopCode(activeLeg.boardStopName)) {
    stopNameBySourceId.set(activeLeg.boardStopId, activeLeg.boardStopName);
  }
  if (activeLeg?.alightStopId && activeLeg.alightStopName && !looksLikeRawStopCode(activeLeg.alightStopName)) {
    stopNameBySourceId.set(activeLeg.alightStopId, activeLeg.alightStopName);
  }

  // Helper to assign smooth realistic per-stop ETAs when exact TripUpdate timestamp is missing
  const buildTimelineFromLegStops = (params: {
    currentIdx: number;
    anchorUnix: number | null;
    timingSource: 'EXPECTED' | 'TIMETABLE';
    stuByStopId?: Map<string, { arrTime: number | null }>;
  }): CompanionStopTimelineItem[] => {
    const { currentIdx, anchorUnix, timingSource, stuByStopId } = params;
    const baseSchedBoardUnix = activeLeg?.boardAt
      ? parseIstDateTimeToUnix(journey.serviceDate, activeLeg.boardAt)
      : nowSec;
    const baseSchedArriveUnix = activeLeg?.arriveAt
      ? parseIstDateTimeToUnix(journey.serviceDate, activeLeg.arriveAt)
      : baseSchedBoardUnix + Math.max(5, legStops.length * 2) * 60;
    const totalSchedDurSec = Math.max(120, baseSchedArriveUnix - baseSchedBoardUnix);
    const totalMinSpan = Math.max(
      1,
      (legStops[legStops.length - 1]?.minFromStart ?? 0) - (legStops[0]?.minFromStart ?? 0)
    );

    const effectiveAnchorIdx = currentIdx >= 0 ? currentIdx : 0;
    let lastAnchorUnix =
      anchorUnix ??
      (legStops[effectiveAnchorIdx]?.arrivalTime
        ? parseIstDateTimeToUnix(journey.serviceDate, legStops[effectiveAnchorIdx].arrivalTime!.slice(0, 5))
        : baseSchedBoardUnix);
    let lastAnchorFrac =
      legStops[effectiveAnchorIdx]?.minFromStart !== undefined && legStops.length > 1
        ? (legStops[effectiveAnchorIdx].minFromStart! - (legStops[0]?.minFromStart ?? 0)) / totalMinSpan
        : legStops.length > 1
          ? effectiveAnchorIdx / (legStops.length - 1)
          : 0;

    return legStops.map((s, i) => {
      const status: 'PASSED' | 'CURRENT' | 'UPCOMING' =
        currentIdx >= 0
          ? i < currentIdx
            ? 'PASSED'
            : i === currentIdx
              ? 'CURRENT'
              : 'UPCOMING'
          : 'UPCOMING';

      const cleanName = resolveCleanStopName(s.sourceStopId, stopNameBySourceId) || s.stopName;
      const stu = stuByStopId?.get(s.sourceStopId);
      let ts: number | null = null;
      let itemTiming: 'EXPECTED' | 'TIMETABLE' = timingSource;

      const curFrac =
        s.minFromStart !== undefined && legStops.length > 1
          ? (s.minFromStart - (legStops[0]?.minFromStart ?? 0)) / totalMinSpan
          : legStops.length > 1
            ? i / (legStops.length - 1)
            : 0;

      if (status !== 'PASSED') {
        if (stu?.arrTime) {
          ts = stu.arrTime;
          lastAnchorUnix = stu.arrTime;
          lastAnchorFrac = curFrac;
          itemTiming = 'EXPECTED';
        } else {
          const deltaFrac = Math.max(0, curFrac - lastAnchorFrac);
          const stepFallbackSec =
            deltaFrac > 0 ? Math.round(deltaFrac * totalSchedDurSec) : Math.max(0, (i - effectiveAnchorIdx) * 120);
          ts = lastAnchorUnix + stepFallbackSec;
        }
      }

      const etaMin = ts !== null ? Math.max(0, Math.round((ts - nowSec) / 60)) : null;
      const predictedClock = ts !== null ? formatUnixToIstHHMM(ts) : null;

      return {
        stopId: s.sourceStopId,
        stopName: cleanName,
        stopLat: s.stopLat,
        stopLon: s.stopLon,
        stopSequence: s.stopSequence ?? null,
        status,
        etaMin,
        predictedClock,
        timingSource: itemTiming,
        isBoardStop: i === 0 || s.sourceStopId === activeLeg?.boardStopId,
        isAlightStop: i === legStops.length - 1 || s.sourceStopId === activeLeg?.alightStopId,
      };
    });
  };

  if (!isTerminalJourney && activeLeg && activeLeg.mode === 'BUS') {
    const isNewTrip = Boolean(boundTripUpdate?.tripId?.startsWith('new-'));
    const hasStopSeq = Boolean(
      boundTripUpdate &&
        boundTripUpdate.stopTimeUpdates.some((s) => s.stopSequence !== null && s.stopSequence > 0)
    );

    const isOnBoard =
      stepState === 'BOARDED' ||
      stepState === 'IN_TRANSIT' ||
      stepState === 'APPROACHING_ALIGHT' ||
      stepState === 'AT_ALIGHT_STOP' ||
      stepState === 'TRACKING_LOST';

    const alightSisterIds = getSisterSourceStopIds(activeLeg.alightStopId, activeLeg.alightStopName);

    // Method A: Valid bound bus TripUpdates with stop_sequence (scheduled trip)
    if (isOnBoard && boundTripUpdate && trackingLevel !== 'NONE' && !isNewTrip && hasStopSeq) {
      positionMethod = 'BOUND_BUS';
      const stus = boundTripUpdate.stopTimeUpdates
        .filter((s) => s.stopId)
        .sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));

      const alightIdx =
        alightSisterIds.size > 0
          ? stus.findIndex((s) => s.stopId && alightSisterIds.has(s.stopId))
          : -1;

      const futureStus = stus.filter((s) => {
        const t = s.arrivalTime ?? s.departureTime;
        return t === null || t >= nowSec - 60;
      });
      const firstFuture = futureStus[0] || stus[0] || null;
      const firstFutureIdx = firstFuture ? stus.indexOf(firstFuture) : -1;
      const prevStu = firstFutureIdx > 0 ? stus[firstFutureIdx - 1] : null;
      const alightStu = alightIdx >= 0 ? stus[alightIdx] : null;

      if (alightStu) {
        const arrUnix = alightStu.arrivalTime ?? alightStu.departureTime;
        if (arrUnix) {
          predictedAlightUnix = arrUnix;
          predictedArrivalAtAlight = formatUnixToIstHHMM(arrUnix);
        }
        delaySec = alightStu.arrivalDelay ?? alightStu.departureDelay ?? null;
      } else if (firstFuture) {
        delaySec = firstFuture.arrivalDelay ?? firstFuture.departureDelay ?? null;
      }

      if (prevStu?.stopId) {
        currentStopId = prevStu.stopId;
        currentStopName = resolveCleanStopName(prevStu.stopId, stopNameBySourceId);
      } else if (boundVehicle) {
        currentStopName = findNearestDbStopName(boundVehicle.lat, boundVehicle.lon, legStops);
      }

      if (firstFuture) {
        nextStopId = firstFuture.stopId;
        nextStopName = resolveCleanStopName(firstFuture.stopId, stopNameBySourceId) || 'Next stop';
      }

      if (alightIdx >= 0 && firstFuture?.stopSequence != null && stus[alightIdx].stopSequence != null) {
        const startSeq = firstFuture.stopSequence;
        const endSeq = stus[alightIdx].stopSequence!;
        remainingStops = Math.max(0, endSeq - startSeq);
        const sliceStus = stus.filter(
          (s) => s.stopSequence != null && s.stopSequence >= startSeq && s.stopSequence <= endSeq
        );
        let lastKnownArr = firstFuture.arrivalTime ?? firstFuture.departureTime ?? nowSec + 60;
        remainingStopsList = sliceStus.map((s, idx) => {
          const explicitT = s.arrivalTime ?? s.departureTime;
          const estT = explicitT ?? (idx === 0 ? lastKnownArr : lastKnownArr + 120);
          lastKnownArr = estT;
          const cleanName = resolveCleanStopName(s.stopId, stopNameBySourceId) || 'Stop';
          return {
            stopId: s.stopId || '',
            stopName: cleanName,
            stopSequence: s.stopSequence,
            predictedClock: formatUnixToIstHHMM(estT),
            etaMin: Math.max(0, Math.round((estT - nowSec) / 60)),
            timingSource: 'EXPECTED' as const,
            isAlightStop: Boolean(s.stopId && alightSisterIds.has(s.stopId)),
          };
        });
      }

      // Also build full stopsTimeline aligned with legStops (preserving passed stops for Chalo UI!)
      if (legStops.length > 0) {
        const stuByStop = new Map<string, { arrTime: number | null }>();
        for (const s of stus) {
          if (s.stopId) stuByStop.set(s.stopId, { arrTime: s.arrivalTime ?? s.departureTime ?? null });
        }
        const firstFutureName = firstFuture?.stopId
          ? resolveCleanStopName(firstFuture.stopId, stopNameBySourceId)?.toLowerCase() || ''
          : '';
        let legCurIdx = firstFuture?.stopId
          ? legStops.findIndex(
              (ls) =>
                ls.sourceStopId === firstFuture.stopId ||
                (firstFutureName && ls.stopName.trim().toLowerCase() === firstFutureName)
            )
          : -1;
        if (legCurIdx > 0) legCurIdx = legCurIdx - 1;
        else if (legCurIdx < 0 && boundVehicle) {
          legCurIdx = Math.max(
            0,
            findNearestLegStop(boundVehicle.lat, boundVehicle.lon, legStops)?.index ?? 0
          );
        }
        const anchorT = firstFuture?.arrivalTime ?? firstFuture?.departureTime ?? nowSec + 60;
        stopsTimeline = buildTimelineFromLegStops({
          currentIdx: legCurIdx,
          anchorUnix: anchorT,
          timingSource: 'EXPECTED',
          stuByStopId: stuByStop,
        });
      }
    }
    // Method B: `new-` extra trip (no stop_sequence) -> derive stop order from route leg stops
    else if (isOnBoard && boundTripUpdate && trackingLevel !== 'NONE' && (isNewTrip || !hasStopSeq)) {
      positionMethod = 'BOUND_BUS';
      derived = true;
      const stus = boundTripUpdate.stopTimeUpdates;
      const alightStu =
        alightSisterIds.size > 0
          ? stus.find((s) => s.stopId && alightSisterIds.has(s.stopId)) || null
          : null;
      if (alightStu?.arrivalTime) {
        predictedAlightUnix = alightStu.arrivalTime;
        predictedArrivalAtAlight = formatUnixToIstHHMM(alightStu.arrivalTime);
      }
      // Never show delay for new/unmatched trips!
      delaySec = null;

      const stuByStopId = new Map(
        stus.filter((s) => s.stopId).map((s) => [s.stopId!, { arrTime: s.arrivalTime ?? s.departureTime ?? null }])
      );
      let startIdx = -1;
      for (let i = 0; i < legStops.length; i++) {
        const match = stuByStopId.get(legStops[i].sourceStopId);
        if (match && (match.arrTime == null || match.arrTime >= nowSec - 60)) {
          startIdx = i;
          break;
        }
      }
      if (startIdx < 0 && boundVehicle && legStops.length > 0) {
        const nearest = findNearestLegStop(boundVehicle.lat, boundVehicle.lon, legStops);
        if (nearest) startIdx = nearest.index;
      }
      if (startIdx >= 0 && legStops.length > 0) {
        const curIdx = startIdx > 0 ? startIdx - 1 : 0;
        currentStopId = legStops[curIdx].sourceStopId;
        currentStopName = resolveCleanStopName(currentStopId, stopNameBySourceId) || legStops[curIdx].stopName;
        stopsTimeline = buildTimelineFromLegStops({
          currentIdx: curIdx,
          anchorUnix: nowSec,
          timingSource: 'EXPECTED',
          stuByStopId,
        });
        const slice = stopsTimeline.slice(startIdx);
        remainingStops = Math.max(0, slice.length - 1);
        nextStopId = slice[0]?.stopId || legStops[startIdx].sourceStopId;
        nextStopName = slice[0]?.stopName || legStops[startIdx].stopName;
        remainingStopsList = slice.map((item) => ({
          stopId: item.stopId,
          stopName: item.stopName,
          stopSequence: item.stopSequence,
          predictedClock: item.predictedClock,
          etaMin: item.etaMin,
          timingSource: item.timingSource,
          isAlightStop: item.isAlightStop,
        }));
      }
    }
    // Method C: Passenger GPS location (with permission and good accuracy)
    else if (passengerLocation && passengerLocation.nearStopName && !passengerLocation.poorAccuracy && legStops.length > 0) {
      positionMethod = 'PASSENGER_GPS';
      const idx = legStops.findIndex((s) => s.stopName === passengerLocation!.nearStopName);
      if (idx >= 0) {
        currentStopId = legStops[idx].sourceStopId;
        currentStopName = legStops[idx].stopName;
        stopsTimeline = buildTimelineFromLegStops({
          currentIdx: idx,
          anchorUnix: nowSec,
          timingSource: 'EXPECTED',
        });
        const slice = stopsTimeline.slice(idx);
        remainingStops = Math.max(0, slice.length - 1);
        nextStopId = slice[1]?.stopId ?? slice[0].stopId;
        nextStopName = slice[1]?.stopName ?? slice[0].stopName;
        remainingStopsList = slice.map((item) => ({
          stopId: item.stopId,
          stopName: item.stopName,
          stopSequence: item.stopSequence,
          predictedClock: null,
          etaMin: item.etaMin,
          timingSource: item.timingSource,
          isAlightStop: item.isAlightStop,
        }));
      }
    }
    // Method D: Manual "Pick my stop" fallback
    else if (stateRow.manual_stop_id && legStops.length > 0) {
      positionMethod = 'MANUAL_STOP';
      if (activeLeg.alightStopId && stateRow.manual_stop_id === activeLeg.alightStopId) {
        currentStopId = activeLeg.alightStopId;
        currentStopName = resolveCleanStopName(activeLeg.alightStopId, stopNameBySourceId) || activeLeg.alightStopName || stateRow.manual_stop_name || 'Alight stop';
        remainingStops = 0;
        nextStopId = activeLeg.alightStopId;
        nextStopName = currentStopName;
        stopsTimeline = buildTimelineFromLegStops({
          currentIdx: legStops.length - 1,
          anchorUnix: nowSec,
          timingSource: 'TIMETABLE',
        });
        remainingStopsList = [
          {
            stopId: activeLeg.alightStopId,
            stopName: currentStopName,
            stopSequence: null,
            predictedClock: null,
            etaMin: 0,
            timingSource: 'TIMETABLE',
            isAlightStop: true,
          },
        ];
      } else {
        const idx = legStops.findIndex(
          (s) => s.sourceStopId === stateRow.manual_stop_id || s.stopId === stateRow.manual_stop_id
        );
        if (idx >= 0) {
          currentStopId = legStops[idx].sourceStopId;
          currentStopName = legStops[idx].stopName;
          stopsTimeline = buildTimelineFromLegStops({
            currentIdx: idx,
            anchorUnix: nowSec,
            timingSource: 'TIMETABLE',
          });
          const slice = stopsTimeline.slice(idx);
          remainingStops = Math.max(0, slice.length - 1);
          nextStopId = slice[1]?.stopId ?? slice[0].stopId;
          nextStopName = slice[1]?.stopName ?? slice[0].stopName;
          remainingStopsList = slice.map((item) => ({
            stopId: item.stopId,
            stopName: item.stopName,
            stopSequence: item.stopSequence,
            predictedClock: null,
            etaMin: item.etaMin,
            timingSource: item.timingSource,
            isAlightStop: item.isAlightStop,
          }));
        }
      }
    }
    // Method E: Pre-boarding or Schedule-only fallback (show full leg stop list with honest expected/timetable ETAs)
    else if (legStops.length > 0) {
      positionMethod = 'SCHEDULE_ONLY';
      remainingStops = Math.max(0, legStops.length - 1);
      nextStopId = legStops[0].sourceStopId;
      nextStopName = resolveCleanStopName(legStops[0].sourceStopId, stopNameBySourceId) || legStops[0].stopName;
      const topLiveCand =
        stepState === 'PRE_BOARDING' || stepState === 'WAITING_AT_STOP'
          ? boardingCandidates.find((c) => c.predictedBoardTs && c.matchConfidence !== 'NONE')
          : undefined;
      stopsTimeline = buildTimelineFromLegStops({
        currentIdx: -1,
        anchorUnix: topLiveCand?.predictedBoardTs ?? null,
        timingSource: topLiveCand?.predictedBoardTs ? 'EXPECTED' : 'TIMETABLE',
      });
      remainingStopsList = stopsTimeline.map((item) => ({
        stopId: item.stopId,
        stopName: item.stopName,
        stopSequence: item.stopSequence,
        predictedClock: item.predictedClock,
        etaMin: item.etaMin,
        timingSource: item.timingSource,
        isAlightStop: item.isAlightStop,
      }));
    }

    // Automatic evidence-based step transitions
    if (stepState === 'BOARDED' && (positionMethod === 'BOUND_BUS' || positionMethod === 'PASSENGER_GPS' || positionMethod === 'MANUAL_STOP')) {
      stepState = 'IN_TRANSIT';
    }
    if (
      (stepState === 'BOARDED' ||
        stepState === 'IN_TRANSIT' ||
        stepState === 'APPROACHING_ALIGHT' ||
        stepState === 'CONNECTION_AT_RISK') &&
      bindingMode === 'VEHICLE' &&
      trackingLevel === 'NONE' &&
      positionMethod === 'SCHEDULE_ONLY'
    ) {
      stepState = 'TRACKING_LOST';
    }

    // Missed bus detection when WAITING_AT_STOP and bound/predicted bus already passed boarding stop
    if (
      stepState === 'WAITING_AT_STOP' &&
      boundTripUpdate &&
      activeLeg.boardStopId &&
      !boundTripUpdate.stopTimeUpdates.some((s) => s.stopId === activeLeg.boardStopId)
    ) {
      stepState = 'MISSED_BUS';
      warnings.push({
        code: 'MISSED_BUS',
        severity: 'medium',
        routeName: activeLeg.routeShortName,
        stopName: activeLeg.boardStopName,
      });
    }
  }

  // Get-ready alert computation (Section 7 — ONLY backed by real evidence, never SCHEDULE_ONLY / stale >15m)
  let getReadyLevel: CompanionSnapshot['progress']['getReadyLevel'] = 'NONE';
  const isRiding =
    stepState === 'BOARDED' ||
    stepState === 'IN_TRANSIT' ||
    stepState === 'APPROACHING_ALIGHT' ||
    stepState === 'AT_ALIGHT_STOP';

  if (!isTerminalJourney && isRiding && positionMethod !== 'SCHEDULE_ONLY') {
    const minsToAlight =
      predictedAlightUnix !== null ? Math.max(0, Math.round((predictedAlightUnix - nowSec) / 60)) : null;

    if (remainingStops === 0) {
      getReadyLevel = 'AT_STOP';
      stepState = 'AT_ALIGHT_STOP';
    } else if (remainingStops === 1) {
      getReadyLevel = 'NEXT_STOP';
      stepState = 'APPROACHING_ALIGHT';
    } else if (
      (remainingStops !== null && remainingStops <= COMPANION_CONFIG.getReadyStops) ||
      (minsToAlight !== null && minsToAlight <= COMPANION_CONFIG.getReadyMin)
    ) {
      getReadyLevel = 'APPROACHING';
      stepState = 'APPROACHING_ALIGHT';
    }
  }

  // Transfer connection risk check (Section 7)
  let transferRisk: CompanionSnapshot['progress']['transferRisk'] = null;
  if (!isTerminalJourney && activeLeg && activeLeg.mode === 'BUS') {
    const nextBusIdx = findNextBusLegIndex(legs, activeLegIndex);
    if (nextBusIdx >= 0) {
      const nextLeg = legs[nextBusIdx];
      const arrivalClock = predictedArrivalAtAlight || scheduledArrivalAtAlight;
      if (arrivalClock && nextLeg.boardAt) {
        const arrTs =
          predictedAlightUnix ??
          parseIstDateTimeToUnix(journey.serviceDate, arrivalClock);
        const nextDepTs = parseIstDateTimeToUnix(journey.serviceDate, nextLeg.boardAt);
        const gapMin = Math.round((nextDepTs - arrTs) / 60);
        const atRisk = gapMin < COMPANION_CONFIG.minTransferBufferMin;
        transferRisk = {
          atRisk,
          transferStopName: activeLeg.alightStopName || nextLeg.boardStopName || null,
          nextLegRoute: nextLeg.routeShortName || null,
          nextLegScheduledBoardAt: nextLeg.boardAt,
          bufferMin: COMPANION_CONFIG.minTransferBufferMin,
          estimatedGapMin: gapMin,
        };
        if (atRisk) {
          warnings.push({
            code: 'CONNECTION_AT_RISK',
            severity: 'high',
            stopName: transferRisk.transferStopName,
            nextLegRoute: nextLeg.routeShortName,
            transferGapMin: gapMin,
          });
          if (
            stepState === 'IN_TRANSIT' ||
            stepState === 'BOARDED' ||
            (stepState === 'APPROACHING_ALIGHT' && remainingStops !== 1)
          ) {
            stepState = 'CONNECTION_AT_RISK';
          }
        }
      }
    }
  }

  // Filter disruption impacts strictly to remaining legs (>= activeLegIndex) so passed legs never alert!
  const remainingImpacts = isTerminalJourney
    ? []
    : monSnap.impacts.filter((im) => im.legIndex >= activeLegIndex && !im.dismissedAt);

  const hasActiveDisruption = remainingImpacts.some(
    (im) =>
      im.confidence !== 'LOW' &&
      im.incidentLifecycleState !== 'CLEARED_INFERRED' &&
      im.incidentLifecycleState !== 'EXPIRED'
  );
  if (hasActiveDisruption && !isTerminalJourney && stepState !== 'AT_ALIGHT_STOP' && stepState !== 'ARRIVED') {
    stepState = 'DISRUPTED';
  }

  // Persist derived step_state if it progressed cleanly
  if (!isTerminalJourney && stepState !== stateRow.step_state) {
    db.prepare(`UPDATE journey_companion_state SET step_state = ?, updated_at = ? WHERE journey_id = ?`).run(
      stepState,
      nowIso,
      journey.id
    );
  }

  // Route reliability from persisted TripUpdate observations (only shown when n >= RELIABILITY_MIN_SAMPLES)
  const reliability =
    activeLeg?.routeShortName
      ? getRouteReliabilityFromObservations(activeLeg.routeShortName)
      : null;

  let standbyAlternative: VerifiedAlternativeOption | null = null;
  if (stateRow.standby_alternative_json) {
    try {
      standbyAlternative = JSON.parse(stateRow.standby_alternative_json) as VerifiedAlternativeOption;
    } catch {
      standbyAlternative = null;
    }
  }

  const workingRoute =
    boundVehicle?.capabilities?.working ||
    boardingCandidates[0]?.workingRoute ||
    null;

  return {
    journey: {
      id: journey.id,
      version: journey.version,
      state: journey.state,
      stepState,
      origin: journey.origin,
      destination: journey.destination,
      serviceDate: journey.serviceDate,
      plannedDepartureIso: journey.plannedDepartureIso,
      plannedArrivalIso: journey.plannedArrivalIso,
      itinerary: journey.itinerary,
      isReplay: journey.isReplay,
      replayLabel: journey.replayLabel,
      createdAt: journey.createdAt,
      updatedAt: journey.updatedAt,
    },
    activeLeg: activeLeg
      ? {
          index: activeLegIndex,
          totalLegs: legs.length,
          busLegNumber: busLegPos >= 0 ? busLegPos + 1 : 1,
          totalBusLegs: Math.max(1, busLegIndices.length),
          mode: activeLeg.mode,
          legId: activeLeg.legId,
          routeShortName: activeLeg.routeShortName || null,
          canonicalRouteId: activeLeg.canonicalRouteId || null,
          workingRoute,
          headsign: activeLeg.headsign || null,
          boardStopId: activeLeg.boardStopId || null,
          boardStopName: activeLeg.boardStopName || null,
          boardLat: activeLeg.boardLat ?? null,
          boardLon: activeLeg.boardLon ?? null,
          alightStopId: activeLeg.alightStopId || null,
          alightStopName: activeLeg.alightStopName || null,
          alightLat: activeLeg.alightLat ?? null,
          alightLon: activeLeg.alightLon ?? null,
          scheduledBoardAt: activeLeg.boardAt || null,
          scheduledArriveAt: activeLeg.arriveAt || null,
          walkMin: activeLeg.walkMin ?? null,
          walkMeters: activeLeg.walkMeters ?? null,
          intermediateStops: legStops,
          shapeCoords: activeLeg.shapeCoords || [],
        }
      : null,
    binding: {
      mode: bindingMode,
      vehicleId: bindingVehicleId,
      tripId: bindingTripId,
      boundAt: bindingRow?.bound_at || null,
      confidence: trackingLevel,
      tripReassigned,
      wrongBusDetected,
      wrongBusActualRoute,
    },
    tracking: {
      level: trackingLevel,
      positionMethod,
      vehicle: boundVehicle
        ? {
            vehicleId: boundVehicle.vehicleId,
            lat: boundVehicle.lat,
            lon: boundVehicle.lon,
            bearing: boundVehicle.bearing,
            fixAgeSec: boundVehicle.fixAgeSec,
            status: boundVehicle.status,
            serviceClass: boundVehicle.capabilities?.service || null,
            workingRoute: boundVehicle.capabilities?.working || null,
            ac: Boolean(boundVehicle.capabilities?.ac),
            electric: Boolean(boundVehicle.capabilities?.electric),
            lowFloor: Boolean(boundVehicle.capabilities?.lowFloor),
            ladiesOnly: /ladies/i.test(String(boundVehicle.capabilities?.service || '')),
            operatorStatus: boundVehicle.capabilities?.operatorStatus || null,
            tripKind: boundVehicle.sourceTripId?.startsWith('new-')
              ? 'new'
              : boundVehicle.sourceTripId
                ? 'scheduled'
                : 'none',
          }
        : null,
      passengerLocation,
      source:
        rtSnapshot.feedStatus === 'UNAVAILABLE'
          ? 'Timetable schedule (live bus feed unavailable)'
          : 'Reclaim Chennai MTC GTFS-RT',
      fetchedAtIso: rtSnapshot.fetchedAtIso,
    },
    progress: {
      currentStopId,
      currentStopName,
      nextStopId,
      nextStopName,
      remainingStops,
      remainingStopsList,
      stopsTimeline,
      derived,
      predictedArrivalAtAlight,
      scheduledArrivalAtAlight,
      delaySec,
      etaStatus: predictedArrivalAtAlight ? 'PREDICTED' : 'SCHEDULED',
      getReadyLevel,
      transferRisk,
    },
    boarding: {
      candidates: boardingCandidates,
      source: depEntry?.source || 'Reclaim Chennai MTC GTFS-RT',
      fetchedAtIso: depEntry ? new Date(depEntry.fetchedAtMs).toISOString() : rtSnapshot.fetchedAtIso,
      status:
        boardingCandidates.length > 0
          ? 'LIVE'
          : depEntry?.status || (rtSnapshot.feedStatus === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'SCHEDULED'),
    },
    impacts: remainingImpacts,
    consolidatedBanner: hasActiveDisruption ? monSnap.consolidatedBanner : null,
    multiSourceVerification: monSnap.multiSourceVerification,
    alternatives: [],
    standbyAlternative,
    reliability:
      reliability && reliability.sampleCount >= COMPANION_CONFIG.reliabilityMinSamples
        ? reliability
        : null,
    freshness: {
      rtFeedStatus: rtSnapshot.feedStatus,
      rtFeedAgeSec: rtSnapshot.feedAgeSec,
      incidentFeedStatus: monSnap.feedStatus.feedStatus,
      incidentUpdatedIso: monSnap.feedStatus.sourceUpdatedIso,
      fetchedAtIso: nowIso,
    },
    warnings,
    events: listJourneyEvents(journey.id, 15),
    config: {
      fixFreshSec: COMPANION_CONFIG.fixFreshSec,
      fixMediumMaxSec: COMPANION_CONFIG.fixMediumMaxSec,
      atStopRadiusM: COMPANION_CONFIG.atStopRadiusM,
      getReadyStops: COMPANION_CONFIG.getReadyStops,
      getReadyMin: COMPANION_CONFIG.getReadyMin,
      minTransferBufferMin: COMPANION_CONFIG.minTransferBufferMin,
    },
  };
}

export async function startCompanionJourney(params: {
  journeyIdOrOption?: string;
  option?: JourneyOption;
  origin?: LocationCandidate;
  destination?: LocationCandidate;
  serviceDate?: string;
  consentAccepted: boolean;
  isReplay?: boolean;
  nowSec?: number;
  buildOpts?: CompanionBuildOptions;
}): Promise<{ token: string; journeyId: string; snapshot: CompanionSnapshot }> {
  if (!params.consentAccepted) {
    throw new Error('Explicit passenger consent is required before starting live journey companion.');
  }

  let option = params.option || null;
  let origin = params.origin || null;
  let destination = params.destination || null;
  let serviceDate = params.serviceDate;

  if (!option && params.journeyIdOrOption) {
    const stored = getJourneyOptionById(params.journeyIdOrOption);
    if (stored.option) {
      option = stored.option;
      origin = origin || stored.origin || null;
      destination = destination || stored.destination || null;
      serviceDate = serviceDate || stored.serviceDate;
    }
  }

  if (!option || !origin || !destination) {
    throw new Error('A valid planned journey, origin, and destination are required.');
  }

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();

  const created = createMonitoredJourney({
    origin,
    destination,
    option,
    serviceDate:
      serviceDate ||
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(nowSec * 1000)),
    consentAccepted: true,
    isReplay: Boolean(params.isReplay),
    nowSec,
  });

  const createdJourney = created.snapshot.journey;
  ensureCompanionStateRow(createdJourney, nowIso);
  logJourneyEvent(
    createdJourney.id,
    'JOURNEY_STARTED',
    {
      origin: origin.name,
      destination: destination.name,
      routes: option.legs.filter((l) => l.mode === 'BUS').map((l) => l.routeShortName),
      isReplay: Boolean(params.isReplay),
    },
    nowIso
  );

  const snapshot = await buildCompanionSnapshotById(createdJourney.id, {
    ...params.buildOpts,
    nowSec,
  });
  if (!snapshot) {
    throw new Error('Could not initialize companion snapshot.');
  }
  return {
    token: created.token,
    journeyId: createdJourney.id,
    snapshot,
  };
}

export async function getCompanionSnapshotByToken(
  rawToken: string,
  expectedJourneyId?: string,
  opts: CompanionBuildOptions = {}
): Promise<CompanionSnapshot | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;
  if (expectedJourneyId && journey.id !== expectedJourneyId) return null;
  return buildCompanionSnapshotById(journey.id, { ...opts, nowSec });
}

export async function markCompanionAtStop(
  rawToken: string,
  expectedJourneyId?: string,
  opts: CompanionBuildOptions = {}
): Promise<CompanionSnapshot | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (expectedJourneyId && journey.id !== expectedJourneyId)) return null;

  ensureCompanionStateRow(journey, nowIso);
  const db = getDb();
  db.prepare(
    `UPDATE journey_companion_state SET step_state = 'WAITING_AT_STOP', updated_at = ? WHERE journey_id = ?`
  ).run(nowIso, journey.id);
  logJourneyEvent(journey.id, 'AT_BOARDING_STOP', null, nowIso);
  notifyActiveJourneyStreams(journey.id, 'journey:updated');

  return buildCompanionSnapshotById(journey.id, { ...opts, nowSec });
}

export async function boardCompanionBus(
  rawToken: string,
  params: {
    vehicleId?: string | null;
    tripId?: string | null;
    mode?: CompanionBindingMode;
    expectedJourneyId?: string;
    buildOpts?: CompanionBuildOptions;
  }
): Promise<CompanionSnapshot | null> {
  const nowSec = params.buildOpts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (params.expectedJourneyId && journey.id !== params.expectedJourneyId)) return null;

  const stateRow = ensureCompanionStateRow(journey, nowIso);
  const legIndex = stateRow.active_leg_index;
  const bindingMode: CompanionBindingMode =
    params.mode || (params.vehicleId ? 'VEHICLE' : 'ROUTE_ONLY');
  const confidence: TrackingConfidenceLevel =
    bindingMode === 'VEHICLE' && params.tripId && !params.tripId.startsWith('new-')
      ? 'HIGH'
      : 'LOW';

  const db = getDb();
  db.prepare(
    `INSERT INTO journey_legs_binding (
      journey_id, leg_index, vehicle_id, trip_id, bound_at, confidence, binding_mode, last_known_trip_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(journey_id, leg_index) DO UPDATE SET
      vehicle_id = excluded.vehicle_id,
      trip_id = excluded.trip_id,
      bound_at = excluded.bound_at,
      confidence = excluded.confidence,
      binding_mode = excluded.binding_mode,
      last_known_trip_id = excluded.last_known_trip_id,
      updated_at = excluded.updated_at`
  ).run(
    journey.id,
    legIndex,
    params.vehicleId || null,
    params.tripId || null,
    nowIso,
    confidence,
    bindingMode,
    params.tripId || null,
    nowIso
  );

  db.prepare(
    `UPDATE journey_companion_state
     SET step_state = 'BOARDED', manual_stop_id = NULL, manual_stop_name = NULL, updated_at = ?
     WHERE journey_id = ?`
  ).run(nowIso, journey.id);

  // Sync boarded_leg_index into monitoring engine so passed legs stop alerting
  updateMonitoredJourneyControl(rawToken, 'boarded', { legIndex, nowSec });

  logJourneyEvent(
    journey.id,
    'BOARDED_BUS',
    { legIndex, vehicleId: params.vehicleId || null, tripId: params.tripId || null, bindingMode },
    nowIso
  );
  notifyActiveJourneyStreams(journey.id, 'journey:updated');

  return buildCompanionSnapshotById(journey.id, { ...params.buildOpts, nowSec });
}

export async function updateCompanionManualAction(
  rawToken: string,
  params: {
    action: 'PICK_STOP' | 'MISSED_BUS' | 'NEXT_LEG' | 'ARRIVED';
    stopId?: string;
    stopName?: string;
    expectedJourneyId?: string;
    buildOpts?: CompanionBuildOptions;
  }
): Promise<CompanionSnapshot | null> {
  const nowSec = params.buildOpts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (params.expectedJourneyId && journey.id !== params.expectedJourneyId)) return null;

  const stateRow = ensureCompanionStateRow(journey, nowIso);
  const db = getDb();

  if (params.action === 'PICK_STOP' && params.stopId) {
    db.prepare(
      `UPDATE journey_companion_state
       SET manual_stop_id = ?, manual_stop_name = ?, step_state = CASE WHEN step_state IN ('TRACKING_LOST', 'BOARDED') THEN 'IN_TRANSIT' ELSE step_state END, updated_at = ?
       WHERE journey_id = ?`
    ).run(params.stopId, params.stopName || params.stopId, nowIso, journey.id);
    logJourneyEvent(journey.id, 'MANUAL_STOP_SELECTED', { stopId: params.stopId, stopName: params.stopName }, nowIso);
  } else if (params.action === 'MISSED_BUS') {
    db.prepare(`DELETE FROM journey_legs_binding WHERE journey_id = ? AND leg_index = ?`).run(
      journey.id,
      stateRow.active_leg_index
    );
    db.prepare(
      `UPDATE journey_companion_state SET step_state = 'MISSED_BUS', manual_stop_id = NULL, manual_stop_name = NULL, updated_at = ? WHERE journey_id = ?`
    ).run(nowIso, journey.id);
    logJourneyEvent(journey.id, 'MISSED_BUS_REPORTED', { legIndex: stateRow.active_leg_index }, nowIso);
  } else if (params.action === 'NEXT_LEG') {
    const nextBusIdx = findNextBusLegIndex(journey.itinerary.legs, stateRow.active_leg_index);
    // Clear old leg binding so nothing tracks previous bus
    db.prepare(`DELETE FROM journey_legs_binding WHERE journey_id = ? AND leg_index = ?`).run(
      journey.id,
      stateRow.active_leg_index
    );
    if (nextBusIdx >= 0) {
      db.prepare(
        `UPDATE journey_companion_state
         SET active_leg_index = ?, step_state = 'PRE_BOARDING', manual_stop_id = NULL, manual_stop_name = NULL, updated_at = ?
         WHERE journey_id = ?`
      ).run(nextBusIdx, nowIso, journey.id);
      updateMonitoredJourneyControl(rawToken, 'boarded', { legIndex: nextBusIdx, nowSec });
      logJourneyEvent(journey.id, 'ADVANCED_TO_NEXT_LEG', { nextLegIndex: nextBusIdx }, nowIso);
    } else {
      return endCompanionJourney(rawToken, 'COMPLETED', params.expectedJourneyId, params.buildOpts);
    }
  } else if (params.action === 'ARRIVED') {
    return endCompanionJourney(rawToken, 'COMPLETED', params.expectedJourneyId, params.buildOpts);
  }

  notifyActiveJourneyStreams(journey.id, 'journey:updated');
  return buildCompanionSnapshotById(journey.id, { ...params.buildOpts, nowSec });
}

export async function updateCompanionLocation(
  rawToken: string,
  params: {
    lat: number;
    lon: number;
    accuracyM: number;
    expectedJourneyId?: string;
    buildOpts?: CompanionBuildOptions;
  }
): Promise<CompanionSnapshot | null> {
  const nowSec = params.buildOpts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (params.expectedJourneyId && journey.id !== params.expectedJourneyId)) return null;
  if (journey.state === 'COMPLETED' || journey.state === 'CANCELLED' || journey.state === 'EXPIRED') {
    return buildCompanionSnapshotById(journey.id, { ...params.buildOpts, nowSec });
  }

  const stateRow = ensureCompanionStateRow(journey, nowIso);
  const leg = journey.itinerary.legs[stateRow.active_leg_index];
  let nextStep = stateRow.step_state;

  // Transition PRE_BOARDING -> WAITING_AT_STOP only when GPS accuracy is reliable & within AT_STOP_RADIUS_M
  if (
    nextStep === 'PRE_BOARDING' &&
    params.accuracyM <= COMPANION_CONFIG.gpsPoorAccuracyM &&
    leg?.boardLat != null &&
    leg?.boardLon != null
  ) {
    const dist = haversineMeters(params.lat, params.lon, leg.boardLat, leg.boardLon);
    if (dist <= COMPANION_CONFIG.atStopRadiusM) {
      nextStep = 'WAITING_AT_STOP';
      logJourneyEvent(journey.id, 'AUTO_ARRIVED_AT_BOARDING_STOP', { distM: Math.round(dist) }, nowIso);
    }
  }

  const db = getDb();
  db.prepare(
    `UPDATE journey_companion_state
     SET last_passenger_lat = ?, last_passenger_lon = ?, last_passenger_accuracy_m = ?, last_passenger_loc_at = ?, step_state = ?, updated_at = ?
     WHERE journey_id = ?`
  ).run(params.lat, params.lon, params.accuracyM, nowIso, nextStep, nowIso, journey.id);

  // Also update monitored_journeys position for replanning from current location
  db.prepare(
    `UPDATE monitored_journeys SET last_known_lat = ?, last_known_lon = ?, last_position_at = ?, updated_at = ? WHERE id = ?`
  ).run(params.lat, params.lon, nowIso, nowIso, journey.id);

  notifyActiveJourneyStreams(journey.id, 'journey:updated');
  return buildCompanionSnapshotById(journey.id, { ...params.buildOpts, nowSec });
}

export async function acceptCompanionAlternative(
  rawToken: string,
  params: {
    option: JourneyOption;
    expectedJourneyId?: string;
    buildOpts?: CompanionBuildOptions;
  }
): Promise<{ token: string; previousJourneyId: string; snapshot: CompanionSnapshot } | null> {
  const nowSec = params.buildOpts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (params.expectedJourneyId && journey.id !== params.expectedJourneyId)) return null;

  const accepted = acceptMonitoredAlternative(rawToken, params.option, { nowSec });
  if (!accepted) return null;

  const db = getDb();
  // CRITICAL RULE 3: Clear ALL old bus bindings immediately so nothing ever keeps tracking the old bus
  db.prepare(`DELETE FROM journey_legs_binding WHERE journey_id = ?`).run(accepted.previousJourneyId);
  db.prepare(
    `UPDATE journey_companion_state
     SET step_state = 'ARRIVED', last_passenger_lat = NULL, last_passenger_lon = NULL, last_passenger_accuracy_m = NULL, last_passenger_loc_at = NULL, updated_at = ?
     WHERE journey_id = ?`
  ).run(nowIso, accepted.previousJourneyId);

  const newJourney = accepted.snapshot.journey;
  const firstBusIdx = findFirstBusLegIndex(newJourney.itinerary.legs);
  db.prepare(
    `INSERT INTO journey_companion_state (
      journey_id, active_leg_index, step_state, manual_stop_id, manual_stop_name, standby_alternative_json, standby_checked_at, updated_at
    ) VALUES (?, ?, 'PRE_BOARDING', NULL, NULL, NULL, NULL, ?)
    ON CONFLICT(journey_id) DO UPDATE SET
      active_leg_index = excluded.active_leg_index,
      step_state = 'PRE_BOARDING',
      manual_stop_id = NULL,
      manual_stop_name = NULL,
      standby_alternative_json = NULL,
      standby_checked_at = NULL,
      updated_at = excluded.updated_at`
  ).run(newJourney.id, firstBusIdx, nowIso);

  logJourneyEvent(
    newJourney.id,
    'ALTERNATIVE_ACCEPTED',
    {
      previousJourneyId: accepted.previousJourneyId,
      version: newJourney.version,
      routes: newJourney.itinerary.legs
        .filter((l) => l.mode === 'BUS')
        .map((l) => l.routeShortName),
    },
    nowIso
  );

  const snapshot = await buildCompanionSnapshotById(newJourney.id, { ...params.buildOpts, nowSec });
  if (!snapshot) return null;
  notifyActiveJourneyStreams(newJourney.id, 'journey:updated');
  return {
    token: accepted.token,
    previousJourneyId: accepted.previousJourneyId,
    snapshot,
  };
}

export async function endCompanionJourney(
  rawToken: string,
  reason: 'COMPLETED' | 'CANCELLED' = 'COMPLETED',
  expectedJourneyId?: string,
  opts: CompanionBuildOptions = {}
): Promise<CompanionSnapshot | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (expectedJourneyId && journey.id !== expectedJourneyId)) return null;

  const db = getDb();
  if (reason === 'CANCELLED') {
    updateMonitoredJourneyControl(rawToken, 'cancel', { nowSec });
    db.prepare(
      `UPDATE monitored_journeys SET last_known_lat = NULL, last_known_lon = NULL, last_position_at = NULL, updated_at = ? WHERE id = ?`
    ).run(nowIso, journey.id);
    db.prepare(
      `UPDATE impact_assessments SET superseded_at = COALESCE(superseded_at, ?) WHERE journey_id = ? AND superseded_at IS NULL`
    ).run(nowIso, journey.id);
  } else {
    db.prepare(
      `UPDATE monitored_journeys SET state = 'COMPLETED', last_known_lat = NULL, last_known_lon = NULL, last_position_at = NULL, updated_at = ? WHERE id = ?`
    ).run(nowIso, journey.id);
    db.prepare(
      `UPDATE impact_assessments SET superseded_at = COALESCE(superseded_at, ?) WHERE journey_id = ? AND superseded_at IS NULL`
    ).run(nowIso, journey.id);
  }

  // Stop all vehicle tracking & scrub passenger GPS immediately on journey end
  db.prepare(`DELETE FROM journey_legs_binding WHERE journey_id = ?`).run(journey.id);
  db.prepare(
    `INSERT INTO journey_companion_state (
      journey_id, active_leg_index, step_state, last_passenger_lat, last_passenger_lon, last_passenger_accuracy_m, last_passenger_loc_at, updated_at
    ) VALUES (?, 0, ?, NULL, NULL, NULL, NULL, ?)
    ON CONFLICT(journey_id) DO UPDATE SET
      step_state = excluded.step_state,
      last_passenger_lat = NULL,
      last_passenger_lon = NULL,
      last_passenger_accuracy_m = NULL,
      last_passenger_loc_at = NULL,
      updated_at = excluded.updated_at`
  ).run(journey.id, reason === 'COMPLETED' ? 'ARRIVED' : 'PRE_BOARDING', nowIso);

  logJourneyEvent(
    journey.id,
    reason === 'COMPLETED' ? 'JOURNEY_COMPLETED' : 'JOURNEY_CANCELLED',
    null,
    nowIso
  );

  return buildCompanionSnapshotById(journey.id, { ...opts, nowSec });
}

export async function fetchCompanionAlternatives(
  rawToken: string,
  expectedJourneyId?: string,
  opts?: GenerateAlternativesOptions
): Promise<AlternativeVerificationResponse | null> {
  const journey = getMonitoredJourneyByToken(rawToken, opts?.nowSec);
  if (!journey || (expectedJourneyId && journey.id !== expectedJourneyId)) return null;
  const res = await generateAndVerifyAlternatives(rawToken, opts);
  if (res && res.alternatives.length > 0) {
    const db = getDb();
    db.prepare(
      `UPDATE journey_companion_state SET standby_alternative_json = ?, standby_checked_at = ?, updated_at = ? WHERE journey_id = ?`
    ).run(
      JSON.stringify(res.alternatives[0]),
      new Date().toISOString(),
      new Date().toISOString(),
      journey.id
    );
  }
  return res;
}

function isLongRunningNotice(im: {
  incidentType: string;
  incidentText: string;
  incidentStartIso: string | null;
  incidentEndIso: string | null;
}): boolean {
  const txt = `${im.incidentType} ${im.incidentText}`.toLowerCase();
  if (txt.includes('construction') || txt.includes('metro work') || txt.includes('cmrl') || txt.includes('flyover')) {
    return true;
  }
  if (im.incidentStartIso) {
    const startMs = Date.parse(im.incidentStartIso);
    if (Number.isFinite(startMs) && Date.now() - startMs >= 7 * 86400 * 1000) {
      return true;
    }
  }
  return false;
}

export async function buildJourneyStatusById(
  journeyId: string,
  opts: CompanionBuildOptions = {}
): Promise<JourneyStatusResponse | null> {
  const snapshot = await buildCompanionSnapshotById(journeyId, opts);
  if (!snapshot) return null;

  const db = getDb();
  const stateRow = db
    .prepare(`SELECT * FROM journey_companion_state WHERE journey_id = ?`)
    .get(journeyId) as CompanionStateRow | undefined;

  const isTerminal =
    snapshot.journey.state === 'COMPLETED' ||
    snapshot.journey.state === 'CANCELLED' ||
    snapshot.journey.state === 'EXPIRED';

  const alarmEnabled = stateRow ? stateRow.alarm_enabled !== 0 : true;
  const targetStopId =
    stateRow?.alarm_target_stop_id ||
    snapshot.activeLeg?.alightStopId ||
    snapshot.journey.destination.sourceStopId ||
    null;
  const targetStopName =
    stateRow?.alarm_target_stop_name ||
    snapshot.activeLeg?.alightStopName ||
    snapshot.journey.destination.name ||
    null;
  const stopsBefore = Math.max(
    1,
    Math.min(5, stateRow?.alarm_stops_before ?? COMPANION_CONFIG.getReadyStops)
  );
  const fixAgeSec = snapshot.tracking.vehicle?.fixAgeSec ?? null;

  let alarmStatus: JourneyAlarmStatus = 'ON';
  let pauseReason: JourneyAlarmPauseReason = null;

  if (!alarmEnabled || isTerminal) {
    alarmStatus = 'OFF';
  } else if (snapshot.freshness.rtFeedStatus === 'UNAVAILABLE') {
    alarmStatus = 'PAUSED';
    pauseReason = 'FEED_UNAVAILABLE';
  } else if (
    snapshot.binding.mode === 'VEHICLE' &&
    (snapshot.journey.stepState === 'TRACKING_LOST' ||
      snapshot.binding.tripReassigned ||
      !snapshot.tracking.vehicle ||
      (fixAgeSec !== null && fixAgeSec > COMPANION_CONFIG.fixMediumMaxSec))
  ) {
    alarmStatus = 'PAUSED';
    pauseReason =
      snapshot.binding.tripReassigned || !snapshot.tracking.vehicle
        ? 'TRACKING_LOST'
        : 'BUS_NOT_SEEN';
  } else if (
    snapshot.tracking.positionMethod === 'MANUAL_STOP' ||
    (snapshot.tracking.positionMethod === 'SCHEDULE_ONLY' && snapshot.binding.mode === 'VEHICLE')
  ) {
    alarmStatus = 'PAUSED';
    pauseReason = 'MANUAL_MODE';
  } else if (
    fixAgeSec !== null &&
    fixAgeSec >= COMPANION_CONFIG.alarmWarnStaleSec &&
    fixAgeSec <= COMPANION_CONFIG.fixMediumMaxSec
  ) {
    alarmStatus = 'STALE_WARN';
  } else {
    alarmStatus = 'ON';
  }

  const alarm: JourneyAlarmInfo = {
    enabled: alarmEnabled,
    status: alarmStatus,
    pauseReason,
    targetStopId,
    targetStopName,
    stopsBefore,
    staleWarnSec: COMPANION_CONFIG.alarmWarnStaleSec,
    lostMin: Math.round(COMPANION_CONFIG.fixMediumMaxSec / 60),
    fixAgeSec,
  };

  // Detect skipped target stop when bound trip update omits targetStopId while later stops on the leg are present
  let skippedStop = { skipped: false, stopName: null as string | null };
  const boundTripId = snapshot.binding.tripId;
  if (
    !isTerminal &&
    snapshot.binding.mode === 'VEHICLE' &&
    boundTripId &&
    !boundTripId.startsWith('new-') &&
    targetStopId &&
    snapshot.activeLeg &&
    snapshot.activeLeg.intermediateStops.length > 0
  ) {
    const rt = opts.rtSnapshotOverride ?? (await getRealtimeSnapshot(false).catch(() => null));
    const tu = rt?.tripUpdatesByTripId.get(boundTripId);
    if (tu && tu.stopTimeUpdates.length >= 2) {
      const tuStopIds = new Set(tu.stopTimeUpdates.map((s) => s.stopId).filter(Boolean));
      const cleanTarget = targetStopId.replace(/^mtc:/i, '');
      const legStops = snapshot.activeLeg.intermediateStops;
      const targetIdx = legStops.findIndex(
        (s) => s.sourceStopId === cleanTarget || s.stopId === targetStopId
      );
      if (targetIdx >= 0 && !tuStopIds.has(cleanTarget)) {
        const laterStopInPrediction = legStops
          .slice(targetIdx + 1)
          .some((s) => tuStopIds.has(s.sourceStopId));
        if (laterStopInPrediction) {
          skippedStop = {
            skipped: true,
            stopName: targetStopName || legStops[targetIdx].stopName,
          };
        }
      }
    }
  }

  // Corridor bus-speed hint gated by SLOW_RATIO (Section 7.4 + Amendment 4)
  let speedHint: JourneySpeedHint | null = null;
  if (!isTerminal && !snapshot.journey.isReplay && snapshot.activeLeg?.mode === 'BUS') {
    const leg = snapshot.activeLeg;
    const legPolyline: Array<[number, number]> =
      leg.shapeCoords && leg.shapeCoords.length >= 2
        ? leg.shapeCoords
        : leg.boardLat != null &&
            leg.boardLon != null &&
            leg.alightLat != null &&
            leg.alightLon != null
          ? [
              [leg.boardLat, leg.boardLon],
              [leg.alightLat, leg.alightLon],
            ]
          : [];
    if (legPolyline.length >= 2) {
      const ratioThreshold = getSlowRatio();
      const anomalies = listRoadSpeedAnomalies({ limit: 150 });
      let lowestRatio = Infinity;
      for (const spd of anomalies) {
        if (spd.speedTypicalKmph <= 0 || spd.coords.length === 0) continue;
        const ratio = spd.speedNowKmph / spd.speedTypicalKmph;
        if (ratio > ratioThreshold) continue;
        const dist = minDistanceGeometryToPolylineMeters(
          {
            rawType: 'LineString',
            centroidLat: spd.coords[0][0],
            centroidLon: spd.coords[0][1],
            points: [],
            lines: [spd.coords],
          },
          legPolyline
        );
        if (dist !== null && dist <= 280 && ratio < lowestRatio) {
          lowestRatio = ratio;
          const fromClean = /^unknown/i.test(spd.fromStopName) ? '' : spd.fromStopName.trim();
          const toClean = /^unknown/i.test(spd.toStopName) ? '' : spd.toStopName.trim();
          const place =
            fromClean && toClean && fromClean !== toClean
              ? `${fromClean} - ${toClean}`
              : fromClean || toClean || leg.boardStopName || '';
          speedHint = {
            place,
            speedNowKmph: Math.round(spd.speedNowKmph),
            speedTypicalKmph: Math.round(spd.speedTypicalKmph),
            severity: spd.severity,
          };
        }
      }
    }
  }

  // Optional bus GPS deviation hint — strictly gated behind ENABLE_DEVIATION_HINT=true (default false)
  let deviationHint: JourneyStatusResponse['deviationHint'] = null;
  if (
    isDeviationHintEnabled() &&
    !isTerminal &&
    !snapshot.journey.isReplay &&
    snapshot.activeLeg?.routeShortName &&
    snapshot.impacts.filter((im) => im.confidence === 'HIGH' || im.confidence === 'MEDIUM').length === 0 &&
    !snapshot.binding.tripId?.startsWith('new-')
  ) {
    const routeNorm = normalizeRouteToken(snapshot.activeLeg.routeShortName);
    const matchedDev = listActiveBusDeviations(50).find(
      (d) => normalizeRouteToken(d.routeShortName) === routeNorm
    );
    if (matchedDev) {
      deviationHint = {
        routeShortName: matchedDev.routeShortName,
        offRouteMeters: Math.round(matchedDev.offRouteMeters),
      };
    }
  }

  // Ghost bus note (Section 12 evidence only, never a claim)
  const ghostNote = Boolean(
    !isTerminal &&
      snapshot.activeLeg?.mode === 'BUS' &&
      snapshot.freshness.rtFeedStatus === 'LIVE' &&
      snapshot.journey.stepState === 'PRE_BOARDING' &&
      snapshot.boarding.candidates.length === 0 &&
      snapshot.binding.mode === 'UNBOUND'
  );

  // Quiet long-running standing diversion note when present on remaining legs
  const longRunningMatch = snapshot.impacts.find(
    (im) =>
      im.incidentLifecycleState !== 'CLEARED_INFERRED' &&
      im.incidentLifecycleState !== 'EXPIRED' &&
      isLongRunningNotice(im)
  );
  const longRunningDiversionNote = longRunningMatch
    ? longRunningMatch.incidentPlace || longRunningMatch.summary
    : null;

  return {
    snapshot,
    alarm,
    skippedStop,
    speedHint,
    deviationHint,
    ghostNote,
    longRunningDiversionNote,
    pollIntervalSec: getPollStatusSec(),
  };
}

export async function getJourneyStatusByToken(
  rawToken: string,
  expectedJourneyId?: string,
  opts: CompanionBuildOptions = {}
): Promise<JourneyStatusResponse | null> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;
  if (expectedJourneyId && journey.id !== expectedJourneyId) return null;
  return buildJourneyStatusById(journey.id, { ...opts, nowSec });
}

export async function updateCompanionAlarm(
  rawToken: string,
  params: {
    enabled: boolean;
    targetStopId?: string | null;
    targetStopName?: string | null;
    stopsBefore?: number | null;
    expectedJourneyId?: string;
    buildOpts?: CompanionBuildOptions;
  }
): Promise<JourneyStatusResponse | null> {
  const nowSec = params.buildOpts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey || (params.expectedJourneyId && journey.id !== params.expectedJourneyId)) return null;

  ensureCompanionStateRow(journey, nowIso);
  const db = getDb();
  const stopsBefore =
    typeof params.stopsBefore === 'number' && Number.isFinite(params.stopsBefore)
      ? Math.max(1, Math.min(5, Math.floor(params.stopsBefore)))
      : COMPANION_CONFIG.getReadyStops;

  db.prepare(
    `UPDATE journey_companion_state
     SET alarm_enabled = ?,
         alarm_target_stop_id = COALESCE(?, alarm_target_stop_id),
         alarm_target_stop_name = COALESCE(?, alarm_target_stop_name),
         alarm_stops_before = ?,
         updated_at = ?
     WHERE journey_id = ?`
  ).run(
    params.enabled ? 1 : 0,
    params.targetStopId ?? null,
    params.targetStopName ?? null,
    stopsBefore,
    nowIso,
    journey.id
  );

  logJourneyEvent(
    journey.id,
    params.enabled ? 'ALARM_ENABLED' : 'ALARM_DISABLED',
    {
      targetStopId: params.targetStopId ?? null,
      targetStopName: params.targetStopName ?? null,
      stopsBefore,
    },
    nowIso
  );

  return buildJourneyStatusById(journey.id, { ...params.buildOpts, nowSec });
}

export function getIncomingBusPreviewForLeg(
  leg: JourneyLeg | undefined,
  rtSnapshot: RealtimeSnapshot | null | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): {
  liveIncomingCount: number;
  liveIncomingPreview: import('../shared/types.ts').JourneyIncomingBusPreview[];
} {
  if (!leg || leg.mode !== 'BUS' || !leg.routeShortName || !rtSnapshot || rtSnapshot.feedStatus === 'UNAVAILABLE') {
    return { liveIncomingCount: 0, liveIncomingPreview: [] };
  }
  const candidates = buildBoardingCandidates({
    leg,
    rtSnapshot,
    depEntry: null,
    nowSec,
  });

  const preview: import('../shared/types.ts').JourneyIncomingBusPreview[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c.vehicleId || seen.has(c.vehicleId)) continue;
    seen.add(c.vehicleId);
    preview.push({
      vehicleId: c.vehicleId,
      tripId: c.tripId,
      routeShortName: c.routeShortName || leg.routeShortName,
      towards: c.headsign || leg.headsign || null,
      inMin: c.inMin,
      predictedClock: c.predictedBoardClock,
      currentStopName: c.currentStopName || c.nextStopName || null,
      stopsAway: c.stopsAway ?? null,
      fixAgeSec: c.fixAgeSec,
      ac: c.ac,
      electric: c.electric,
      lowFloor: c.lowFloor,
      serviceClass: c.serviceClass,
    });
    if (preview.length >= 4) break;
  }

  return {
    liveIncomingCount: seen.size,
    liveIncomingPreview: preview,
  };
}


