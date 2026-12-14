import type {
  IncidentFeedStatus,
  OverpassConstructionRecord,
  OverpassStatus,
  RoadSpeedAnomalyRecord,
  RoadSpeedsSnapshotStatus,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  getFeedMaxPollAgeSec,
  getOverpassPollSec,
  getOverpassUrl,
  getReclaimApiBase,
  getSpeedsPollSec,
} from './env.ts';
import { fetchUpstream, updateDataSourceHealth, type UpstreamFetchResult } from './inspector.ts';
import { TRAFFIC_ATTRIBUTION } from './incidents.ts';
import { notifyActiveJourneyStreams } from './monitoring.ts';

export interface RawSpeedSegment {
  id: string;
  fromStopName: string;
  toStopName: string;
  lengthM: number;
  speedNowKmph: number;
  speedTypicalKmph: number;
  freeFlowKmph: number;
  busesLastHour: number;
  congestion: number;
  congestionBasis: string;
  coords: Array<[number, number]>;
}

interface SpeedsPollState {
  lastSuccessMs: number | null;
  lastAttemptMs: number | null;
  lastError: string | null;
  cacheMaxAgeSec: number | null;
  totalSegments: number;
  qualifyingSegments: number;
  cityMedianKmphNow: number | null;
  lastSegments: RawSpeedSegment[];
  lastObservedIso: string | null;
}

interface OverpassPollState {
  lastSuccessMs: number | null;
  lastAttemptMs: number | null;
  lastError: string | null;
  waysCount: number;
}

const speedsState: SpeedsPollState = {
  lastSuccessMs: null,
  lastAttemptMs: null,
  lastError: null,
  cacheMaxAgeSec: 30,
  totalSegments: 0,
  qualifyingSegments: 0,
  cityMedianKmphNow: null,
  lastSegments: [],
  lastObservedIso: null,
};

const overpassState: OverpassPollState = {
  lastSuccessMs: null,
  lastAttemptMs: null,
  lastError: null,
  waysCount: 0,
};

let speedsPollTimer: ReturnType<typeof setInterval> | null = null;
let overpassPollTimer: ReturnType<typeof setInterval> | null = null;

function parseCacheMaxAge(cacheControl: string | null): number | null {
  if (!cacheControl) return null;
  const m = /max-age=(\d+)/i.exec(cacheControl);
  return m ? Number(m[1]) : null;
}

function recordSourceHealth(
  sourceId: string,
  status: string,
  httpStatus: number | null,
  itemCount: number | null,
  error: string | null
): void {
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO source_health_snapshots (source_id, status, checked_at, http_status, item_count, error)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(sourceId, status, new Date().toISOString(), httpStatus, itemCount, error);
  } catch {
    // Non-fatal diagnostic snapshot
  }
}

export function classifySpeedAnomaly(seg: RawSpeedSegment, observedAtIso: string): RoadSpeedAnomalyRecord | null {
  if (!Number.isFinite(seg.busesLastHour) || seg.busesLastHour < 3) return null;
  if (!Number.isFinite(seg.speedNowKmph) || seg.speedNowKmph < 0) return null;

  const hasTypicalSlowdown =
    seg.speedTypicalKmph > 0 &&
    seg.speedNowKmph <= 0.5 * seg.speedTypicalKmph &&
    seg.speedNowKmph <= 12;
  const hasHighCongestion = Number.isFinite(seg.congestion) && seg.congestion >= 0.72;

  if (!hasTypicalSlowdown && !hasHighCongestion) {
    return null;
  }

  const isSevere =
    seg.speedNowKmph <= 6 ||
    seg.congestion >= 0.85 ||
    (seg.speedTypicalKmph > 0 && seg.speedNowKmph <= 0.35 * seg.speedTypicalKmph && seg.speedNowKmph <= 10);

  return {
    id: `spd_${seg.id}`,
    segmentId: seg.id,
    fromStopName: seg.fromStopName,
    toStopName: seg.toStopName,
    lengthM: Math.round(seg.lengthM),
    speedNowKmph: Math.round(seg.speedNowKmph * 10) / 10,
    speedTypicalKmph: Math.round(seg.speedTypicalKmph * 10) / 10,
    freeFlowKmph: Math.round(seg.freeFlowKmph * 10) / 10,
    busesLastHour: Math.round(seg.busesLastHour),
    congestion: Math.round(seg.congestion * 1000) / 1000,
    congestionBasis: seg.congestionBasis || 'measured',
    severity: isSevere ? 'SEVERE' : 'MODERATE',
    coords: seg.coords,
    observedAtIso,
  };
}

export function parseAndIngestSpeedsPayload(
  payload: unknown,
  observedAtMs = Date.now(),
  cacheControl: string | null = null
): {
  totalSegments: number;
  qualifyingSegments: number;
  anomalies: RoadSpeedAnomalyRecord[];
  cityMedianKmphNow: number | null;
} {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const rawFeatures = Array.isArray(obj.features) ? obj.features : [];
  const observedAtIso = new Date(observedAtMs).toISOString();

  const segments: RawSpeedSegment[] = [];
  const anomalies: RoadSpeedAnomalyRecord[] = [];
  const qualifyingSpeeds: number[] = [];

  for (let idx = 0; idx < rawFeatures.length; idx++) {
    const feat = rawFeatures[idx] as Record<string, unknown> | null;
    if (!feat || typeof feat !== 'object') continue;
    const props = (feat.properties && typeof feat.properties === 'object'
      ? feat.properties
      : {}) as Record<string, unknown>;
    const geom = (feat.geometry && typeof feat.geometry === 'object'
      ? feat.geometry
      : {}) as Record<string, unknown>;

    const rawCoords = Array.isArray(geom.coordinates) ? geom.coordinates : [];
    const coords: Array<[number, number]> = [];
    if (geom.type === 'LineString') {
      for (const pt of rawCoords) {
        if (Array.isArray(pt) && pt.length >= 2) {
          const lon = Number(pt[0]);
          const lat = Number(pt[1]);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            coords.push([lat, lon]);
          }
        }
      }
    }

    const segId = String(props.id ?? feat.id ?? `seg_${idx}`);
    const speedNowKmph = Number(props.speed_kmph_now ?? NaN);
    const speedTypicalKmph = Number(props.speed_kmph_typical ?? 0);
    const freeFlowKmph = Number(props.free_flow_kmph ?? 0);
    const busesLastHour = Number(props.buses_last_hour ?? 0);
    const congestion = Number(props.congestion ?? 0);

    const seg: RawSpeedSegment = {
      id: segId,
      fromStopName: String(props.from_stop_name ?? props.from_stop ?? 'Unknown stop'),
      toStopName: String(props.to_stop_name ?? props.to_stop ?? 'Unknown stop'),
      lengthM: Number(props.length_m ?? 0) || 0,
      speedNowKmph: Number.isFinite(speedNowKmph) ? speedNowKmph : 0,
      speedTypicalKmph: Number.isFinite(speedTypicalKmph) ? speedTypicalKmph : 0,
      freeFlowKmph: Number.isFinite(freeFlowKmph) ? freeFlowKmph : 0,
      busesLastHour: Number.isFinite(busesLastHour) ? busesLastHour : 0,
      congestion: Number.isFinite(congestion) ? congestion : 0,
      congestionBasis: String(props.congestion_basis ?? 'unknown'),
      coords,
    };

    segments.push(seg);
    if (seg.busesLastHour >= 3 && seg.speedNowKmph > 0) {
      qualifyingSpeeds.push(seg.speedNowKmph);
    }

    const anomaly = classifySpeedAnomaly(seg, observedAtIso);
    if (anomaly) {
      anomalies.push(anomaly);
    }
  }

  qualifyingSpeeds.sort((a, b) => a - b);
  const mid = Math.floor(qualifyingSpeeds.length / 2);
  const cityMedianKmphNow =
    qualifyingSpeeds.length === 0
      ? null
      : qualifyingSpeeds.length % 2 === 0
        ? Math.round(((qualifyingSpeeds[mid - 1] + qualifyingSpeeds[mid]) / 2) * 10) / 10
        : Math.round(qualifyingSpeeds[mid] * 10) / 10;

  const db = getDb();
  const insertStmt = db.prepare(`
    INSERT INTO road_speed_anomalies (
      id, segment_id, from_stop_name, to_stop_name, length_m,
      speed_now_kmph, speed_typical_kmph, free_flow_kmph, buses_last_hour,
      congestion, congestion_basis, severity, coords_json, observed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    db.prepare(`DELETE FROM road_speed_anomalies`).run();
    for (const a of anomalies) {
      insertStmt.run(
        a.id,
        a.segmentId,
        a.fromStopName,
        a.toStopName,
        a.lengthM,
        a.speedNowKmph,
        a.speedTypicalKmph,
        a.freeFlowKmph,
        a.busesLastHour,
        a.congestion,
        a.congestionBasis,
        a.severity,
        JSON.stringify(a.coords),
        a.observedAtIso
      );
    }
  })();

  speedsState.lastSuccessMs = observedAtMs;
  speedsState.lastAttemptMs = observedAtMs;
  speedsState.lastError = null;
  speedsState.cacheMaxAgeSec = parseCacheMaxAge(cacheControl) ?? 30;
  speedsState.totalSegments = segments.length;
  speedsState.qualifyingSegments = qualifyingSpeeds.length;
  speedsState.cityMedianKmphNow = cityMedianKmphNow;
  speedsState.lastSegments = segments;
  speedsState.lastObservedIso = observedAtIso;

  return {
    totalSegments: segments.length,
    qualifyingSegments: qualifyingSpeeds.length,
    anomalies,
    cityMedianKmphNow,
  };
}

export async function pollTrafficSpeedsOnce(opts?: {
  force?: boolean;
  fetcher?: (url: string) => Promise<UpstreamFetchResult<unknown>>;
}): Promise<{ ok: boolean; status: RoadSpeedsSnapshotStatus; anomaliesCount: number }> {
  const nowMs = Date.now();
  const minIntervalMs = Math.max((speedsState.cacheMaxAgeSec ?? 30) * 1000, getSpeedsPollSec() * 1000);
  if (!opts?.force && speedsState.lastSuccessMs && nowMs - speedsState.lastSuccessMs < minIntervalMs * 0.9) {
    const anomalies = listRoadSpeedAnomalies();
    return {
      ok: true,
      status: getRoadSpeedsStatus(nowMs),
      anomaliesCount: anomalies.length,
    };
  }

  speedsState.lastAttemptMs = nowMs;
  const endpoint = `${getReclaimApiBase()}/traffic/v1/chennai/speeds?min_buses=2&limit=5000`;

  const res = opts?.fetcher
    ? await opts.fetcher(endpoint)
    : await fetchUpstream<unknown>(endpoint, {
        feature: 'traffic_chennai_speeds',
        sourceId: 'reclaim_road_speeds',
        timeoutMs: 12000,
        retries: 1,
      });

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    const err = res.error || 'Failed to fetch Chennai road speeds';
    speedsState.lastError = err;
    updateDataSourceHealth('reclaim_road_speeds', false, err);
    recordSourceHealth('reclaim_road_speeds', getRoadSpeedsStatus(nowMs).status, res.status, null, err);
    return {
      ok: false,
      status: getRoadSpeedsStatus(nowMs),
      anomaliesCount: listRoadSpeedAnomalies().length,
    };
  }

  const parsed = parseAndIngestSpeedsPayload(res.data, nowMs, res.cacheControl);
  updateDataSourceHealth('reclaim_road_speeds', true, null);
  recordSourceHealth('reclaim_road_speeds', 'CURRENT', res.status, parsed.totalSegments, null);
  notifyActiveJourneyStreams(undefined, 'feed:status');

  return {
    ok: true,
    status: getRoadSpeedsStatus(nowMs),
    anomaliesCount: parsed.anomalies.length,
  };
}

export function getRoadSpeedsStatus(nowMs = Date.now()): RoadSpeedsSnapshotStatus {
  const maxAgeMs = getFeedMaxPollAgeSec() * 1000;
  const anomalies = listRoadSpeedAnomalies();
  const severeCount = anomalies.filter((a) => a.severity === 'SEVERE').length;

  let status: IncidentFeedStatus = 'UNAVAILABLE';
  let statusLabel = 'Road speeds feed unavailable — never cached yet';

  if (speedsState.lastSuccessMs !== null) {
    const ageMs = Math.max(0, nowMs - speedsState.lastSuccessMs);
    if (ageMs <= maxAgeMs && !speedsState.lastError) {
      status = 'CURRENT';
      statusLabel = `Live MTC fleet probe speeds (${Math.round(ageMs / 1000)}s ago)`;
    } else if (ageMs <= maxAgeMs * 3) {
      status = 'STALE';
      statusLabel = `Stale last-good road speeds (${Math.round(ageMs / 1000)}s old)`;
    } else {
      status = 'UNAVAILABLE';
      statusLabel = `Road speeds stale beyond ${Math.round((maxAgeMs * 3) / 60000)}m limit — unavailable`;
    }
  } else if (speedsState.lastError) {
    statusLabel = `Road speeds unavailable (${speedsState.lastError})`;
  }

  return {
    status,
    statusLabel,
    source: 'Reclaim Chennai Traffic Speeds (MTC Bus GPS)',
    endpoint: `${getReclaimApiBase()}/traffic/v1/chennai/speeds?min_buses=2&limit=5000`,
    lastSuccessIso: speedsState.lastSuccessMs ? new Date(speedsState.lastSuccessMs).toISOString() : null,
    lastAttemptIso: speedsState.lastAttemptMs ? new Date(speedsState.lastAttemptMs).toISOString() : null,
    lastError: speedsState.lastError,
    totalSegments: speedsState.totalSegments,
    qualifyingSegments: speedsState.qualifyingSegments,
    anomaliesCount: anomalies.length,
    severeCount,
    cityMedianKmphNow: speedsState.cityMedianKmphNow,
    attribution: TRAFFIC_ATTRIBUTION,
  };
}

export function listRoadSpeedAnomalies(opts?: {
  severity?: 'SEVERE' | 'MODERATE';
  limit?: number;
}): RoadSpeedAnomalyRecord[] {
  const db = getDb();
  const limit = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 1000) : 400;
  const sql = opts?.severity
    ? `SELECT * FROM road_speed_anomalies WHERE severity = ? ORDER BY congestion DESC, speed_now_kmph ASC LIMIT ?`
    : `SELECT * FROM road_speed_anomalies ORDER BY CASE severity WHEN 'SEVERE' THEN 1 ELSE 2 END ASC, congestion DESC LIMIT ?`;

  const rows = (
    opts?.severity ? db.prepare(sql).all(opts.severity, limit) : db.prepare(sql).all(limit)
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    segmentId: String(r.segment_id),
    fromStopName: String(r.from_stop_name),
    toStopName: String(r.to_stop_name),
    lengthM: Number(r.length_m),
    speedNowKmph: Number(r.speed_now_kmph),
    speedTypicalKmph: Number(r.speed_typical_kmph),
    freeFlowKmph: Number(r.free_flow_kmph),
    busesLastHour: Number(r.buses_last_hour),
    congestion: Number(r.congestion),
    congestionBasis: String(r.congestion_basis),
    severity: String(r.severity) as 'SEVERE' | 'MODERATE',
    coords: JSON.parse(String(r.coords_json || '[]')) as Array<[number, number]>,
    observedAtIso: String(r.observed_at),
  }));
}

export function getRawSpeedSegmentsInMemory(): RawSpeedSegment[] {
  return speedsState.lastSegments;
}

export async function fetchTrafficNear(
  lat: number,
  lon: number,
  radiusM = 1200
): Promise<{
  ok: boolean;
  data: unknown | null;
  error?: string;
}> {
  const safeRadius = Math.max(200, Math.min(5000, Math.round(radiusM)));
  const url = `${getReclaimApiBase()}/traffic/v1/near?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lon))}&radius=${safeRadius}&city=chennai`;
  const res = await fetchUpstream<unknown>(url, {
    feature: 'traffic_near',
    sourceId: 'reclaim_traffic_alerts',
    timeoutMs: 8000,
    retries: 0,
  });
  return {
    ok: res.ok,
    data: res.data,
    error: res.error,
  };
}

export function parseAndIngestOverpassPayload(
  payload: unknown,
  fetchedAtMs = Date.now()
): OverpassConstructionRecord[] {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, unknown> | null;
  if (!obj || !Array.isArray(obj.elements)) {
    throw new Error('Malformed Overpass JSON payload (missing elements array)');
  }

  const fetchedAt = new Date(fetchedAtMs).toISOString();
  const records: OverpassConstructionRecord[] = [];

  for (const rawEl of obj.elements) {
    const el = rawEl as Record<string, unknown> | null;
    if (!el || typeof el !== 'object') continue;
    const osmType = String(el.type || 'way') as 'way' | 'node' | 'relation';
    const osmId = Number(el.id);
    if (!Number.isFinite(osmId)) continue;

    const tags = (el.tags && typeof el.tags === 'object' ? el.tags : {}) as Record<string, unknown>;
    const coords: Array<[number, number]> = [];
    if (Array.isArray(el.geometry)) {
      for (const pt of el.geometry) {
        const g = pt as Record<string, unknown> | null;
        if (g && Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lon))) {
          coords.push([Number(g.lat), Number(g.lon)]);
        }
      }
    } else if (Number.isFinite(Number(el.lat)) && Number.isFinite(Number(el.lon))) {
      coords.push([Number(el.lat), Number(el.lon)]);
    }

    if (coords.length === 0) continue;
    const centroidLat = coords.reduce((acc, c) => acc + c[0], 0) / coords.length;
    const centroidLon = coords.reduce((acc, c) => acc + c[1], 0) / coords.length;

    const constructionTag = tags.construction ? String(tags.construction) : null;
    const highwayTag = tags.highway ? String(tags.highway) : 'construction';
    const name = String(
      tags.name || tags['name:en'] || tags.ref || constructionTag || `OSM ${osmType} #${osmId}`
    );
    const note = tags.note || tags.description || tags.opening_date || null;

    records.push({
      id: `osm_${osmType}_${osmId}`,
      osmType,
      osmId,
      name,
      highwayTag,
      constructionTag,
      note: note ? String(note) : null,
      centroidLat: Math.round(centroidLat * 1e6) / 1e6,
      centroidLon: Math.round(centroidLon * 1e6) / 1e6,
      coords,
      fetchedAt,
    });
  }

  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO overpass_construction_ways (
      id, osm_type, osm_id, name, highway_tag, construction_tag, note,
      centroid_lat, centroid_lon, coords_json, fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    db.prepare(`DELETE FROM overpass_construction_ways`).run();
    for (const r of records) {
      stmt.run(
        r.id,
        r.osmType,
        r.osmId,
        r.name,
        r.highwayTag,
        r.constructionTag,
        r.note,
        r.centroidLat,
        r.centroidLon,
        JSON.stringify(r.coords),
        r.fetchedAt
      );
    }
  })();

  overpassState.lastSuccessMs = fetchedAtMs;
  overpassState.lastAttemptMs = fetchedAtMs;
  overpassState.lastError = null;
  overpassState.waysCount = records.length;
  return records;
}

export async function pollOverpassConstructionOnce(opts?: {
  force?: boolean;
  fetcher?: (url: string) => Promise<UpstreamFetchResult<unknown>>;
}): Promise<{ ok: boolean; status: OverpassStatus; ways: OverpassConstructionRecord[] }> {
  const nowMs = Date.now();
  const cacheTtlMs = getOverpassPollSec() * 1000;
  if (!opts?.force && overpassState.lastSuccessMs && nowMs - overpassState.lastSuccessMs < cacheTtlMs) {
    return {
      ok: true,
      status: getOverpassStatus(nowMs),
      ways: listOverpassConstructionWays(),
    };
  }

  overpassState.lastAttemptMs = nowMs;
  const query =
    '[out:json][timeout:18];(way["highway"="construction"](12.95,80.15,13.18,80.33);way["construction"]["highway"](12.95,80.15,13.18,80.33););out geom;';
  const primaryEndpoint = getOverpassUrl();
  const endpoints = opts?.fetcher
    ? [primaryEndpoint]
    : Array.from(
        new Set([
          primaryEndpoint,
          'https://overpass.kumi.systems/api/interpreter',
          'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        ])
      );

  let res: UpstreamFetchResult<unknown> = {
    ok: false,
    status: null,
    latencyMs: 0,
    data: null,
    headers: {},
    cacheControl: null,
    error: 'Overpass endpoints unavailable',
    inspectorId: '',
  };

  for (const endpointUrl of endpoints) {
    const urlWithQuery = `${endpointUrl}?data=${encodeURIComponent(query)}`;
    if (opts?.fetcher) {
      res = await opts.fetcher(urlWithQuery);
      break;
    }
    const t0 = Date.now();
    try {
      const r = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': process.env.ZTRANSIT_USER_AGENT || 'ZTransit-Chennai-Assistant/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(20000),
      });
      const latencyMs = Date.now() - t0;
      const txt = await r.text();
      if (!r.ok) {
        res = {
          ok: false,
          status: r.status,
          latencyMs,
          data: null,
          headers: {},
          cacheControl: r.headers.get('cache-control'),
          error: `HTTP ${r.status} (${r.statusText})`,
          inspectorId: '',
        };
        continue;
      }
      try {
        const parsed = JSON.parse(txt) as unknown;
        res = {
          ok: true,
          status: r.status,
          latencyMs,
          data: parsed,
          headers: {},
          cacheControl: r.headers.get('cache-control'),
          inspectorId: '',
        };
        break;
      } catch {
        res = {
          ok: false,
          status: r.status,
          latencyMs,
          data: null,
          headers: {},
          cacheControl: r.headers.get('cache-control'),
          error: 'Overpass returned non-JSON response (XML/HTML rate-limit or timeout)',
          inspectorId: '',
        };
      }
    } catch (err) {
      res = {
        ok: false,
        status: null,
        latencyMs: Date.now() - t0,
        data: null,
        headers: {},
        cacheControl: null,
        error: err instanceof Error ? err.message : String(err),
        inspectorId: '',
      };
    }
  }

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    const err = res.error || 'Overpass query failed or timed out';
    overpassState.lastError = err;
    updateDataSourceHealth('osm_overpass_construction', false, err);
    recordSourceHealth('osm_overpass_construction', 'UNAVAILABLE', res.status, null, err);
    return {
      ok: false,
      status: getOverpassStatus(nowMs),
      ways: listOverpassConstructionWays(),
    };
  }

  try {
    const ways = parseAndIngestOverpassPayload(res.data, nowMs);
    updateDataSourceHealth('osm_overpass_construction', true, null);
    recordSourceHealth('osm_overpass_construction', 'CURRENT', res.status, ways.length, null);
    notifyActiveJourneyStreams(undefined, 'feed:status');
    return {
      ok: true,
      status: getOverpassStatus(nowMs),
      ways,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    overpassState.lastError = msg;
    updateDataSourceHealth('osm_overpass_construction', false, msg);
    recordSourceHealth('osm_overpass_construction', 'UNAVAILABLE', res.status, null, msg);
    return {
      ok: false,
      status: getOverpassStatus(nowMs),
      ways: listOverpassConstructionWays(),
    };
  }
}

export function getOverpassStatus(nowMs = Date.now()): OverpassStatus {
  const ttlSec = getOverpassPollSec();
  const ttlMs = ttlSec * 1000;
  let status: IncidentFeedStatus = 'UNAVAILABLE';
  const dbCount = listOverpassConstructionWays().length;

  if (overpassState.lastSuccessMs !== null && !overpassState.lastError) {
    status = nowMs - overpassState.lastSuccessMs <= ttlMs * 2 ? 'CURRENT' : 'STALE';
  } else if (overpassState.lastSuccessMs !== null && overpassState.lastError) {
    status = nowMs - overpassState.lastSuccessMs <= ttlMs * 3 ? 'STALE' : 'UNAVAILABLE';
  } else if (dbCount > 0 && !overpassState.lastError) {
    status = 'STALE';
  }

  return {
    status,
    endpoint: getOverpassUrl(),
    lastSuccessIso: overpassState.lastSuccessMs
      ? new Date(overpassState.lastSuccessMs).toISOString()
      : null,
    lastAttemptIso: overpassState.lastAttemptMs
      ? new Date(overpassState.lastAttemptMs).toISOString()
      : null,
    lastError: overpassState.lastError,
    waysCount: dbCount,
    cacheTtlSec: ttlSec,
    attribution: '© OpenStreetMap contributors (ODbL) via Overpass API',
  };
}

export function listOverpassConstructionWays(limit = 300): OverpassConstructionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM overpass_construction_ways ORDER BY osm_id ASC LIMIT ?`)
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    osmType: String(r.osm_type) as 'way' | 'node' | 'relation',
    osmId: Number(r.osm_id),
    name: String(r.name),
    highwayTag: String(r.highway_tag),
    constructionTag: r.construction_tag ? String(r.construction_tag) : null,
    note: r.note ? String(r.note) : null,
    centroidLat: Number(r.centroid_lat),
    centroidLon: Number(r.centroid_lon),
    coords: JSON.parse(String(r.coords_json || '[]')) as Array<[number, number]>,
    fetchedAt: String(r.fetched_at),
  }));
}

export function startTrafficSpeedsPoller(): void {
  if (speedsPollTimer) return;
  void pollTrafficSpeedsOnce({ force: true }).catch((err) => {
    console.error('[ZTransit] Initial traffic speeds poll failed:', err);
  });
  const intervalMs = Math.max(30000, getSpeedsPollSec() * 1000);
  speedsPollTimer = setInterval(() => {
    void pollTrafficSpeedsOnce().catch((err) => {
      console.error('[ZTransit] Scheduled traffic speeds poll failed:', err);
    });
  }, intervalMs);
}

export function stopTrafficSpeedsPoller(): void {
  if (speedsPollTimer) {
    clearInterval(speedsPollTimer);
    speedsPollTimer = null;
  }
}

export function startOverpassPoller(): void {
  if (overpassPollTimer) return;
  void pollOverpassConstructionOnce({ force: true }).catch((err) => {
    console.warn('[ZTransit] Initial Overpass OSM construction poll failed:', err);
  });
  const intervalMs = Math.max(120000, getOverpassPollSec() * 1000);
  overpassPollTimer = setInterval(() => {
    void pollOverpassConstructionOnce().catch((err) => {
      console.warn('[ZTransit] Scheduled Overpass poll failed:', err);
    });
  }, intervalMs);
}

export function stopOverpassPoller(): void {
  if (overpassPollTimer) {
    clearInterval(overpassPollTimer);
    overpassPollTimer = null;
  }
}

export function resetTrafficSpeedsStateForTests(): void {
  speedsState.lastSuccessMs = null;
  speedsState.lastAttemptMs = null;
  speedsState.lastError = null;
  speedsState.totalSegments = 0;
  speedsState.qualifyingSegments = 0;
  speedsState.cityMedianKmphNow = null;
  speedsState.lastSegments = [];
  speedsState.lastObservedIso = null;

  overpassState.lastSuccessMs = null;
  overpassState.lastAttemptMs = null;
  overpassState.lastError = null;
  overpassState.waysCount = 0;
}
