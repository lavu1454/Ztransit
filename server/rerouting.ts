import type {
  AlternativeVerificationResponse,
  ImpactConfidence,
  JourneyOption,
  JourneyPlanResponse,
  LocationCandidate,
  MonitoredJourneyRecord,
  MonitoredJourneySnapshot,
  StoredIncidentRecord,
  VerifiedAlternativeOption,
} from '../shared/types.ts';
import { listActiveBusDeviations } from './busDeviations.ts';
import type {
  BusDeviationEventRecord,
  RoadSpeedAnomalyRecord,
} from '../shared/types.ts';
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
  minDistanceGeometryToPolylineMeters,
  minDistancePointToPolylineMeters,
  parseIstDateTimeToUnix,
} from './monitoring.ts';
import { listRoadSpeedAnomalies } from './trafficSpeeds.ts';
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
    .map((l) => l.routeShortName || l.mode)
    .filter(Boolean);
  return routes.length > 0 ? `Bus ${routes.join(' → ')}` : `Walk (${opt.totalMin} min)`;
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
  if (
    journey.boardedLegIndex === null &&
    nowSec <= journey.plannedDepartureTs
  ) {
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
    // Look for a subsequent unboarded bus leg first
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

    // If boarded on the last bus leg, anchor from its alighting stop (forward progress)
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

  // Not boarded yet, but current time > plannedDeparture: pick first unpassed bus leg boarding stop
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const legWin = windows[i];
    if (leg.mode === 'BUS' && legWin.endTs > nowSec && leg.boardLat != null && leg.boardLon != null) {
      // If leg already started/departed more than 2 minutes ago, use its alighting stop if there's another leg, or current time at boarding stop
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

export async function generateAndVerifyAlternatives(
  rawToken: string,
  opts?: {
    nowSec?: number;
    userLat?: number;
    userLon?: number;
    plannerFn?: PlannerFn;
    busDeviations?: BusDeviationEventRecord[];
    speedAnomalies?: RoadSpeedAnomalyRecord[];
  }
): Promise<AlternativeVerificationResponse | null> {
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const journey = getMonitoredJourneyByToken(rawToken, nowSec);
  if (!journey) return null;

  const planner = opts?.plannerFn ?? planJourney;
  const maxCalls = getMaxReplanCalls();
  const bufferMeters = getGeometryBufferMeters();
  const feedStatus = getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY, nowSec * 1000);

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
  const severeSpeedAnomalies =
    opts?.speedAnomalies ??
    (journey.isReplay ? [] : listRoadSpeedAnomalies({ severity: 'SEVERE' }));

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
      // Reserve 1 slot for later departure if needed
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
  const rejectedReasons: AlternativeVerificationResponse['rejectedReasons'] = [];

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

    // Must contain at least one transit leg unless original was walk-only
    const busLegs = hydrated.legs.filter((l) => l.mode === 'BUS');
    if (busLegs.length === 0 && hydrated.legs.every((l) => l.mode === 'WALK')) {
      if ((hydrated.totalMin || 0) > 45) {
        rejectedReasons.push({
          routeSummary,
          reason: `Walk-only itinerary (${hydrated.totalMin} min) exceeds practical walking range`,
        });
        continue;
      }
    }

    // Run full §4.5 matcher on EVERY bus leg against active incidents (ignorePassedCheck=true because candidate is forward-planned)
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

    if (blockingMatches.length > 0) {
      const top = blockingMatches.sort((a, b) =>
        a.confidence === b.confidence ? 0 : a.confidence === 'HIGH' ? -1 : 1
      )[0];
      rejectedReasons.push({
        routeSummary,
        confidence: top.confidence,
        reason: `${top.confidence}: ${top.summary}`,
      });
      continue;
    }

    // Guard §4.8.5: Reject candidates that reuse the affected route/corridor or lack shape separation from the affected stop pair
    let stretchReuseReason: string | null = null;
    for (const candLeg of busLegs) {
      const candShort = (candLeg.routeShortName || '').trim().toUpperCase();
      const hasDetailedShape = Boolean(candLeg.shapeCoords && candLeg.shapeCoords.length >= 3);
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

      for (const aff of affectedOriginalStretches) {
        const sameStopPair =
          Boolean(aff.boardStopId && aff.alightStopId) &&
          candLeg.boardStopId === aff.boardStopId &&
          candLeg.alightStopId === aff.alightStopId;

        if (sameStopPair && candShort && candShort === aff.routeShortName) {
          stretchReuseReason = `Reuses affected route ${candShort} (${candLeg.boardStopName || aff.boardStopId} → ${candLeg.alightStopName || aff.alightStopId})`;
          break;
        }

        if (candPolyline.length >= 2 && aff.incident.parsedGeometry) {
          const distM = minDistanceGeometryToPolylineMeters(aff.incident.parsedGeometry, candPolyline);
          if (distM !== null && distM <= bufferMeters) {
            stretchReuseReason = `Route ${candLeg.routeShortName || 'bus'} traverses within ${Math.round(distM)} m of reported incident at ${aff.incident.place}`;
            break;
          }
        }

        // If candidate has no detailed GTFS road shape to prove a different corridor, reject identical stop pairs conservatively
        if (sameStopPair && !hasDetailedShape) {
          stretchReuseReason = `Reuses affected boarding-alighting stop pair without shape proof of detour near ${aff.incident.place}`;
          break;
        }
      }
      if (stretchReuseReason) break;
    }

    if (stretchReuseReason) {
      rejectedReasons.push({
        routeSummary,
        confidence: 'MEDIUM',
        reason: stretchReuseReason,
      });
      continue;
    }

    // Check against inferred bus GPS deviations and severe road speed anomalies
    let telemetryReason: string | null = null;
    for (const candLeg of busLegs) {
      const candNorm = (candLeg.routeShortName || '').trim().toUpperCase();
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

      for (const dev of activeDeviations) {
        if (candNorm && dev.routeShortName.trim().toUpperCase() === candNorm) {
          telemetryReason = `Likely operational diversion (inferred from bus GPS) active on Route ${dev.routeShortName} (${dev.offRouteMeters}m off scheduled shape)`;
          break;
        }
        if (candPolyline.length >= 2) {
          const distM = minDistancePointToPolylineMeters(dev.lat, dev.lon, candPolyline);
          if (distM !== null && distM <= bufferMeters) {
            telemetryReason = `Passes within ${Math.round(distM)}m of active GPS bus diversion on Route ${dev.routeShortName}`;
            break;
          }
        }
      }
      if (telemetryReason) break;

      if (candPolyline.length >= 2) {
        for (const spd of severeSpeedAnomalies) {
          if (spd.severity !== 'SEVERE' || spd.coords.length === 0) continue;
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
            telemetryReason = `Severe road speed slowdown (${spd.speedNowKmph} km/h vs typical ${spd.speedTypicalKmph} km/h) on ${spd.fromStopName} → ${spd.toStopName}`;
            break;
          }
        }
      }
      if (telemetryReason) break;
    }

    if (telemetryReason) {
      rejectedReasons.push({
        routeSummary,
        confidence: 'MEDIUM',
        reason: telemetryReason,
      });
      continue;
    }

    // Check uncertainty: e.g., feed stale/unavailable, unmapped route in any candidate leg with nearby LOW incident, or NOT_RETURNED incident nearby
    const hasLowProximity = matches.some((m) => m.confidence === 'LOW');
    const feedNotCurrent = !journey.isReplay && feedStatus.feedStatus !== 'CURRENT';

    if (feedNotCurrent || hasLowProximity) {
      uncertainAlternatives.push({
        candArrTs,
        item: {
          option: hydrated,
          deltaMinutesVsOriginal,
          verificationStatus: 'UNCERTAIN',
          verificationLabel: feedNotCurrent
            ? `Incident feed ${feedStatus.feedStatus.toLowerCase()} — check route before boarding`
            : 'Nearby corridor incident noted (LOW confidence) — verify at stop',
          isLaterDeparture: bundle.isLaterDeparture,
          replanOriginName: bundle.replanOriginName,
        },
      });
      continue;
    }

    alternatives.push({
      candArrTs,
      item: {
        option: hydrated,
        deltaMinutesVsOriginal,
        verificationStatus: 'NO_REPORTED_INCIDENT_FOUND',
        verificationLabel: 'Checked against reported incidents — no reported incident found',
        isLaterDeparture: bundle.isLaterDeparture,
        replanOriginName: bundle.replanOriginName,
      },
    });
  }

  const rankComparator = (
    a: { item: VerifiedAlternativeOption; candArrTs: number },
    b: { item: VerifiedAlternativeOption; candArrTs: number }
  ) => {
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

  const rankedAlts = alternatives.map((x) => x.item);
  const rankedUncertain = uncertainAlternatives.map((x) => x.item);

  let keptOriginalReason: string | null = null;
  if (rankedAlts.length === 0) {
    keptOriginalReason =
      rejectedReasons.length > 0
        ? `Checked ${collectedCandidates.length} candidate itinerary option(s) across ${plannerCallsUsed} planner query(ies); all bus alternatives intersected reported incident corridors or unverified segments. Keeping your original journey.`
        : rankedUncertain.length > 0
          ? `Checked ${collectedCandidates.length} candidate option(s), but the traffic incident feed is currently ${feedStatus.feedStatus} or nearby corridor incidents could not be ruled out. Showing uncertain options separately and keeping your original journey.`
          : `No alternative bus itinerary was returned from ${anchor.origin.name} to ${journey.destination.name} within ${plannerCallsUsed} planner query(ies). Keeping your original journey.`;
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

  // Mark previous version COMPLETED and supersede active assessments on the previous version
  db.transaction(() => {
    db.prepare(
      `UPDATE monitored_journeys SET state = 'COMPLETED', updated_at = ? WHERE id = ?`
    ).run(nowIso, prev.id);
    db.prepare(
      `UPDATE impact_assessments SET superseded_at = COALESCE(superseded_at, ?) WHERE journey_id = ? AND superseded_at IS NULL`
    ).run(nowIso, prev.id);
  })();

  // Create new monitored version linked via parent_id and continue monitoring it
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
