import type {
  AlternativeVerificationCode,
  AlternativeVerificationResponse,
  BusDeviationEventRecord,
  BusDeviationsSnapshotStatus,
  CandidateAlternativeVerification,
  ImpactConfidence,
  IncidentFeedFreshnessStatus,
  JourneyOption,
  JourneyPlanResponse,
  LocationCandidate,
  MonitoredJourneyRecord,
  MonitoredJourneySnapshot,
  NormalizedDisruptionSignal,
  OverpassConstructionRecord,
  OverpassStatus,
  RoadSpeedAnomalyRecord,
  RoadSpeedsSnapshotStatus,
  SignalConfidenceTier,
  StoredIncidentRecord,
  TransitAlert,
  VerifiedAlternativeOption,
} from '../shared/types.ts';
import { getBusDeviationsStatus, listActiveBusDeviations } from './busDeviations.ts';
import { getDb } from './db.ts';
import { getGeometryBufferMeters, getMaxReplanCalls } from './env.ts';
import {
  DEFAULT_TRAFFIC_CITY,
  getIncidentFeedStatus,
  listStoredIncidents,
} from './incidents.ts';
import {
  computeLegTimeWindows,
  createMonitoredJourney,
  evaluateItineraryAgainstIncidents,
  getMonitoredJourneyByToken,
  hydrateJourneyOptionShapes,
  isLongRunningConstructionIncident,
  minDistanceGeometryToPolylineMeters,
  minDistancePointToPolylineMeters,
  parseIstDateTimeToUnix,
} from './monitoring.ts';
import { resolveProviderRouteTokens } from './routeMapping.ts';
import {
  getOverpassStatus,
  getRawSpeedSegmentsInMemory,
  getRoadSpeedsStatus,
  listOverpassConstructionWays,
  listRoadSpeedAnomalies,
  type RawSpeedSegment,
} from './trafficSpeeds.ts';
import { haversineMeters, planJourney, searchStops } from './transitService.ts';

export type PlannerFn = (params: {
  from: LocationCandidate;
  to: LocationCandidate;
  date?: string;
  time?: string;
}) => Promise<JourneyPlanResponse>;

function formatUnixToIstHhmm(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function summarizeOptionRoutes(opt: JourneyOption): string {
  const routes = opt.legs
    .filter((l) => l.mode !== 'WALK')
    .map((l) => (l.mode === 'METRO' ? `Metro ${l.routeShortName || ''}`.trim() : l.routeShortName || l.mode))
    .filter(Boolean);
  return routes.length > 0 ? `Transit ${routes.join(' → ')}` : `Walk (${opt.totalMin} min)`;
}

function optionSignature(opt: JourneyOption): string {
  return opt.legs
    .map((l) =>
      l.mode === 'WALK'
        ? `W:${l.walkMin || 0}`
        : `${l.mode}:${l.routeShortName || ''}:${l.boardStopId || ''}:${l.alightStopId || ''}:${l.boardAt || ''}`
    )
    .join('|');
}

function checkBusLegRouteMapping(leg: JourneyOption['legs'][number]): {
  mapped: boolean;
  resolvedRouteId: string | null;
} {
  const db = getDb();
  if (leg.canonicalRouteId) {
    const exactRow = db
      .prepare(`SELECT id FROM routes WHERE id = ? LIMIT 1`)
      .get(leg.canonicalRouteId) as { id: string } | undefined;
    if (exactRow) {
      return { mapped: true, resolvedRouteId: exactRow.id };
    }
  }
  const short = (leg.routeShortName || '').trim();
  if (!short) {
    return { mapped: false, resolvedRouteId: null };
  }
  const res = resolveProviderRouteTokens([short], { persist: false });
  if (res.mappedGtfsRouteIds.size > 0) {
    return { mapped: true, resolvedRouteId: Array.from(res.mappedGtfsRouteIds)[0] };
  }
  return { mapped: false, resolvedRouteId: null };
}

function verificationPriorityRank(code: AlternativeVerificationCode): number {
  switch (code) {
    case 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES':
      return 1;
    case 'UNVERIFIED_INSUFFICIENT_COVERAGE':
      return 2;
    case 'STALE_SOURCE_UNAVAILABLE':
      return 3;
    case 'LIKELY_DISRUPTION':
      return 4;
    case 'KNOWN_DISRUPTION':
      return 5;
  }
}

export function resolveReplanAnchor(
  journey: MonitoredJourneyRecord,
  nowSec: number,
  userPos?: { lat: number; lon: number }
): {
  origin: LocationCandidate;
  requestedTime: string;
  requestedTs: number;
  note: string;
} {
  const nowHhmm = formatUnixToIstHhmm(nowSec);
  const windows = computeLegTimeWindows(
    journey.serviceDate,
    journey.plannedDepartureTs,
    journey.itinerary.legs
  );

  // If user explicitly supplied current live position, anchor at nearest stop >= now (never behind them)
  if (userPos && Number.isFinite(userPos.lat) && Number.isFinite(userPos.lon)) {
    const nearest = searchStops('', { lat: userPos.lat, lon: userPos.lon, feedId: 'mtc', limit: 1 });
    if (nearest.length > 0) {
      const s = nearest[0];
      const distM = Math.round(haversineMeters(userPos.lat, userPos.lon, s.stopLat, s.stopLon));
      return {
        origin: {
          id: s.id,
          feedId: s.feedId,
          sourceStopId: s.sourceStopId,
          name: s.stopName,
          lat: s.stopLat,
          lon: s.stopLon,
          kind: 'gtfs_stop',
          source: 'Current nearest MTC stop',
          confidence: 'high',
          subtitle: `${distM} m from current position`,
        },
        requestedTime: nowHhmm,
        requestedTs: nowSec,
        note: `Replanned from your nearest stop (${s.stopName}, ${distM} m away) at ${nowHhmm}`,
      };
    }
  }

  // If journey hasn't departed yet, keep original origin (at max of plannedDeparture or now)
  if (journey.boardedLegIndex === null && nowSec <= journey.plannedDepartureTs) {
    return {
      origin: journey.origin,
      requestedTime: journey.itinerary.leaveTime || formatUnixToIstHhmm(journey.plannedDepartureTs),
      requestedTs: journey.plannedDepartureTs,
      note: `Replanned from origin (${journey.origin.name}) for departure at ${journey.itinerary.leaveTime}`,
    };
  }

  // Find the next valid unpassed stop ahead of the passenger (never backward!)
  const legs = journey.itinerary.legs;
  const boardedIdx = journey.boardedLegIndex;

  if (boardedIdx !== null && boardedIdx >= 0) {
    for (let i = boardedIdx + 1; i < legs.length; i++) {
      const leg = legs[i];
      if (leg.mode === 'BUS' && leg.boardLat != null && leg.boardLon != null) {
        const legWin = windows[i];
        const anchorTs = Math.max(nowSec, legWin.startTs);
        const anchorTime = formatUnixToIstHhmm(anchorTs);
        return {
          origin: {
            id: leg.boardCanonicalStopId || `stop:${leg.boardStopId || i}`,
            feedId: 'mtc',
            sourceStopId: leg.boardStopId,
            name: leg.boardStopName || journey.origin.name,
            lat: leg.boardLat,
            lon: leg.boardLon,
            kind: 'gtfs_stop',
            source: 'Next transfer stop',
            confidence: 'high',
          },
          requestedTime: anchorTime,
          requestedTs: anchorTs,
          note: `Already boarded leg ${boardedIdx + 1}; replanning forward from transfer stop ${leg.boardStopName || 'next stop'} at ${anchorTime}`,
        };
      }
    }

    const boardedLeg = legs[boardedIdx];
    if (boardedLeg?.alightLat != null && boardedLeg?.alightLon != null) {
      const legWin = windows[boardedIdx];
      const anchorTs = Math.max(nowSec, legWin.endTs);
      const anchorTime = formatUnixToIstHhmm(anchorTs);
      return {
        origin: {
          id: boardedLeg.alightCanonicalStopId || `stop:${boardedLeg.alightStopId || boardedIdx}`,
          feedId: 'mtc',
          sourceStopId: boardedLeg.alightStopId,
          name: boardedLeg.alightStopName || journey.destination.name,
          lat: boardedLeg.alightLat,
          lon: boardedLeg.alightLon,
          kind: 'gtfs_stop',
          source: 'Alighting stop ahead',
          confidence: 'high',
        },
        requestedTime: anchorTime,
        requestedTs: anchorTs,
        note: `Already on final bus leg; forward replanning anchored at ${boardedLeg.alightStopName || 'alighting stop'}`,
      };
    }
  }

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const legWin = windows[i];
    if (leg.mode === 'BUS' && legWin.endTs > nowSec && leg.boardLat != null && leg.boardLon != null) {
      const anchorTs = Math.max(nowSec, legWin.startTs);
      const anchorTime = formatUnixToIstHhmm(anchorTs);
      return {
        origin: {
          id: leg.boardCanonicalStopId || `stop:${leg.boardStopId || i}`,
          feedId: 'mtc',
          sourceStopId: leg.boardStopId,
          name: leg.boardStopName || journey.origin.name,
          lat: leg.boardLat,
          lon: leg.boardLon,
          kind: 'gtfs_stop',
          source: 'Next unpassed boarding stop',
          confidence: 'high',
        },
        requestedTime: anchorTime,
        requestedTs: anchorTs,
        note: `Replanned from next unpassed stop (${leg.boardStopName || journey.origin.name}) at ${anchorTime}`,
      };
    }
  }

  return {
    origin: journey.origin,
    requestedTime: nowHhmm,
    requestedTs: nowSec,
    note: `Replanned from ${journey.origin.name} at ${nowHhmm}`,
  };
}

export interface GenerateAlternativesOptions {
  nowSec?: number;
  userLat?: number;
  userLon?: number;
  plannerFn?: PlannerFn;
  busDeviations?: BusDeviationEventRecord[];
  speedAnomalies?: RoadSpeedAnomalyRecord[];
  rawSpeedSegments?: RawSpeedSegment[];
  overpassWays?: OverpassConstructionRecord[];
  cmrlAlerts?: TransitAlert[];
  extraSignals?: NormalizedDisruptionSignal[];
  extraSourceFreshness?: CandidateAlternativeVerification['sourceFreshness'];
  feedStatusOverride?: IncidentFeedFreshnessStatus;
  speedsStatusOverride?: RoadSpeedsSnapshotStatus;
  deviationsStatusOverride?: BusDeviationsSnapshotStatus;
  overpassStatusOverride?: OverpassStatus;
}

export async function generateAndVerifyAlternatives(
  rawToken: string,
  opts?: GenerateAlternativesOptions
): Promise<AlternativeVerificationResponse | null> {
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;
  const nowIso = new Date(nowMs).toISOString();
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;

  const planner = opts?.plannerFn ?? planJourney;
  const maxCalls = getMaxReplanCalls();
  const bufferMeters = getGeometryBufferMeters();
  const feedStatus = opts?.feedStatusOverride ?? getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY, nowMs);
  const speedsStatus = opts?.speedsStatusOverride ?? getRoadSpeedsStatus(nowMs);
  const devStatus = opts?.deviationsStatusOverride ?? getBusDeviationsStatus();
  const overpassStatus = opts?.overpassStatusOverride ?? getOverpassStatus(nowMs);

  const userPos =
    opts?.userLat !== undefined &&
    opts?.userLon !== undefined &&
    Number.isFinite(opts.userLat) &&
    Number.isFinite(opts.userLon)
      ? { lat: opts.userLat, lon: opts.userLon }
      : undefined;

  const anchor = resolveReplanAnchor(journey, nowSec, userPos);

  // Load current incidents strictly matching journey.isReplay
  const activeIncidents: StoredIncidentRecord[] = listStoredIncidents({
    city: DEFAULT_TRAFFIC_CITY,
    includeCleared: false,
    includeReplay: journey.isReplay,
    limit: 300,
  }).filter((inc) => inc.isReplay === journey.isReplay);

  const activeDeviations =
    opts?.busDeviations ?? (journey.isReplay ? [] : listActiveBusDeviations());
  const allSpeedAnomalies =
    opts?.speedAnomalies ?? (journey.isReplay ? [] : listRoadSpeedAnomalies());
  const rawSpeedSegments =
    opts?.rawSpeedSegments ?? (journey.isReplay ? [] : getRawSpeedSegmentsInMemory());
  const overpassWays =
    opts?.overpassWays ?? (journey.isReplay ? [] : listOverpassConstructionWays());
  const cmrlAlerts = opts?.cmrlAlerts ?? [];
  const extraSignals = journey.isReplay ? [] : opts?.extraSignals ?? [];

  // Identify affected stretches & incidents on the original journey so we NEVER accept an alternative that reuses the same affected stretch
  const originalMatches = evaluateItineraryAgainstIncidents({
    option: journey.itinerary,
    serviceDate: journey.serviceDate,
    plannedDepartureTs: journey.plannedDepartureTs,
    incidents: activeIncidents,
    nowSec,
    boardedLegIndex: journey.boardedLegIndex,
    bufferMeters,
  }).filter((m) => m.confidence === 'HIGH' || m.confidence === 'MEDIUM');

  const affectedOriginalStretches = originalMatches.map((m) => ({
    routeShortName: (m.leg.routeShortName || '').trim().toUpperCase(),
    boardStopId: m.leg.boardStopId || null,
    alightStopId: m.leg.alightStopId || null,
    incident: m.incident,
  }));

  // Nearby alternative stops within 150m - 700m walking distance
  const nearbyStops = searchStops('', {
    lat: anchor.origin.lat,
    lon: anchor.origin.lon,
    feedId: 'mtc',
    limit: 12,
  })
    .map((s) => ({
      stop: s,
      distM: haversineMeters(anchor.origin.lat, anchor.origin.lon, s.stopLat, s.stopLon),
    }))
    .filter(
      (x) =>
        x.stop.sourceStopId !== anchor.origin.sourceStopId &&
        x.distM >= 150 &&
        x.distM <= 700
    )
    .slice(0, 2);

  type CandidateBundle = {
    option: JourneyOption;
    isLaterDeparture: boolean;
    replanOriginName: string;
    plannerTime: string;
  };

  const collectedCandidates: CandidateBundle[] = [];
  const seenSigs = new Set<string>();
  let plannerCallsUsed = 0;

  const runPlannerCall = async (
    callOrigin: LocationCandidate,
    callTime: string,
    isLaterDeparture: boolean
  ) => {
    if (plannerCallsUsed >= maxCalls) return;
    plannerCallsUsed++;
    try {
      const planRes = await planner({
        from: callOrigin,
        to: journey.destination,
        date: journey.serviceDate,
        time: callTime,
      });
      for (const opt of planRes.options || []) {
        const sig = optionSignature(opt);
        if (seenSigs.has(sig)) continue;
        seenSigs.add(sig);
        collectedCandidates.push({
          option: opt,
          isLaterDeparture,
          replanOriginName: callOrigin.name,
          plannerTime: callTime,
        });
      }
    } catch (err) {
      console.error('[ZTransit] Reroute planner call warning:', err);
    }
  };

  // Call 1: primary valid anchor at current/planned time
  await runPlannerCall(anchor.origin, anchor.requestedTime, false);

  // Calls 2..3: up to 2 nearby alternative stops within walking range
  for (const nb of nearbyStops) {
    if (plannerCallsUsed >= maxCalls - 1 && collectedCandidates.length === 0) {
      break;
    }
    if (plannerCallsUsed >= maxCalls) break;
    await runPlannerCall(
      {
        id: nb.stop.id,
        feedId: nb.stop.feedId,
        sourceStopId: nb.stop.sourceStopId,
        name: nb.stop.stopName,
        lat: nb.stop.stopLat,
        lon: nb.stop.stopLon,
        kind: 'gtfs_stop',
        source: `Nearby stop (${Math.round(nb.distM)} m walk)`,
        confidence: 'high',
      },
      anchor.requestedTime,
      false
    );
  }

  // Call 4 (if budget remains): explicit "+30 min later departure" option
  if (plannerCallsUsed < maxCalls) {
    const laterTs = anchor.requestedTs + 30 * 60;
    const laterTime = formatUnixToIstHhmm(laterTs);
    await runPlannerCall(anchor.origin, laterTime, true);
  }

  const origArrTs = journey.plannedArrivalTs;
  const alternatives: Array<{ item: VerifiedAlternativeOption; candArrTs: number }> = [];
  const uncertainAlternatives: Array<{ item: VerifiedAlternativeOption; candArrTs: number }> = [];
  const affectedAlternatives: Array<{ item: VerifiedAlternativeOption; candArrTs: number }> = [];
  const rejectedReasons: AlternativeVerificationResponse['rejectedReasons'] = [];

  // Source freshness & availability evaluation
  const telemetryPolledOrLive =
    !opts?.plannerFn ||
    opts?.speedsStatusOverride !== undefined ||
    opts?.deviationsStatusOverride !== undefined ||
    speedsStatus.lastAttemptIso !== null ||
    devStatus.lastEvaluatedIso !== null;

  const speedsEffectiveFresh =
    journey.isReplay ||
    (opts?.speedAnomalies !== undefined && opts?.speedsStatusOverride === undefined) ||
    speedsStatus.status === 'CURRENT';
  const deviationsEffectiveFresh =
    journey.isReplay ||
    (opts?.busDeviations !== undefined && opts?.deviationsStatusOverride === undefined) ||
    devStatus.status === 'LIVE';

  const feedNotCurrent = !journey.isReplay && feedStatus.feedStatus !== 'CURRENT';
  const telemetryOutage =
    !journey.isReplay &&
    telemetryPolledOrLive &&
    (!speedsEffectiveFresh && !deviationsEffectiveFresh);
  const singleTelemetryDegraded =
    !journey.isReplay &&
    telemetryPolledOrLive &&
    ((opts?.speedsStatusOverride !== undefined && opts.speedsStatusOverride.status !== 'CURRENT') ||
      (opts?.deviationsStatusOverride !== undefined && opts.deviationsStatusOverride.status !== 'LIVE'));

  const sourceFreshness: CandidateAlternativeVerification['sourceFreshness'] = [
    {
      id: 'reclaim_traffic_alerts',
      name: 'Reclaim Chennai Traffic Alerts',
      status: journey.isReplay ? 'REPLAY' : feedStatus.feedStatus,
      fresh: journey.isReplay || feedStatus.feedStatus === 'CURRENT',
      lastSuccessIso: feedStatus.lastSuccessfulPollIso,
      note: feedStatus.statusLabel,
    },
    {
      id: 'reclaim_road_speeds',
      name: 'Reclaim Chennai Bus-Corridor Road Speeds',
      status: journey.isReplay ? 'REPLAY_BYPASSED' : speedsStatus.status,
      fresh: speedsEffectiveFresh,
      lastSuccessIso: speedsStatus.lastSuccessIso,
      note: speedsStatus.statusLabel,
    },
    {
      id: 'mtc_bus_deviations',
      name: 'MTC GTFS-RT Bus GPS Deviation Detector',
      status: journey.isReplay ? 'REPLAY_BYPASSED' : devStatus.status,
      fresh: deviationsEffectiveFresh,
      lastSuccessIso: devStatus.lastEvaluatedIso,
      note:
        devStatus.status === 'LIVE'
          ? `Evaluated ${devStatus.vehiclesEvaluated} vehicles (${devStatus.movingVehiclesEvaluated} moving)`
          : `Bus GPS status: ${devStatus.status}`,
    },
    {
      id: 'osm_overpass_construction',
      name: 'OSM Overpass Road Construction Tags',
      status: overpassStatus.status,
      fresh: overpassStatus.status === 'CURRENT',
      lastSuccessIso: overpassStatus.lastSuccessIso,
      note: overpassStatus.lastError || `${overpassStatus.waysCount} construction ways cached`,
    },
    ...(opts?.extraSourceFreshness || []),
  ];

  const availableSources = sourceFreshness.filter((s) => s.fresh).map((s) => s.name);
  const degradedSources = sourceFreshness
    .filter((s) => !s.fresh && s.status !== 'REPLAY_BYPASSED')
    .map((s) => `${s.name} (${s.status})`);

  for (const bundle of collectedCandidates) {
    const hydrated = hydrateJourneyOptionShapes(bundle.option);
    const candDepTs = parseIstDateTimeToUnix(
      journey.serviceDate,
      hydrated.leaveTime,
      anchor.requestedTs - 3600
    );
    const candArrTs = parseIstDateTimeToUnix(journey.serviceDate, hydrated.arriveTime, candDepTs);
    const deltaMinutesVsOriginal = Math.round((candArrTs - origArrTs) / 60);
    const routeSummary = summarizeOptionRoutes(hydrated);

    const busLegs = hydrated.legs.filter((l) => l.mode === 'BUS');
    const metroLegs = hydrated.legs.filter((l) => l.mode === 'METRO');
    const walkLegs = hydrated.legs.filter((l) => l.mode === 'WALK');

    // Reject impractical walk-only (> 45 min) immediately as before
    if (busLegs.length === 0 && metroLegs.length === 0 && hydrated.legs.every((l) => l.mode === 'WALK')) {
      if ((hydrated.totalMin || 0) > 45) {
        rejectedReasons.push({
          routeSummary,
          reason: `Walk-only itinerary (${hydrated.totalMin} min) exceeds practical walking range`,
          verificationCode: 'UNVERIFIED_INSUFFICIENT_COVERAGE',
        });
        continue;
      }
    }

    // Section 8 Rule 4: Validate candidate reaches the original destination via leg stops or destination coordinates
    const destStopIds = new Set<string>(
      [journey.destination.sourceStopId, journey.destination.id]
        .filter(Boolean)
        .map((s) => String(s).replace(/^mtc:/i, ''))
    );
    const lastLeg = hydrated.legs[hydrated.legs.length - 1] || null;
    const transitLegs = hydrated.legs.filter((l) => l.mode !== 'WALK');
    const lastTransitLeg = transitLegs[transitLegs.length - 1] || null;
    const endpointLeg = lastLeg?.mode === 'WALK' && lastTransitLeg ? lastTransitLeg : lastLeg;
    const trailingWalkToleranceMeters =
      lastLeg?.mode === 'WALK' && lastTransitLeg
        ? Math.min(1800, Math.max(850, (lastLeg.walkMeters ?? (lastLeg.walkMin ?? 0) * 90) + 250))
        : 850;
    const reachesDestStop = hydrated.legs.some((l) => {
      if (l.alightStopId && destStopIds.has(String(l.alightStopId).replace(/^mtc:/i, ''))) {
        return true;
      }
      return (l.intermediateStops || []).some((st) =>
        destStopIds.has(String(st.sourceStopId || st.stopId).replace(/^mtc:/i, ''))
      );
    });
    const reachesDestCoord =
      endpointLeg != null &&
      endpointLeg.alightLat != null &&
      endpointLeg.alightLon != null &&
      haversineMeters(
        endpointLeg.alightLat,
        endpointLeg.alightLon,
        journey.destination.lat,
        journey.destination.lon
      ) <= trailingWalkToleranceMeters;
    const destNameNorm = journey.destination.name.trim().toLowerCase();
    const reachesDestName =
      Boolean(destNameNorm) &&
      hydrated.legs.some((l) => (l.alightStopName || '').trim().toLowerCase() === destNameNorm);

    const hasExplicitEndpoint = Boolean(
      endpointLeg &&
        (endpointLeg.alightStopId ||
          (endpointLeg.alightLat != null && endpointLeg.alightLon != null))
    );

    if (!reachesDestStop && !reachesDestCoord && !reachesDestName && hasExplicitEndpoint) {
      rejectedReasons.push({
        routeSummary,
        reason: `Candidate does not reach destination (${journey.destination.name})`,
        verificationCode: 'UNVERIFIED_INSUFFICIENT_COVERAGE',
      });
      continue;
    }

    const candidateRouteIds: string[] = [];
    const candidateRouteShortNames: string[] = [];
    const busLegIds: string[] = [];
    const unmappedBusRoutes: string[] = [];
    const unverifiedSegments: string[] = [];
    if (!reachesDestStop && !reachesDestCoord && !reachesDestName) {
      unverifiedSegments.push(
        `Destination stop/coordinates for ${journey.destination.name} could not be confirmed from candidate leg endpoints.`
      );
    }
    const knownConflicts: string[] = [];
    const likelyConflicts: string[] = [];
    const relevantRoadSegmentsSet = new Set<string>();

    let legsWithDetailedShape = 0;
    let legsMissingShape = 0;
    let mappedBusLegs = 0;
    let measuredSpeedSegmentsCount = 0;

    // 1. Official incident matching across every bus leg
    const matches = evaluateItineraryAgainstIncidents({
      option: hydrated,
      serviceDate: journey.serviceDate,
      plannedDepartureTs: candDepTs,
      incidents: activeIncidents,
      nowSec,
      bufferMeters,
      ignorePassedCheck: true,
    });

    const blockingMatches = matches.filter(
      (m) => m.confidence === 'HIGH' || m.confidence === 'MEDIUM'
    );
    const lowMatches = matches.filter((m) => m.confidence === 'LOW');

    const incidentMatches: CandidateAlternativeVerification['incidentMatches'] = matches.map((m) => {
      const isLongTerm = isLongRunningConstructionIncident(m.incident);
      const uncertainEndDate = m.evidence.incidentWindow.effectiveEndOpen;
      return {
        incidentId: m.incident.id,
        place: m.incident.place,
        type: m.incident.type,
        confidence: m.confidence,
        lifecycleState: m.incident.lifecycleState,
        isLongTermConstruction: isLongTerm,
        uncertainEndDate,
        summary: m.summary,
      };
    });

    const constructionMatches: CandidateAlternativeVerification['constructionMatches'] = [];
    const seenConstructionIds = new Set<string>();
    for (const m of blockingMatches) {
      const isLongTerm = isLongRunningConstructionIncident(m.incident);
      if (isLongTerm && !seenConstructionIds.has(m.incident.id)) {
        seenConstructionIds.add(m.incident.id);
        constructionMatches.push({
          source: 'official_incident',
          id: m.incident.id,
          place: m.incident.place,
          isLongTerm: true,
          uncertainEndDate: m.evidence.incidentWindow.effectiveEndOpen,
          note: m.evidence.incidentWindow.effectiveEndOpen
            ? 'Long-running construction with open or exceeded end date; still active in feed'
            : m.incident.text.slice(0, 140),
        });
      }
      knownConflicts.push(
        `${m.confidence}: ${m.summary}${m.evidence.incidentWindow.effectiveEndOpen && isLongTerm ? ' (ongoing construction — end date uncertain)' : ''}`
      );
    }

    // 2. Metro leg checks (CMRL GTFS-RT alerts + explicit coverage caveat)
    for (const mLeg of metroLegs) {
      const mRoute = (mLeg.routeShortName || 'CMRL Metro').trim();
      candidateRouteShortNames.push(`Metro ${mRoute}`);
      if (mLeg.canonicalRouteId) candidateRouteIds.push(mLeg.canonicalRouteId);
      const matchedMetroAlerts = cmrlAlerts.filter((a) => {
        if (!a.routeIds || a.routeIds.length === 0) return true;
        return a.routeIds.some((r) => r.trim().toUpperCase() === mRoute.toUpperCase());
      });
      for (const ma of matchedMetroAlerts) {
        knownConflicts.push(`CMRL Metro alert (${ma.place}): ${ma.text}`);
      }
      unverifiedSegments.push(
        `Metro segment (${mLeg.boardStopName || mRoute} → ${mLeg.alightStopName || 'station'}): CMRL live train GPS and station/platform crowd disruption feeds are unavailable; only CMRL GTFS-RT service alerts checked.`
      );
    }

    // 3. Walk leg coverage checks
    const totalWalkMin = walkLegs.reduce((sum, w) => sum + (w.walkMin || 0), 0);
    if (
      (busLegs.length === 0 && metroLegs.length === 0) ||
      (metroLegs.length > 0 && totalWalkMin >= 10) ||
      totalWalkMin >= 20
    ) {
      unverifiedSegments.push(
        `Walking segment (${totalWalkMin || hydrated.walkMin || 0} min): pedestrian footpath closures, bridge staircases, and local sidewalk construction are not covered by traffic feeds.`
      );
    }

    // 4. Examine EVERY bus leg for route mapping, road geometry, stretch reuse, bus GPS deviations, road speeds & OSM construction
    const matchedAnomaliesMap = new Map<string, RoadSpeedAnomalyRecord>();
    const matchedDeviationsMap = new Map<string, BusDeviationEventRecord>();
    const checkedSpeedSegIds = new Set<string>();

    for (const candLeg of busLegs) {
      busLegIds.push(candLeg.legId);
      const candShort = (candLeg.routeShortName || '').trim();
      const candShortUpper = candShort.toUpperCase();
      if (candShort) candidateRouteShortNames.push(candShort);

      const mapCheck = checkBusLegRouteMapping(candLeg);
      if (mapCheck.mapped) {
        mappedBusLegs++;
        if (mapCheck.resolvedRouteId) candidateRouteIds.push(mapCheck.resolvedRouteId);
      } else {
        const label = candShort || candLeg.legId;
        unmappedBusRoutes.push(label);
        unverifiedSegments.push(
          `Bus route "${label}" is unmapped in local MTC GTFS — route-level incident and GPS diversion matching cannot be verified.`
        );
      }

      const hasDetailedShape = Boolean(candLeg.shapeCoords && candLeg.shapeCoords.length >= 2);
      if (hasDetailedShape) {
        legsWithDetailedShape++;
      } else {
        legsMissingShape++;
        unverifiedSegments.push(
          `Bus leg ${candShort || candLeg.legId} (${candLeg.boardStopName || '?'} → ${candLeg.alightStopName || '?'}) lacks a GTFS road shape polyline — corridor geometry overlap cannot be reliably verified.`
        );
      }

      const candPolyline: Array<[number, number]> =
        candLeg.shapeCoords && candLeg.shapeCoords.length >= 2
          ? candLeg.shapeCoords
          : candLeg.boardLat != null &&
              candLeg.boardLon != null &&
              candLeg.alightLat != null &&
              candLeg.alightLon != null
            ? [
                [candLeg.boardLat, candLeg.boardLon],
                [candLeg.alightLat, candLeg.alightLon],
              ]
            : [];

      // 4a. Guard §4.8.5: stretch/route reuse against original affected stretches
      for (const aff of affectedOriginalStretches) {
        const sameStopPair =
          Boolean(aff.boardStopId && aff.alightStopId) &&
          candLeg.boardStopId === aff.boardStopId &&
          candLeg.alightStopId === aff.alightStopId;

        if (sameStopPair && candShortUpper && candShortUpper === aff.routeShortName) {
          knownConflicts.push(
            `Reuses affected route ${candShortUpper} (${candLeg.boardStopName || aff.boardStopId} → ${candLeg.alightStopName || aff.alightStopId})`
          );
        } else if (candPolyline.length >= 2 && aff.incident.parsedGeometry) {
          const distM = minDistanceGeometryToPolylineMeters(aff.incident.parsedGeometry, candPolyline);
          if (distM !== null && distM <= bufferMeters) {
            knownConflicts.push(
              `Route ${candShort || 'bus'} traverses within ${Math.round(distM)} m of reported incident at ${aff.incident.place}`
            );
          }
        } else if (sameStopPair && !hasDetailedShape) {
          knownConflicts.push(
            `Reuses affected boarding-alighting stop pair without shape proof of detour near ${aff.incident.place}`
          );
        }
      }

      // 4b. Bus GPS operational deviations (INFERRED)
      for (const dev of activeDeviations) {
        const routeMatch =
          Boolean(candShortUpper) && dev.routeShortName.trim().toUpperCase() === candShortUpper;
        const distM =
          candPolyline.length >= 2
            ? minDistancePointToPolylineMeters(dev.lat, dev.lon, candPolyline)
            : null;
        if (routeMatch || (distM !== null && distM <= bufferMeters)) {
          if (!matchedDeviationsMap.has(dev.id)) {
            matchedDeviationsMap.set(dev.id, dev);
            likelyConflicts.push(
              routeMatch
                ? `Likely operational diversion (inferred from bus GPS) active on Route ${dev.routeShortName} (${dev.offRouteMeters}m off scheduled shape)`
                : `Passes within ${Math.round(distM ?? 0)}m of active GPS bus diversion on Route ${dev.routeShortName}`
            );
          }
        }
      }

      // 4c. Road-speed anomalies (SEVERE blocks as LIKELY_DISRUPTION; MODERATE recorded as evidence)
      if (candPolyline.length >= 2) {
        for (const spd of allSpeedAnomalies) {
          if (spd.coords.length === 0) continue;
          const distM = minDistanceGeometryToPolylineMeters(
            {
              rawType: 'LineString',
              centroidLat: spd.coords[0][0],
              centroidLon: spd.coords[0][1],
              points: [],
              lines: [spd.coords],
            },
            candPolyline
          );
          if (distM !== null && distM <= bufferMeters) {
            if (!matchedAnomaliesMap.has(spd.segmentId)) {
              matchedAnomaliesMap.set(spd.segmentId, spd);
              relevantRoadSegmentsSet.add(`${spd.fromStopName} → ${spd.toStopName}`);
              if (spd.severity === 'SEVERE') {
                likelyConflicts.push(
                  `Severe road speed slowdown (${spd.speedNowKmph} km/h vs typical ${spd.speedTypicalKmph} km/h, ${spd.busesLastHour} buses/hr) on ${spd.fromStopName} → ${spd.toStopName}`
                );
              }
            }
          }
        }

        // 4d. Measured road-speed segment coverage check (when live speed segments are loaded)
        if (rawSpeedSegments.length > 0) {
          let legMeasuredCount = 0;
          for (const seg of rawSpeedSegments) {
            if (seg.busesLastHour < 3 || seg.coords.length === 0) continue;
            const distM = minDistanceGeometryToPolylineMeters(
              {
                rawType: 'LineString',
                centroidLat: seg.coords[0][0],
                centroidLon: seg.coords[0][1],
                points: [],
                lines: [seg.coords],
              },
              candPolyline
            );
            if (distM !== null && distM <= 300) {
              legMeasuredCount++;
              checkedSpeedSegIds.add(seg.id);
              if (relevantRoadSegmentsSet.size < 8) {
                relevantRoadSegmentsSet.add(`${seg.fromStopName} → ${seg.toStopName}`);
              }
            }
          }
          measuredSpeedSegmentsCount += legMeasuredCount;
          if (legMeasuredCount === 0) {
            unverifiedSegments.push(
              `Corridor for Bus ${candShort || candLeg.legId} (${candLeg.boardStopName || '?'} → ${candLeg.alightStopName || '?'}) has 0 measured road-speed segments (>=3 buses/hr) — live congestion on this road is unverified.`
            );
          }
        }

        // 4e. OSM Overpass mapped construction ways
        for (const osm of overpassWays) {
          const distM = minDistanceGeometryToPolylineMeters(
            {
              rawType: 'LineString',
              centroidLat: osm.centroidLat,
              centroidLon: osm.centroidLon,
              points: [[osm.centroidLat, osm.centroidLon]],
              lines: osm.coords.length >= 2 ? [osm.coords] : [],
            },
            candPolyline
          );
          if (distM !== null && distM <= bufferMeters) {
            if (!seenConstructionIds.has(osm.id)) {
              seenConstructionIds.add(osm.id);
              constructionMatches.push({
                source: 'osm_overpass',
                id: osm.id,
                place: osm.name,
                isLongTerm: true,
                uncertainEndDate: true,
                note: `OSM highway=${osm.highwayTag}${osm.constructionTag ? ` (${osm.constructionTag})` : ''}${osm.note ? ` · ${osm.note}` : ''}`,
              });
              likelyConflicts.push(
                `Mapped road construction (${osm.name}) intersects Bus ${candShort || candLeg.legId} corridor`
              );
            }
          }
        }

        // 4f. Optional keyed commercial traffic incidents (TomTom / HERE)
        for (const extra of extraSignals) {
          if (extra.coords.length === 0) continue;
          const distM = minDistanceGeometryToPolylineMeters(
            {
              rawType: extra.coords.length > 1 ? 'LineString' : 'Point',
              centroidLat: extra.centroidLat,
              centroidLon: extra.centroidLon,
              points: extra.coords.length === 1 ? [extra.coords[0]] : [],
              lines: extra.coords.length > 1 ? [extra.coords] : [],
            },
            candPolyline
          );
          if (distM !== null && distM <= bufferMeters) {
            const labelSrc = extra.sourceLabels[0] || 'Commercial traffic feed';
            if (extra.severity === 'HIGH') {
              knownConflicts.push(
                `${labelSrc}: ${extra.title} (${extra.description.slice(0, 120)})`
              );
            } else {
              likelyConflicts.push(
                `${labelSrc}: ${extra.title} (${extra.description.slice(0, 120)})`
              );
            }
          }
        }
      }
    }

    // Deduplicate known/likely conflict strings
    const uniqueKnownConflicts = Array.from(new Set(knownConflicts));
    const uniqueLikelyConflicts = Array.from(new Set(likelyConflicts));
    const uniqueUnverified = Array.from(new Set(unverifiedSegments));

    const matchedAnomalies = Array.from(matchedAnomaliesMap.values());
    const severeAnomaliesCount = matchedAnomalies.filter((a) => a.severity === 'SEVERE').length;
    const moderateAnomaliesCount = matchedAnomalies.filter((a) => a.severity === 'MODERATE').length;
    const matchedDeviations = Array.from(matchedDeviationsMap.values());

    // Determine exact 5-state verification code (NEVER treat B, C, D, or E as A!)
    let code: AlternativeVerificationCode;
    let label: string;
    let confidenceTier: SignalConfidenceTier;
    let verificationStatus: VerifiedAlternativeOption['verificationStatus'];
    const reasons: string[] = [];

    if (uniqueKnownConflicts.length > 0) {
      code = 'KNOWN_DISRUPTION';
      label = 'Known disruption affects this route';
      confidenceTier =
        severeAnomaliesCount > 0 || matchedDeviations.length > 0 ? 'CONFIRMED' : 'REPORTED';
      verificationStatus = 'KNOWN_DISRUPTION';
      reasons.push(...uniqueKnownConflicts);
    } else if (uniqueLikelyConflicts.length > 0) {
      code = 'LIKELY_DISRUPTION';
      label = 'Likely disruption (live bus GPS, severe slowdown, or roadwork)';
      confidenceTier = 'INFERRED';
      verificationStatus = 'LIKELY_DISRUPTION';
      reasons.push(...uniqueLikelyConflicts);
    } else if (feedNotCurrent || telemetryOutage || singleTelemetryDegraded) {
      code = 'STALE_SOURCE_UNAVAILABLE';
      label = feedNotCurrent
        ? `Stale / source unavailable — traffic incident feed is ${feedStatus.feedStatus.toLowerCase()}`
        : 'Stale / source unavailable — live road-speed or bus-GPS feed is degraded';
      confidenceTier = 'UNKNOWN';
      verificationStatus = 'UNCERTAIN';
      reasons.push(
        ...degradedSources.map((s) => `Required verification source degraded: ${s}`)
      );
    } else if (uniqueUnverified.length > 0) {
      code = 'UNVERIFIED_INSUFFICIENT_COVERAGE';
      label = 'Unverified / insufficient coverage on one or more route segments';
      confidenceTier = 'UNKNOWN';
      verificationStatus = 'UNCERTAIN';
      reasons.push(...uniqueUnverified);
    } else {
      code = 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES';
      label =
        'Verified clear within checked sources (alerts, bus speeds & GPS deviations) — does not guarantee road is clear in reality';
      confidenceTier = 'REPORTED';
      verificationStatus = 'NO_REPORTED_INCIDENT_FOUND';
      reasons.push(
        'No active incident, severe slowdown, bus GPS diversion, or mapped construction matched this route across checked fresh sources.'
      );
      if (lowMatches.length > 0) {
        reasons.push(
          `Note: ${lowMatches.length} nearby corridor incident(s) noted at LOW confidence (${lowMatches[0].incident.place}) — verify at stop.`
        );
      }
      if (moderateAnomaliesCount > 0) {
        reasons.push(
          `Note: ${moderateAnomaliesCount} moderate road-speed slowdown(s) observed along this corridor.`
        );
      }
      if (overpassStatus.status !== 'CURRENT') {
        reasons.push(
          `Caveat: OSM Overpass road-construction source is ${overpassStatus.status}; unmapped local roadworks may not be detected.`
        );
      }
    }

    const verification: CandidateAlternativeVerification = {
      code,
      label,
      confidenceTier,
      candidateRouteIds: Array.from(new Set(candidateRouteIds)),
      candidateRouteShortNames: Array.from(new Set(candidateRouteShortNames)),
      busLegIds,
      geometrySummary: {
        totalLegs: hydrated.legs.length,
        busLegsCount: busLegs.length,
        metroLegsCount: metroLegs.length,
        walkLegsCount: walkLegs.length,
        legsWithDetailedShape,
        legsMissingShape,
        measuredSpeedSegmentsCount: Math.max(measuredSpeedSegmentsCount, checkedSpeedSegIds.size),
        relevantRoadSegments: Array.from(relevantRoadSegmentsSet).slice(0, 8),
      },
      journeyTimeWindow: {
        serviceDate: journey.serviceDate,
        departureIso: new Date(candDepTs * 1000).toISOString(),
        arrivalIso: new Date(candArrTs * 1000).toISOString(),
        departureTs: candDepTs,
        arrivalTs: candArrTs,
      },
      incidentMatches,
      constructionMatches,
      roadSpeedEvidence: {
        status: speedsStatus.status,
        checkedSegmentsCount: checkedSpeedSegIds.size,
        severeAnomaliesCount,
        moderateAnomaliesCount,
        anomalies: matchedAnomalies.map((a) => ({
          segmentId: a.segmentId,
          stretch: `${a.fromStopName} → ${a.toStopName}`,
          speedNowKmph: a.speedNowKmph,
          speedTypicalKmph: a.speedTypicalKmph,
          busesLastHour: a.busesLastHour,
          severity: a.severity,
        })),
      },
      busDeviationEvidence: {
        status: devStatus.status,
        matchedDeviationsCount: matchedDeviations.length,
        deviations: matchedDeviations.map((d) => ({
          id: d.id,
          routeShortName: d.routeShortName,
          offRouteMeters: d.offRouteMeters,
          corroborationType: d.corroborationType,
          evidenceSummary: d.evidenceSummary,
        })),
      },
      routeMappingCoverage: {
        totalBusLegs: busLegs.length,
        mappedBusLegs,
        unmappedBusRoutes,
        fullyMapped: unmappedBusRoutes.length === 0,
      },
      sourceFreshness,
      sourceAvailability: {
        requiredSourcesHealthy: !feedNotCurrent && !telemetryOutage && !singleTelemetryDegraded,
        availableSources,
        degradedSources,
      },
      knownConflicts: [...uniqueKnownConflicts, ...uniqueLikelyConflicts],
      unverifiedSegments: uniqueUnverified,
      reasons,
      verifiedAtIso: nowIso,
    };

    const item: VerifiedAlternativeOption = {
      option: hydrated,
      deltaMinutesVsOriginal,
      verificationStatus,
      verificationCode: code,
      verificationLabel: label,
      verification,
      isLaterDeparture: bundle.isLaterDeparture,
      replanOriginName: bundle.replanOriginName,
    };

    if (code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES') {
      alternatives.push({ item, candArrTs });
    } else if (code === 'UNVERIFIED_INSUFFICIENT_COVERAGE' || code === 'STALE_SOURCE_UNAVAILABLE') {
      uncertainAlternatives.push({ item, candArrTs });
    } else {
      affectedAlternatives.push({ item, candArrTs });
      const topBlocking = blockingMatches.sort((a, b) =>
        a.confidence === b.confidence ? 0 : a.confidence === 'HIGH' ? -1 : 1
      )[0];
      rejectedReasons.push({
        routeSummary,
        confidence: topBlocking?.confidence ?? 'MEDIUM',
        verificationCode: code,
        reason: reasons[0] || label,
      });
    }
  }

  const rankComparator = (
    a: { item: VerifiedAlternativeOption; candArrTs: number },
    b: { item: VerifiedAlternativeOption; candArrTs: number }
  ) => {
    const pDiff =
      verificationPriorityRank(a.item.verificationCode) -
      verificationPriorityRank(b.item.verificationCode);
    if (pDiff !== 0) return pDiff;
    if (a.candArrTs !== b.candArrTs) return a.candArrTs - b.candArrTs;
    if (a.item.option.changes !== b.item.option.changes) {
      return a.item.option.changes - b.item.option.changes;
    }
    if (a.item.option.walkMin !== b.item.option.walkMin) {
      return a.item.option.walkMin - b.item.option.walkMin;
    }
    if (a.item.isLaterDeparture !== b.item.isLaterDeparture) {
      return a.item.isLaterDeparture ? 1 : -1;
    }
    return 0;
  };

  alternatives.sort(rankComparator);
  uncertainAlternatives.sort(rankComparator);
  affectedAlternatives.sort(rankComparator);

  const rankedAlts = alternatives.map((x) => x.item);
  const rankedUncertain = uncertainAlternatives.map((x) => x.item);
  const rankedAffected = affectedAlternatives.map((x) => x.item);
  const allCandidates = [...rankedAlts, ...rankedUncertain, ...rankedAffected];

  let keptOriginalReason: string | null = null;
  if (rankedAlts.length === 0) {
    if (collectedCandidates.length === 0) {
      keptOriginalReason = `No alternative itinerary was returned from ${anchor.origin.name} to ${journey.destination.name} within ${plannerCallsUsed} planner query(ies). Keeping your original journey.`;
    } else if (rankedUncertain.length > 0 && rankedAffected.length === 0) {
      const hasStale = rankedUncertain.some(
        (u) => u.verificationCode === 'STALE_SOURCE_UNAVAILABLE'
      );
      keptOriginalReason = hasStale
        ? `Checked ${collectedCandidates.length} candidate option(s), but required live sources are currently degraded (${degradedSources.join(', ') || feedStatus.feedStatus}). No alternative can be verified clear; showing unverified options with caveats. Keeping your original journey.`
        : `Checked ${collectedCandidates.length} candidate option(s), but every alternative has insufficient route/corridor coverage to verify clear. Showing best available options with explicit uncertainty. Keeping your original journey.`;
    } else {
      keptOriginalReason = `Checked ${collectedCandidates.length} candidate itinerary option(s) across ${plannerCallsUsed} planner query(ies); all returned alternatives had known/likely disruptions or insufficient verification coverage. Showing best available options with their risks below. Keeping your original journey.`;
    }
  }

  return {
    journeyId: journey.id,
    replanOrigin: {
      name: anchor.origin.name,
      lat: anchor.origin.lat,
      lon: anchor.origin.lon,
      requestedTime: anchor.requestedTime,
      note: anchor.note,
    },
    plannerCallsUsed,
    candidatesChecked: collectedCandidates.length,
    rejectedCount: rejectedReasons.length,
    rejectedReasons,
    alternatives: rankedAlts,
    uncertainAlternatives: rankedUncertain,
    affectedAlternatives: rankedAffected,
    allCandidates,
    keptOriginalReason,
    feedStatus,
    isReplay: journey.isReplay,
    replayLabel: journey.replayLabel,
  };
}

export function acceptMonitoredAlternative(
  rawToken: string,
  newOption: JourneyOption,
  opts?: { nowSec?: number }
): { token: string; previousJourneyId: string; snapshot: MonitoredJourneySnapshot } | null {
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const prev = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!prev) return null;

  const db = getDb();
  const nowIso = new Date(nowSec * 1000).toISOString();

  db.transaction(() => {
    db.prepare(
      `UPDATE monitored_journeys SET state = 'COMPLETED', updated_at = ? WHERE id = ?`
    ).run(nowIso, prev.id);
    db.prepare(
      `UPDATE impact_assessments SET superseded_at = COALESCE(superseded_at, ?) WHERE journey_id = ? AND superseded_at IS NULL`
    ).run(nowIso, prev.id);
  })();

  const created = createMonitoredJourney({
    origin: prev.origin,
    destination: prev.destination,
    option: newOption,
    serviceDate: prev.serviceDate,
    consentAccepted: true,
    isReplay: prev.isReplay,
    parentId: prev.id,
    version: prev.version + 1,
    nowSec,
  });

  return {
    token: created.token,
    previousJourneyId: prev.id,
    snapshot: created.snapshot,
  };
}
