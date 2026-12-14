import './env.ts';
import { createHash } from 'node:crypto';
import type {
  IncidentEventType,
  IncidentFeedFreshnessStatus,
  IncidentFeedStatus,
  IncidentLifecycleState,
  ParsedIncidentGeometry,
  StoredIncidentRecord,
} from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  getClearMissedPolls,
  getFeedMaxPollAgeSec,
  getIncidentPollSec,
  getReclaimApiBase,
  getSourceSilenceWindowSec,
  getZTransitUserAgent,
} from './env.ts';
import { attachProcessedSummary, fetchUpstream, updateDataSourceHealth } from './inspector.ts';
import { resolveProviderRouteTokens, splitCompoundProviderRoutes } from './routeMapping.ts';

export const DEFAULT_TRAFFIC_PROVIDER = 'reclaim_traffic';
export const REPLAY_TRAFFIC_PROVIDER = 'reclaim_traffic_replay';
export const DEFAULT_TRAFFIC_CITY = 'chennai';
export const TRAFFIC_ATTRIBUTION =
  'Traffic alerts via Reclaim City (reclaimchennai.city) sourced from Greater Chennai Traffic Police (@ChennaiTraffic) and MTC (@MtcChennai)';

export interface RawTrafficFeature {
  type?: string;
  geometry?: unknown;
  properties?: {
    id?: unknown;
    city?: unknown;
    agency?: unknown;
    type?: unknown;
    kind?: unknown;
    severity?: unknown;
    status?: unknown;
    place?: unknown;
    direction?: unknown;
    text?: unknown;
    start?: unknown;
    end?: unknown;
    source_url?: unknown;
    source?: unknown;
    route_ids?: unknown;
    stop_ids?: unknown;
    tags?: unknown;
    vehicles?: unknown;
  };
}

export interface RawTrafficFeatureCollection {
  type: 'FeatureCollection';
  city?: string;
  kind?: string;
  state?: string;
  count?: number;
  freshness: {
    ok: boolean;
    source_updated?: number | null;
    fetched?: number | null;
  };
  features: RawTrafficFeature[];
}

export interface TrafficPollHttpResult {
  ok: boolean;
  status: number | null;
  data: unknown;
  cacheControl: string | null;
  retryAfter: string | null;
  error?: string;
  inspectorId?: string;
}

export type TrafficFetcher = (url: string, timeoutMs: number) => Promise<TrafficPollHttpResult>;

export function buildCanonicalIncidentId(
  provider: string,
  city: string,
  providerIncidentId: string
): string {
  const p = String(provider || '').trim();
  const c = String(city || '').trim().toLowerCase();
  const rawId = String(providerIncidentId || '').trim();
  if (!p || !c || !rawId) {
    throw new Error('provider, city, and providerIncidentId must be non-empty');
  }
  return `${p}:${c}:${rawId}`;
}

export function splitAndNormalizeRoutes(routeIds: unknown): string[] {
  if (!Array.isArray(routeIds)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of routeIds) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    for (const part of String(item).split('/')) {
      const cleaned = part.trim().replace(/\s+/g, ' ');
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        out.push(cleaned);
      }
    }
  }
  return out;
}

function toLatLonPair(coord: unknown): [number, number] | null {
  if (!Array.isArray(coord) || coord.length < 2) return null;
  const lon = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return [lat, lon];
}

function toLatLonRingOrLine(coords: unknown): Array<[number, number]> {
  if (!Array.isArray(coords)) return [];
  const out: Array<[number, number]> = [];
  for (const c of coords) {
    const pt = toLatLonPair(c);
    if (pt) out.push(pt);
  }
  return out;
}

function collectGeometryPrimitives(
  geometry: unknown,
  points: Array<[number, number]>,
  lines: Array<Array<[number, number]>>
): void {
  if (!geometry || typeof geometry !== 'object') return;
  const g = geometry as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  const type = typeof g.type === 'string' ? g.type : '';

  if (type === 'Point') {
    const pt = toLatLonPair(g.coordinates);
    if (pt) points.push(pt);
  } else if (type === 'MultiPoint') {
    if (Array.isArray(g.coordinates)) {
      for (const c of g.coordinates) {
        const pt = toLatLonPair(c);
        if (pt) points.push(pt);
      }
    }
  } else if (type === 'LineString') {
    const line = toLatLonRingOrLine(g.coordinates);
    if (line.length > 0) lines.push(line);
  } else if (type === 'MultiLineString') {
    if (Array.isArray(g.coordinates)) {
      for (const lineCoords of g.coordinates) {
        const line = toLatLonRingOrLine(lineCoords);
        if (line.length > 0) lines.push(line);
      }
    }
  } else if (type === 'Polygon') {
    if (Array.isArray(g.coordinates) && g.coordinates.length > 0) {
      const outer = toLatLonRingOrLine(g.coordinates[0]);
      if (outer.length > 0) lines.push(outer);
    }
  } else if (type === 'MultiPolygon') {
    if (Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates) {
        if (Array.isArray(poly) && poly.length > 0) {
          const outer = toLatLonRingOrLine(poly[0]);
          if (outer.length > 0) lines.push(outer);
        }
      }
    }
  } else if (type === 'GeometryCollection') {
    if (Array.isArray(g.geometries)) {
      for (const member of g.geometries) {
        collectGeometryPrimitives(member, points, lines);
      }
    }
  }
}

export function parseIncidentGeometry(geometry: unknown): ParsedIncidentGeometry | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const rawType = typeof (geometry as { type?: unknown }).type === 'string'
    ? String((geometry as { type: string }).type)
    : '';
  if (!rawType) return null;

  const points: Array<[number, number]> = [];
  const lines: Array<Array<[number, number]>> = [];
  collectGeometryPrimitives(geometry, points, lines);

  if (points.length === 0 && lines.length === 0) {
    return null;
  }

  let centroidLat: number | null = null;
  let centroidLon: number | null = null;
  if (points.length > 0) {
    centroidLat = points[0][0];
    centroidLon = points[0][1];
  } else {
    const allPts = lines.flat();
    if (allPts.length > 0) {
      let sumLat = 0;
      let sumLon = 0;
      for (const [lat, lon] of allPts) {
        sumLat += lat;
        sumLon += lon;
      }
      centroidLat = Number((sumLat / allPts.length).toFixed(6));
      centroidLon = Number((sumLon / allPts.length).toFixed(6));
    }
  }

  return {
    rawType,
    centroidLat,
    centroidLon,
    points,
    lines,
  };
}

export function parseCacheMaxAgeSec(cacheControl: string | null | undefined): number | null {
  if (!cacheControl) return null;
  const m = /(?:^|,|\s)max-age=(\d+)/i.exec(cacheControl);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseRetryAfterMs(retryAfter: string | null | undefined): number | null {
  if (!retryAfter) return null;
  const trimmed = retryAfter.trim();
  if (/^\d+$/.test(trimmed)) {
    const sec = Number(trimmed);
    return Number.isFinite(sec) ? Math.min(Math.max(sec, 1) * 1000, 600_000) : null;
  }
  const dt = Date.parse(trimmed);
  if (Number.isFinite(dt)) {
    return Math.min(Math.max(1000, dt - Date.now()), 600_000);
  }
  return null;
}

export function validateTrafficFeatureCollection(
  payload: unknown
): { valid: true; data: RawTrafficFeatureCollection } | { valid: false; error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Invalid traffic response: expected JSON object' };
  }
  const obj = payload as Record<string, unknown>;
  if (obj.type !== 'FeatureCollection') {
    return { valid: false, error: `Invalid traffic response: expected GeoJSON FeatureCollection, got ${String(obj.type)}` };
  }
  if (!Array.isArray(obj.features)) {
    return { valid: false, error: 'Invalid traffic response: missing features array' };
  }
  if (!obj.freshness || typeof obj.freshness !== 'object' || Array.isArray(obj.freshness)) {
    return { valid: false, error: 'Invalid traffic response: missing freshness object' };
  }
  const freshness = obj.freshness as Record<string, unknown>;
  if (typeof freshness.ok !== 'boolean') {
    return { valid: false, error: 'Invalid traffic response: freshness.ok must be a boolean' };
  }
  return {
    valid: true,
    data: payload as RawTrafficFeatureCollection,
  };
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((x): x is string | number => typeof x === 'string' || typeof x === 'number')
    .map((x) => String(x).trim())
    .filter(Boolean);
}

function toOptionalUnixTs(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
}

function toLifecycleLabel(state: IncidentLifecycleState): string {
  switch (state) {
    case 'NEW':
      return 'Reported incident (new)';
    case 'ACTIVE':
      return 'Reported incident (active)';
    case 'NOT_RETURNED':
      return 'No longer returned as active — clearance not confirmed';
    case 'CLEARED_INFERRED':
      return 'Reported incident no longer listed as active';
    case 'EXPIRED':
      return 'Reported incident window passed and no longer listed as active';
  }
}

export interface IngestPollInput {
  provider?: string;
  city?: string;
  endpoint: string;
  startedAtMs?: number;
  finishedAtMs?: number;
  httpStatus: number | null;
  fetchOk: boolean;
  rawPayload?: unknown;
  cacheMaxAgeSec?: number | null;
  error?: string | null;
  isReplay?: boolean;
  clearMissedPolls?: number;
  protectedIncidentIds?: Set<string>;
}

export interface IngestPollSummary {
  qualifying: boolean;
  pollOk: boolean;
  freshnessOk: boolean | null;
  alertCount: number;
  dedupedCount: number;
  insertedCount: number;
  updatedCount: number;
  reappearedCount: number;
  notReturnedCount: number;
  clearedInferredCount: number;
  expiredCount: number;
  endReassessedCount: number;
  error: string | null;
}

export function ingestTrafficAlertsPoll(input: IngestPollInput): IngestPollSummary {
  const db = getDb();
  const provider = input.provider || (input.isReplay ? REPLAY_TRAFFIC_PROVIDER : DEFAULT_TRAFFIC_PROVIDER);
  const city = (input.city || DEFAULT_TRAFFIC_CITY).trim().toLowerCase();
  const isReplay = Boolean(input.isReplay);
  const finishedAtMs = input.finishedAtMs ?? Date.now();
  const startedAtMs = input.startedAtMs ?? finishedAtMs;
  const startedAtIso = new Date(startedAtMs).toISOString();
  const finishedAtIso = new Date(finishedAtMs).toISOString();
  const nowSec = Math.floor(finishedAtMs / 1000);
  const clearMissedPolls = Math.max(1, input.clearMissedPolls ?? getClearMissedPolls());

  const recordPollRow = (opts: {
    ok: number;
    freshnessOk: number | null;
    sourceUpdated: number | null;
    fetched: number | null;
    alertCount: number | null;
    error: string | null;
  }) => {
    if (isReplay) return;
    db.prepare(`
      INSERT INTO provider_polls (
        endpoint, city, started_at, finished_at, started_at_ms, finished_at_ms,
        http_status, ok, freshness_ok, source_updated, fetched, alert_count, cache_max_age_sec, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.endpoint,
      city,
      startedAtIso,
      finishedAtIso,
      startedAtMs,
      finishedAtMs,
      input.httpStatus,
      opts.ok,
      opts.freshnessOk,
      opts.sourceUpdated,
      opts.fetched,
      opts.alertCount,
      input.cacheMaxAgeSec ?? null,
      opts.error
    );
  };

  if (!input.fetchOk) {
    const errMsg = input.error || `HTTP ${input.httpStatus ?? 'ERR'} upstream failure`;
    recordPollRow({
      ok: 0,
      freshnessOk: null,
      sourceUpdated: null,
      fetched: null,
      alertCount: null,
      error: errMsg,
    });
    const failSummary: IngestPollSummary = {
      qualifying: false,
      pollOk: false,
      freshnessOk: null,
      alertCount: 0,
      dedupedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      reappearedCount: 0,
      notReturnedCount: 0,
      clearedInferredCount: 0,
      expiredCount: 0,
      endReassessedCount: 0,
      error: errMsg,
    };
    for (const listener of incidentIngestedListeners) {
      try {
        listener({ city, isReplay, summary: failSummary });
      } catch (err) {
        console.error('[ZTransit] Incident listener error:', err);
      }
    }
    return failSummary;
  }

  const validated = validateTrafficFeatureCollection(input.rawPayload);
  if (!validated.valid) {
    recordPollRow({
      ok: 0,
      freshnessOk: null,
      sourceUpdated: null,
      fetched: null,
      alertCount: null,
      error: validated.error,
    });
    return {
      qualifying: false,
      pollOk: false,
      freshnessOk: null,
      alertCount: 0,
      dedupedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      reappearedCount: 0,
      notReturnedCount: 0,
      clearedInferredCount: 0,
      expiredCount: 0,
      endReassessedCount: 0,
      error: validated.error,
    };
  }

  const fc = validated.data;
  const freshnessOk = fc.freshness.ok;
  const sourceUpdated = toOptionalUnixTs(fc.freshness.source_updated);
  const fetched = toOptionalUnixTs(fc.freshness.fetched);

  // Deduplicate features within this payload by canonical ID
  const uniqueFeatures = new Map<string, { canonicalId: string; rawId: string; feature: RawTrafficFeature }>();
  for (const feature of fc.features) {
    const rawId = feature?.properties?.id;
    if (typeof rawId !== 'string' && typeof rawId !== 'number') continue;
    const providerIncidentId = String(rawId).trim();
    if (!providerIncidentId) continue;
    const featureCity =
      typeof feature.properties?.city === 'string' && feature.properties.city.trim()
        ? feature.properties.city.trim().toLowerCase()
        : city;
    if (featureCity !== city) continue;
    const canonicalId = buildCanonicalIncidentId(provider, city, providerIncidentId);
    if (!uniqueFeatures.has(canonicalId)) {
      uniqueFeatures.set(canonicalId, { canonicalId, rawId: providerIncidentId, feature });
    }
  }

  const dedupedCount = fc.features.length - uniqueFeatures.size;

  // Non-qualifying stale last-good response (freshness.ok === false):
  // Record the poll as STALE (ok=1, freshness_ok=0) and NEVER alter lifecycle or increment missed polls.
  if (!freshnessOk) {
    recordPollRow({
      ok: 1,
      freshnessOk: 0,
      sourceUpdated,
      fetched,
      alertCount: uniqueFeatures.size,
      error: null,
    });
    return {
      qualifying: false,
      pollOk: true,
      freshnessOk: false,
      alertCount: uniqueFeatures.size,
      dedupedCount,
      insertedCount: 0,
      updatedCount: 0,
      reappearedCount: 0,
      notReturnedCount: 0,
      clearedInferredCount: 0,
      expiredCount: 0,
      endReassessedCount: 0,
      error: null,
    };
  }

  let insertedCount = 0;
  let updatedCount = 0;
  let reappearedCount = 0;
  let notReturnedCount = 0;
  let clearedInferredCount = 0;
  let expiredCount = 0;
  let endReassessedCount = 0;

  const tx = db.transaction(() => {
    recordPollRow({
      ok: 1,
      freshnessOk: 1,
      sourceUpdated,
      fetched,
      alertCount: uniqueFeatures.size,
      error: null,
    });

    const getExisting = db.prepare(`
      SELECT id, content_hash, lifecycle_state, missed_fresh_polls, end_ts, end_reassessed_at, last_changed_at
      FROM incidents
      WHERE id = ?
    `);

    const insertIncident = db.prepare(`
      INSERT INTO incidents (
        id, provider, city, provider_incident_id, agency, type, kind, severity,
        provider_status, place, direction, text, start_ts, end_ts, source_url,
        route_ids_json, normalized_routes_json, stop_ids_json, tags_json, vehicles_json,
        geometry_json, parsed_geometry_json, content_hash,
        first_seen_at, last_seen_at, last_changed_at,
        lifecycle_state, missed_fresh_polls, end_reassessed_at, is_replay, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `);

    const updateIncidentPresent = db.prepare(`
      UPDATE incidents SET
        agency = ?,
        type = ?,
        kind = ?,
        severity = ?,
        provider_status = ?,
        place = ?,
        direction = ?,
        text = ?,
        start_ts = ?,
        end_ts = ?,
        source_url = ?,
        route_ids_json = ?,
        normalized_routes_json = ?,
        stop_ids_json = ?,
        tags_json = ?,
        vehicles_json = ?,
        geometry_json = ?,
        parsed_geometry_json = ?,
        content_hash = ?,
        last_seen_at = ?,
        last_changed_at = ?,
        lifecycle_state = ?,
        missed_fresh_polls = 0,
        end_reassessed_at = ?,
        raw_json = ?
      WHERE id = ?
    `);

    const insertEvent = db.prepare(`
      INSERT INTO incident_events (incident_id, event, at, is_replay, details_json)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const { canonicalId, rawId, feature } of uniqueFeatures.values()) {
      const p = feature.properties || {};
      const agency = typeof p.agency === 'string' && p.agency.trim() ? p.agency.trim() : 'Greater Chennai Traffic Police';
      const type = typeof p.type === 'string' && p.type.trim() ? p.type.trim() : 'other';
      const kind = typeof p.kind === 'string' && p.kind.trim() ? p.kind.trim() : null;
      const severity = typeof p.severity === 'number' && Number.isFinite(p.severity) ? p.severity : null;
      const providerStatus = typeof p.status === 'string' && p.status.trim() ? p.status.trim() : null;
      const place = typeof p.place === 'string' && p.place.trim() ? p.place.trim() : 'Chennai';
      const direction = typeof p.direction === 'string' && p.direction.trim() ? p.direction.trim() : null;
      const text = typeof p.text === 'string' ? p.text : '';
      const startTs = toOptionalUnixTs(p.start);
      const endTs = toOptionalUnixTs(p.end);
      const sourceUrl = typeof p.source_url === 'string' && p.source_url.trim() ? p.source_url.trim() : null;
      const splitRoutes = splitCompoundProviderRoutes(p.route_ids);
      const routeIds = splitRoutes.rawValues;
      const normalizedRoutes = splitRoutes.tokens;
      const stopIds = toStringArray(p.stop_ids);
      const tags = toStringArray(p.tags);
      const vehicles = toStringArray(p.vehicles);
      const geometryJson = feature.geometry ? JSON.stringify(feature.geometry) : null;
      const parsedGeom = parseIncidentGeometry(feature.geometry);
      const parsedGeomJson = parsedGeom ? JSON.stringify(parsedGeom) : null;
      const rawJson = JSON.stringify(feature);

      const contentHash = createHash('sha256')
        .update(
          JSON.stringify({
            agency,
            type,
            kind,
            severity,
            providerStatus,
            place,
            direction,
            text,
            startTs,
            endTs,
            sourceUrl,
            routeIds,
            stopIds,
            tags,
            vehicles,
            geometryJson,
          })
        )
        .digest('hex');

      const existing = getExisting.get(canonicalId) as
        | {
            id: string;
            content_hash: string;
            lifecycle_state: IncidentLifecycleState;
            missed_fresh_polls: number;
            end_ts: number | null;
            end_reassessed_at: string | null;
            last_changed_at: string;
          }
        | undefined;

      const endPassedNow = endTs !== null && nowSec >= endTs;
      const needsEndReassess =
        endPassedNow &&
        (!existing?.end_reassessed_at ||
          (existing.end_ts !== endTs));

      if (!existing) {
        const endReassessedAt = endPassedNow ? finishedAtIso : null;
        insertIncident.run(
          canonicalId,
          provider,
          city,
          rawId,
          agency,
          type,
          kind,
          severity,
          providerStatus,
          place,
          direction,
          text,
          startTs,
          endTs,
          sourceUrl,
          JSON.stringify(routeIds),
          JSON.stringify(normalizedRoutes),
          JSON.stringify(stopIds),
          JSON.stringify(tags),
          JSON.stringify(vehicles),
          geometryJson,
          parsedGeomJson,
          contentHash,
          finishedAtIso,
          finishedAtIso,
          finishedAtIso,
          'NEW',
          endReassessedAt,
          isReplay ? 1 : 0,
          rawJson
        );
        if (!isReplay && normalizedRoutes.length > 0) {
          resolveProviderRouteTokens(normalizedRoutes, {
            persist: true,
            sampleIncidentId: canonicalId,
            verifiedAt: finishedAtIso,
          });
        }
        insertEvent.run(
          canonicalId,
          'NEW',
          finishedAtIso,
          isReplay ? 1 : 0,
          JSON.stringify({ provider, city, providerIncidentId: rawId, routeCount: normalizedRoutes.length })
        );
        if (endPassedNow) {
          insertEvent.run(
            canonicalId,
            'END_PASSED_REASSESS',
            finishedAtIso,
            isReplay ? 1 : 0,
            JSON.stringify({ endTs, note: 'end timestamp passed while returned; reassessment trigger only' })
          );
          endReassessedCount++;
        }
        insertedCount++;
      } else {
        const changed = existing.content_hash !== contentHash;
        const wasAbsent =
          existing.lifecycle_state === 'NOT_RETURNED' ||
          existing.lifecycle_state === 'CLEARED_INFERRED' ||
          existing.lifecycle_state === 'EXPIRED';
        const nextEndReassessedAt = needsEndReassess ? finishedAtIso : existing.end_reassessed_at;

        updateIncidentPresent.run(
          agency,
          type,
          kind,
          severity,
          providerStatus,
          place,
          direction,
          text,
          startTs,
          endTs,
          sourceUrl,
          JSON.stringify(routeIds),
          JSON.stringify(normalizedRoutes),
          JSON.stringify(stopIds),
          JSON.stringify(tags),
          JSON.stringify(vehicles),
          geometryJson,
          parsedGeomJson,
          contentHash,
          finishedAtIso,
          changed || wasAbsent ? finishedAtIso : existing.last_changed_at,
          'ACTIVE',
          nextEndReassessedAt,
          rawJson,
          canonicalId
        );

        if (!isReplay && normalizedRoutes.length > 0 && changed) {
          resolveProviderRouteTokens(normalizedRoutes, {
            persist: true,
            sampleIncidentId: canonicalId,
            verifiedAt: finishedAtIso,
          });
        }
        if (wasAbsent) {
          insertEvent.run(
            canonicalId,
            'REAPPEARED',
            finishedAtIso,
            isReplay ? 1 : 0,
            JSON.stringify({ previousState: existing.lifecycle_state, missedBeforeReturn: existing.missed_fresh_polls })
          );
          reappearedCount++;
        } else if (changed) {
          insertEvent.run(
            canonicalId,
            'UPDATED',
            finishedAtIso,
            isReplay ? 1 : 0,
            JSON.stringify({ previousHash: existing.content_hash, newHash: contentHash })
          );
          updatedCount++;
        }

        if (needsEndReassess) {
          insertEvent.run(
            canonicalId,
            'END_PASSED_REASSESS',
            finishedAtIso,
            isReplay ? 1 : 0,
            JSON.stringify({ endTs, note: 'end timestamp passed while returned; reassessment trigger only' })
          );
          endReassessedCount++;
        }
      }
    }

    // Handle missing incidents from this qualifying poll (strictly scoped to same provider + city + replay flag)
    const activePool = db
      .prepare(`
        SELECT id, lifecycle_state, missed_fresh_polls, end_ts
        FROM incidents
        WHERE provider = ? AND city = ? AND is_replay = ?
          AND lifecycle_state IN ('NEW', 'ACTIVE', 'NOT_RETURNED')
      `)
      .all(provider, city, isReplay ? 1 : 0) as Array<{
      id: string;
      lifecycle_state: IncidentLifecycleState;
      missed_fresh_polls: number;
      end_ts: number | null;
    }>;

    const markMissing = db.prepare(`
      UPDATE incidents
      SET lifecycle_state = ?,
          missed_fresh_polls = ?,
          last_changed_at = ?
      WHERE id = ?
    `);

    for (const row of activePool) {
      if (uniqueFeatures.has(row.id)) continue;
      const missed = row.missed_fresh_polls + 1;
      const isProtected = input.protectedIncidentIds?.has(row.id) ?? false;
      if (missed < clearMissedPolls || isProtected) {
        markMissing.run('NOT_RETURNED', missed, finishedAtIso, row.id);
        if (row.lifecycle_state !== 'NOT_RETURNED') {
          insertEvent.run(
            row.id,
            'NOT_RETURNED',
            finishedAtIso,
            isReplay ? 1 : 0,
            JSON.stringify({
              missedFreshPolls: missed,
              clearThreshold: clearMissedPolls,
              protectedByStateAll: isProtected,
            })
          );
        }
        notReturnedCount++;
      } else {
        const isExpired = row.end_ts !== null && nowSec >= row.end_ts;
        const nextState: IncidentLifecycleState = isExpired ? 'EXPIRED' : 'CLEARED_INFERRED';
        const evt: IncidentEventType = isExpired ? 'EXPIRED' : 'CLEARED_INFERRED';
        markMissing.run(nextState, missed, finishedAtIso, row.id);
        insertEvent.run(
          row.id,
          evt,
          finishedAtIso,
          isReplay ? 1 : 0,
          JSON.stringify({
            missedFreshPolls: missed,
            clearThreshold: clearMissedPolls,
            endTs: row.end_ts,
            note: 'Inferred from consecutive qualifying poll misses; never confirmed road open',
          })
        );
        if (isExpired) expiredCount++;
        else clearedInferredCount++;
      }
    }
  });

  tx();

  const summary: IngestPollSummary = {
    qualifying: true,
    pollOk: true,
    freshnessOk: true,
    alertCount: uniqueFeatures.size,
    dedupedCount,
    insertedCount,
    updatedCount,
    reappearedCount,
    notReturnedCount,
    clearedInferredCount,
    expiredCount,
    endReassessedCount,
    error: null,
  };

  for (const listener of incidentIngestedListeners) {
    try {
      listener({ city, isReplay, summary });
    } catch (err) {
      console.error('[ZTransit] Incident listener error:', err);
    }
  }

  return summary;
}

type IncidentIngestedListener = (evt: {
  city: string;
  isReplay: boolean;
  summary: IngestPollSummary;
}) => void;

const incidentIngestedListeners = new Set<IncidentIngestedListener>();

export function onIncidentsIngested(listener: IncidentIngestedListener): () => void {
  incidentIngestedListeners.add(listener);
  return () => {
    incidentIngestedListeners.delete(listener);
  };
}

export function getIncidentFeedStatus(
  city = DEFAULT_TRAFFIC_CITY,
  nowMs = Date.now(),
  pollIntervalSec = getIncidentPollSec()
): IncidentFeedFreshnessStatus {
  const db = getDb();
  const normalizedCity = city.trim().toLowerCase();
  const endpoint = `${getReclaimApiBase()}/traffic/v1/${encodeURIComponent(normalizedCity)}/alerts`;

  const latest = db
    .prepare(
      `SELECT * FROM provider_polls WHERE city = ? ORDER BY finished_at_ms DESC, id DESC LIMIT 1`
    )
    .get(normalizedCity) as Record<string, unknown> | undefined;

  const latestSuccess = db
    .prepare(
      `SELECT * FROM provider_polls WHERE city = ? AND ok = 1 ORDER BY finished_at_ms DESC, id DESC LIMIT 1`
    )
    .get(normalizedCity) as Record<string, unknown> | undefined;

  const latestQualifying = db
    .prepare(
      `SELECT * FROM provider_polls WHERE city = ? AND ok = 1 AND freshness_ok = 1 ORDER BY finished_at_ms DESC, id DESC LIMIT 1`
    )
    .get(normalizedCity) as Record<string, unknown> | undefined;

  const activeCountRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM incidents
       WHERE city = ? AND is_replay = 0 AND lifecycle_state IN ('NEW', 'ACTIVE')`
    )
    .get(normalizedCity) as { c: number };

  const notReturnedRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM incidents
       WHERE city = ? AND is_replay = 0 AND lifecycle_state = 'NOT_RETURNED'`
    )
    .get(normalizedCity) as { c: number };

  const maxPollAgeMs = getFeedMaxPollAgeSec() * 1000;
  const lastSuccessMs = latestSuccess ? Number(latestSuccess.finished_at_ms) : null;
  const isPollTooOld = lastSuccessMs === null || nowMs - lastSuccessMs > maxPollAgeMs;

  const dataPoll = latest && Number(latest.ok) === 1 ? latest : latestSuccess;
  const providerOk =
    dataPoll && dataPoll.freshness_ok !== null && dataPoll.freshness_ok !== undefined
      ? Number(dataPoll.freshness_ok) === 1
      : null;
  const sourceUpdatedTs =
    dataPoll && dataPoll.source_updated !== null && dataPoll.source_updated !== undefined
      ? Number(dataPoll.source_updated)
      : null;
  const providerFetchedTs =
    dataPoll && dataPoll.fetched !== null && dataPoll.fetched !== undefined
      ? Number(dataPoll.fetched)
      : null;

  let feedStatus: IncidentFeedStatus;
  let statusLabel: string;

  if (!latestSuccess || isPollTooOld) {
    feedStatus = 'UNAVAILABLE';
    statusLabel = latest?.error
      ? `Unavailable (${String(latest.error)})`
      : 'Unavailable — no recent successful traffic feed poll';
  } else if (Number(latest?.ok) === 0 || providerOk === false) {
    feedStatus = 'STALE';
    statusLabel =
      providerOk === false
        ? 'Stale — provider serving last good copy (ok: false); clearing paused'
        : `Stale — latest poll failed (${String(latest?.error || 'error')}); showing last good copy`;
  } else {
    feedStatus = 'CURRENT';
    statusLabel = 'Current — traffic feed healthy';
  }

  let sourceSilenceNotice: string | null = null;
  if (feedStatus === 'CURRENT' && sourceUpdatedTs !== null) {
    const silenceAgeSec = Math.floor(nowMs / 1000) - sourceUpdatedTs;
    if (silenceAgeSec >= getSourceSilenceWindowSec()) {
      sourceSilenceNotice = `No new reports from the source since ${new Date(sourceUpdatedTs * 1000).toISOString()}`;
    }
  }

  return {
    city: normalizedCity,
    endpoint,
    feedStatus,
    statusLabel,
    providerOk,
    sourceUpdatedTs,
    sourceUpdatedIso: sourceUpdatedTs ? new Date(sourceUpdatedTs * 1000).toISOString() : null,
    providerFetchedTs,
    providerFetchedIso: providerFetchedTs ? new Date(providerFetchedTs * 1000).toISOString() : null,
    lastSuccessfulPollIso: latestSuccess ? String(latestSuccess.finished_at) : null,
    lastQualifyingPollIso: latestQualifying ? String(latestQualifying.finished_at) : null,
    lastPollAttemptIso: latest ? String(latest.finished_at) : null,
    lastPollHttpStatus:
      latest && latest.http_status !== null && latest.http_status !== undefined
        ? Number(latest.http_status)
        : null,
    lastPollError: latest && latest.error ? String(latest.error) : null,
    cacheMaxAgeSec:
      dataPoll && dataPoll.cache_max_age_sec !== null && dataPoll.cache_max_age_sec !== undefined
        ? Number(dataPoll.cache_max_age_sec)
        : null,
    pollIntervalSec,
    sourceSilenceNotice,
    activeIncidentsCount: Number(activeCountRow?.c || 0),
    notReturnedCount: Number(notReturnedRow?.c || 0),
    attribution: TRAFFIC_ATTRIBUTION,
  };
}

export function listStoredIncidents(filters?: {
  city?: string;
  state?: string;
  type?: string;
  bbox?: string;
  includeCleared?: boolean;
  includeReplay?: boolean;
  limit?: number;
}): StoredIncidentRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.city) {
    clauses.push(`city = ?`);
    params.push(filters.city.trim().toLowerCase());
  }

  if (!filters?.includeReplay) {
    clauses.push(`is_replay = 0`);
  }

  if (filters?.state) {
    const states = filters.state
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (states.length > 0) {
      clauses.push(`lifecycle_state IN (${states.map(() => '?').join(',')})`);
      params.push(...states);
    }
  } else if (!filters?.includeCleared) {
    clauses.push(`lifecycle_state IN ('NEW', 'ACTIVE', 'NOT_RETURNED')`);
  }

  if (filters?.type) {
    const types = filters.type
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (types.length > 0) {
      clauses.push(`LOWER(type) IN (${types.map(() => '?').join(',')})`);
      params.push(...types);
    }
  }

  const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 500);
  const sqlLimit = filters?.bbox ? 500 : limit;
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM incidents ${where} ORDER BY COALESCE(start_ts, 0) DESC, last_seen_at DESC LIMIT ?`
    )
    .all(...params, sqlLimit) as Array<Record<string, unknown>>;

  let records = rows.map(mapIncidentRow);

  if (filters?.bbox) {
    const parts = filters.bbox.split(',').map((n) => Number(n.trim()));
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const [minLon, minLat, maxLon, maxLat] = parts;
      records = records.filter((rec) => {
        const lat = rec.parsedGeometry?.centroidLat;
        const lon = rec.parsedGeometry?.centroidLon;
        if (lat === null || lat === undefined || lon === null || lon === undefined) return false;
        return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
      });
    }
  }

  return records.slice(0, limit);
}

export function listIncidentEvents(incidentId: string): Array<{
  id: number;
  incidentId: string;
  event: IncidentEventType;
  at: string;
  isReplay: boolean;
  details: unknown;
}> {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM incident_events WHERE incident_id = ? ORDER BY id ASC`)
    .all(incidentId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    incidentId: String(r.incident_id),
    event: String(r.event) as IncidentEventType,
    at: String(r.at),
    isReplay: Number(r.is_replay) === 1,
    details: r.details_json ? JSON.parse(String(r.details_json)) : null,
  }));
}

export function clearReplayIncidents(city?: string): number {
  const db = getDb();
  if (city) {
    const info = db
      .prepare(`DELETE FROM incidents WHERE is_replay = 1 AND city = ?`)
      .run(city.trim().toLowerCase());
    return info.changes;
  }
  const info = db.prepare(`DELETE FROM incidents WHERE is_replay = 1`).run();
  return info.changes;
}

function mapIncidentRow(r: Record<string, unknown>): StoredIncidentRecord {
  const startTs = r.start_ts !== null && r.start_ts !== undefined ? Number(r.start_ts) : null;
  const endTs = r.end_ts !== null && r.end_ts !== undefined ? Number(r.end_ts) : null;
  const state = String(r.lifecycle_state) as IncidentLifecycleState;
  const isReplay = Number(r.is_replay) === 1;
  return {
    id: String(r.id),
    provider: String(r.provider),
    city: String(r.city),
    providerIncidentId: String(r.provider_incident_id),
    agency: String(r.agency),
    type: String(r.type),
    kind: r.kind ? String(r.kind) : null,
    severity: r.severity !== null && r.severity !== undefined ? Number(r.severity) : null,
    providerStatus: r.provider_status ? String(r.provider_status) : null,
    place: String(r.place),
    direction: r.direction ? String(r.direction) : null,
    text: String(r.text),
    startTs,
    startIso: startTs ? new Date(startTs * 1000).toISOString() : null,
    endTs,
    endIso: endTs ? new Date(endTs * 1000).toISOString() : null,
    endReassessedAt: r.end_reassessed_at ? String(r.end_reassessed_at) : null,
    sourceUrl: r.source_url ? String(r.source_url) : null,
    routeIds: JSON.parse(String(r.route_ids_json || '[]')) as string[],
    normalizedRoutes: JSON.parse(String(r.normalized_routes_json || '[]')) as string[],
    stopIds: JSON.parse(String(r.stop_ids_json || '[]')) as string[],
    tags: JSON.parse(String(r.tags_json || '[]')) as string[],
    vehicles: JSON.parse(String(r.vehicles_json || '[]')) as string[],
    geometry: r.geometry_json ? JSON.parse(String(r.geometry_json)) : null,
    parsedGeometry: r.parsed_geometry_json ? (JSON.parse(String(r.parsed_geometry_json)) as ParsedIncidentGeometry) : null,
    firstSeenAt: String(r.first_seen_at),
    lastSeenAt: String(r.last_seen_at),
    lastChangedAt: String(r.last_changed_at),
    lifecycleState: state,
    lifecycleLabel: toLifecycleLabel(state),
    missedFreshPolls: Number(r.missed_fresh_polls || 0),
    isReplay,
    replayLabel: isReplay ? 'REPLAY — not live' : null,
  };
}

export async function defaultTrafficFetcher(
  url: string,
  timeoutMs: number
): Promise<TrafficPollHttpResult> {
  const res = await fetchUpstream<unknown>(url, {
    feature: 'traffic_chennai_alerts',
    sourceId: 'reclaim_traffic_chennai',
    timeoutMs,
    retries: 0,
    headers: {
      'User-Agent': getZTransitUserAgent(),
    },
  });
  return {
    ok: res.ok,
    status: res.status,
    data: res.data,
    cacheControl: res.cacheControl,
    retryAfter: res.headers['retry-after'] ?? null,
    error: res.error,
    inspectorId: res.inspectorId,
  };
}

export interface IncidentPollerOptions {
  city?: string;
  endpoint?: string;
  pollIntervalSec?: number;
  maxBackoffMs?: number;
  clearMissedPolls?: number;
  fetcher?: TrafficFetcher;
  nowFn?: () => number;
  jitterFn?: () => number;
  verifyStateAllOnClear?: boolean;
}

export class IncidentPoller {
  private readonly city: string;
  private readonly endpoint: string;
  private readonly pollIntervalSec: number;
  private readonly maxBackoffMs: number;
  private readonly clearMissedPolls?: number;
  private readonly fetcher: TrafficFetcher;
  private readonly nowFn: () => number;
  private readonly jitterFn: () => number;
  private readonly verifyStateAllOnClear: boolean;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inflight: Promise<IngestPollSummary> | null = null;
  private nextEligiblePollAtMs = 0;
  private consecutiveFailures = 0;
  private lastPlannedDelayMs: number;

  constructor(opts?: IncidentPollerOptions) {
    this.city = (opts?.city || DEFAULT_TRAFFIC_CITY).trim().toLowerCase();
    this.endpoint =
      opts?.endpoint || `${getReclaimApiBase()}/traffic/v1/${encodeURIComponent(this.city)}/alerts`;
    this.pollIntervalSec = opts?.pollIntervalSec ?? getIncidentPollSec();
    this.maxBackoffMs = opts?.maxBackoffMs ?? 300_000;
    this.clearMissedPolls = opts?.clearMissedPolls;
    this.fetcher = opts?.fetcher ?? defaultTrafficFetcher;
    this.nowFn = opts?.nowFn ?? (() => Date.now());
    this.jitterFn = opts?.jitterFn ?? (() => Math.random());
    this.verifyStateAllOnClear = opts?.verifyStateAllOnClear ?? true;
    this.lastPlannedDelayMs = this.pollIntervalSec * 1000;
  }

  getNextDelayMs(): number {
    return this.lastPlannedDelayMs;
  }

  getNextEligiblePollAtMs(): number {
    return this.nextEligiblePollAtMs;
  }

  isRunning(): boolean {
    return this.running;
  }

  async pollOnce(forceBypassCacheWindow = false): Promise<IngestPollSummary> {
    if (this.inflight) return this.inflight;

    const nowMs = this.nowFn();
    if (!forceBypassCacheWindow && nowMs < this.nextEligiblePollAtMs) {
      return {
        qualifying: false,
        pollOk: true,
        freshnessOk: null,
        alertCount: 0,
        dedupedCount: 0,
        insertedCount: 0,
        updatedCount: 0,
        reappearedCount: 0,
        notReturnedCount: 0,
        clearedInferredCount: 0,
        expiredCount: 0,
        endReassessedCount: 0,
        error: 'Skipped poll within provider Cache-Control / backoff window',
      };
    }

    this.inflight = this.executePollOnce().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async executePollOnce(): Promise<IngestPollSummary> {
    const startedAtMs = this.nowFn();
    let httpRes: TrafficPollHttpResult;
    try {
      httpRes = await this.fetcher(this.endpoint, 12000);
    } catch (err) {
      httpRes = {
        ok: false,
        status: null,
        data: null,
        cacheControl: null,
        retryAfter: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const finishedAtMs = this.nowFn();
    const cacheMaxAgeSec = parseCacheMaxAgeSec(httpRes.cacheControl);

    // §4.3 step 4: before moving a NOT_RETURNED incident to CLEARED_INFERRED/EXPIRED, verify alerts?state=all
    let protectedIncidentIds: Set<string> | undefined;
    if (
      this.verifyStateAllOnClear &&
      httpRes.ok &&
      !this.endpoint.includes('state=all')
    ) {
      const checked = validateTrafficFeatureCollection(httpRes.data);
      if (checked.valid && checked.data.freshness.ok) {
        const threshold = Math.max(1, this.clearMissedPolls ?? getClearMissedPolls());
        const returnedIds = new Set(
          checked.data.features
            .map((f) => f?.properties?.id)
            .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
            .map((id) => buildCanonicalIncidentId(DEFAULT_TRAFFIC_PROVIDER, this.city, String(id).trim()))
        );
        const pendingClear = getDb()
          .prepare(
            `SELECT id FROM incidents
             WHERE provider = ? AND city = ? AND is_replay = 0
               AND lifecycle_state IN ('NEW', 'ACTIVE', 'NOT_RETURNED')
               AND (missed_fresh_polls + 1) >= ?`
          )
          .all(DEFAULT_TRAFFIC_PROVIDER, this.city, threshold) as Array<{ id: string }>;
        const missingPending = pendingClear.filter((r) => !returnedIds.has(r.id));

        if (missingPending.length > 0) {
          const sep = this.endpoint.includes('?') ? '&' : '?';
          const stateAllUrl = `${this.endpoint}${sep}state=all`;
          try {
            const stateAllRes = await this.fetcher(stateAllUrl, 8000);
            const stateAllValidated = stateAllRes.ok
              ? validateTrafficFeatureCollection(stateAllRes.data)
              : null;
            if (!stateAllRes.ok || !stateAllValidated || !stateAllValidated.valid || !stateAllValidated.data.freshness.ok) {
              // Cannot verify state=all cleanly -> keep in NOT_RETURNED rather than infer cleared
              protectedIncidentIds = new Set(missingPending.map((m) => m.id));
            } else {
              const stateAllActiveIds = new Set<string>();
              for (const f of stateAllValidated.data.features) {
                const rawId = f?.properties?.id;
                if (typeof rawId !== 'string' && typeof rawId !== 'number') continue;
                const st = typeof f?.properties?.status === 'string' ? f.properties.status.toLowerCase() : 'active';
                if (st === 'active' || st === 'upcoming') {
                  stateAllActiveIds.add(
                    buildCanonicalIncidentId(DEFAULT_TRAFFIC_PROVIDER, this.city, String(rawId).trim())
                  );
                }
              }
              const stillActiveInStateAll = missingPending.filter((m) => stateAllActiveIds.has(m.id));
              if (stillActiveInStateAll.length > 0) {
                protectedIncidentIds = new Set(stillActiveInStateAll.map((m) => m.id));
              }
            }
          } catch {
            protectedIncidentIds = new Set(missingPending.map((m) => m.id));
          }
        }
      }
    }

    const summary = ingestTrafficAlertsPoll({
      provider: DEFAULT_TRAFFIC_PROVIDER,
      city: this.city,
      endpoint: this.endpoint,
      startedAtMs,
      finishedAtMs,
      httpStatus: httpRes.status,
      fetchOk: httpRes.ok,
      rawPayload: httpRes.data,
      cacheMaxAgeSec,
      error: httpRes.error,
      isReplay: false,
      clearMissedPolls: this.clearMissedPolls,
      protectedIncidentIds,
    });

    if (httpRes.inspectorId) {
      attachProcessedSummary(httpRes.inspectorId, {
        city: this.city,
        qualifying: summary.qualifying,
        freshnessOk: summary.freshnessOk,
        alertCount: summary.alertCount,
        inserted: summary.insertedCount,
        updated: summary.updatedCount,
        reappeared: summary.reappearedCount,
        notReturned: summary.notReturnedCount,
        clearedInferred: summary.clearedInferredCount,
        expired: summary.expiredCount,
      });
    }

    if (httpRes.ok && summary.pollOk) {
      updateDataSourceHealth('reclaim_traffic_chennai', true, null);
      this.consecutiveFailures = 0;
      const honorSec = Math.max(this.pollIntervalSec, cacheMaxAgeSec ?? 0);
      this.lastPlannedDelayMs = honorSec * 1000;
      this.nextEligiblePollAtMs = finishedAtMs + this.lastPlannedDelayMs;
    } else {
      updateDataSourceHealth('reclaim_traffic_chennai', false, summary.error || 'Traffic poll failed');
      this.consecutiveFailures++;
      const retryAfterMs = parseRetryAfterMs(httpRes.retryAfter);
      const baseMs = this.pollIntervalSec * 1000;
      const expDelayMs = Math.min(this.maxBackoffMs, baseMs * 2 ** (this.consecutiveFailures - 1));
      const jitterMs = Math.round(this.jitterFn() * Math.min(5000, expDelayMs * 0.15));
      this.lastPlannedDelayMs = Math.max(retryAfterMs ?? 0, expDelayMs + jitterMs);
      this.nextEligiblePollAtMs = finishedAtMs + this.lastPlannedDelayMs;
    }

    return summary;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    const scheduleNext = () => {
      if (!this.running) return;
      const delayMs = Math.max(1000, this.lastPlannedDelayMs);
      this.timer = setTimeout(async () => {
        if (!this.running) return;
        await this.pollOnce(true).catch((err) => {
          console.error('[ZTransit] Traffic poller cycle error:', err);
        });
        scheduleNext();
      }, delayMs);
      this.timer.unref();
    };

    // Kick off initial non-blocking poll immediately on start
    this.pollOnce(true)
      .catch((err) => {
        console.error('[ZTransit] Initial traffic poll error:', err);
      })
      .finally(() => {
        scheduleNext();
      });
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

let singletonPoller: IncidentPoller | null = null;

export function getIncidentPoller(): IncidentPoller {
  if (!singletonPoller) {
    singletonPoller = new IncidentPoller();
  }
  return singletonPoller;
}

export function startIncidentPoller(): IncidentPoller {
  const poller = getIncidentPoller();
  poller.start();
  return poller;
}

export function stopIncidentPoller(): void {
  if (singletonPoller) {
    singletonPoller.stop();
    singletonPoller = null;
  }
}
