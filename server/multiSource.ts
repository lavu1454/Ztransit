import type {
  BusDeviationEventRecord,
  DataStatus,
  IncidentFeedFreshnessStatus,
  JourneyLeg,
  JourneyOption,
  NormalizedDisruptionSignal,
  OverpassConstructionRecord,
  OverpassStatus,
  RoadSpeedAnomalyRecord,
  RoadSpeedsSnapshotStatus,
  RouteVerificationResult,
  RouteVerificationVerdict,
  SignalConfidenceTier,
  StoredIncidentRecord,
  TransitAlert,
} from '../shared/types.ts';
import { listActiveBusDeviations } from './busDeviations.ts';
import { getDb } from './db.ts';
import {
  DEFAULT_TRAFFIC_CITY,
  getIncidentFeedStatus,
  listStoredIncidents,
} from './incidents.ts';
import {
  evaluateItineraryAgainstIncidents,
  hydrateJourneyOptionShapes,
  minDistanceGeometryToPolylineMeters,
  minDistancePointToPolylineMeters,
} from './monitoring.ts';
import { resolveProviderRouteTokens } from './routeMapping.ts';
import {
  getOverpassStatus,
  getRoadSpeedsStatus,
  listOverpassConstructionWays,
  listRoadSpeedAnomalies,
} from './trafficSpeeds.ts';
import { haversineMeters } from './transitService.ts';

function normalizeToken(val: string): string {
  return val.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isLongTermIncident(inc: StoredIncidentRecord): boolean {
  if (inc.startTs && inc.endTs && inc.endTs - inc.startTs >= 14 * 86400) {
    return true;
  }
  return /construction|flyover|bridge|metro\s+work|road\s*work|closure|diversion|redevelopment/i.test(
    `${inc.type} ${inc.text}`
  );
}

function getPolylineCentroid(coords: Array<[number, number]>): [number | null, number | null] {
  if (coords.length === 0) return [null, null];
  const lat = coords.reduce((sum, c) => sum + c[0], 0) / coords.length;
  const lon = coords.reduce((sum, c) => sum + c[1], 0) / coords.length;
  return [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1000000];
}

function legPolyline(leg: JourneyLeg): Array<[number, number]> {
  if (leg.shapeCoords && leg.shapeCoords.length >= 2) return leg.shapeCoords;
  const pts: Array<[number, number]> = [];
  if (leg.boardLat != null && leg.boardLon != null) pts.push([leg.boardLat, leg.boardLon]);
  if (leg.alightLat != null && leg.alightLon != null) pts.push([leg.alightLat, leg.alightLon]);
  return pts;
}

function classifyIncidentSeverity(raw: number | null): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (raw === null || !Number.isFinite(raw)) return 'MEDIUM';
  // Reclaim Traffic API v1 returns 0..1 normalized severity (e.g., 0.8), whereas legacy/replay fixtures may use 1..5
  if (raw <= 1) {
    if (raw >= 0.7) return 'HIGH';
    if (raw >= 0.35) return 'MEDIUM';
    return 'LOW';
  }
  if (raw >= 3) return 'HIGH';
  if (raw >= 2) return 'MEDIUM';
  return 'LOW';
}

function deduplicateSignals(signals: NormalizedDisruptionSignal[]): NormalizedDisruptionSignal[] {
  const deduped: NormalizedDisruptionSignal[] = [];
  for (const sig of signals) {
    const sigPlace = normalizeToken(sig.place);
    const sigRoutes = new Set(
      [...sig.routeTokens, ...sig.matchedGtfsRoutes].map(normalizeToken).filter(Boolean)
    );
    let merged = false;

    for (const existing of deduped) {
      if (existing.kind !== sig.kind || existing.isReplay !== sig.isReplay) continue;
      const samePlace = Boolean(sigPlace && normalizeToken(existing.place) === sigPlace);
      const closeCoords =
        existing.centroidLat !== null &&
        existing.centroidLon !== null &&
        sig.centroidLat !== null &&
        sig.centroidLon !== null &&
        haversineMeters(existing.centroidLat, existing.centroidLon, sig.centroidLat, sig.centroidLon) <= 120;

      const existingRoutes = new Set(
        [...existing.routeTokens, ...existing.matchedGtfsRoutes].map(normalizeToken).filter(Boolean)
      );
      const routeOverlap =
        sigRoutes.size > 0 && Array.from(sigRoutes).some((r) => existingRoutes.has(r));

      if (samePlace && (closeCoords || routeOverlap)) {
        for (const sId of sig.sourceIds) {
          if (!existing.sourceIds.includes(sId)) existing.sourceIds.push(sId);
        }
        for (const lbl of sig.sourceLabels) {
          if (!existing.sourceLabels.includes(lbl)) existing.sourceLabels.push(lbl);
        }
        for (const pId of sig.providerIds || []) {
          existing.providerIds = existing.providerIds || [];
          if (!existing.providerIds.includes(pId)) existing.providerIds.push(pId);
        }
        for (const r of sig.routeTokens) {
          if (!existing.routeTokens.includes(r)) existing.routeTokens.push(r);
        }
        for (const r of sig.matchedGtfsRoutes) {
          if (!existing.matchedGtfsRoutes.includes(r)) existing.matchedGtfsRoutes.push(r);
        }
        if (!existing.sourceUrl && sig.sourceUrl) existing.sourceUrl = sig.sourceUrl;
        if (sig.severity === 'HIGH') existing.severity = 'HIGH';
        if (sig.observedAtIso > existing.observedAtIso) existing.observedAtIso = sig.observedAtIso;
        merged = true;
        break;
      }
    }

    if (!merged) {
      deduped.push(sig);
    }
  }
  return deduped;
}

export function buildNormalizedSignals(opts?: {
  includeReplay?: boolean;
  incidents?: StoredIncidentRecord[];
  cmrlAlerts?: TransitAlert[];
  speedAnomalies?: RoadSpeedAnomalyRecord[];
  busDeviations?: BusDeviationEventRecord[];
  overpassWays?: OverpassConstructionRecord[];
  extraSignals?: NormalizedDisruptionSignal[];
}): NormalizedDisruptionSignal[] {
  const includeReplay = Boolean(opts?.includeReplay);

  const incidents = (
    opts?.incidents ??
    listStoredIncidents({
      city: DEFAULT_TRAFFIC_CITY,
      includeCleared: false,
      includeReplay,
      limit: 300,
    })
  ).filter(
    (inc) =>
      inc.isReplay === includeReplay &&
      (inc.lifecycleState === 'NEW' ||
        inc.lifecycleState === 'ACTIVE' ||
        inc.lifecycleState === 'NOT_RETURNED')
  );

  const speedAnomalies = opts?.speedAnomalies ?? (includeReplay ? [] : listRoadSpeedAnomalies());
  const busDeviations = opts?.busDeviations ?? (includeReplay ? [] : listActiveBusDeviations());
  const overpassWays = opts?.overpassWays ?? (includeReplay ? [] : listOverpassConstructionWays());
  const cmrlAlerts = opts?.cmrlAlerts ?? [];
  const extraSignals = includeReplay ? [] : opts?.extraSignals ?? [];

  const rawSignals: NormalizedDisruptionSignal[] = [];

  for (const inc of incidents) {
    const resolved = inc.routeIds.length > 0 ? resolveProviderRouteTokens(inc.routeIds) : null;
    const matchedGtfs: string[] = resolved ? Array.from(resolved.mappedGtfsShortNames) : [];
    const coords =
      inc.parsedGeometry?.lines?.[0] ||
      (inc.parsedGeometry?.points?.length ? inc.parsedGeometry.points : []);

    rawSignals.push({
      id: `sig_inc_${inc.id}`,
      kind: 'official_incident',
      sourceIds: ['reclaim_traffic_alerts'],
      sourceLabels: [`Official traffic feed (${inc.agency})`],
      providerIds: [inc.providerIncidentId],
      sourceUrl: inc.sourceUrl,
      confidenceTier: 'REPORTED',
      confidenceLabel: 'Officially reported disruption',
      title: `${inc.type}: ${inc.place}`,
      place: inc.place,
      description: inc.text,
      severity: classifyIncidentSeverity(inc.severity),
      routeTokens: inc.routeIds,
      matchedGtfsRoutes: matchedGtfs,
      startIso: inc.startIso,
      endIso: inc.endIso,
      isLongTermConstruction: isLongTermIncident(inc),
      centroidLat: inc.parsedGeometry?.centroidLat ?? null,
      centroidLon: inc.parsedGeometry?.centroidLon ?? null,
      coords,
      corroboratedBy: [],
      observedAtIso: inc.lastSeenAt,
      isReplay: inc.isReplay,
    });
  }

  for (const alert of cmrlAlerts) {
    rawSignals.push({
      id: `sig_cmrl_${alert.id}`,
      kind: 'metro_alert',
      sourceIds: ['cmrl_gtfs_rt'],
      sourceLabels: ['CMRL GTFS-RT Service Alerts'],
      providerIds: [alert.id],
      sourceUrl: alert.sourceUrl || null,
      confidenceTier: 'REPORTED',
      confidenceLabel: 'Officially reported Metro alert',
      title: `${alert.alertType}: ${alert.place}`,
      place: alert.place,
      description: alert.text,
      severity: classifyIncidentSeverity(alert.severity),
      routeTokens: alert.routeIds,
      matchedGtfsRoutes: alert.routeIds,
      startIso: alert.startIso,
      endIso: alert.endIso,
      isLongTermConstruction: false,
      centroidLat: alert.lat,
      centroidLon: alert.lon,
      coords: alert.lat !== null && alert.lon !== null ? [[alert.lat, alert.lon]] : [],
      corroboratedBy: [],
      observedAtIso: alert.startIso || new Date().toISOString(),
      isReplay: false,
    });
  }

  for (const spd of speedAnomalies) {
    const [cLat, cLon] = getPolylineCentroid(spd.coords);
    rawSignals.push({
      id: `sig_spd_${spd.segmentId}`,
      kind: 'road_speed_anomaly',
      sourceIds: ['reclaim_road_speeds'],
      sourceLabels: ['Reclaim Chennai Road Speeds (MTC Fleet GPS)'],
      providerIds: [spd.segmentId],
      sourceUrl: 'https://api.reclaim.city/traffic/v1/chennai/speeds',
      confidenceTier: 'INFERRED',
      confidenceLabel: 'Traffic slowdown inferred from bus probe speeds',
      title: `${spd.severity === 'SEVERE' ? 'Severe' : 'Moderate'} bus-corridor slowdown: ${spd.fromStopName} → ${spd.toStopName}`,
      place: `${spd.fromStopName} → ${spd.toStopName}`,
      description: `Measured ${spd.speedNowKmph} km/h vs typical ${spd.speedTypicalKmph} km/h (${spd.busesLastHour} buses/hr, congestion ${(spd.congestion * 100).toFixed(0)}%).`,
      severity: spd.severity === 'SEVERE' ? 'HIGH' : 'MEDIUM',
      routeTokens: [],
      matchedGtfsRoutes: [],
      startIso: spd.observedAtIso,
      endIso: null,
      isLongTermConstruction: false,
      centroidLat: cLat,
      centroidLon: cLon,
      coords: spd.coords,
      corroboratedBy: [],
      observedAtIso: spd.observedAtIso,
      isReplay: false,
    });
  }

  for (const dev of busDeviations) {
    rawSignals.push({
      id: `sig_dev_${dev.id}`,
      kind: 'bus_gps_deviation',
      sourceIds: ['mtc_bus_deviations'],
      sourceLabels: ['MTC GTFS-RT Bus GPS Deviation Detector'],
      providerIds: dev.vehicleIds,
      sourceUrl: 'https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb',
      confidenceTier: 'INFERRED',
      confidenceLabel: 'Likely operational diversion (inferred from bus GPS)',
      title: `Possible bus diversion on Route ${dev.routeShortName}`,
      place: `Route ${dev.routeShortName} (${dev.offRouteMeters}m off scheduled shape)`,
      description: dev.evidenceSummary,
      severity: 'HIGH',
      routeTokens: [dev.routeShortName, dev.sourceRouteId],
      matchedGtfsRoutes: [dev.routeShortName],
      startIso: dev.firstDetectedAt,
      endIso: null,
      isLongTermConstruction: false,
      centroidLat: dev.lat,
      centroidLon: dev.lon,
      coords: [[dev.lat, dev.lon]],
      corroboratedBy: [],
      observedAtIso: dev.lastObservedAt,
      isReplay: false,
    });
  }

  for (const osm of overpassWays) {
    rawSignals.push({
      id: `sig_osm_${osm.id}`,
      kind: 'osm_construction',
      sourceIds: ['osm_overpass_construction'],
      sourceLabels: ['OpenStreetMap Overpass Construction Tags'],
      providerIds: [`${osm.osmType}/${osm.osmId}`],
      sourceUrl: `https://www.openstreetmap.org/${osm.osmType}/${osm.osmId}`,
      confidenceTier: 'INFERRED',
      confidenceLabel: 'OpenStreetMap mapped road construction (community-maintained)',
      title: `OSM mapped construction: ${osm.name}`,
      place: osm.name,
      description: `highway=${osm.highwayTag}${osm.constructionTag ? `, construction=${osm.constructionTag}` : ''}${osm.note ? ` · ${osm.note}` : ''}`,
      severity: 'LOW',
      routeTokens: [],
      matchedGtfsRoutes: [],
      startIso: null,
      endIso: null,
      isLongTermConstruction: true,
      centroidLat: osm.centroidLat,
      centroidLon: osm.centroidLon,
      coords: osm.coords,
      corroboratedBy: [],
      observedAtIso: osm.fetchedAt,
      isReplay: false,
    });
  }

  for (const extra of extraSignals) {
    rawSignals.push({
      ...extra,
      sourceIds: [...extra.sourceIds],
      sourceLabels: [...extra.sourceLabels],
      routeTokens: [...extra.routeTokens],
      matchedGtfsRoutes: [...extra.matchedGtfsRoutes],
      coords: [...extra.coords],
      corroboratedBy: [...extra.corroboratedBy],
    });
  }

  const signals = deduplicateSignals(rawSignals);

  // Corroborate official alerts with independent telemetry / OSM construction within 400m or matching route
  const telemetryAndOsm = signals.filter(
    (s) =>
      s.kind === 'road_speed_anomaly' ||
      s.kind === 'bus_gps_deviation' ||
      s.kind === 'osm_construction'
  );
  const officialSignals = signals.filter(
    (s) => s.kind === 'official_incident' || s.kind === 'metro_alert'
  );

  for (const off of officialSignals) {
    const offRoutes = new Set(
      [...off.routeTokens, ...off.matchedGtfsRoutes].map(normalizeToken).filter(Boolean)
    );
    for (const tel of telemetryAndOsm) {
      const telRoutes = new Set(
        [...tel.routeTokens, ...tel.matchedGtfsRoutes].map(normalizeToken).filter(Boolean)
      );
      let overlaps = false;
      for (const r of offRoutes) {
        if (telRoutes.has(r)) {
          overlaps = true;
          break;
        }
      }
      if (
        !overlaps &&
        off.centroidLat !== null &&
        off.centroidLon !== null &&
        tel.centroidLat !== null &&
        tel.centroidLon !== null
      ) {
        const dist = haversineMeters(
          off.centroidLat,
          off.centroidLon,
          tel.centroidLat,
          tel.centroidLon
        );
        if (dist <= 400) {
          overlaps = true;
        }
      }

      if (overlaps) {
        if (!off.corroboratedBy.includes(tel.kind)) {
          off.corroboratedBy.push(tel.kind);
        }
        if (!off.sourceIds.includes(tel.sourceIds[0])) {
          off.sourceIds.push(tel.sourceIds[0]);
          off.sourceLabels.push(tel.sourceLabels[0]);
        }
        if (tel.kind === 'road_speed_anomaly' || tel.kind === 'bus_gps_deviation') {
          off.confidenceTier = 'CONFIRMED';
          off.confidenceLabel = 'Confirmed disruption (official alert + live telemetry)';
        }
        if (!tel.corroboratedBy.includes(off.kind)) {
          tel.corroboratedBy.push(off.kind);
        }
      }
    }
  }

  // Also link co-located bus deviations + speed anomalies within 400m (stays INFERRED without official confirmation)
  const deviations = signals.filter((s) => s.kind === 'bus_gps_deviation');
  const speeds = signals.filter((s) => s.kind === 'road_speed_anomaly');
  for (const dev of deviations) {
    for (const spd of speeds) {
      if (
        dev.centroidLat !== null &&
        dev.centroidLon !== null &&
        spd.centroidLat !== null &&
        spd.centroidLon !== null &&
        haversineMeters(dev.centroidLat, dev.centroidLon, spd.centroidLat, spd.centroidLon) <= 400
      ) {
        if (!dev.corroboratedBy.includes('road_speed_anomaly')) {
          dev.corroboratedBy.push('road_speed_anomaly');
        }
        if (!spd.corroboratedBy.includes('bus_gps_deviation')) {
          spd.corroboratedBy.push('bus_gps_deviation');
        }
      }
    }
  }

  persistNormalizedSignalsBestEffort(signals, includeReplay);
  return signals;
}

function persistNormalizedSignalsBestEffort(
  signals: NormalizedDisruptionSignal[],
  isReplay: boolean
): void {
  try {
    const db = getDb();
    const stmt = db.prepare(`
      INSERT INTO disruption_signals (
        id, kind, confidence_tier, title, place, severity, route_tokens_json,
        start_iso, end_iso, centroid_lat, centroid_lon, payload_json, is_replay, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`DELETE FROM disruption_signals WHERE is_replay = ?`).run(isReplay ? 1 : 0);
      for (const s of signals) {
        stmt.run(
          s.id,
          s.kind,
          s.confidenceTier,
          s.title,
          s.place,
          s.severity,
          JSON.stringify(s.routeTokens),
          s.startIso,
          s.endIso,
          s.centroidLat,
          s.centroidLon,
          JSON.stringify(s),
          isReplay ? 1 : 0,
          nowIso
        );
      }
    })();
  } catch {
    // Non-fatal persistence for analytical snapshots
  }
}

export function verifyItineraryConditions(params: {
  option: JourneyOption;
  serviceDate: string;
  plannedDepartureTs: number;
  isReplay?: boolean;
  nowSec?: number;
  feedStatus?: IncidentFeedFreshnessStatus;
  speedsStatus?: RoadSpeedsSnapshotStatus;
  rtStatus?: DataStatus;
  overpassStatus?: OverpassStatus;
  incidents?: StoredIncidentRecord[];
  speedAnomalies?: RoadSpeedAnomalyRecord[];
  busDeviations?: BusDeviationEventRecord[];
  overpassWays?: OverpassConstructionRecord[];
  cmrlAlerts?: TransitAlert[];
  extraSignals?: NormalizedDisruptionSignal[];
  extraCheckedSources?: Array<{
    id: string;
    name: string;
    status: string;
    checked: boolean;
    note: string;
  }>;
}): RouteVerificationResult {
  const isReplay = Boolean(params.isReplay);
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;

  const feedStatus = params.feedStatus ?? getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY, nowMs);
  const speedsStatus = params.speedsStatus ?? getRoadSpeedsStatus(nowMs);
  const rtStatus: DataStatus = params.rtStatus ?? 'UNAVAILABLE';
  const overpassStatus = params.overpassStatus ?? getOverpassStatus(nowMs);

  const incidents = (
    params.incidents ??
    listStoredIncidents({
      city: DEFAULT_TRAFFIC_CITY,
      includeCleared: false,
      includeReplay: isReplay,
      limit: 300,
    })
  ).filter(
    (inc) =>
      inc.isReplay === isReplay &&
      (inc.lifecycleState === 'NEW' ||
        inc.lifecycleState === 'ACTIVE' ||
        inc.lifecycleState === 'NOT_RETURNED')
  );

  const speedAnomalies =
    params.speedAnomalies ?? (isReplay ? [] : listRoadSpeedAnomalies());
  const busDeviations =
    params.busDeviations ?? (isReplay ? [] : listActiveBusDeviations());
  const overpassWays =
    params.overpassWays ?? (isReplay ? [] : listOverpassConstructionWays());
  const cmrlAlerts = params.cmrlAlerts ?? [];
  const extraSignals = isReplay ? [] : params.extraSignals ?? [];

  const allNormalized = buildNormalizedSignals({
    includeReplay: isReplay,
    incidents,
    cmrlAlerts,
    speedAnomalies,
    busDeviations,
    overpassWays,
    extraSignals,
  });
  const signalById = new Map(allNormalized.map((s) => [s.id, s]));

  const hydrated = hydrateJourneyOptionShapes(params.option);
  const incidentMatches = evaluateItineraryAgainstIncidents({
    option: hydrated,
    serviceDate: params.serviceDate,
    plannedDepartureTs: params.plannedDepartureTs,
    incidents,
    nowSec,
  }).filter((m) => m.confidence === 'HIGH' || m.confidence === 'MEDIUM');

  const matchedSignals = new Map<string, NormalizedDisruptionSignal>();
  for (const m of incidentMatches) {
    const sig = signalById.get(`sig_inc_${m.incident.id}`);
    if (sig) matchedSignals.set(sig.id, sig);
  }

  for (const leg of hydrated.legs) {
    const poly = legPolyline(leg);
    if (leg.mode === 'METRO') {
      for (const alert of cmrlAlerts) {
        const sig = signalById.get(`sig_cmrl_${alert.id}`);
        if (sig) matchedSignals.set(sig.id, sig);
      }
    }

    if (leg.mode !== 'BUS') continue;
    const legRouteTokens = new Set(
      [leg.routeShortName || '', leg.canonicalRouteId || '']
        .map(normalizeToken)
        .filter(Boolean)
    );

    // Match Bus GPS Deviations by route OR spatial distance <= 250m
    for (const dev of busDeviations) {
      const devTokens = [dev.routeShortName, dev.sourceRouteId, dev.routeId]
        .map(normalizeToken)
        .filter(Boolean);
      const routeMatch = devTokens.some((t) => legRouteTokens.has(t));
      const dist = poly.length >= 1 ? minDistancePointToPolylineMeters(dev.lat, dev.lon, poly) : null;
      if (routeMatch || (dist !== null && dist <= 250)) {
        const sig = signalById.get(`sig_dev_${dev.id}`);
        if (sig) matchedSignals.set(sig.id, sig);
      }
    }

    // Match Road Speed Anomalies spatially within <= 180m of bus leg polyline
    if (poly.length >= 2) {
      for (const spd of speedAnomalies) {
        if (spd.coords.length === 0) continue;
        const dist = minDistanceGeometryToPolylineMeters(
          {
            rawType: 'LineString',
            centroidLat: spd.coords[0][0],
            centroidLon: spd.coords[0][1],
            points: [],
            lines: [spd.coords],
          },
          poly
        );
        if (dist !== null && dist <= 180) {
          const sig = signalById.get(`sig_spd_${spd.segmentId}`);
          if (sig) matchedSignals.set(sig.id, sig);
        }
      }

      // Match OSM Construction ways spatially within <= 180m
      for (const osm of overpassWays) {
        const dist = minDistanceGeometryToPolylineMeters(
          {
            rawType: 'LineString',
            centroidLat: osm.centroidLat,
            centroidLon: osm.centroidLon,
            points: [[osm.centroidLat, osm.centroidLon]],
            lines: osm.coords.length >= 2 ? [osm.coords] : [],
          },
          poly
        );
        if (dist !== null && dist <= 180) {
          const sig = signalById.get(`sig_osm_${osm.id}`);
          if (sig) matchedSignals.set(sig.id, sig);
        }
      }

      // Match optional keyed provider incidents spatially within <= 180m
      for (const extra of extraSignals) {
        if (extra.coords.length === 0) continue;
        const dist = minDistanceGeometryToPolylineMeters(
          {
            rawType: extra.coords.length > 1 ? 'LineString' : 'Point',
            centroidLat: extra.centroidLat,
            centroidLon: extra.centroidLon,
            points: extra.coords.length === 1 ? [extra.coords[0]] : [],
            lines: extra.coords.length > 1 ? [extra.coords] : [],
          },
          poly
        );
        if (dist !== null && dist <= 180) {
          const sig = signalById.get(extra.id) || extra;
          matchedSignals.set(sig.id, sig);
        }
      }
    }
  }

  const matchedList = Array.from(matchedSignals.values());
  const officialIncidentCount = matchedList.filter(
    (s) => s.kind === 'official_incident' || s.kind === 'metro_alert'
  ).length;
  const speedAnomalyCount = matchedList.filter((s) => s.kind === 'road_speed_anomaly').length;
  const busDeviationCount = matchedList.filter((s) => s.kind === 'bus_gps_deviation').length;
  const osmConstructionCount = matchedList.filter((s) => s.kind === 'osm_construction').length;

  const checkedSources = [
    {
      id: 'reclaim_traffic_alerts',
      name: 'Reclaim Chennai Traffic Alerts',
      status: isReplay ? 'REPLAY' : feedStatus.feedStatus,
      checked: isReplay || feedStatus.feedStatus === 'CURRENT',
      note: feedStatus.statusLabel,
    },
    {
      id: 'reclaim_road_speeds',
      name: 'Reclaim Chennai Bus-Corridor Road Speeds',
      status: speedsStatus.status,
      checked: speedsStatus.status === 'CURRENT',
      note: speedsStatus.statusLabel,
    },
    {
      id: 'mtc_gtfs_rt',
      name: 'MTC GTFS-RT Vehicle Positions & Bus Deviation Detector',
      status: rtStatus,
      checked: rtStatus === 'LIVE',
      note: `Feed status: ${rtStatus}`,
    },
    {
      id: 'osm_overpass_construction',
      name: 'OSM Overpass Construction Tags',
      status: overpassStatus.status,
      checked: overpassStatus.status === 'CURRENT',
      note: overpassStatus.lastError || `${overpassStatus.waysCount} construction ways cached`,
    },
    ...(params.extraCheckedSources || []),
  ];

  const unavailableSources = checkedSources
    .filter((s) => s.status === 'UNAVAILABLE' || s.status === 'STALE')
    .map((s) => `${s.name} (${s.status})`);

  const caveats: string[] = [];
  if (overpassStatus.status !== 'CURRENT') {
    caveats.push(
      `OSM Overpass road-construction source is ${overpassStatus.status}; unmapped roadworks may not appear.`
    );
  }
  if (!isReplay && feedStatus.feedStatus !== 'CURRENT') {
    caveats.push(`Traffic incident feed is ${feedStatus.feedStatus}; live official alerts cannot be verified as current.`);
  }
  if (!isReplay && speedsStatus.status !== 'CURRENT' && rtStatus !== 'LIVE') {
    caveats.push(
      'Both Reclaim Road Speeds and MTC GTFS-RT live vehicle positions are stale or unavailable; operational diversions cannot be checked.'
    );
  }

  // Strict Outage Gating: never report clear or verified certainty when core incident/telemetry feeds are down in live mode
  const outageGated =
    !isReplay &&
    (feedStatus.feedStatus !== 'CURRENT' ||
      (speedsStatus.status !== 'CURRENT' && rtStatus !== 'LIVE'));

  let verdict: RouteVerificationVerdict;
  let confidenceTier: SignalConfidenceTier;
  let summary: string;

  if (outageGated) {
    verdict = 'Insufficient data to verify route conditions';
    confidenceTier = 'UNKNOWN';
    summary =
      matchedList.length > 0
        ? `Insufficient live data to fully verify route conditions (${unavailableSources.join(', ')}), though ${matchedList.length} cached signal(s) overlap this route.`
        : `Insufficient data to verify route conditions because required real-time feeds are not current (${unavailableSources.join(', ')}).`;
  } else if (
    matchedList.some((s) => s.confidenceTier === 'CONFIRMED') ||
    (officialIncidentCount > 0 && (speedAnomalyCount > 0 || busDeviationCount > 0))
  ) {
    verdict = 'Confirmed disruption';
    confidenceTier = 'CONFIRMED';
    summary = `Confirmed disruption: ${officialIncidentCount} official incident(s) corroborated by live telemetry (${speedAnomalyCount} speed anomaly, ${busDeviationCount} GPS deviation) along this route.`;
  } else if (officialIncidentCount > 0) {
    verdict = 'Officially reported disruption';
    confidenceTier = 'REPORTED';
    summary = `Officially reported disruption: ${officialIncidentCount} active incident(s) intersect this itinerary.`;
  } else if (busDeviationCount > 0) {
    verdict = 'Likely operational diversion';
    confidenceTier = 'INFERRED';
    summary = `Likely operational diversion (inferred from bus GPS): ${busDeviationCount} active off-route moving bus pattern(s) detected on this route/corridor${speedAnomalyCount > 0 ? ` alongside ${speedAnomalyCount} speed slowdown(s)` : ''}, though no official alert was published.`;
  } else if (speedAnomalyCount > 0) {
    verdict = 'Traffic congestion detected';
    confidenceTier = 'INFERRED';
    summary = `Traffic congestion detected on ${speedAnomalyCount} corridor segment(s) along this route based on live MTC fleet probe speeds.`;
  } else if (osmConstructionCount > 0) {
    verdict = 'Possible disruption';
    confidenceTier = 'INFERRED';
    summary = `Possible disruption: ${osmConstructionCount} OpenStreetMap construction tag(s) intersect this route corridor.`;
  } else {
    verdict = 'No disruption found in checked sources';
    confidenceTier = 'REPORTED';
    summary =
      'No disruption found in checked sources (Reclaim traffic alerts, bus-corridor speeds, and MTC GPS deviation detector). Checked feeds do not publish every municipal roadwork or local diversion.';
  }

  return {
    verdict,
    confidenceTier,
    summary,
    checkedSources,
    unavailableSources,
    matchedSignals: matchedList,
    officialIncidentCount,
    speedAnomalyCount,
    busDeviationCount,
    osmConstructionCount,
    caveats,
    verifiedAtIso: new Date(nowMs).toISOString(),
  };
}
