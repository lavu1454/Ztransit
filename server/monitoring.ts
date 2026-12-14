import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type {
  ImpactAssessmentRecord,
  ImpactConfidence,
  ImpactEvidence,
  IncidentLifecycleState,
  JourneyLeg,
  JourneyOption,
  LocationCandidate,
  MonitoredJourneyRecord,
  MonitoredJourneySnapshot,
  MonitoredJourneyState,
  ParsedIncidentGeometry,
  RouteVerificationResult,
  StoredIncidentRecord,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  getGeometryBufferMeters,
  getJourneyRetentionHours,
  getMonitorLeadMin,
  getMonitorTailMin,
} from './env.ts';
import {
  DEFAULT_TRAFFIC_CITY,
  getIncidentFeedStatus,
  listStoredIncidents,
  onIncidentsIngested,
  TRAFFIC_ATTRIBUTION,
} from './incidents.ts';
import { resolveProviderRouteTokens } from './routeMapping.ts';
import { getRouteDetail, haversineMeters, sliceShapeBetweenStops } from './transitService.ts';

export const DEFAULT_MONITOR_ATTRIBUTION = TRAFFIC_ATTRIBUTION;

export type MonitorStreamEvent = {
  type: 'connected' | 'journey:updated' | 'impact:updated' | 'incident:lifecycle' | 'feed:status';
  journeyId: string;
  at: string;
  data: unknown;
};

const streamListeners = new Map<string, Set<(evt: MonitorStreamEvent) => void>>();

type SnapshotMultiSourceVerifier = (
  journey: MonitoredJourneyRecord,
  nowSec: number
) => RouteVerificationResult | undefined;

let snapshotMultiSourceVerifier: SnapshotMultiSourceVerifier | null = null;

export function registerSnapshotMultiSourceVerifier(fn: SnapshotMultiSourceVerifier): void {
  snapshotMultiSourceVerifier = fn;
}

export function subscribeJourneyStream(
  journeyId: string,
  listener: (evt: MonitorStreamEvent) => void
): () => void {
  let set = streamListeners.get(journeyId);
  if (!set) {
    set = new Set();
    streamListeners.set(journeyId, set);
  }
  set.add(listener);
  return () => {
    const s = streamListeners.get(journeyId);
    if (s) {
      s.delete(listener);
      if (s.size === 0) streamListeners.delete(journeyId);
    }
  };
}

function emitJourneyStreamEvent(evt: MonitorStreamEvent): void {
  const set = streamListeners.get(evt.journeyId);
  if (!set || set.size === 0) return;
  for (const listener of set) {
    try {
      listener(evt);
    } catch (err) {
      console.error('[ZTransit] SSE listener error:', err);
    }
  }
}

export function notifyActiveJourneyStreams(
  journeyId?: string,
  type: MonitorStreamEvent['type'] = 'journey:updated'
): void {
  const targetIds = journeyId ? [journeyId] : Array.from(streamListeners.keys());
  if (targetIds.length === 0) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();
  for (const id of targetIds) {
    if (!streamListeners.has(id)) continue;
    const snap = getMonitoredJourneySnapshotById(id, nowSec);
    if (snap) {
      emitJourneyStreamEvent({
        type,
        journeyId: id,
        at: nowIso,
        data: snap,
      });
    }
  }
}

export function hashMonitorToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function generateMonitorToken(): string {
  return randomBytes(32).toString('hex');
}

export function normalizeServiceDateIso(serviceDate: string): string {
  const cleaned = serviceDate.trim();
  if (/^\d{8}$/.test(cleaned)) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return cleaned;
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function parseIstDateTimeToUnix(
  serviceDate: string,
  hhmm: string | undefined,
  minRefTs?: number
): number {
  const isoDate = normalizeServiceDateIso(serviceDate);
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((hhmm || '00:00').trim());
  let hour = m ? Number(m[1]) : 0;
  const min = m ? Number(m[2]) : 0;
  const sec = m && m[3] ? Number(m[3]) : 0;
  let dayOffset = 0;
  if (hour >= 24) {
    dayOffset = Math.floor(hour / 24);
    hour = hour % 24;
  }
  const baseIso = `${isoDate}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}+05:30`;
  let ts = Math.floor(Date.parse(baseIso) / 1000);
  if (!Number.isFinite(ts)) {
    ts = Math.floor(Date.now() / 1000);
  }
  ts += dayOffset * 86400;
  if (minRefTs !== undefined && ts < minRefTs) {
    ts += 86400;
  }
  return ts;
}

function projectToLocalMeters(lat: number, lon: number, refLat: number, refLon: number): [number, number] {
  const mPerDegLat = 111_132.95;
  const mPerDegLon = 111_320 * Math.cos((refLat * Math.PI) / 180);
  return [(lon - refLon) * mPerDegLon, (lat - refLat) * mPerDegLat];
}

function pointToSegmentDist2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function orientation(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  const val = (by - ay) * (cx - bx) - (bx - ax) * (cy - by);
  if (Math.abs(val) < 1e-9) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  return (
    bx <= Math.max(ax, cx) + 1e-9 &&
    bx >= Math.min(ax, cx) - 1e-9 &&
    by <= Math.max(ay, cy) + 1e-9 &&
    by >= Math.min(ay, cy) - 1e-9
  );
}

function segmentsIntersect2D(
  a1x: number,
  a1y: number,
  a2x: number,
  a2y: number,
  b1x: number,
  b1y: number,
  b2x: number,
  b2y: number
): boolean {
  const o1 = orientation(a1x, a1y, a2x, a2y, b1x, b1y);
  const o2 = orientation(a1x, a1y, a2x, a2y, b2x, b2y);
  const o3 = orientation(b1x, b1y, b2x, b2y, a1x, a1y);
  const o4 = orientation(b1x, b1y, b2x, b2y, a2x, a2y);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a1x, a1y, b1x, b1y, a2x, a2y)) return true;
  if (o2 === 0 && onSegment(a1x, a1y, b2x, b2y, a2x, a2y)) return true;
  if (o3 === 0 && onSegment(b1x, b1y, a1x, a1y, b2x, b2y)) return true;
  if (o4 === 0 && onSegment(b1x, b1y, a2x, a2y, b2x, b2y)) return true;
  return false;
}

function segmentToSegmentDist2D(
  a1x: number,
  a1y: number,
  a2x: number,
  a2y: number,
  b1x: number,
  b1y: number,
  b2x: number,
  b2y: number
): number {
  if (segmentsIntersect2D(a1x, a1y, a2x, a2y, b1x, b1y, b2x, b2y)) return 0;
  return Math.min(
    pointToSegmentDist2D(a1x, a1y, b1x, b1y, b2x, b2y),
    pointToSegmentDist2D(a2x, a2y, b1x, b1y, b2x, b2y),
    pointToSegmentDist2D(b1x, b1y, a1x, a1y, a2x, a2y),
    pointToSegmentDist2D(b2x, b2y, a1x, a1y, a2x, a2y)
  );
}

export function minDistanceGeometryToPolylineMeters(
  geom: ParsedIncidentGeometry | null,
  polyline: Array<[number, number]>
): number | null {
  if (!geom || polyline.length === 0) return null;
  if (geom.points.length === 0 && geom.lines.length === 0) return null;

  const refLat = polyline[0][0];
  const refLon = polyline[0][1];
  const polyXY = polyline.map(([lat, lon]) => projectToLocalMeters(lat, lon, refLat, refLon));

  let minDist = Infinity;

  for (const [pLat, pLon] of geom.points) {
    const [px, py] = projectToLocalMeters(pLat, pLon, refLat, refLon);
    if (polyXY.length === 1) {
      minDist = Math.min(minDist, Math.hypot(px - polyXY[0][0], py - polyXY[0][1]));
    } else {
      for (let i = 0; i < polyXY.length - 1; i++) {
        minDist = Math.min(
          minDist,
          pointToSegmentDist2D(px, py, polyXY[i][0], polyXY[i][1], polyXY[i + 1][0], polyXY[i + 1][1])
        );
      }
    }
  }

  for (const line of geom.lines) {
    if (line.length === 0) continue;
    const lineXY = line.map(([lat, lon]) => projectToLocalMeters(lat, lon, refLat, refLon));
    if (lineXY.length === 1) {
      const [px, py] = lineXY[0];
      if (polyXY.length === 1) {
        minDist = Math.min(minDist, Math.hypot(px - polyXY[0][0], py - polyXY[0][1]));
      } else {
        for (let i = 0; i < polyXY.length - 1; i++) {
          minDist = Math.min(
            minDist,
            pointToSegmentDist2D(px, py, polyXY[i][0], polyXY[i][1], polyXY[i + 1][0], polyXY[i + 1][1])
          );
        }
      }
      continue;
    }

    for (let j = 0; j < lineXY.length - 1; j++) {
      const [b1x, b1y] = lineXY[j];
      const [b2x, b2y] = lineXY[j + 1];
      if (polyXY.length === 1) {
        minDist = Math.min(
          minDist,
          pointToSegmentDist2D(polyXY[0][0], polyXY[0][1], b1x, b1y, b2x, b2y)
        );
      } else {
        for (let i = 0; i < polyXY.length - 1; i++) {
          minDist = Math.min(
            minDist,
            segmentToSegmentDist2D(
              polyXY[i][0],
              polyXY[i][1],
              polyXY[i + 1][0],
              polyXY[i + 1][1],
              b1x,
              b1y,
              b2x,
              b2y
            )
          );
        }
      }
    }
  }

  if (!Number.isFinite(minDist)) return null;
  return Math.round(minDist * 10) / 10;
}

export function minDistancePointToPolylineMeters(
  lat: number,
  lon: number,
  polyline: Array<[number, number]>
): number | null {
  if (polyline.length === 0) return null;
  const refLat = polyline[0][0];
  const refLon = polyline[0][1];
  const [px, py] = projectToLocalMeters(lat, lon, refLat, refLon);
  const polyXY = polyline.map(([pLat, pLon]) => projectToLocalMeters(pLat, pLon, refLat, refLon));
  if (polyXY.length === 1) {
    return Math.round(Math.hypot(px - polyXY[0][0], py - polyXY[0][1]) * 10) / 10;
  }
  let minDist = Infinity;
  for (let i = 0; i < polyXY.length - 1; i++) {
    minDist = Math.min(
      minDist,
      pointToSegmentDist2D(px, py, polyXY[i][0], polyXY[i][1], polyXY[i + 1][0], polyXY[i + 1][1])
    );
  }
  return Number.isFinite(minDist) ? Math.round(minDist * 10) / 10 : null;
}

export function hydrateJourneyOptionShapes(option: JourneyOption): JourneyOption {
  const hydratedLegs: JourneyLeg[] = option.legs.map((leg) => {
    if (leg.mode !== 'BUS') return leg;
    if (leg.shapeCoords && leg.shapeCoords.length >= 2) return leg;

    const lookupId = leg.canonicalRouteId || leg.routeShortName;
    if (!lookupId) return leg;
    const rd = getRouteDetail(lookupId);
    if (!rd || rd.directions.length === 0) return leg;

    let matchedDir = rd.directions[0];
    let intermediateStops = leg.intermediateStops;
    for (const dir of rd.directions) {
      const bIdx = leg.boardStopId
        ? dir.stops.findIndex((s) => s.sourceStopId === leg.boardStopId)
        : -1;
      const aIdx = leg.alightStopId
        ? dir.stops.findIndex((s) => s.sourceStopId === leg.alightStopId)
        : -1;
      if (bIdx !== -1 && aIdx !== -1 && bIdx <= aIdx) {
        matchedDir = dir;
        if (!intermediateStops) {
          intermediateStops = dir.stops.slice(bIdx, aIdx + 1);
        }
        break;
      }
    }

    const sliced =
      matchedDir.shape.length >= 2
        ? sliceShapeBetweenStops(
            matchedDir.shape,
            leg.boardLat ?? null,
            leg.boardLon ?? null,
            leg.alightLat ?? null,
            leg.alightLon ?? null
          )
        : leg.shapeCoords;

    return {
      ...leg,
      canonicalRouteId: leg.canonicalRouteId || rd.route.id,
      shapeCoords: sliced,
      intermediateStops,
    };
  });

  return {
    ...option,
    legs: hydratedLegs,
  };
}

function getLegPolyline(leg: JourneyLeg): Array<[number, number]> {
  if (leg.shapeCoords && leg.shapeCoords.length >= 2) {
    return leg.shapeCoords;
  }
  const pts: Array<[number, number]> = [];
  if (leg.boardLat != null && leg.boardLon != null) pts.push([leg.boardLat, leg.boardLon]);
  if (leg.alightLat != null && leg.alightLon != null) pts.push([leg.alightLat, leg.alightLon]);
  return pts;
}

export function checkDirectionCompatibility(
  incidentDirection: string | null,
  leg: JourneyLeg
): { check: 'MATCH' | 'MISMATCH' | 'UNKNOWN'; reason: string | null } {
  if (!incidentDirection || !incidentDirection.trim()) {
    return { check: 'UNKNOWN', reason: null };
  }

  const dirText = incidentDirection.trim().toLowerCase();

  // Check cardinal direction vs leg vector
  let cardVec: [number, number] | null = null;
  if (/\bnorthbound\b|\bnorth\b/.test(dirText)) cardVec = [1, 0];
  else if (/\bsouthbound\b|\bsouth\b/.test(dirText)) cardVec = [-1, 0];
  else if (/\beastbound\b|\beast\b/.test(dirText)) cardVec = [0, 1];
  else if (/\bwestbound\b|\bwest\b/.test(dirText)) cardVec = [0, -1];

  if (
    cardVec &&
    leg.boardLat != null &&
    leg.boardLon != null &&
    leg.alightLat != null &&
    leg.alightLon != null
  ) {
    const dist = haversineMeters(leg.boardLat, leg.boardLon, leg.alightLat, leg.alightLon);
    if (dist >= 150) {
      const dLat = (leg.alightLat - leg.boardLat) * 111_132;
      const dLon =
        (leg.alightLon - leg.boardLon) * 111_320 * Math.cos((leg.boardLat * Math.PI) / 180);
      const norm = Math.hypot(dLat, dLon);
      if (norm > 1) {
        const cos = (dLat * cardVec[0] + dLon * cardVec[1]) / norm;
        if (cos < -0.5) {
          return {
            check: 'MISMATCH',
            reason: `Incident direction "${incidentDirection.trim()}" opposes this leg's travel vector`,
          };
        }
        if (cos > 0.5) {
          return {
            check: 'MATCH',
            reason: `Incident direction "${incidentDirection.trim()}" aligns with this leg's travel vector`,
          };
        }
      }
    }
  }

  // Check "Stop A -> Stop B" against intermediateStops order
  const arrowParts = incidentDirection.split(/->|→|\bto\b/i).map((s) => s.trim().toLowerCase());
  if (arrowParts.length === 2 && arrowParts[0].length >= 4 && arrowParts[1].length >= 4) {
    const stops = leg.intermediateStops || [];
    const idxA = stops.findIndex((s) => s.stopName.toLowerCase().includes(arrowParts[0]));
    const idxB = stops.findIndex((s) => s.stopName.toLowerCase().includes(arrowParts[1]));
    if (idxA !== -1 && idxB !== -1) {
      if (idxA > idxB) {
        return {
          check: 'MISMATCH',
          reason: `Incident stretch "${incidentDirection.trim()}" is in the opposite stop sequence`,
        };
      }
      if (idxA < idxB) {
        return {
          check: 'MATCH',
          reason: `Incident stretch "${incidentDirection.trim()}" matches stop sequence`,
        };
      }
    }
  }

  return { check: 'UNKNOWN', reason: null };
}

export interface EvaluatedLegMatch {
  legIndex: number;
  leg: JourneyLeg;
  incident: StoredIncidentRecord;
  confidence: ImpactConfidence;
  summary: string;
  evidence: ImpactEvidence;
}

function buildPassengerImpactSummary(
  confidence: ImpactConfidence,
  incident: StoredIncidentRecord,
  leg: JourneyLeg
): string {
  const routeName = leg.routeShortName || 'your bus';
  const typeWord = incident.type.replace(/_/g, ' ');
  if (incident.lifecycleState === 'CLEARED_INFERRED' || incident.lifecycleState === 'EXPIRED') {
    return `Reported incident near ${incident.place} is no longer listed as active — bus ${routeName} may be usable again (clearance is not confirmed).`;
  }
  if (incident.lifecycleState === 'NOT_RETURNED') {
    return `Reported ${typeWord} near ${incident.place} (affecting bus ${routeName}) is no longer returned as active — clearance is not confirmed.`;
  }
  if (confidence === 'HIGH') {
    return `Reported ${typeWord} near ${incident.place} likely affects bus ${routeName} along your trip stretch.`;
  }
  if (confidence === 'MEDIUM') {
    return `Reported ${typeWord} near ${incident.place} may affect bus ${routeName} on your journey.`;
  }
  return `Reported ${typeWord} near ${incident.place} is nearby on another corridor (logged for analysis only).`;
}

export function computeLegTimeWindows(
  serviceDate: string,
  plannedDepartureTs: number,
  legs: JourneyLeg[]
): Array<{ legIndex: number; startTs: number; endTs: number }> {
  const windows: Array<{ legIndex: number; startTs: number; endTs: number }> = [];
  let cursorTs = plannedDepartureTs;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (leg.mode === 'WALK') {
      const startTs = cursorTs;
      const endTs = cursorTs + Math.max(1, leg.walkMin ?? 3) * 60;
      windows.push({ legIndex: i, startTs, endTs });
      cursorTs = endTs;
    } else {
      const startTs = leg.boardAt
        ? parseIstDateTimeToUnix(serviceDate, leg.boardAt, plannedDepartureTs - 3600)
        : cursorTs;
      const endTs = leg.arriveAt
        ? parseIstDateTimeToUnix(serviceDate, leg.arriveAt, startTs)
        : startTs + 20 * 60;
      windows.push({ legIndex: i, startTs, endTs });
      cursorTs = endTs;
    }
  }
  return windows;
}

export function evaluateItineraryAgainstIncidents(params: {
  option: JourneyOption;
  serviceDate: string;
  plannedDepartureTs: number;
  incidents: StoredIncidentRecord[];
  nowSec: number;
  boardedLegIndex?: number | null;
  bufferMeters?: number;
  ignorePassedCheck?: boolean;
}): EvaluatedLegMatch[] {
  const bufferMeters = params.bufferMeters ?? getGeometryBufferMeters();
  const proximityLogRadiusM = Math.max(bufferMeters * 3, 500);
  const windows = computeLegTimeWindows(
    params.serviceDate,
    params.plannedDepartureTs,
    params.option.legs
  );

  const matches: EvaluatedLegMatch[] = [];

  for (let legIndex = 0; legIndex < params.option.legs.length; legIndex++) {
    const leg = params.option.legs[legIndex];
    if (leg.mode !== 'BUS') continue;

    const win = windows[legIndex];
    const legPassedBySchedule = !params.ignorePassedCheck && win.endTs <= params.nowSec;
    const legPassedByBoarding =
      !params.ignorePassedCheck &&
      params.boardedLegIndex !== null &&
      params.boardedLegIndex !== undefined &&
      legIndex < params.boardedLegIndex;
    const legPassed = legPassedBySchedule || legPassedByBoarding;

    if (legPassed) {
      continue;
    }

    const positionNote =
      params.boardedLegIndex === legIndex
        ? 'Passenger indicated boarding on this leg'
        : win.startTs > params.nowSec
          ? 'Scheduled leg start is in the future'
          : 'Position unconfirmed; leg scheduled end is not yet passed';

    const legPolyline = getLegPolyline(leg);
    const legStopIds = new Set<string>();
    if (leg.boardStopId) legStopIds.add(leg.boardStopId);
    if (leg.alightStopId) legStopIds.add(leg.alightStopId);
    if (leg.boardCanonicalStopId) legStopIds.add(leg.boardCanonicalStopId);
    if (leg.alightCanonicalStopId) legStopIds.add(leg.alightCanonicalStopId);
    for (const s of leg.intermediateStops || []) {
      legStopIds.add(s.sourceStopId);
      legStopIds.add(s.stopId);
    }

    for (const incident of params.incidents) {
      if (incident.lifecycleState === 'CLEARED_INFERRED' || incident.lifecycleState === 'EXPIRED') {
        continue;
      }

      const incStart = incident.startTs ?? Math.floor(Date.parse(incident.firstSeenAt) / 1000);
      const isStillActiveInFeed =
        incident.lifecycleState === 'NEW' ||
        incident.lifecycleState === 'ACTIVE' ||
        incident.lifecycleState === 'NOT_RETURNED';
      const isLongRunningConstruction = isLongRunningConstructionIncident(incident);
      const endPassedWhileStillActive =
        isStillActiveInFeed &&
        incident.endTs !== null &&
        incident.endTs < win.startTs &&
        (Boolean(incident.endReassessedAt) || isLongRunningConstruction);
      const effectiveEndOpen = incident.endTs === null || endPassedWhileStillActive;
      const incEnd = effectiveEndOpen
        ? Number.MAX_SAFE_INTEGER
        : (incident.endTs ?? Number.MAX_SAFE_INTEGER);
      const timeOverlap = incStart <= win.endTs && incEnd >= win.startTs;
      if (!timeOverlap) continue;

      const routeRes = resolveProviderRouteTokens(incident.normalizedRoutes, { persist: false });
      const legShortUpper = (leg.routeShortName || '').trim().toUpperCase();
      const routeMatched = Boolean(
        (leg.canonicalRouteId && routeRes.mappedGtfsRouteIds.has(leg.canonicalRouteId)) ||
          (legShortUpper && routeRes.mappedGtfsShortNames.has(legShortUpper))
      );

      const stopInRange = incident.stopIds.some((sid) => legStopIds.has(sid));
      const minDist = minDistanceGeometryToPolylineMeters(incident.parsedGeometry, legPolyline);
      const geometryIntersects = minDist !== null && minDist <= bufferMeters;
      const dirRes = checkDirectionCompatibility(incident.direction, leg);

      let confidence: ImpactConfidence | null = null;
      if (dirRes.check === 'MISMATCH') {
        if (routeMatched || geometryIntersects) {
          confidence = 'LOW';
        }
      } else if (routeMatched && geometryIntersects) {
        // Chennai HIGH confidence strictly requires time overlap + verified mapped route + geometry intersection (never stop_ids alone)
        confidence = 'HIGH';
      } else if (routeMatched || geometryIntersects) {
        confidence = 'MEDIUM';
      } else if (minDist !== null && minDist <= proximityLogRadiusM) {
        confidence = 'LOW';
      }

      if (!confidence) continue;

      const evidence: ImpactEvidence = {
        timeOverlap: true,
        incidentWindow: {
          startTs: incStart,
          endTs: incident.endTs,
          effectiveEndOpen,
        },
        legWindow: { startTs: win.startTs, endTs: win.endTs },
        routeMatched,
        routeMappingMethod: routeMatched ? routeRes.primaryMethod : null,
        matchedGtfsRouteIds: Array.from(routeRes.mappedGtfsRouteIds),
        unmappedProviderRoutesOnIncident: routeRes.unmappedTokens,
        stopInRange,
        stopMatchingNote:
          'Chennai provider stop_ids do not match local MTC GTFS stop IDs and are never used as a HIGH-confidence condition',
        geometryIntersects,
        minDistanceMeters: minDist,
        bufferMeters,
        directionCheck: dirRes.check,
        directionReason: dirRes.reason,
        legPassed: false,
        positionNote,
      };

      matches.push({
        legIndex,
        leg,
        incident,
        confidence,
        summary: buildPassengerImpactSummary(confidence, incident, leg),
        evidence,
      });
    }
  }

  return matches;
}

export function evaluateJourneyLifecycleState(
  currentState: MonitoredJourneyState,
  plannedDepartureTs: number,
  plannedArrivalTs: number,
  expiresAtTs: number,
  nowSec: number
): MonitoredJourneyState {
  if (nowSec >= expiresAtTs) return 'EXPIRED';
  if (
    currentState === 'CANCELLED' ||
    currentState === 'PAUSED' ||
    currentState === 'COMPLETED' ||
    currentState === 'EXPIRED'
  ) {
    return currentState;
  }
  const leadSec = getMonitorLeadMin() * 60;
  const tailSec = getMonitorTailMin() * 60;
  if (nowSec > plannedArrivalTs + tailSec) {
    return 'COMPLETED';
  }
  if (nowSec >= plannedDepartureTs - leadSec) {
    return 'ACTIVE';
  }
  return 'PLANNED';
}

export function purgeExpiredMonitoredJourneys(nowSec = Math.floor(Date.now() / 1000)): number {
  const db = getDb();
  const info = db
    .prepare(`DELETE FROM monitored_journeys WHERE expires_at_ts <= ?`)
    .run(nowSec);
  return info.changes;
}

function mapMonitoredJourneyRow(r: Record<string, unknown>): MonitoredJourneyRecord {
  const isReplay = Number(r.is_replay) === 1;
  const depTs = Number(r.planned_departure_ts);
  const arrTs = Number(r.planned_arrival_ts);
  return {
    id: String(r.id),
    origin: JSON.parse(String(r.origin_json)) as LocationCandidate,
    destination: JSON.parse(String(r.destination_json)) as LocationCandidate,
    itinerary: JSON.parse(String(r.itinerary_json)) as JourneyOption,
    serviceDate: String(r.service_date),
    plannedDepartureTs: depTs,
    plannedArrivalTs: arrTs,
    plannedDepartureIso: new Date(depTs * 1000).toISOString(),
    plannedArrivalIso: new Date(arrTs * 1000).toISOString(),
    state: String(r.state) as MonitoredJourneyState,
    boardedLegIndex:
      r.boarded_leg_index !== null && r.boarded_leg_index !== undefined
        ? Number(r.boarded_leg_index)
        : null,
    lastKnownLat:
      r.last_known_lat !== null && r.last_known_lat !== undefined ? Number(r.last_known_lat) : null,
    lastKnownLon:
      r.last_known_lon !== null && r.last_known_lon !== undefined ? Number(r.last_known_lon) : null,
    lastPositionAt: r.last_position_at ? String(r.last_position_at) : null,
    consentAt: String(r.consent_at),
    expiresAt: String(r.expires_at),
    version: Number(r.version || 1),
    parentId: r.parent_id ? String(r.parent_id) : null,
    isReplay,
    replayLabel: isReplay ? 'REPLAY — not live' : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function createMonitoredJourney(input: {
  origin: LocationCandidate;
  destination: LocationCandidate;
  option: JourneyOption;
  serviceDate: string;
  consentAccepted: boolean;
  isReplay?: boolean;
  parentId?: string | null;
  version?: number;
  nowSec?: number;
}): { token: string; snapshot: MonitoredJourneySnapshot } {
  if (!input.consentAccepted) {
    throw new Error('Explicit passenger consent is required before monitoring a journey');
  }
  const db = getDb();
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();

  const hydratedOption = hydrateJourneyOptionShapes(input.option);
  const serviceDate = normalizeServiceDateIso(input.serviceDate);
  const depTs = parseIstDateTimeToUnix(serviceDate, hydratedOption.leaveTime);
  const arrTs = parseIstDateTimeToUnix(serviceDate, hydratedOption.arriveTime, depTs);
  const tailSec = getMonitorTailMin() * 60;
  const retentionSec = getJourneyRetentionHours() * 3600;
  const expiresAtTs = Math.max(arrTs + tailSec + retentionSec, nowSec + retentionSec);
  const expiresAtIso = new Date(expiresAtTs * 1000).toISOString();

  const initialState = evaluateJourneyLifecycleState('PLANNED', depTs, arrTs, expiresAtTs, nowSec);
  const id = randomUUID();
  const rawToken = generateMonitorToken();
  const tokenHash = hashMonitorToken(rawToken);
  const isReplay = Boolean(input.isReplay);

  db.prepare(`
    INSERT INTO monitored_journeys (
      id, token_hash, origin_json, destination_json, itinerary_json,
      service_date, planned_departure_ts, planned_arrival_ts, state,
      boarded_leg_index, last_known_lat, last_known_lon, last_position_at,
      consent_at, expires_at_ts, expires_at, version, parent_id, is_replay,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    tokenHash,
    JSON.stringify(input.origin),
    JSON.stringify(input.destination),
    JSON.stringify(hydratedOption),
    serviceDate,
    depTs,
    arrTs,
    initialState,
    nowIso,
    expiresAtTs,
    expiresAtIso,
    input.version ?? 1,
    input.parentId ?? null,
    isReplay ? 1 : 0,
    nowIso,
    nowIso
  );

  reassessJourneyById(id, nowSec);
  const snapshot = getMonitoredJourneySnapshotById(id, nowSec);
  if (!snapshot) {
    throw new Error('Failed to load newly monitored journey');
  }
  return { token: rawToken, snapshot };
}

export function getMonitoredJourneyByToken(
  rawToken: string,
  nowSec = Math.floor(Date.now() / 1000)
): MonitoredJourneyRecord | null {
  purgeExpiredMonitoredJourneys(nowSec);
  const db = getDb();
  const hash = hashMonitorToken(rawToken);
  const row = db
    .prepare(`SELECT * FROM monitored_journeys WHERE token_hash = ?`)
    .get(hash) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapMonitoredJourneyRow(row);
}

export function deleteMonitoredJourneyByToken(rawToken: string): boolean {
  const db = getDb();
  const hash = hashMonitorToken(rawToken);
  const row = db
    .prepare(`SELECT id FROM monitored_journeys WHERE token_hash = ?`)
    .get(hash) as { id: string } | undefined;
  if (!row) return false;
  const info = db.prepare(`DELETE FROM monitored_journeys WHERE id = ?`).run(row.id);
  streamListeners.delete(row.id);
  return info.changes > 0;
}

export function updateMonitoredJourneyControl(
  rawToken: string,
  action: 'pause' | 'resume' | 'cancel' | 'boarded',
  opts?: { legIndex?: number; lat?: number; lon?: number; nowSec?: number }
): MonitoredJourneySnapshot | null {
  const journey = getMonitoredJourneyByToken(rawToken, opts?.nowSec);
  if (!journey) return null;
  const db = getDb();
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowIso = new Date(nowSec * 1000).toISOString();

  if (action === 'pause') {
    db.prepare(`UPDATE monitored_journeys SET state = 'PAUSED', updated_at = ? WHERE id = ?`).run(
      nowIso,
      journey.id
    );
  } else if (action === 'cancel') {
    db.prepare(`UPDATE monitored_journeys SET state = 'CANCELLED', updated_at = ? WHERE id = ?`).run(
      nowIso,
      journey.id
    );
  } else if (action === 'resume') {
    const nextState = evaluateJourneyLifecycleState(
      'ACTIVE',
      journey.plannedDepartureTs,
      journey.plannedArrivalTs,
      Math.floor(Date.parse(journey.expiresAt) / 1000),
      nowSec
    );
    db.prepare(`UPDATE monitored_journeys SET state = ?, updated_at = ? WHERE id = ?`).run(
      nextState,
      nowIso,
      journey.id
    );
  } else if (action === 'boarded') {
    const maxLegIdx = Math.max(0, journey.itinerary.legs.length - 1);
    const rawLegIdx =
      opts?.legIndex !== undefined && Number.isInteger(opts.legIndex) && opts.legIndex >= 0
        ? Math.min(opts.legIndex, maxLegIdx)
        : journey.boardedLegIndex ?? 0;
    const legIdx = Math.max(0, Math.min(rawLegIdx, maxLegIdx));
    const lat = opts?.lat !== undefined && Number.isFinite(opts.lat) ? opts.lat : journey.lastKnownLat;
    const lon = opts?.lon !== undefined && Number.isFinite(opts.lon) ? opts.lon : journey.lastKnownLon;
    const posAt = opts?.lat !== undefined && opts?.lon !== undefined ? nowIso : journey.lastPositionAt;
    db.prepare(
      `UPDATE monitored_journeys
       SET boarded_leg_index = ?, last_known_lat = ?, last_known_lon = ?, last_position_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(legIdx, lat, lon, posAt, nowIso, journey.id);
  }

  reassessJourneyById(journey.id, nowSec);
  const snap = getMonitoredJourneySnapshotById(journey.id, nowSec);
  if (snap) {
    emitJourneyStreamEvent({
      type: 'journey:updated',
      journeyId: journey.id,
      at: nowIso,
      data: snap,
    });
  }
  return snap;
}

export function dismissAssessmentByToken(
  rawToken: string,
  assessmentId?: string,
  nowSec = Math.floor(Date.now() / 1000)
): MonitoredJourneySnapshot | null {
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;
  const db = getDb();
  const nowIso = new Date(nowSec * 1000).toISOString();
  if (assessmentId) {
    db.prepare(
      `UPDATE impact_assessments SET dismissed_at = ? WHERE journey_id = ? AND id = ?`
    ).run(nowIso, journey.id, assessmentId);
  } else {
    db.prepare(
      `UPDATE impact_assessments SET dismissed_at = ? WHERE journey_id = ? AND superseded_at IS NULL`
    ).run(nowIso, journey.id);
  }
  const snap = getMonitoredJourneySnapshotById(journey.id, nowSec);
  if (snap) {
    emitJourneyStreamEvent({
      type: 'impact:updated',
      journeyId: journey.id,
      at: nowIso,
      data: snap,
    });
  }
  return snap;
}

export function reassessJourneyById(
  journeyId: string,
  nowSec = Math.floor(Date.now() / 1000)
): { changed: boolean; stateChanged: boolean; lifecycleFollowUps: number } {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM monitored_journeys WHERE id = ?`)
    .get(journeyId) as Record<string, unknown> | undefined;
  if (!row) return { changed: false, stateChanged: false, lifecycleFollowUps: 0 };

  const journey = mapMonitoredJourneyRow(row);
  const expiresAtTs = Number(row.expires_at_ts);
  const nextState = evaluateJourneyLifecycleState(
    journey.state,
    journey.plannedDepartureTs,
    journey.plannedArrivalTs,
    expiresAtTs,
    nowSec
  );

  const nowIso = new Date(nowSec * 1000).toISOString();
  let stateChanged = false;
  if (nextState !== journey.state) {
    db.prepare(`UPDATE monitored_journeys SET state = ?, updated_at = ? WHERE id = ?`).run(
      nextState,
      nowIso,
      journey.id
    );
    stateChanged = true;
  }

  // Dormant (PLANNED for future day/window), PAUSED, COMPLETED, CANCELLED, EXPIRED do not generate active current alerts
  if (nextState !== 'ACTIVE') {
    if (nextState === 'COMPLETED' || nextState === 'EXPIRED' || nextState === 'CANCELLED') {
      db.prepare(
        `UPDATE impact_assessments SET superseded_at = COALESCE(superseded_at, ?) WHERE journey_id = ? AND superseded_at IS NULL`
      ).run(nowIso, journey.id);
    }
    return { changed: stateChanged, stateChanged, lifecycleFollowUps: 0 };
  }

  // Load candidate incidents strictly matching replay flag (never mix live and replay!)
  const poolIncidents = listStoredIncidents({
    city: DEFAULT_TRAFFIC_CITY,
    includeCleared: true,
    includeReplay: journey.isReplay,
    limit: 300,
  }).filter((inc) => inc.isReplay === journey.isReplay);

  const activeOrNotReturned = poolIncidents.filter(
    (inc) =>
      inc.lifecycleState === 'NEW' ||
      inc.lifecycleState === 'ACTIVE' ||
      inc.lifecycleState === 'NOT_RETURNED'
  );
  const incidentById = new Map(poolIncidents.map((inc) => [inc.id, inc]));

  const evaluated = evaluateItineraryAgainstIncidents({
    option: journey.itinerary,
    serviceDate: journey.serviceDate,
    plannedDepartureTs: journey.plannedDepartureTs,
    incidents: activeOrNotReturned,
    nowSec,
    boardedLegIndex: journey.boardedLegIndex,
  });

  const existingRows = db
    .prepare(`SELECT * FROM impact_assessments WHERE journey_id = ?`)
    .all(journey.id) as Array<Record<string, unknown>>;

  const existingByKey = new Map<string, Record<string, unknown>>();
  for (const er of existingRows) {
    existingByKey.set(`${String(er.incident_id)}:${Number(er.leg_index)}`, er);
  }

  const incidentHashRows = db
    .prepare(`SELECT id, content_hash FROM incidents WHERE city = ? AND is_replay = ?`)
    .all(DEFAULT_TRAFFIC_CITY, journey.isReplay ? 1 : 0) as Array<{
    id: string;
    content_hash: string;
  }>;
  const hashByIncidentId = new Map(incidentHashRows.map((x) => [x.id, x.content_hash]));

  const seenKeys = new Set<string>();
  let changed = stateChanged;
  let lifecycleFollowUps = 0;

  const upsertStmt = db.prepare(`
    INSERT INTO impact_assessments (
      id, journey_id, incident_id, leg_index, leg_id, confidence,
      incident_lifecycle_state, incident_content_hash, summary, evidence_json,
      assessed_at, notified_at, dismissed_at, superseded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(journey_id, incident_id, leg_index) DO UPDATE SET
      confidence = excluded.confidence,
      incident_lifecycle_state = excluded.incident_lifecycle_state,
      incident_content_hash = excluded.incident_content_hash,
      summary = excluded.summary,
      evidence_json = excluded.evidence_json,
      assessed_at = excluded.assessed_at,
      notified_at = excluded.notified_at,
      dismissed_at = excluded.dismissed_at,
      superseded_at = NULL
  `);

  db.transaction(() => {
    for (const match of evaluated) {
      const key = `${match.incident.id}:${match.legIndex}`;
      seenKeys.add(key);
      const prev = existingByKey.get(key);
      const contentHash = hashByIncidentId.get(match.incident.id) || '';

      const prevLifecycle = prev ? String(prev.incident_lifecycle_state) : '';
      const bothActiveStates =
        (prevLifecycle === 'NEW' || prevLifecycle === 'ACTIVE') &&
        (match.incident.lifecycleState === 'NEW' || match.incident.lifecycleState === 'ACTIVE');

      const sameMaterialAlert =
        prev &&
        String(prev.confidence) === match.confidence &&
        String(prev.incident_content_hash) === contentHash &&
        (prevLifecycle === match.incident.lifecycleState || bothActiveStates) &&
        prev.superseded_at === null;

      // Avoid duplicate banners or clearing dismissed_at if unchanged; DO notify when REAPPEARED/UPDATED/NOT_RETURNED
      const notifiedAt = sameMaterialAlert
        ? prev.notified_at
          ? String(prev.notified_at)
          : nowIso
        : match.confidence === 'LOW'
          ? null
          : nowIso;
      const dismissedAt = sameMaterialAlert && prev.dismissed_at ? String(prev.dismissed_at) : null;

      if (!sameMaterialAlert) {
        changed = true;
        if (
          prev &&
          String(prev.incident_lifecycle_state) !== match.incident.lifecycleState
        ) {
          lifecycleFollowUps++;
        }
      }

      upsertStmt.run(
        prev ? String(prev.id) : randomUUID(),
        journey.id,
        match.incident.id,
        match.legIndex,
        match.leg.legId,
        match.confidence,
        match.incident.lifecycleState,
        contentHash,
        match.summary,
        JSON.stringify(match.evidence),
        nowIso,
        notifiedAt,
        dismissedAt
      );
    }

    // Reassess existing assessments not present in current evaluated active matches
    // (either incident became CLEARED_INFERRED/EXPIRED or leg has now passed)
    for (const prev of existingRows) {
      const key = `${String(prev.incident_id)}:${Number(prev.leg_index)}`;
      if (seenKeys.has(key)) continue;

      const inc = incidentById.get(String(prev.incident_id));
      const leg = journey.itinerary.legs[Number(prev.leg_index)];

      if (inc && (inc.lifecycleState === 'CLEARED_INFERRED' || inc.lifecycleState === 'EXPIRED')) {
        const alreadyRecordedClear =
          String(prev.incident_lifecycle_state) === inc.lifecycleState;
        const routeName = leg?.routeShortName || 'your bus';
        const clearSummary = `Reported incident near ${inc.place} is no longer listed as active — your original route (${routeName}) may be usable again (clearance is not confirmed).`;
        if (!alreadyRecordedClear) {
          changed = true;
          lifecycleFollowUps++;
          db.prepare(
            `UPDATE impact_assessments
             SET incident_lifecycle_state = ?,
                 summary = ?,
                 assessed_at = ?,
                 notified_at = ?,
                 dismissed_at = NULL
             WHERE id = ?`
          ).run(inc.lifecycleState, clearSummary, nowIso, nowIso, String(prev.id));
        }
      } else if (prev.superseded_at === null) {
        db.prepare(
          `UPDATE impact_assessments SET superseded_at = ?, assessed_at = ? WHERE id = ?`
        ).run(nowIso, nowIso, String(prev.id));
        changed = true;
      }
    }
  })();

  return { changed, stateChanged, lifecycleFollowUps };
}

export function getMonitoredJourneySnapshotById(
  journeyId: string,
  nowSec = Math.floor(Date.now() / 1000)
): MonitoredJourneySnapshot | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM monitored_journeys WHERE id = ?`)
    .get(journeyId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const journey = mapMonitoredJourneyRow(row);
  const feedStatus = getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY, nowSec * 1000);

  const multiSourceVerification = snapshotMultiSourceVerifier
    ? snapshotMultiSourceVerifier(journey, nowSec)
    : undefined;

  if (journey.state !== 'ACTIVE') {
    return {
      journey,
      feedStatus,
      impacts: [],
      activeAlertCount: 0,
      highestConfidence: null,
      consolidatedBanner: null,
      ...(multiSourceVerification ? { multiSourceVerification } : {}),
    };
  }

  const rows = db
    .prepare(
      `SELECT ia.*, i.place, i.type, i.text, i.start_ts, i.end_ts, i.source_url,
              i.agency, i.first_seen_at, i.is_replay
       FROM impact_assessments ia
       JOIN incidents i ON i.id = ia.incident_id
       WHERE ia.journey_id = ? AND ia.superseded_at IS NULL
       ORDER BY CASE ia.confidence WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END ASC, ia.assessed_at DESC`
    )
    .all(journey.id) as Array<Record<string, unknown>>;

  const impacts: ImpactAssessmentRecord[] = rows.map((r) => {
    const legIdx = Number(r.leg_index);
    const leg = journey.itinerary.legs[legIdx];
    const startTs = r.start_ts !== null && r.start_ts !== undefined ? Number(r.start_ts) : null;
    const endTs = r.end_ts !== null && r.end_ts !== undefined ? Number(r.end_ts) : null;
    const lifecycleState = String(r.incident_lifecycle_state) as IncidentLifecycleState;
    const isReplay = Number(r.is_replay) === 1;

    const lifecycleLabel =
      lifecycleState === 'NOT_RETURNED'
        ? 'No longer returned as active — clearance not confirmed'
        : lifecycleState === 'CLEARED_INFERRED'
          ? 'Reported incident no longer listed as active'
          : lifecycleState === 'EXPIRED'
            ? 'Reported incident window passed and no longer listed as active'
            : lifecycleState === 'NEW'
              ? 'Reported incident (new)'
              : 'Reported incident (active)';

    return {
      id: String(r.id),
      journeyId: String(r.journey_id),
      incidentId: String(r.incident_id),
      legIndex: legIdx,
      legId: String(r.leg_id),
      confidence: String(r.confidence) as ImpactConfidence,
      incidentLifecycleState: lifecycleState,
      incidentLifecycleLabel: lifecycleLabel,
      incidentPlace: String(r.place),
      incidentType: String(r.type),
      incidentText: String(r.text),
      incidentStartIso: startTs ? new Date(startTs * 1000).toISOString() : null,
      incidentEndIso: endTs ? new Date(endTs * 1000).toISOString() : null,
      incidentSourceUrl: r.source_url ? String(r.source_url) : null,
      incidentAgency: String(r.agency),
      incidentFirstSeenAt: String(r.incident_first_seen_at),
      affectedRouteShortName: leg?.routeShortName || null,
      summary: String(r.summary),
      evidence: JSON.parse(String(r.evidence_json)) as ImpactEvidence,
      assessedAt: String(r.assessed_at),
      notifiedAt: r.notified_at ? String(r.notified_at) : null,
      dismissedAt: r.dismissed_at ? String(r.dismissed_at) : null,
      supersededAt: r.superseded_at ? String(r.superseded_at) : null,
      isReplay,
      replayLabel: isReplay ? 'REPLAY — not live' : null,
    };
  });

  // Passenger-visible alerts strictly exclude LOW confidence and dismissed assessments
  const visibleAlerts = impacts.filter((im) => im.confidence !== 'LOW' && !im.dismissedAt);
  const activeIncidents = visibleAlerts.filter(
    (im) =>
      im.incidentLifecycleState !== 'CLEARED_INFERRED' &&
      im.incidentLifecycleState !== 'EXPIRED'
  );
  const clearedFollowUps = visibleAlerts.filter(
    (im) =>
      im.incidentLifecycleState === 'CLEARED_INFERRED' ||
      im.incidentLifecycleState === 'EXPIRED'
  );

  let highestConfidence: ImpactConfidence | null = null;
  if (activeIncidents.some((a) => a.confidence === 'HIGH')) highestConfidence = 'HIGH';
  else if (activeIncidents.some((a) => a.confidence === 'MEDIUM')) highestConfidence = 'MEDIUM';

  let consolidatedBanner: MonitoredJourneySnapshot['consolidatedBanner'] = null;
  if (activeIncidents.length > 0) {
    const distinctPlaces = Array.from(new Set(activeIncidents.map((a) => a.incidentPlace)));
    const distinctRoutes = Array.from(
      new Set(activeIncidents.map((a) => a.affectedRouteShortName).filter(Boolean))
    );
    const distinctIncidentCount = new Set(activeIncidents.map((a) => a.incidentId)).size;
    const hasNotReturned = activeIncidents.some(
      (a) => a.incidentLifecycleState === 'NOT_RETURNED'
    );
    consolidatedBanner = {
      title:
        distinctIncidentCount === 1
          ? 'Possible disruption on your journey'
          : `${distinctIncidentCount} reported disruptions may affect your journey`,
      subtitle: `${distinctPlaces.slice(0, 2).join(', ')} · Bus ${distinctRoutes.join(', ') || 'route'} may be affected`,
      impactLabel:
        highestConfidence === 'HIGH'
          ? 'Likely affected (HIGH)'
          : 'May be affected (MEDIUM)',
      delayLabel: 'Delay: unknown',
      incidentUpdatedIso: feedStatus.sourceUpdatedIso || activeIncidents[0].assessedAt,
      incidentCount: distinctIncidentCount,
      hasFollowUpNotice: hasNotReturned,
      followUpMessage: hasNotReturned
        ? 'At least one incident is no longer returned as active — clearance is not confirmed.'
        : null,
      isReplay: journey.isReplay,
      replayLabel: journey.replayLabel,
    };
  } else if (clearedFollowUps.length > 0) {
    const distinctClearedCount = new Set(clearedFollowUps.map((a) => a.incidentId)).size;
    consolidatedBanner = {
      title: 'Reported incident no longer listed as active',
      subtitle: clearedFollowUps[0].summary,
      impactLabel: 'Original route may be usable again',
      delayLabel: 'Clearance not confirmed by road authorities',
      incidentUpdatedIso: feedStatus.sourceUpdatedIso || clearedFollowUps[0].assessedAt,
      incidentCount: distinctClearedCount,
      hasFollowUpNotice: true,
      followUpMessage: 'Reported incident no longer listed as active.',
      isReplay: journey.isReplay,
      replayLabel: journey.replayLabel,
    };
  }

  return {
    journey,
    feedStatus,
    impacts,
    activeAlertCount: visibleAlerts.length,
    highestConfidence,
    consolidatedBanner,
    ...(multiSourceVerification ? { multiSourceVerification } : {}),
  };
}

export function getMonitoredJourneySnapshotByToken(
  rawToken: string,
  nowSec = Math.floor(Date.now() / 1000)
): MonitoredJourneySnapshot | null {
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;
  reassessJourneyById(journey.id, nowSec);
  return getMonitoredJourneySnapshotById(journey.id, nowSec);
}

export function reassessAllMonitoredJourneys(opts?: {
  isReplay?: boolean;
  nowSec?: number;
}): { reassessedCount: number; updatedCount: number } {
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  purgeExpiredMonitoredJourneys(nowSec);
  const db = getDb();

  const clauses = [`state IN ('PLANNED', 'ACTIVE')`];
  const params: Array<number> = [];
  if (opts?.isReplay !== undefined) {
    clauses.push(`is_replay = ?`);
    params.push(opts.isReplay ? 1 : 0);
  }

  const rows = db
    .prepare(`SELECT id FROM monitored_journeys WHERE ${clauses.join(' AND ')}`)
    .all(...params) as Array<{ id: string }>;

  let updatedCount = 0;
  const nowIso = new Date(nowSec * 1000).toISOString();

  const feedStatusNow = getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY, nowSec * 1000);

  for (const row of rows) {
    const res = reassessJourneyById(row.id, nowSec);
    if (res.changed) {
      updatedCount++;
      const snap = getMonitoredJourneySnapshotById(row.id, nowSec);
      if (snap) {
        emitJourneyStreamEvent({
          type: res.lifecycleFollowUps > 0 ? 'incident:lifecycle' : 'impact:updated',
          journeyId: row.id,
          at: nowIso,
          data: snap,
        });
      }
    } else if (feedStatusNow.feedStatus !== 'CURRENT' && streamListeners.has(row.id)) {
      // Ensure connected passengers immediately see STALE / UNAVAILABLE feed status rather than a stale green check
      const snap = getMonitoredJourneySnapshotById(row.id, nowSec);
      if (snap) {
        emitJourneyStreamEvent({
          type: 'feed:status',
          journeyId: row.id,
          at: nowIso,
          data: snap,
        });
      }
    }
  }

  return { reassessedCount: rows.length, updatedCount };
}

export function isLongRunningConstructionIncident(incident: StoredIncidentRecord): boolean {
  if (
    incident.startTs !== null &&
    incident.endTs !== null &&
    incident.endTs - incident.startTs >= 14 * 86400
  ) {
    return true;
  }
  return /\b(construction|flyover|bridge|metro\s+work|road\s*work|works|redevelopment|rail\s+overbridge|rob)\b/i.test(
    `${incident.type} ${incident.text}`
  );
}

let listenerRegistered = false;
export function registerMonitoringIncidentHooks(): void {
  if (listenerRegistered) return;
  listenerRegistered = true;
  onIncidentsIngested(({ isReplay }) => {
    reassessAllMonitoredJourneys({ isReplay });
  });
}
