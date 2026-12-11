import './env.ts';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import type {
  DataStatus,
  LiveVehicle,
  RouteReliabilityStat,
  TransitAlert,
  VehicleCapabilities,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import { getReclaimMapsBase, getReclaimMetroBase } from './env.ts';
import { attachProcessedSummary, fetchUpstream } from './inspector.ts';

const RECLAIM_MAPS_BASE = getReclaimMapsBase();
const RECLAIM_METRO_BASE = getReclaimMetroBase();
const POLL_TTL_MS = Number(process.env.ZTRANSIT_RT_POLL_MS || 15000);
const STALE_THRESHOLD_SEC = Number(process.env.ZTRANSIT_RT_STALE_SEC || 180);

export interface TripUpdateStopRecord {
  stopSequence: number | null;
  stopId: string | null;
  arrivalTime: number | null;
  arrivalDelay: number | null;
  departureTime: number | null;
  departureDelay: number | null;
}

export interface DecodedTripUpdate {
  tripId: string;
  routeId: string | null;
  vehicleId: string | null;
  timestamp: number | null;
  stopTimeUpdates: TripUpdateStopRecord[];
}

export interface RealtimeSnapshot {
  fetchedAtMs: number;
  fetchedAtIso: string;
  feedTimestamp: number | null;
  feedAgeSec: number | null;
  feedStatus: DataStatus;
  statusMessage: string;
  statusJson: Record<string, unknown> | null;
  vehicles: LiveVehicle[];
  vehiclesByTripId: Map<string, LiveVehicle>;
  tripUpdatesByTripId: Map<string, DecodedTripUpdate>;
  vehiclesInfoCount: number;
}

let cachedSnapshot: RealtimeSnapshot | null = null;
let inflightSnapshotPromise: Promise<RealtimeSnapshot> | null = null;
let lastObservationWriteMs = 0;
let cachedInfoMap: Record<
  string,
  {
    ac?: boolean;
    electric?: boolean;
    low_floor?: boolean;
    service?: string;
    operator?: string;
    depot?: string;
    status?: string;
    route?: string;
    working?: string;
    next_stop?: string;
    trip?: string;
  }
> = {};
let cachedMtcIdentifiers: {
  feedSha256: string | null;
  knownRoutes: Set<string>;
  knownTrips: Set<string>;
} | null = null;

function getMtcKnownIdentifiers(): { knownRoutes: Set<string>; knownTrips: Set<string> } {
  const db = getDb();
  const activeFeed = db
    .prepare(
      `SELECT sha256 FROM feed_versions WHERE feed_id = 'mtc' AND is_active = 1 ORDER BY id DESC LIMIT 1`
    )
    .get() as { sha256?: string } | undefined;
  const activeSha = activeFeed?.sha256 ?? null;

  if (
    cachedMtcIdentifiers &&
    cachedMtcIdentifiers.feedSha256 === activeSha &&
    cachedMtcIdentifiers.knownRoutes.size > 0
  ) {
    return {
      knownRoutes: cachedMtcIdentifiers.knownRoutes,
      knownTrips: cachedMtcIdentifiers.knownTrips,
    };
  }

  const knownRoutes = new Set(
    (
      db.prepare(`SELECT source_route_id FROM routes WHERE feed_id = 'mtc'`).all() as Array<{
        source_route_id: string;
      }>
    ).map((r) => r.source_route_id)
  );
  const knownTrips = new Set(
    (
      db.prepare(`SELECT source_trip_id FROM trips WHERE feed_id = 'mtc'`).all() as Array<{
        source_trip_id: string;
      }>
    ).map((t) => t.source_trip_id)
  );

  if (knownRoutes.size > 0) {
    cachedMtcIdentifiers = { feedSha256: activeSha, knownRoutes, knownTrips };
  }
  return { knownRoutes, knownTrips };
}

interface RawVehiclesInfoPayload {
  t?: number;
  network?: string;
  v?: Record<
    string,
    {
      ac?: boolean;
      electric?: boolean;
      low_floor?: boolean;
      service?: string;
      operator?: string;
      depot?: string;
      status?: string;
      route?: string;
      working?: string;
      next_stop?: string;
      trip?: string;
    }
  >;
}

interface RawRtStatus {
  ok?: boolean;
  error?: string | null;
  generated?: number;
  generated_iso?: string;
  input_age_s?: number;
  newest_fix_age_s?: number;
  vehicles?: number;
  on_trip?: number;
  static_feed_version?: string;
}

export function evaluateFreshnessStatus(
  fixAgeSec: number,
  feedAgeSec: number | null,
  hasMatch: boolean,
  staleThresholdSec = STALE_THRESHOLD_SEC
): DataStatus {
  if (!hasMatch) return 'UNMATCHED';
  if (fixAgeSec > staleThresholdSec || (feedAgeSec !== null && feedAgeSec > staleThresholdSec)) {
    return 'STALE';
  }
  return 'LIVE';
}

export async function getRealtimeSnapshot(forceRefresh = false): Promise<RealtimeSnapshot> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedSnapshot && nowMs - cachedSnapshot.fetchedAtMs < POLL_TTL_MS) {
    return cachedSnapshot;
  }
  if (inflightSnapshotPromise) {
    return inflightSnapshotPromise;
  }

  inflightSnapshotPromise = fetchAndBuildRealtimeSnapshot().finally(() => {
    inflightSnapshotPromise = null;
  });
  return inflightSnapshotPromise;
}

async function fetchAndBuildRealtimeSnapshot(): Promise<RealtimeSnapshot> {
  const db = getDb();
  const fetchedAtMs = Date.now();
  const fetchedAtIso = new Date(fetchedAtMs).toISOString();

  // Fetch status.json, vehicle_positions.pb, trip_updates.pb, vehicles_info.json in parallel
  const [statusRes, vpRes, tuRes, infoRes] = await Promise.all([
    fetchUpstream<RawRtStatus>(`${RECLAIM_MAPS_BASE}/mapsv2/rt/status.json`, {
      feature: 'realtime_status',
      sourceId: 'reclaim_mtc_rt',
      timeoutMs: 10000,
      retries: 0,
    }),
    fetchUpstream<Buffer>(`${RECLAIM_MAPS_BASE}/mapsv2/rt/vehicle_positions.pb`, {
      feature: 'realtime_vehicle_positions',
      sourceId: 'reclaim_mtc_rt',
      timeoutMs: 15000,
      retries: 0,
      responseType: 'buffer',
      decodePreview: (buf) => {
        try {
          const msg = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buf as Buffer));
          const obj = GtfsRealtimeBindings.transit_realtime.FeedMessage.toObject(msg, {
            enums: String,
            longs: Number,
          }) as { header?: unknown; entity?: unknown[] };
          return {
            format: 'protobuf_decoded',
            preview: JSON.stringify(
              {
                header: obj.header,
                entityCount: obj.entity?.length ?? 0,
                sampleEntities: (obj.entity || []).slice(0, 4),
              },
              null,
              2
            ),
          };
        } catch (e) {
          return { format: 'error', preview: `Protobuf decode error: ${String(e)}` };
        }
      },
    }),
    fetchUpstream<Buffer>(`${RECLAIM_MAPS_BASE}/mapsv2/rt/trip_updates.pb`, {
      feature: 'realtime_trip_updates',
      sourceId: 'reclaim_mtc_rt',
      timeoutMs: 12000,
      retries: 0,
      responseType: 'buffer',
      decodePreview: (buf) => {
        try {
          const msg = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buf as Buffer));
          const obj = GtfsRealtimeBindings.transit_realtime.FeedMessage.toObject(msg, {
            enums: String,
            longs: Number,
          }) as { header?: unknown; entity?: unknown[] };
          return {
            format: 'protobuf_decoded',
            preview: JSON.stringify(
              {
                header: obj.header,
                entityCount: obj.entity?.length ?? 0,
                sampleEntities: (obj.entity || []).slice(0, 3),
              },
              null,
              2
            ),
          };
        } catch (e) {
          return { format: 'error', preview: `Protobuf decode error: ${String(e)}` };
        }
      },
    }),
    fetchUpstream<RawVehiclesInfoPayload>(`${RECLAIM_MAPS_BASE}/mapsv2/rt/vehicles_info.json`, {
      feature: 'realtime_vehicles_info',
      sourceId: 'reclaim_mtc_rt',
      timeoutMs: 12000,
      retries: 0,
    }),
  ]);

  if (!vpRes.ok || !vpRes.data) {
    if (cachedSnapshot && cachedSnapshot.vehicles.length > 0) {
      const elapsedSec = Math.max(0, Math.floor((fetchedAtMs - cachedSnapshot.fetchedAtMs) / 1000));
      const staleAgeSec = (cachedSnapshot.feedAgeSec ?? 0) + elapsedSec;
      if (staleAgeSec <= STALE_THRESHOLD_SEC * 2) {
        const staleVehicles = cachedSnapshot.vehicles.map((v) => ({
          ...v,
          fixAgeSec: v.fixAgeSec + elapsedSec,
          feedAgeSec: staleAgeSec,
          status: (v.status === 'UNMATCHED' ? 'UNMATCHED' : 'STALE') as DataStatus,
        }));
        const staleByTrip = new Map<string, LiveVehicle>();
        for (const sv of staleVehicles) {
          if (sv.sourceTripId && sv.status !== 'UNMATCHED') {
            staleByTrip.set(sv.sourceTripId, sv);
          }
        }
        const staleSnapshot: RealtimeSnapshot = {
          ...cachedSnapshot,
          fetchedAtMs,
          fetchedAtIso,
          feedAgeSec: staleAgeSec,
          feedStatus: 'STALE',
          statusMessage: `Showing cached MTC GPS (${staleVehicles.length} vehicles, ${staleAgeSec}s old; live refresh failed: ${vpRes.error || 'fetch failed'})`,
          vehicles: staleVehicles,
          vehiclesByTripId: staleByTrip,
        };
        cachedSnapshot = staleSnapshot;
        return staleSnapshot;
      }
    }

    const unavailable: RealtimeSnapshot = {
      fetchedAtMs,
      fetchedAtIso,
      feedTimestamp: null,
      feedAgeSec: null,
      feedStatus: 'UNAVAILABLE',
      statusMessage: `Reclaim MTC GTFS-RT unavailable: ${vpRes.error || 'fetch failed'}`,
      statusJson: (statusRes.data as Record<string, unknown>) || null,
      vehicles: [],
      vehiclesByTripId: new Map(),
      tripUpdatesByTripId: new Map(),
      vehiclesInfoCount: 0,
    };
    cachedSnapshot = unavailable;
    return unavailable;
  }

  // Load known MTC trip_ids and route_ids (cached by active MTC feed sha256)
  const { knownRoutes, knownTrips } = getMtcKnownIdentifiers();

  let infoMap = cachedInfoMap;
  if (infoRes.ok && infoRes.data?.v) {
    infoMap = infoRes.data.v;
    cachedInfoMap = infoMap;
  }
  const infoCount = Object.keys(infoMap).length;
  if (infoRes.ok) {
    attachProcessedSummary(infoRes.inspectorId, { vehiclesWithMetadata: infoCount });
  }

  const vpFeed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(vpRes.data));
  const vpHeaderTs = Number(vpFeed.header?.timestamp || Math.floor(fetchedAtMs / 1000));
  const nowSec = Math.floor(fetchedAtMs / 1000);
  const feedAgeSec =
    typeof statusRes.data?.input_age_s === 'number'
      ? statusRes.data.input_age_s
      : Math.max(0, nowSec - vpHeaderTs);

  const statusEnumNames: Record<number, string> = {
    0: 'INCOMING_AT',
    1: 'STOPPED_AT',
    2: 'IN_TRANSIT_TO',
  };

  const vehicles: LiveVehicle[] = [];
  const vehiclesByTripId = new Map<string, LiveVehicle>();

  for (const entity of vpFeed.entity || []) {
    const vp = entity.vehicle;
    if (!vp || !vp.position) continue;
    const lat = Number(vp.position.latitude);
    const lon = Number(vp.position.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const vehicleId = vp.vehicle?.id || entity.id || 'unknown';
    const srcRouteId = vp.trip?.routeId || null;
    const srcTripId = vp.trip?.tripId || null;
    const ts = Number(vp.timestamp || vpHeaderTs);
    const fixAgeSec = Math.max(0, nowSec - ts);

    let canonicalRouteId: string | null = null;
    let canonicalTripId: string | null = null;
    let hasMatch = false;
    let matchEvidence = 'No GTFS route_id or trip_id provided in feed';

    if (srcTripId && knownTrips.has(srcTripId)) {
      canonicalTripId = `mtc:${srcTripId}`;
      if (srcRouteId && knownRoutes.has(srcRouteId)) {
        canonicalRouteId = `mtc:${srcRouteId}`;
      }
      hasMatch = true;
      matchEvidence = `Exact GTFS trip_id match (${srcTripId})`;
    } else if (srcRouteId && knownRoutes.has(srcRouteId)) {
      canonicalRouteId = `mtc:${srcRouteId}`;
      hasMatch = true;
      if (srcTripId && srcTripId.startsWith('new-')) {
        matchEvidence = `Matched route_id (${srcRouteId}); extra trip (${srcTripId}) not in static schedule`;
      } else {
        matchEvidence = `Matched route_id (${srcRouteId}); trip_id not in static schedule`;
      }
    } else if (srcRouteId || srcTripId) {
      matchEvidence = `Unmatched identifiers: route_id=${srcRouteId || 'none'}, trip_id=${srcTripId || 'none'}`;
    }

    const extra = infoMap[vehicleId] || {};
    const capabilities: VehicleCapabilities = {
      ac: extra.ac,
      electric: extra.electric,
      lowFloor: extra.low_floor,
      service: extra.service,
      operator: extra.operator,
      depot: extra.depot,
      operatorStatus: extra.status,
      nextStop: extra.next_stop,
      working: extra.working,
      tripKind: extra.trip,
    };

    const status = evaluateFreshnessStatus(fixAgeSec, feedAgeSec, hasMatch);
    const vehicle: LiveVehicle = {
      vehicleId,
      lat,
      lon,
      bearing: vp.position.bearing !== undefined ? Number(vp.position.bearing) : null,
      speedMps: vp.position.speed !== undefined ? Number(vp.position.speed) : null,
      timestamp: ts,
      observedAtIso: new Date(ts * 1000).toISOString(),
      fixAgeSec,
      feedAgeSec,
      sourceRouteId: srcRouteId,
      canonicalRouteId,
      sourceTripId: srcTripId,
      canonicalTripId,
      currentStatus: statusEnumNames[Number(vp.currentStatus ?? 2)] || 'IN_TRANSIT_TO',
      status,
      matchEvidence,
      capabilities,
    };

    vehicles.push(vehicle);
    if (srcTripId && hasMatch) {
      vehiclesByTripId.set(srcTripId, vehicle);
    }
  }

  attachProcessedSummary(vpRes.inspectorId, {
    totalEntities: vehicles.length,
    matchedVehicles: vehicles.filter((v) => v.status === 'LIVE').length,
    staleVehicles: vehicles.filter((v) => v.status === 'STALE').length,
    unmatchedVehicles: vehicles.filter((v) => v.status === 'UNMATCHED').length,
  });

  // Decode TripUpdates (preserve cached TripUpdates when upstream fails transiently within stale threshold)
  let tripUpdatesByTripId = new Map<string, DecodedTripUpdate>();
  const observationsToStore: Array<{
    observedAt: string;
    vehicleId: string | null;
    sourceRouteId: string | null;
    sourceTripId: string;
    stopId: string | null;
    delaySec: number;
  }> = [];

  if (tuRes.ok && tuRes.data) {
    const tuFeed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(tuRes.data));
    for (const entity of tuFeed.entity || []) {
      const tu = entity.tripUpdate;
      if (!tu || !tu.trip?.tripId) continue;
      const tripId = tu.trip.tripId;
      const routeId = tu.trip.routeId || null;
      const vehicleId = tu.vehicle?.id || null;
      const ts = tu.timestamp ? Number(tu.timestamp) : vpHeaderTs;

      const stopTimeUpdates: TripUpdateStopRecord[] = (tu.stopTimeUpdate || []).map((stu) => {
        const arrDelay = stu.arrival?.delay !== undefined ? Number(stu.arrival.delay) : null;
        const depDelay = stu.departure?.delay !== undefined ? Number(stu.departure.delay) : null;
        return {
          stopSequence: stu.stopSequence !== undefined ? Number(stu.stopSequence) : null,
          stopId: stu.stopId || null,
          arrivalTime: stu.arrival?.time ? Number(stu.arrival.time) : null,
          arrivalDelay: arrDelay,
          departureTime: stu.departure?.time ? Number(stu.departure.time) : null,
          departureDelay: depDelay,
        };
      });

      tripUpdatesByTripId.set(tripId, {
        tripId,
        routeId,
        vehicleId,
        timestamp: ts,
        stopTimeUpdates,
      });

      const firstStuWithDelay = stopTimeUpdates.find(
        (s) => s.departureDelay !== null || s.arrivalDelay !== null
      );
      if (firstStuWithDelay && routeId && knownRoutes.has(routeId)) {
        const delaySec = firstStuWithDelay.departureDelay ?? firstStuWithDelay.arrivalDelay ?? 0;
        observationsToStore.push({
          observedAt: fetchedAtIso,
          vehicleId,
          sourceRouteId: routeId,
          sourceTripId: tripId,
          stopId: firstStuWithDelay.stopId,
          delaySec,
        });
      }
    }
    attachProcessedSummary(tuRes.inspectorId, {
      tripUpdatesCount: tripUpdatesByTripId.size,
      delayObservationsQueued: observationsToStore.length,
    });
  } else if (
    cachedSnapshot &&
    cachedSnapshot.tripUpdatesByTripId.size > 0 &&
    fetchedAtMs - cachedSnapshot.fetchedAtMs <= STALE_THRESHOLD_SEC * 1000
  ) {
    tripUpdatesByTripId = cachedSnapshot.tripUpdatesByTripId;
  }

  // Persist TripUpdate delay observations at most once per 60 seconds for historical reliability analytics
  if (observationsToStore.length > 0 && fetchedAtMs - lastObservationWriteMs > 60000) {
    lastObservationWriteMs = fetchedAtMs;
    const insObs = db.prepare(`
      INSERT INTO realtime_observations (observed_at, source, vehicle_id, source_route_id, source_trip_id, stop_id, delay_sec, status)
      VALUES (?, 'reclaim_gtfs_rt', ?, ?, ?, ?, ?, 'OBSERVED')
    `);
    const tx = db.transaction(() => {
      for (const o of observationsToStore.slice(0, 400)) {
        insObs.run(o.observedAt, o.vehicleId, o.sourceRouteId, o.sourceTripId, o.stopId, o.delaySec);
      }
    });
    tx();
  }

  const overallStatus: DataStatus =
    feedAgeSec > STALE_THRESHOLD_SEC ? 'STALE' : vehicles.length > 0 ? 'LIVE' : 'UNAVAILABLE';

  const snapshot: RealtimeSnapshot = {
    fetchedAtMs,
    fetchedAtIso,
    feedTimestamp: vpHeaderTs,
    feedAgeSec,
    feedStatus: overallStatus,
    statusMessage:
      overallStatus === 'LIVE'
        ? `Live MTC GPS (${vehicles.length} vehicles, feed age ${feedAgeSec}s)`
        : `MTC feed age ${feedAgeSec}s exceeds freshness threshold (${STALE_THRESHOLD_SEC}s)`,
    statusJson: (statusRes.data as Record<string, unknown>) || null,
    vehicles,
    vehiclesByTripId,
    tripUpdatesByTripId,
    vehiclesInfoCount: infoCount,
  };

  cachedSnapshot = snapshot;
  return snapshot;
}

export async function fetchCmrlAlerts(): Promise<{ alerts: TransitAlert[]; status: DataStatus; message: string }> {
  const res = await fetchUpstream<Buffer>(`${RECLAIM_METRO_BASE}/rt/chennai/service_alerts.pb`, {
    feature: 'cmrl_service_alerts',
    sourceId: 'reclaim_cmrl_alerts',
    timeoutMs: 8000,
    responseType: 'buffer',
    decodePreview: (buf) => {
      try {
        const msg = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buf as Buffer));
        const obj = GtfsRealtimeBindings.transit_realtime.FeedMessage.toObject(msg, {
          enums: String,
          longs: Number,
        });
        return { format: 'protobuf_decoded', preview: JSON.stringify(obj, null, 2) };
      } catch (e) {
        return { format: 'error', preview: String(e) };
      }
    },
  });

  if (!res.ok || !res.data) {
    return {
      alerts: [],
      status: 'UNAVAILABLE',
      message: `CMRL service_alerts.pb unavailable: ${res.error}`,
    };
  }

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(res.data));
  const alerts: TransitAlert[] = [];
  for (const entity of feed.entity || []) {
    const a = entity.alert;
    if (!a) continue;
    const headerText = a.headerText?.translation?.[0]?.text || 'CMRL Service Alert';
    const descText = a.descriptionText?.translation?.[0]?.text || headerText;
    const routeIds = (a.informedEntity || [])
      .map((ie) => ie.routeId)
      .filter((r): r is string => Boolean(r));
    const period = a.activePeriod?.[0];
    alerts.push({
      id: `cmrl:${entity.id}`,
      source: 'Reclaim CMRL GTFS-RT Alerts',
      agency: 'Chennai Metro Rail Limited (CMRL)',
      city: 'chennai',
      alertType: 'metro_service_alert',
      severity: null,
      status: 'active',
      place: 'Chennai Metro Network',
      text: descText,
      startIso: period?.start ? new Date(Number(period.start) * 1000).toISOString() : null,
      endIso: period?.end ? new Date(Number(period.end) * 1000).toISOString() : null,
      sourceUrl: 'https://metro.reclaim.city/rt/chennai/status.json',
      lat: null,
      lon: null,
      routeIds,
      dataStatus: 'LIVE',
    });
  }

  attachProcessedSummary(res.inspectorId, { cmrlAlertsCount: alerts.length });
  return {
    alerts,
    status: 'LIVE',
    message: alerts.length === 0 ? 'CMRL feed healthy (0 active alerts)' : `${alerts.length} CMRL alert(s)`,
  };
}

export function getRouteReliabilityFromObservations(sourceRouteId: string): RouteReliabilityStat {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt,
              AVG(delay_sec) as avg_delay,
              SUM(CASE WHEN ABS(delay_sec) <= 300 THEN 1 ELSE 0 END) as on_time_cnt,
              MIN(observed_at) as oldest,
              MAX(observed_at) as newest
       FROM realtime_observations
       WHERE source_route_id = ?`
    )
    .get(sourceRouteId) as {
    cnt: number;
    avg_delay: number | null;
    on_time_cnt: number | null;
    oldest: string | null;
    newest: string | null;
  };

  const count = Number(row?.cnt || 0);
  const sufficientData = count >= 5;

  return {
    routeId: sourceRouteId,
    sampleCount: count,
    avgDelaySec: sufficientData && row.avg_delay !== null ? Math.round(row.avg_delay) : null,
    onTimePct:
      sufficientData && row.on_time_cnt !== null
        ? Math.round((Number(row.on_time_cnt) / count) * 100)
        : null,
    oldestSampleIso: row?.oldest || null,
    newestSampleIso: row?.newest || null,
    methodology:
      'Derived strictly from persisted GTFS-RT TripUpdate delay observations on this instance. On-time defined as |delay| <= 300s. Requires >= 5 observations before displaying metrics.',
    sufficientData,
  };
}
