import { randomUUID } from 'node:crypto';
import type {
  BusDeviationEventRecord,
  BusDeviationsSnapshotStatus,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  getDeviationDistanceMeters,
  getDeviationMinMovementMeters,
  getDeviationTerminalExclusionMeters,
} from './env.ts';
import { updateDataSourceHealth } from './inspector.ts';
import { minDistancePointToPolylineMeters, notifyActiveJourneyStreams } from './monitoring.ts';
import { getRealtimeSnapshot, type RealtimeSnapshot } from './realtime.ts';
import { haversineMeters } from './transitService.ts';

interface CachedStopCoord {
  stopId: string;
  lat: number;
  lon: number;
}

interface CachedTripGeometry {
  tripId: string;
  routeId: string;
  shapeId: string | null;
  firstStop: CachedStopCoord | null;
  lastStop: CachedStopCoord | null;
  polyline: Array<[number, number]>;
}

interface CachedRouteFallback {
  routeId: string;
  sourceRouteId: string;
  shortName: string;
  variants: Array<{
    shapeId: string | null;
    firstStop: CachedStopCoord | null;
    lastStop: CachedStopCoord | null;
    polyline: Array<[number, number]>;
  }>;
}

interface VehicleObservation {
  lat: number;
  lon: number;
  timestamp: number;
  routeId: string;
  sourceRouteId: string;
  routeShortName: string;
  tripId: string | null;
  shapeId: string | null;
  movedMeters: number;
  terminalDistanceMeters: number;
  offRouteMeters: number;
  qualifiesMovingOffRoute: boolean;
}

interface DeviationDetectorThresholds {
  offRouteMeters: number;
  terminalExclusionMeters: number;
  minMovementMeters: number;
}

export class BusDeviationDetector {
  private cachedFeedKey: string | null = null;
  private shapesCache = new Map<string, Array<[number, number]>>();
  private tripCache = new Map<string, CachedTripGeometry | null>();
  private routeCache = new Map<string, CachedRouteFallback | null>();
  private routeBySourceCache = new Map<string, string>();
  private vehicleBuffers = new Map<string, VehicleObservation[]>();
  private lastEvaluatedIso: string | null = null;
  private lastVehiclesEvaluated = 0;
  private lastMovingVehiclesEvaluated = 0;
  private lastFeedStatus: 'LIVE' | 'STALE' | 'UNAVAILABLE' = 'UNAVAILABLE';

  private getThresholds(): DeviationDetectorThresholds {
    return {
      offRouteMeters: getDeviationDistanceMeters(),
      terminalExclusionMeters: getDeviationTerminalExclusionMeters(),
      minMovementMeters: getDeviationMinMovementMeters(),
    };
  }

  private ensureCacheCurrent(): string | null {
    const db = getDb();
    const activeFeed = db
      .prepare(
        `SELECT feed_id, sha256 FROM feed_versions WHERE is_active = 1 AND feed_id LIKE 'mtc%' ORDER BY id DESC LIMIT 1`
      )
      .get() as { feed_id: string; sha256: string } | undefined;

    const fallbackFeed =
      activeFeed ||
      (db
        .prepare(`SELECT feed_id, sha256 FROM feed_versions WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
        .get() as { feed_id: string; sha256: string } | undefined);

    if (!fallbackFeed) {
      this.cachedFeedKey = null;
      return null;
    }

    const key = `${fallbackFeed.feed_id}:${fallbackFeed.sha256}`;
    if (this.cachedFeedKey !== key) {
      this.cachedFeedKey = key;
      this.shapesCache.clear();
      this.tripCache.clear();
      this.routeCache.clear();
      this.routeBySourceCache.clear();

      const routeRows = db
        .prepare(`SELECT id, source_route_id FROM routes WHERE feed_id = ?`)
        .all(fallbackFeed.feed_id) as Array<{ id: string; source_route_id: string }>;
      for (const r of routeRows) {
        this.routeBySourceCache.set(r.source_route_id.toUpperCase(), r.id);
      }
    }
    return fallbackFeed.feed_id;
  }

  private loadShapePolyline(feedId: string, shapeId: string | null): Array<[number, number]> {
    if (!shapeId) return [];
    const cacheKey = `${feedId}:${shapeId}`;
    const existing = this.shapesCache.get(cacheKey);
    if (existing) return existing;

    const db = getDb();
    const pts = db
      .prepare(
        `SELECT pt_lat, pt_lon FROM shape_points WHERE feed_id = ? AND shape_id = ? ORDER BY pt_sequence ASC`
      )
      .all(feedId, shapeId) as Array<{ pt_lat: number; pt_lon: number }>;

    const polyline: Array<[number, number]> = pts.map((p) => [p.pt_lat, p.pt_lon]);
    this.shapesCache.set(cacheKey, polyline);
    return polyline;
  }

  private getTripTerminals(tripId: string): {
    firstStop: CachedStopCoord | null;
    lastStop: CachedStopCoord | null;
  } {
    const db = getDb();
    const first = db
      .prepare(
        `SELECT s.id, s.stop_lat, s.stop_lon
         FROM stop_times st
         JOIN stops s ON s.id = st.stop_id
         WHERE st.trip_id = ?
         ORDER BY st.stop_sequence ASC
         LIMIT 1`
      )
      .get(tripId) as { id: string; stop_lat: number; stop_lon: number } | undefined;

    const last = db
      .prepare(
        `SELECT s.id, s.stop_lat, s.stop_lon
         FROM stop_times st
         JOIN stops s ON s.id = st.stop_id
         WHERE st.trip_id = ?
         ORDER BY st.stop_sequence DESC
         LIMIT 1`
      )
      .get(tripId) as { id: string; stop_lat: number; stop_lon: number } | undefined;

    return {
      firstStop: first ? { stopId: first.id, lat: first.stop_lat, lon: first.stop_lon } : null,
      lastStop: last ? { stopId: last.id, lat: last.stop_lat, lon: last.stop_lon } : null,
    };
  }

  private resolveTripGeometry(feedId: string, canonicalOrSourceTripId: string | null): CachedTripGeometry | null {
    if (!canonicalOrSourceTripId) return null;
    if (this.tripCache.has(canonicalOrSourceTripId)) {
      return this.tripCache.get(canonicalOrSourceTripId) || null;
    }

    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, route_id, shape_id FROM trips WHERE id = ? OR (feed_id = ? AND source_trip_id = ?) LIMIT 1`
      )
      .get(canonicalOrSourceTripId, feedId, canonicalOrSourceTripId) as
      | { id: string; route_id: string; shape_id: string | null }
      | undefined;

    if (!row) {
      this.tripCache.set(canonicalOrSourceTripId, null);
      return null;
    }

    const { firstStop, lastStop } = this.getTripTerminals(row.id);
    const polyline = this.loadShapePolyline(feedId, row.shape_id);
    const geom: CachedTripGeometry = {
      tripId: row.id,
      routeId: row.route_id,
      shapeId: row.shape_id,
      firstStop,
      lastStop,
      polyline,
    };
    this.tripCache.set(canonicalOrSourceTripId, geom);
    return geom;
  }

  private resolveRouteFallback(feedId: string, canonicalOrSourceRouteId: string | null): CachedRouteFallback | null {
    if (!canonicalOrSourceRouteId) return null;
    const resolvedId =
      this.routeBySourceCache.get(canonicalOrSourceRouteId.toUpperCase()) || canonicalOrSourceRouteId;
    if (this.routeCache.has(resolvedId)) {
      return this.routeCache.get(resolvedId) || null;
    }

    const db = getDb();
    const routeRow = db
      .prepare(
        `SELECT id, source_route_id, route_short_name
         FROM routes
         WHERE id = ? OR (feed_id = ? AND (UPPER(source_route_id) = UPPER(?) OR UPPER(route_short_name) = UPPER(?)))
         LIMIT 1`
      )
      .get(resolvedId, feedId, canonicalOrSourceRouteId, canonicalOrSourceRouteId) as
      | { id: string; source_route_id: string; route_short_name: string }
      | undefined;

    if (!routeRow) {
      this.routeCache.set(resolvedId, null);
      return null;
    }

    const repTrips = db
      .prepare(
        `SELECT id, direction_id, shape_id
         FROM trips
         WHERE route_id = ? AND shape_id IS NOT NULL
         GROUP BY direction_id, shape_id
         ORDER BY direction_id ASC
         LIMIT 4`
      )
      .all(routeRow.id) as Array<{ id: string; direction_id: number; shape_id: string }>;

    const variants = repTrips
      .map((t) => {
        const { firstStop, lastStop } = this.getTripTerminals(t.id);
        const polyline = this.loadShapePolyline(feedId, t.shape_id);
        return {
          shapeId: t.shape_id,
          firstStop,
          lastStop,
          polyline,
        };
      })
      .filter((v) => v.polyline.length >= 2);

    const fallback: CachedRouteFallback = {
      routeId: routeRow.id,
      sourceRouteId: routeRow.source_route_id,
      shortName: routeRow.route_short_name,
      variants,
    };
    this.routeCache.set(resolvedId, fallback);
    this.routeCache.set(routeRow.id, fallback);
    return fallback;
  }

  public evaluateSnapshot(
    snapshot: Pick<RealtimeSnapshot, 'feedStatus' | 'fetchedAtIso' | 'vehicles'>,
    nowIso = new Date().toISOString()
  ): {
    activeEvents: BusDeviationEventRecord[];
    vehiclesEvaluated: number;
    movingVehiclesEvaluated: number;
  } {
    const thresholds = this.getThresholds();
    this.lastEvaluatedIso = nowIso;

    if (snapshot.feedStatus === 'UNAVAILABLE') {
      this.lastFeedStatus = 'UNAVAILABLE';
      this.lastVehiclesEvaluated = 0;
      this.lastMovingVehiclesEvaluated = 0;
      return {
        activeEvents: listActiveBusDeviations(),
        vehiclesEvaluated: 0,
        movingVehiclesEvaluated: 0,
      };
    }

    this.lastFeedStatus = snapshot.feedStatus === 'LIVE' ? 'LIVE' : 'STALE';
    const feedId = this.ensureCacheCurrent();
    if (!feedId) {
      return {
        activeEvents: listActiveBusDeviations(),
        vehiclesEvaluated: 0,
        movingVehiclesEvaluated: 0,
      };
    }

    let vehiclesEvaluated = 0;
    let movingVehiclesEvaluated = 0;
    const movingOffRouteNow: VehicleObservation[] = [];

    for (const v of snapshot.vehicles) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue;
      if (!v.canonicalRouteId && !v.sourceRouteId) continue;

      const tripGeom = this.resolveTripGeometry(feedId, v.canonicalTripId || v.sourceTripId);
      const routeFallback = this.resolveRouteFallback(
        feedId,
        tripGeom?.routeId || v.canonicalRouteId || v.sourceRouteId
      );

      if (!routeFallback) continue;

      // Exact trip shape first, else closest route direction shape
      let selectedShapeId: string | null = null;
      let selectedPolyline: Array<[number, number]> = [];
      let firstStop: CachedStopCoord | null = null;
      let lastStop: CachedStopCoord | null = null;

      if (tripGeom && tripGeom.polyline.length >= 2) {
        selectedShapeId = tripGeom.shapeId;
        selectedPolyline = tripGeom.polyline;
        firstStop = tripGeom.firstStop;
        lastStop = tripGeom.lastStop;
      } else if (routeFallback.variants.length > 0) {
        let bestDist = Infinity;
        for (const variant of routeFallback.variants) {
          const d = minDistancePointToPolylineMeters(v.lat, v.lon, variant.polyline);
          if (d !== null && d < bestDist) {
            bestDist = d;
            selectedShapeId = variant.shapeId;
            selectedPolyline = variant.polyline;
            firstStop = variant.firstStop;
            lastStop = variant.lastStop;
          }
        }
      }

      if (selectedPolyline.length < 2) continue;

      vehiclesEvaluated++;
      const offRouteMeters = minDistancePointToPolylineMeters(v.lat, v.lon, selectedPolyline);
      if (offRouteMeters === null) continue;

      let terminalDistanceMeters = Infinity;
      if (firstStop) {
        terminalDistanceMeters = Math.min(
          terminalDistanceMeters,
          haversineMeters(v.lat, v.lon, firstStop.lat, firstStop.lon)
        );
      }
      if (lastStop) {
        terminalDistanceMeters = Math.min(
          terminalDistanceMeters,
          haversineMeters(v.lat, v.lon, lastStop.lat, lastStop.lon)
        );
      }
      if (!Number.isFinite(terminalDistanceMeters)) {
        // Fallback to endpoints of polyline if stop terminals missing
        const startPt = selectedPolyline[0];
        const endPt = selectedPolyline[selectedPolyline.length - 1];
        terminalDistanceMeters = Math.min(
          haversineMeters(v.lat, v.lon, startPt[0], startPt[1]),
          haversineMeters(v.lat, v.lon, endPt[0], endPt[1])
        );
      }

      const buf = this.vehicleBuffers.get(v.vehicleId) || [];
      const prev = buf.length > 0 ? buf[buf.length - 1] : null;
      if (prev && prev.timestamp === v.timestamp) {
        // Same GPS fix timestamp; skip duplicate without resetting buffer
        if (prev.qualifiesMovingOffRoute) {
          movingVehiclesEvaluated++;
          movingOffRouteNow.push(prev);
        }
        continue;
      }

      const movedMeters = prev
        ? Math.round(haversineMeters(prev.lat, prev.lon, v.lat, v.lon) * 10) / 10
        : 0;

      const isMoving = movedMeters >= thresholds.minMovementMeters;
      if (isMoving) movingVehiclesEvaluated++;

      const notNearTerminal = terminalDistanceMeters > thresholds.terminalExclusionMeters;
      const isOffShape = offRouteMeters > thresholds.offRouteMeters;
      const qualifiesMovingOffRoute = isMoving && notNearTerminal && isOffShape;

      const obs: VehicleObservation = {
        lat: v.lat,
        lon: v.lon,
        timestamp: v.timestamp,
        routeId: routeFallback.routeId,
        sourceRouteId: routeFallback.sourceRouteId,
        routeShortName: routeFallback.shortName,
        tripId: tripGeom?.tripId || v.canonicalTripId || v.sourceTripId || null,
        shapeId: selectedShapeId,
        movedMeters,
        terminalDistanceMeters: Math.round(terminalDistanceMeters),
        offRouteMeters: Math.round(offRouteMeters),
        qualifiesMovingOffRoute,
      };

      const nextBuf = [...buf, obs].slice(-5);
      this.vehicleBuffers.set(v.vehicleId, nextBuf);

      if (qualifiesMovingOffRoute) {
        movingOffRouteNow.push(obs);
      }
    }

    this.lastVehiclesEvaluated = vehiclesEvaluated;
    this.lastMovingVehiclesEvaluated = movingVehiclesEvaluated;

    // Identify confirmed inferred deviations:
    // Criterion A: >= 2 consecutive moving non-terminal off-route observations for the same vehicle
    // Criterion B: >= 2 distinct moving non-terminal vehicles on the same route off-route within 500m corridor
    const candidateEvents = new Map<
      string,
      {
        dedupKey: string;
        routeId: string;
        sourceRouteId: string;
        routeShortName: string;
        tripId: string | null;
        shapeId: string | null;
        vehicleIds: Set<string>;
        corroborationType: 'CONSECUTIVE_VEHICLE' | 'CORRIDOR_MULTI_VEHICLE';
        maxOffRouteMeters: number;
        maxMovedMeters: number;
        minTerminalDistanceMeters: number;
        lat: number;
        lon: number;
      }
    >();

    // Check Criterion A per vehicle buffer
    for (const [vehicleId, buf] of this.vehicleBuffers.entries()) {
      if (buf.length < 2) continue;
      const last = buf[buf.length - 1];
      const prev = buf[buf.length - 2];
      if (
        last.qualifiesMovingOffRoute &&
        prev.qualifiesMovingOffRoute &&
        last.routeId === prev.routeId
      ) {
        const key = `${last.routeId}:CONSEC:${vehicleId}`;
        candidateEvents.set(key, {
          dedupKey: `route:${last.routeId}`,
          routeId: last.routeId,
          sourceRouteId: last.sourceRouteId,
          routeShortName: last.routeShortName,
          tripId: last.tripId,
          shapeId: last.shapeId,
          vehicleIds: new Set([vehicleId]),
          corroborationType: 'CONSECUTIVE_VEHICLE',
          maxOffRouteMeters: last.offRouteMeters,
          maxMovedMeters: last.movedMeters,
          minTerminalDistanceMeters: last.terminalDistanceMeters,
          lat: last.lat,
          lon: last.lon,
        });
      }
    }

    // Check Criterion B across distinct moving off-route vehicles on the same route within 500m
    const offRouteEntries: Array<{ vehicleId: string; obs: VehicleObservation }> = [];
    for (const [vehicleId, buf] of this.vehicleBuffers.entries()) {
      const last = buf[buf.length - 1];
      if (last && last.qualifiesMovingOffRoute) {
        offRouteEntries.push({ vehicleId, obs: last });
      }
    }

    for (let i = 0; i < offRouteEntries.length; i++) {
      for (let j = i + 1; j < offRouteEntries.length; j++) {
        const a = offRouteEntries[i];
        const b = offRouteEntries[j];
        if (a.obs.routeId !== b.obs.routeId) continue;
        const dist = haversineMeters(a.obs.lat, a.obs.lon, b.obs.lat, b.obs.lon);
        if (dist <= 500) {
          const key = `${a.obs.routeId}:CORRIDOR`;
          const existing = candidateEvents.get(key);
          if (existing) {
            existing.vehicleIds.add(a.vehicleId);
            existing.vehicleIds.add(b.vehicleId);
            existing.maxOffRouteMeters = Math.max(
              existing.maxOffRouteMeters,
              a.obs.offRouteMeters,
              b.obs.offRouteMeters
            );
            existing.maxMovedMeters = Math.max(
              existing.maxMovedMeters,
              a.obs.movedMeters,
              b.obs.movedMeters
            );
          } else {
            candidateEvents.set(key, {
              dedupKey: `route:${a.obs.routeId}`,
              routeId: a.obs.routeId,
              sourceRouteId: a.obs.sourceRouteId,
              routeShortName: a.obs.routeShortName,
              tripId: a.obs.tripId,
              shapeId: a.obs.shapeId,
              vehicleIds: new Set([a.vehicleId, b.vehicleId]),
              corroborationType: 'CORRIDOR_MULTI_VEHICLE',
              maxOffRouteMeters: Math.max(a.obs.offRouteMeters, b.obs.offRouteMeters),
              maxMovedMeters: Math.max(a.obs.movedMeters, b.obs.movedMeters),
              minTerminalDistanceMeters: Math.min(
                a.obs.terminalDistanceMeters,
                b.obs.terminalDistanceMeters
              ),
              lat: (a.obs.lat + b.obs.lat) / 2,
              lon: (a.obs.lon + b.obs.lon) / 2,
            });
          }
        }
      }
    }

    // Merge multiple candidate detections on same route into one deduplicated route event
    const mergedByRoute = new Map<
      string,
      {
        dedupKey: string;
        routeId: string;
        sourceRouteId: string;
        routeShortName: string;
        tripId: string | null;
        shapeId: string | null;
        vehicleIds: Set<string>;
        corroborationType: 'CONSECUTIVE_VEHICLE' | 'CORRIDOR_MULTI_VEHICLE';
        maxOffRouteMeters: number;
        maxMovedMeters: number;
        minTerminalDistanceMeters: number;
        lat: number;
        lon: number;
      }
    >();

    for (const ev of candidateEvents.values()) {
      const prev = mergedByRoute.get(ev.dedupKey);
      if (!prev) {
        mergedByRoute.set(ev.dedupKey, ev);
      } else {
        for (const id of ev.vehicleIds) prev.vehicleIds.add(id);
        if (ev.corroborationType === 'CORRIDOR_MULTI_VEHICLE') {
          prev.corroborationType = 'CORRIDOR_MULTI_VEHICLE';
        }
        prev.maxOffRouteMeters = Math.max(prev.maxOffRouteMeters, ev.maxOffRouteMeters);
        prev.maxMovedMeters = Math.max(prev.maxMovedMeters, ev.maxMovedMeters);
        prev.minTerminalDistanceMeters = Math.min(
          prev.minTerminalDistanceMeters,
          ev.minTerminalDistanceMeters
        );
      }
    }

    const db = getDb();
    const activeDedupKeys = Array.from(mergedByRoute.keys());

    const upsertStmt = db.prepare(`
      INSERT INTO bus_deviation_events (
        id, dedup_key, route_id, source_route_id, route_short_name, trip_id, shape_id,
        vehicle_ids_json, corroboration_type, confidence_tier, off_route_meters, moved_meters,
        terminal_distance_meters, lat, lon, status, evidence_summary,
        first_detected_at, last_observed_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'INFERRED', ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, NULL)
      ON CONFLICT(dedup_key) DO UPDATE SET
        trip_id = excluded.trip_id,
        shape_id = excluded.shape_id,
        vehicle_ids_json = excluded.vehicle_ids_json,
        corroboration_type = excluded.corroboration_type,
        off_route_meters = excluded.off_route_meters,
        moved_meters = excluded.moved_meters,
        terminal_distance_meters = excluded.terminal_distance_meters,
        lat = excluded.lat,
        lon = excluded.lon,
        status = 'ACTIVE',
        evidence_summary = excluded.evidence_summary,
        last_observed_at = excluded.last_observed_at,
        resolved_at = NULL
    `);

    db.transaction(() => {
      for (const ev of mergedByRoute.values()) {
        const vehicleArr = Array.from(ev.vehicleIds).sort();
        const evidenceSummary =
          ev.corroborationType === 'CORRIDOR_MULTI_VEHICLE'
            ? `Likely operational diversion (inferred from bus GPS): ${vehicleArr.length} moving MTC buses on Route ${ev.routeShortName} (${vehicleArr.slice(0, 3).join(', ')}) tracked ${ev.maxOffRouteMeters}m off scheduled shape and ${ev.minTerminalDistanceMeters}m+ from terminals.`
            : `Likely operational diversion (inferred from bus GPS): MTC bus ${vehicleArr[0]} on Route ${ev.routeShortName} moved ${ev.maxMovedMeters}m while remaining ${ev.maxOffRouteMeters}m off scheduled shape across consecutive polls.`;

        upsertStmt.run(
          `dev_${randomUUID()}`,
          ev.dedupKey,
          ev.routeId,
          ev.sourceRouteId,
          ev.routeShortName,
          ev.tripId,
          ev.shapeId,
          JSON.stringify(vehicleArr),
          ev.corroborationType,
          ev.maxOffRouteMeters,
          ev.maxMovedMeters,
          ev.minTerminalDistanceMeters,
          Math.round(ev.lat * 1e6) / 1e6,
          Math.round(ev.lon * 1e6) / 1e6,
          evidenceSummary,
          nowIso,
          nowIso
        );
      }

      // Resolve active deviations whose route no longer has qualifying moving off-route evidence
      const existingActive = db
        .prepare(`SELECT id, dedup_key FROM bus_deviation_events WHERE status = 'ACTIVE'`)
        .all() as Array<{ id: string; dedup_key: string }>;

      const activeSet = new Set(activeDedupKeys);
      for (const row of existingActive) {
        if (!activeSet.has(row.dedup_key)) {
          db.prepare(
            `UPDATE bus_deviation_events SET status = 'RESOLVED', resolved_at = ? WHERE id = ?`
          ).run(nowIso, row.id);
        }
      }
    })();

    return {
      activeEvents: listActiveBusDeviations(),
      vehiclesEvaluated,
      movingVehiclesEvaluated,
    };
  }

  public getStatus(): BusDeviationsSnapshotStatus {
    const thresholds = this.getThresholds();
    const active = listActiveBusDeviations();
    return {
      status: this.lastFeedStatus,
      lastEvaluatedIso: this.lastEvaluatedIso,
      vehiclesEvaluated: this.lastVehiclesEvaluated,
      movingVehiclesEvaluated: this.lastMovingVehiclesEvaluated,
      activeCount: active.length,
      thresholds,
      limitations: [
        'MTC GTFS-RT vehicle_positions.pb reports speed=0 for 100% of vehicles; movement is derived strictly from GPS coordinate displacement across distinct timestamps.',
        'Deviations are INFERRED operational signals (not officially published diversion advisories) and exclude vehicles within 300m of route terminals.',
      ],
    };
  }

  public reset(): void {
    this.vehicleBuffers.clear();
    this.lastEvaluatedIso = null;
    this.lastVehiclesEvaluated = 0;
    this.lastMovingVehiclesEvaluated = 0;
    this.lastFeedStatus = 'UNAVAILABLE';
  }
}

export const defaultBusDeviationDetector = new BusDeviationDetector();

let deviationTimer: ReturnType<typeof setInterval> | null = null;

export async function pollBusDeviationsOnce(): Promise<{
  ok: boolean;
  activeEvents: BusDeviationEventRecord[];
}> {
  try {
    const snapshot = await getRealtimeSnapshot(false);
    const res = defaultBusDeviationDetector.evaluateSnapshot(snapshot);
    updateDataSourceHealth(
      'mtc_bus_deviations',
      snapshot.feedStatus !== 'UNAVAILABLE',
      snapshot.feedStatus === 'UNAVAILABLE' ? 'MTC GTFS-RT unavailable' : null
    );
    notifyActiveJourneyStreams(undefined, 'feed:status');
    return {
      ok: snapshot.feedStatus !== 'UNAVAILABLE',
      activeEvents: res.activeEvents,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateDataSourceHealth('mtc_bus_deviations', false, msg);
    return {
      ok: false,
      activeEvents: listActiveBusDeviations(),
    };
  }
}

export function startBusDeviationMonitor(): void {
  if (deviationTimer) return;
  void pollBusDeviationsOnce();
  deviationTimer = setInterval(() => {
    void pollBusDeviationsOnce();
  }, 20_000);
}

export function stopBusDeviationMonitor(): void {
  if (deviationTimer) {
    clearInterval(deviationTimer);
    deviationTimer = null;
  }
}

export function listActiveBusDeviations(limit = 100): BusDeviationEventRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM bus_deviation_events WHERE status = 'ACTIVE' ORDER BY last_observed_at DESC LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    routeId: String(r.route_id),
    sourceRouteId: String(r.source_route_id),
    routeShortName: String(r.route_short_name),
    tripId: r.trip_id ? String(r.trip_id) : null,
    shapeId: r.shape_id ? String(r.shape_id) : null,
    vehicleIds: JSON.parse(String(r.vehicle_ids_json || '[]')) as string[],
    corroborationType: String(r.corroboration_type) as
      | 'CONSECUTIVE_VEHICLE'
      | 'CORRIDOR_MULTI_VEHICLE',
    confidenceTier: 'INFERRED',
    confidenceLabel: 'Likely operational diversion (inferred from bus GPS)',
    offRouteMeters: Number(r.off_route_meters),
    movedMeters: Number(r.moved_meters),
    terminalDistanceMeters: Number(r.terminal_distance_meters),
    lat: Number(r.lat),
    lon: Number(r.lon),
    status: String(r.status) as 'ACTIVE' | 'RESOLVED',
    evidenceSummary: String(r.evidence_summary),
    firstDetectedAt: String(r.first_detected_at),
    lastObservedAt: String(r.last_observed_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  }));
}

export function getBusDeviationsStatus(): BusDeviationsSnapshotStatus {
  return defaultBusDeviationDetector.getStatus();
}
