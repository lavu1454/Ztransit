import type { NormalizedDisruptionSignal } from '../shared/types.ts';
import { getGoogleMapsApiKey, getHereApiKey, getTomTomApiKey } from './env.ts';
import {
  attachProcessedSummary,
  fetchUpstream,
  updateDataSourceHealth,
  type UpstreamFetchResult,
} from './inspector.ts';

// Bounding box covering Greater Chennai Metropolitan Area
const CHENNAI_BBOX = {
  minLon: 80.12,
  minLat: 12.88,
  maxLon: 80.35,
  maxLat: 13.23,
};

const COMMERCIAL_CACHE_TTL_MS = 60_000;

interface ProviderCacheState {
  lastSuccessMs: number | null;
  lastError: string | null;
  signals: NormalizedDisruptionSignal[];
}

const tomtomCache: ProviderCacheState = {
  lastSuccessMs: null,
  lastError: null,
  signals: [],
};

const hereCache: ProviderCacheState = {
  lastSuccessMs: null,
  lastError: null,
  signals: [],
};

export interface OptionalProviderCheckStatus {
  id: 'tomtom_traffic' | 'here_traffic' | 'google_routes_traffic';
  name: string;
  configured: boolean;
  status: string;
  note: string;
}

export interface GoogleRoutesTrafficComparison {
  configured: boolean;
  ok: boolean;
  cached: false;
  durationSec: number | null;
  staticDurationSec: number | null;
  trafficRatio: number | null;
  congestionNote: string | null;
  error?: string;
}

function toCoordsList(rawGeom: unknown): Array<[number, number]> {
  const geom = (rawGeom && typeof rawGeom === 'object' ? rawGeom : null) as Record<string, unknown> | null;
  if (!geom) return [];
  const type = String(geom.type || '');
  const coords = geom.coordinates;
  if (type === 'Point' && Array.isArray(coords) && coords.length >= 2) {
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [[lat, lon]] : [];
  }
  if (type === 'LineString' && Array.isArray(coords)) {
    const out: Array<[number, number]> = [];
    for (const pt of coords) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lon = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) out.push([lat, lon]);
      }
    }
    return out;
  }
  if (type === 'MultiPoint' && Array.isArray(coords)) {
    const out: Array<[number, number]> = [];
    for (const pt of coords) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lon = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) out.push([lat, lon]);
      }
    }
    return out;
  }
  return [];
}

function mapDelayMagnitude(magnitude: number): 'HIGH' | 'MEDIUM' | 'LOW' {
  if (magnitude >= 3) return 'HIGH';
  if (magnitude >= 2) return 'MEDIUM';
  return 'LOW';
}

export function normalizeTomTomIncidentsPayload(
  payload: unknown,
  observedAtIso = new Date().toISOString()
): NormalizedDisruptionSignal[] {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, unknown> | null;
  const incidents = Array.isArray(obj?.incidents) ? obj.incidents : [];
  const signals: NormalizedDisruptionSignal[] = [];

  for (let idx = 0; idx < incidents.length; idx++) {
    const raw = incidents[idx] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') continue;
    const props = (raw.properties && typeof raw.properties === 'object' ? raw.properties : {}) as Record<
      string,
      unknown
    >;
    const coords = toCoordsList(raw.geometry);
    if (coords.length === 0) continue;

    const centroidLat = coords.reduce((sum, pt) => sum + pt[0], 0) / coords.length;
    const centroidLon = coords.reduce((sum, pt) => sum + pt[1], 0) / coords.length;
    const events = Array.isArray(props.events) ? (props.events as Array<Record<string, unknown>>) : [];
    const primaryDesc = events
      .map((e) => String(e?.description || '').trim())
      .filter(Boolean)
      .join('; ');

    const fromStr = String(props.from || '').trim();
    const toStr = String(props.to || '').trim();
    const place =
      fromStr && toStr
        ? `${fromStr} → ${toStr}`
        : fromStr || toStr || 'Chennai corridor';
    const magnitude = Number(props.magnitudeOfDelay ?? 2);
    const delaySec = Number(props.delay ?? 0);
    const id = String(props.id || `tt_${idx}`);
    const descText =
      primaryDesc ||
      (delaySec > 0
        ? `Estimated ${Math.max(1, Math.round(delaySec / 60))} min traffic delay`
        : 'Traffic incident reported via TomTom');
    const isConstruction = /roadwork|construction|closure|closed/i.test(descText);

    signals.push({
      id: `sig_tomtom_${id}`,
      kind: 'official_incident',
      sourceIds: ['tomtom_traffic'],
      sourceLabels: ['TomTom Traffic Incidents v5'],
      providerIds: [id],
      sourceUrl: null,
      confidenceTier: 'REPORTED',
      confidenceLabel: 'Reported by TomTom Traffic v5',
      title: `${isConstruction ? 'Roadwork' : 'Traffic'}: ${place}`,
      place,
      description: descText,
      severity: mapDelayMagnitude(Number.isFinite(magnitude) ? magnitude : 2),
      routeTokens: [],
      matchedGtfsRoutes: [],
      startIso: typeof props.startTime === 'string' ? props.startTime : null,
      endIso: typeof props.endTime === 'string' ? props.endTime : null,
      isLongTermConstruction: isConstruction,
      centroidLat: Math.round(centroidLat * 1e6) / 1e6,
      centroidLon: Math.round(centroidLon * 1e6) / 1e6,
      coords,
      corroboratedBy: [],
      observedAtIso,
      isReplay: false,
    });
  }

  return signals;
}

export function normalizeHereIncidentsPayload(
  payload: unknown,
  observedAtIso = new Date().toISOString()
): NormalizedDisruptionSignal[] {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, unknown> | null;
  const results = Array.isArray(obj?.results) ? obj.results : [];
  const signals: NormalizedDisruptionSignal[] = [];

  for (let idx = 0; idx < results.length; idx++) {
    const raw = results[idx] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') continue;
    const loc = (raw.location && typeof raw.location === 'object' ? raw.location : {}) as Record<
      string,
      unknown
    >;
    const shape = (loc.shape && typeof loc.shape === 'object' ? loc.shape : {}) as Record<
      string,
      unknown
    >;
    const links = Array.isArray(shape.links) ? (shape.links as Array<Record<string, unknown>>) : [];
    const coords: Array<[number, number]> = [];
    for (const link of links) {
      const pts = Array.isArray(link.points) ? (link.points as Array<Record<string, unknown>>) : [];
      for (const pt of pts) {
        const lat = Number(pt.lat);
        const lng = Number(pt.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          coords.push([lat, lng]);
        }
      }
    }
    if (coords.length === 0) continue;

    const centroidLat = coords.reduce((sum, pt) => sum + pt[0], 0) / coords.length;
    const centroidLon = coords.reduce((sum, pt) => sum + pt[1], 0) / coords.length;
    const details = (raw.incidentDetails && typeof raw.incidentDetails === 'object'
      ? raw.incidentDetails
      : {}) as Record<string, unknown>;
    const summaryObj = (details.summary && typeof details.summary === 'object'
      ? details.summary
      : {}) as Record<string, unknown>;
    const descObj = (details.description && typeof details.description === 'object'
      ? details.description
      : {}) as Record<string, unknown>;

    const place = String(loc.description || 'Chennai road segment').trim();
    const text = String(summaryObj.value || descObj.value || details.type || 'Traffic incident').trim();
    const criticality = String(details.criticality || 'minor').toLowerCase();
    const severity: 'HIGH' | 'MEDIUM' | 'LOW' =
      criticality === 'critical' || criticality === 'major'
        ? 'HIGH'
        : criticality === 'minor'
          ? 'MEDIUM'
          : 'LOW';
    const isConstruction = /construction|road\s*work|closure|closed/i.test(
      `${details.type || ''} ${text}`
    );
    const id = String(details.id || `here_${idx}`);

    signals.push({
      id: `sig_here_${id}`,
      kind: 'official_incident',
      sourceIds: ['here_traffic'],
      sourceLabels: ['HERE Traffic Incidents v7'],
      providerIds: [id],
      sourceUrl: null,
      confidenceTier: 'REPORTED',
      confidenceLabel: 'Reported by HERE Traffic v7',
      title: `${isConstruction ? 'Roadwork' : 'Traffic'}: ${place}`,
      place,
      description: text,
      severity,
      routeTokens: [],
      matchedGtfsRoutes: [],
      startIso: typeof details.startTime === 'string' ? details.startTime : null,
      endIso: typeof details.endTime === 'string' ? details.endTime : null,
      isLongTermConstruction: isConstruction,
      centroidLat: Math.round(centroidLat * 1e6) / 1e6,
      centroidLon: Math.round(centroidLon * 1e6) / 1e6,
      coords,
      corroboratedBy: [],
      observedAtIso,
      isReplay: false,
    });
  }

  return signals;
}

export async function fetchTomTomTrafficSignalsIfConfigured(opts?: {
  force?: boolean;
  fetcher?: (url: string) => Promise<UpstreamFetchResult<unknown>>;
}): Promise<{
  configured: boolean;
  ok: boolean;
  signals: NormalizedDisruptionSignal[];
  status: OptionalProviderCheckStatus;
}> {
  const apiKey = getTomTomApiKey();
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      signals: [],
      status: {
        id: 'tomtom_traffic',
        name: 'TomTom Traffic Incidents v5',
        configured: false,
        status: 'UNAVAILABLE',
        note: 'Not configured — TOMTOM_API_KEY not set',
      },
    };
  }

  const nowMs = Date.now();
  if (!opts?.force && tomtomCache.lastSuccessMs && nowMs - tomtomCache.lastSuccessMs < COMMERCIAL_CACHE_TTL_MS) {
    return {
      configured: true,
      ok: true,
      signals: tomtomCache.signals,
      status: {
        id: 'tomtom_traffic',
        name: 'TomTom Traffic Incidents v5',
        configured: true,
        status: 'CURRENT',
        note: `Cached ${tomtomCache.signals.length} Chennai incident(s)`,
      },
    };
  }

  const bbox = `${CHENNAI_BBOX.minLon},${CHENNAI_BBOX.minLat},${CHENNAI_BBOX.maxLon},${CHENNAI_BBOX.maxLat}`;
  const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${encodeURIComponent(
    bbox
  )}&fields=${encodeURIComponent(
    '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},startTime,endTime,from,to,delay}}}'
  )}&language=en-GB&t=1&key=${encodeURIComponent(apiKey)}`;

  const res = opts?.fetcher
    ? await opts.fetcher(url)
    : await fetchUpstream<unknown>(url, {
        feature: 'tomtom_traffic_incidents',
        sourceId: 'tomtom_traffic',
        timeoutMs: 8000,
        retries: 0,
      });

  if (!res.ok || !res.data) {
    const err = res.error || 'TomTom Traffic request failed';
    tomtomCache.lastError = err;
    updateDataSourceHealth('tomtom_traffic', false, err);
    return {
      configured: true,
      ok: false,
      signals: tomtomCache.signals,
      status: {
        id: 'tomtom_traffic',
        name: 'TomTom Traffic Incidents v5',
        configured: true,
        status: tomtomCache.signals.length > 0 ? 'STALE' : 'UNAVAILABLE',
        note: err,
      },
    };
  }

  const signals = normalizeTomTomIncidentsPayload(res.data, new Date(nowMs).toISOString());
  if (res.inspectorId) {
    attachProcessedSummary(res.inspectorId, { signalsCount: signals.length });
  }
  tomtomCache.lastSuccessMs = nowMs;
  tomtomCache.lastError = null;
  tomtomCache.signals = signals;
  updateDataSourceHealth('tomtom_traffic', true, null);

  return {
    configured: true,
    ok: true,
    signals,
    status: {
      id: 'tomtom_traffic',
      name: 'TomTom Traffic Incidents v5',
      configured: true,
      status: 'CURRENT',
      note: `${signals.length} live Chennai incident(s) fetched`,
    },
  };
}

export async function fetchHereTrafficSignalsIfConfigured(opts?: {
  force?: boolean;
  fetcher?: (url: string) => Promise<UpstreamFetchResult<unknown>>;
}): Promise<{
  configured: boolean;
  ok: boolean;
  signals: NormalizedDisruptionSignal[];
  status: OptionalProviderCheckStatus;
}> {
  const apiKey = getHereApiKey();
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      signals: [],
      status: {
        id: 'here_traffic',
        name: 'HERE Traffic API v7',
        configured: false,
        status: 'UNAVAILABLE',
        note: 'Not configured — HERE_API_KEY not set',
      },
    };
  }

  const nowMs = Date.now();
  if (!opts?.force && hereCache.lastSuccessMs && nowMs - hereCache.lastSuccessMs < COMMERCIAL_CACHE_TTL_MS) {
    return {
      configured: true,
      ok: true,
      signals: hereCache.signals,
      status: {
        id: 'here_traffic',
        name: 'HERE Traffic API v7',
        configured: true,
        status: 'CURRENT',
        note: `Cached ${hereCache.signals.length} Chennai incident(s)`,
      },
    };
  }

  const bbox = `${CHENNAI_BBOX.minLon},${CHENNAI_BBOX.minLat},${CHENNAI_BBOX.maxLon},${CHENNAI_BBOX.maxLat}`;
  const url = `https://data.traffic.hereapi.com/v7/incidents?in=bbox:${encodeURIComponent(
    bbox
  )}&locationReferencing=shape&apiKey=${encodeURIComponent(apiKey)}`;

  const res = opts?.fetcher
    ? await opts.fetcher(url)
    : await fetchUpstream<unknown>(url, {
        feature: 'here_traffic_incidents',
        sourceId: 'here_traffic',
        timeoutMs: 8000,
        retries: 0,
      });

  if (!res.ok || !res.data) {
    const err = res.error || 'HERE Traffic request failed';
    hereCache.lastError = err;
    updateDataSourceHealth('here_traffic', false, err);
    return {
      configured: true,
      ok: false,
      signals: hereCache.signals,
      status: {
        id: 'here_traffic',
        name: 'HERE Traffic API v7',
        configured: true,
        status: hereCache.signals.length > 0 ? 'STALE' : 'UNAVAILABLE',
        note: err,
      },
    };
  }

  const signals = normalizeHereIncidentsPayload(res.data, new Date(nowMs).toISOString());
  if (res.inspectorId) {
    attachProcessedSummary(res.inspectorId, { signalsCount: signals.length });
  }
  hereCache.lastSuccessMs = nowMs;
  hereCache.lastError = null;
  hereCache.signals = signals;
  updateDataSourceHealth('here_traffic', true, null);

  return {
    configured: true,
    ok: true,
    signals,
    status: {
      id: 'here_traffic',
      name: 'HERE Traffic API v7',
      configured: true,
      status: 'CURRENT',
      note: `${signals.length} live Chennai incident(s) fetched`,
    },
  };
}

/**
 * Queries Google Maps Routes API (computeRoutes) strictly when GOOGLE_MAPS_API_KEY is set.
 * IMPORTANT (Google Maps Platform Terms Section 3.2.3): results are NEVER cached or stored in SQLite/memory.
 */
export async function probeGoogleRoutesTrafficComparison(
  params: {
    originLat: number;
    originLon: number;
    destLat: number;
    destLon: number;
  },
  opts?: {
    fetcher?: (url: string, body: string) => Promise<UpstreamFetchResult<unknown>>;
  }
): Promise<GoogleRoutesTrafficComparison> {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      cached: false,
      durationSec: null,
      staticDurationSec: null,
      trafficRatio: null,
      congestionNote: null,
      error: 'Not configured — GOOGLE_MAPS_API_KEY not set',
    };
  }

  const endpoint = 'https://routes.googleapis.com/directions/v2:computeRoutes';
  const payload = JSON.stringify({
    origin: {
      location: { latLng: { latitude: params.originLat, longitude: params.originLon } },
    },
    destination: {
      location: { latLng: { latitude: params.destLat, longitude: params.destLon } },
    },
    travelMode: 'DRIVE',
    routingPreference: 'TRAFFIC_AWARE',
  });

  const res = opts?.fetcher
    ? await opts.fetcher(endpoint, payload)
    : await fetchUpstream<unknown>(endpoint, {
        feature: 'google_routes_traffic',
        sourceId: 'google_routes_traffic',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.duration,routes.staticDuration',
        },
        body: payload,
        timeoutMs: 6000,
        retries: 0,
      });

  if (!res.ok || !res.data || typeof res.data !== 'object') {
    const err = res.error || 'Google Routes traffic check failed';
    updateDataSourceHealth('google_routes_traffic', false, err);
    return {
      configured: true,
      ok: false,
      cached: false,
      durationSec: null,
      staticDurationSec: null,
      trafficRatio: null,
      congestionNote: null,
      error: err,
    };
  }

  const routes = Array.isArray((res.data as Record<string, unknown>).routes)
    ? ((res.data as Record<string, unknown>).routes as Array<Record<string, unknown>>)
    : [];
  const first = routes[0];
  const parseSec = (v: unknown): number | null => {
    if (typeof v !== 'string') return null;
    const m = /^(\d+(?:\.\d+)?)s$/i.exec(v.trim());
    return m ? Math.round(Number(m[1])) : null;
  };
  const durationSec = parseSec(first?.duration);
  const staticDurationSec = parseSec(first?.staticDuration);
  const trafficRatio =
    durationSec !== null && staticDurationSec !== null && staticDurationSec > 0
      ? Math.round((durationSec / staticDurationSec) * 100) / 100
      : null;

  updateDataSourceHealth('google_routes_traffic', true, null);
  return {
    configured: true,
    ok: true,
    cached: false,
    durationSec,
    staticDurationSec,
    trafficRatio,
    congestionNote:
      trafficRatio !== null && trafficRatio >= 1.35
        ? `Google traffic-aware drive ratio ${trafficRatio}x baseline`
        : null,
  };
}

export async function fetchOptionalKeyedDisruptionSignals(opts?: {
  force?: boolean;
}): Promise<{
  signals: NormalizedDisruptionSignal[];
  statuses: OptionalProviderCheckStatus[];
}> {
  const [tt, hr] = await Promise.all([
    fetchTomTomTrafficSignalsIfConfigured({ force: opts?.force }),
    fetchHereTrafficSignalsIfConfigured({ force: opts?.force }),
  ]);

  const googleConfigured = Boolean(getGoogleMapsApiKey());
  const statuses: OptionalProviderCheckStatus[] = [
    ...(tt.configured ? [tt.status] : []),
    ...(hr.configured ? [hr.status] : []),
    ...(googleConfigured
      ? [
          {
            id: 'google_routes_traffic' as const,
            name: 'Google Maps Routes API Traffic',
            configured: true,
            status: 'CURRENT',
            note: 'Ephemeral traffic comparison active (not cached)',
          },
        ]
      : []),
  ];

  return {
    signals: [...tt.signals, ...hr.signals],
    statuses,
  };
}

export function getCachedOptionalKeyedSignalsSnapshot(): {
  signals: NormalizedDisruptionSignal[];
  statuses: OptionalProviderCheckStatus[];
} {
  const signals: NormalizedDisruptionSignal[] = [];
  const statuses: OptionalProviderCheckStatus[] = [];
  if (getTomTomApiKey()) {
    signals.push(...tomtomCache.signals);
    statuses.push({
      id: 'tomtom_traffic',
      name: 'TomTom Traffic Incidents v5',
      configured: true,
      status: tomtomCache.lastSuccessMs ? (tomtomCache.lastError ? 'STALE' : 'CURRENT') : 'UNAVAILABLE',
      note: tomtomCache.lastError || `${tomtomCache.signals.length} Chennai incident(s) cached`,
    });
  }
  if (getHereApiKey()) {
    signals.push(...hereCache.signals);
    statuses.push({
      id: 'here_traffic',
      name: 'HERE Traffic API v7',
      configured: true,
      status: hereCache.lastSuccessMs ? (hereCache.lastError ? 'STALE' : 'CURRENT') : 'UNAVAILABLE',
      note: hereCache.lastError || `${hereCache.signals.length} Chennai incident(s) cached`,
    });
  }
  return { signals, statuses };
}

export function resetOptionalProvidersForTests(): void {
  tomtomCache.lastSuccessMs = null;
  tomtomCache.lastError = null;
  tomtomCache.signals = [];
  hereCache.lastSuccessMs = null;
  hereCache.lastError = null;
  hereCache.signals = [];
}
