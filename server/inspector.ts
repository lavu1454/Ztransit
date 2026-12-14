import { randomUUID } from 'node:crypto';
import type { ApiInspectorEntry, DataSourceRecord } from '../shared/types.ts';
import { getDb } from './db.ts';
import {
  getGoogleMapsApiKey,
  getHereApiKey,
  getTomTomApiKey,
  getZTransitUserAgent,
} from './env.ts';

const MAX_INSPECTOR_LOGS = 80;
const inspectorLogs: ApiInspectorEntry[] = [];

export function getInspectorLogs(featureFilter?: string): ApiInspectorEntry[] {
  if (!featureFilter || featureFilter === 'all') {
    return [...inspectorLogs];
  }
  return inspectorLogs.filter((entry) => entry.feature === featureFilter);
}

export function pushInspectorLog(entry: ApiInspectorEntry): void {
  inspectorLogs.unshift(entry);
  if (inspectorLogs.length > MAX_INSPECTOR_LOGS) {
    inspectorLogs.length = MAX_INSPECTOR_LOGS;
  }
}

export interface UpstreamFetchOptions {
  feature: string;
  sourceId?: string;
  method?: 'GET' | 'POST';
  body?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  responseType?: 'json' | 'buffer' | 'text';
  retries?: number;
  sanitizeUrl?: (rawUrl: string) => string;
  decodePreview?: (raw: unknown) => { format: ApiInspectorEntry['rawPayloadFormat']; preview: string };
}

function scrubSensitiveUrl(rawUrl: string, customSanitizer?: (url: string) => string): string {
  const base = customSanitizer ? customSanitizer(rawUrl) : rawUrl;
  return base.replace(/([?&](?:key|apiKey|apikey|token|access_token)=)[^&]+/gi, '$1REDACTED');
}

export interface UpstreamFetchResult<T> {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  data: T | null;
  headers: Record<string, string>;
  cacheControl: string | null;
  error?: string;
  inspectorId: string;
}

function getDefaultUserAgent(): string {
  return getZTransitUserAgent();
}

function extractRateLimitHeaders(headers: Headers): Record<string, string> {
  const keys = [
    'x-ratelimit-limit',
    'x-ratelimit-remaining',
    'x-ratelimit-reset',
    'ratelimit-limit',
    'ratelimit-remaining',
    'ratelimit-reset',
    'retry-after',
    'cf-cache-status',
    'etag',
    'last-modified',
    'age',
  ];
  const out: Record<string, string> = {};
  for (const key of keys) {
    const val = headers.get(key);
    if (val !== null) {
      out[key] = val;
    }
  }
  return out;
}

export async function fetchUpstream<T = unknown>(
  url: string,
  opts: UpstreamFetchOptions
): Promise<UpstreamFetchResult<T>> {
  const retries = opts.retries ?? 1;
  const timeoutMs = opts.timeoutMs ?? 12000;
  const method = opts.method ?? 'GET';
  const safeUrl = scrubSensitiveUrl(url, opts.sanitizeUrl);
  let lastError = 'Unknown error';
  let status: number | null = null;
  let latencyMs = 0;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'User-Agent': getDefaultUserAgent(),
          ...(opts.headers || {}),
        },
        ...(opts.body !== undefined ? { body: opts.body } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      latencyMs = Date.now() - t0;
      status = res.status;

      const rateLimitHeaders = extractRateLimitHeaders(res.headers);
      const cacheControl = res.headers.get('cache-control');
      const contentType = res.headers.get('content-type') || 'unknown';

      if (res.status === 429 || res.status === 503) {
        lastError = `HTTP ${res.status} (${res.statusText})`;
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        const entry: ApiInspectorEntry = {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          feature: opts.feature,
          upstreamUrl: safeUrl,
          method,
          httpStatus: status,
          latencyMs,
          contentType,
          rateLimitHeaders,
          cacheControl,
          rawPayloadFormat: 'error',
          rawPayloadPreview: lastError,
          processedSummary: null,
          error: lastError,
        };
        pushInspectorLog(entry);
        if (opts.sourceId) updateDataSourceHealth(opts.sourceId, false, lastError);
        return {
          ok: false,
          status,
          latencyMs,
          data: null,
          headers: rateLimitHeaders,
          cacheControl,
          error: lastError,
          inspectorId: entry.id,
        };
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        lastError = `HTTP ${res.status}: ${text.slice(0, 200)}`;
        const entry: ApiInspectorEntry = {
          id: randomUUID(),
          timestamp: new Date().toISOString(),
          feature: opts.feature,
          upstreamUrl: safeUrl,
          method,
          httpStatus: status,
          latencyMs,
          contentType,
          rateLimitHeaders,
          cacheControl,
          rawPayloadFormat: 'error',
          rawPayloadPreview: text.slice(0, 1500) || lastError,
          processedSummary: null,
          error: lastError,
        };
        pushInspectorLog(entry);
        if (opts.sourceId) updateDataSourceHealth(opts.sourceId, false, lastError);
        return {
          ok: false,
          status,
          latencyMs,
          data: null,
          headers: rateLimitHeaders,
          cacheControl,
          error: lastError,
          inspectorId: entry.id,
        };
      }

      let rawData: unknown;
      let rawFormat: ApiInspectorEntry['rawPayloadFormat'] = 'json';
      let rawPreview = '';

      if (opts.responseType === 'buffer') {
        const buf = Buffer.from(await res.arrayBuffer());
        rawData = buf;
        if (opts.decodePreview) {
          const decoded = opts.decodePreview(buf);
          rawFormat = decoded.format;
          rawPreview = decoded.preview;
        } else {
          rawFormat = 'protobuf_decoded';
          rawPreview = `[Binary buffer ${buf.length} bytes]`;
        }
      } else if (opts.responseType === 'text') {
        const txt = await res.text();
        rawData = txt;
        rawFormat = 'text';
        rawPreview = txt.slice(0, 3000);
      } else {
        const txt = await res.text();
        rawData = JSON.parse(txt);
        rawFormat = 'json';
        rawPreview = txt.length > 3500 ? txt.slice(0, 3500) + '\n... [truncated]' : txt;
      }

      const entry: ApiInspectorEntry = {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        feature: opts.feature,
        upstreamUrl: safeUrl,
        method,
        httpStatus: status,
        latencyMs,
        contentType,
        rateLimitHeaders,
        cacheControl,
        rawPayloadFormat: rawFormat,
        rawPayloadPreview: rawPreview,
        processedSummary: { status: 'fetched', bytes: rawPreview.length },
      };
      pushInspectorLog(entry);
      if (opts.sourceId) updateDataSourceHealth(opts.sourceId, true, null);

      return {
        ok: true,
        status,
        latencyMs,
        data: rawData as T,
        headers: rateLimitHeaders,
        cacheControl,
        inspectorId: entry.id,
      };
    } catch (err) {
      latencyMs = Date.now() - t0;
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
    }
  }

  const failEntry: ApiInspectorEntry = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    feature: opts.feature,
    upstreamUrl: safeUrl,
    method,
    httpStatus: status,
    latencyMs,
    contentType: 'error',
    rateLimitHeaders: {},
    cacheControl: null,
    rawPayloadFormat: 'error',
    rawPayloadPreview: lastError,
    processedSummary: null,
    error: lastError,
  };
  pushInspectorLog(failEntry);
  if (opts.sourceId) updateDataSourceHealth(opts.sourceId, false, lastError);
  return {
    ok: false,
    status,
    latencyMs,
    data: null,
    headers: {},
    cacheControl: null,
    error: lastError,
    inspectorId: failEntry.id,
  };
}

export function attachProcessedSummary(inspectorId: string, summary: unknown): void {
  const item = inspectorLogs.find((x) => x.id === inspectorId);
  if (item) {
    item.processedSummary = summary;
  }
}

export function seedDataSourceRegistry(): void {
  const db = getDb();
  const sources: DataSourceRecord[] = [
    {
      id: 'reclaim_gtfs_mtc',
      name: 'Reclaim Chennai MTC Static GTFS',
      provider: 'Reclaim Chennai / India_GTFS',
      url: 'https://maps.reclaim.city/gtfs/mtc.zip',
      dataType: 'static_gtfs',
      officialStatus: 'community_derived',
      licence: 'Community GTFS (derived from Chennai One MTC feed; check source repo before commercial use)',
      attribution: 'Schedule data via Reclaim Chennai (reclaimchennai/ChennaiGTFS)',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Chennai MTC buses (1,135 routes, 3,834 stops, 51,743 trips)',
      verifiedEndpoint: 'https://maps.reclaim.city/gtfs/mtc.zip',
      rateLimitPolicy: 'Cached locally by sha256; avoid redundant full downloads',
      freshnessThresholdSec: 86400,
    },
    {
      id: 'reclaim_gtfs_cmrl',
      name: 'Reclaim Chennai Metro (CMRL) Static GTFS',
      provider: 'Reclaim Chennai / India_GTFS',
      url: 'https://maps.reclaim.city/gtfs/chennai-metro.zip',
      dataType: 'static_gtfs',
      officialStatus: 'community_derived',
      licence: 'ODbL',
      attribution: 'CMRL GTFS via Reclaim Chennai (ODbL)',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Chennai Metro Rail Limited (3 lines, 294 station/entrance stops, 749 trips)',
      verifiedEndpoint: 'https://maps.reclaim.city/gtfs/chennai-metro.zip',
      rateLimitPolicy: 'Cached locally by sha256',
      freshnessThresholdSec: 86400,
    },
    {
      id: 'reclaim_mtc_rt',
      name: 'Reclaim MTC GTFS-Realtime (Protobuf + Vehicles Info)',
      provider: 'Reclaim Chennai',
      url: 'https://maps.reclaim.city/mapsv2/rt/status.json',
      dataType: 'gtfs_realtime',
      officialStatus: 'third_party',
      licence: 'Third-party community feed (real GPS fixes; not official MTC API)',
      attribution: 'Live bus telemetry via Reclaim Chennai (mtc.reclaimchennai.city)',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Real GPS fixes (~2,400 buses), GTFS-RT VehiclePositions.pb, TripUpdates.pb, AC/Electric/Low-floor info',
      verifiedEndpoint: 'https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb',
      rateLimitPolicy: 'Cache-Control max-age=10; polled every 15s on demand',
      freshnessThresholdSec: 180,
    },
    {
      id: 'reclaim_cmrl_alerts',
      name: 'Reclaim CMRL Service Alerts (GTFS-RT)',
      provider: 'Reclaim India Metro',
      url: 'https://metro.reclaim.city/rt/chennai/service_alerts.pb',
      dataType: 'gtfs_realtime',
      officialStatus: 'third_party',
      licence: 'Community GTFS-Realtime service alerts',
      attribution: 'Metro alerts via metro.reclaim.city',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'CMRL Metro GTFS-Realtime service alerts protobuf + status.json',
      verifiedEndpoint: 'https://metro.reclaim.city/rt/chennai/service_alerts.pb',
      rateLimitPolicy: 'Cache-Control max-age=10; polled on demand with cache',
      freshnessThresholdSec: 300,
    },
    {
      id: 'reclaim_transit_api',
      name: 'Reclaim Transit Planning & Traffic API v1',
      provider: 'Reclaim City',
      url: 'https://api.reclaim.city/docs/',
      dataType: 'transit_api',
      officialStatus: 'third_party',
      licence: 'Public Transit API (~120 req/min per IP, Cache-Control max-age=15)',
      attribution: 'Journey planning, traffic alerts & bus road speeds via api.reclaim.city',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'MTC Journey Planner (/transit/v1/plan), Chennai Traffic Police alerts (/transit/v1/alerts), MTC road speeds',
      verifiedEndpoint: 'https://api.reclaim.city/transit/v1/plan',
      rateLimitPolicy: '~120 req/min/IP; 15-30s server cache',
      freshnessThresholdSec: 60,
    },
    {
      id: 'reclaim_traffic_chennai',
      name: 'Reclaim Chennai Traffic Alerts API',
      provider: 'Reclaim City / Greater Chennai Traffic Police & MTC',
      url: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
      dataType: 'traffic_api',
      officialStatus: 'third_party',
      licence: 'Each source keeps its owner terms; Tamil Nadu government publications republished via reclaimchennai.city',
      attribution: 'Greater Chennai Traffic Police (@ChennaiTraffic), MTC (@MtcChennai) via reclaimchennai.city',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Chennai road diversions, closures, and standing traffic advisories as GeoJSON (Point / GeometryCollection)',
      verifiedEndpoint: 'https://api.reclaim.city/traffic/v1/chennai/alerts',
      rateLimitPolicy: '120 req/min/IP; Cache-Control max-age=30; background poll every 60s',
      freshnessThresholdSec: 300,
    },
    {
      id: 'cumta_opendata',
      name: 'CUMTA Chennai Open Data Portal',
      provider: 'Chennai Unified Metropolitan Transport Authority',
      url: 'https://opendata.cumta.org/',
      dataType: 'static_gtfs',
      officialStatus: 'official',
      licence: 'Government Open Data Licence - India',
      attribution: 'CUMTA Official Open Data',
      lastSuccessAt: null,
      lastError: 'Host unreachable / connection failed during Phase 0 verification (opendata.cumta.org & test.cumta.org)',
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'UNAVAILABLE',
      coverageNotes: 'Official Chennai static datasets; currently unreachable from runtime; Reclaim suburban/CMRL feeds incorporate CUMTA station data',
      verifiedEndpoint: 'https://opendata.cumta.org/',
      rateLimitPolicy: 'Static download when available',
      freshnessThresholdSec: 86400,
    },
    {
      id: 'opencity_chennai',
      name: 'OpenCity Chennai Urban Data Portal',
      provider: 'OpenCity India (Oorvani Foundation)',
      url: 'https://data.opencity.in/',
      dataType: 'static_gtfs',
      officialStatus: 'open_data',
      licence: 'CC BY 4.0 (OpenCity India)',
      attribution: 'OpenCity India',
      lastSuccessAt: null,
      lastError: 'HTTP 403 Cloudflare challenge blocks automated CKAN API polling from server runtime',
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'UNAVAILABLE',
      coverageNotes: 'Archived Chennai bus stops, metro lines & civic traffic datasets; runtime CKAN API returns HTTP 403 Cloudflare bot protection',
      verifiedEndpoint: 'https://data.opencity.in/api/3/action/package_search',
      rateLimitPolicy: 'Browser/manual download only; automated API polling blocked (HTTP 403)',
      freshnessThresholdSec: 604800,
    },
    {
      id: 'nominatim_osm',
      name: 'OpenStreetMap Nominatim Geocoder',
      provider: 'OpenStreetMap Foundation',
      url: 'https://nominatim.openstreetmap.org/',
      dataType: 'geocoding',
      officialStatus: 'open_data',
      licence: 'ODbL (© OpenStreetMap contributors)',
      attribution: '© OpenStreetMap contributors',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Fallback address/landmark geocoding after local GTFS stops (bounded to Chennai bbox)',
      verifiedEndpoint: 'https://nominatim.openstreetmap.org/search',
      rateLimitPolicy: 'Strict max 1 req/sec, no autocomplete, cached in SQLite',
      freshnessThresholdSec: 604800,
    },
    {
      id: 'open_meteo',
      name: 'Open-Meteo Weather & Rain Forecast',
      provider: 'Open-Meteo',
      url: 'https://api.open-meteo.com/',
      dataType: 'weather',
      officialStatus: 'open_data',
      licence: 'CC BY 4.0 (Non-commercial free API)',
      attribution: 'Weather data by Open-Meteo.com',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Chennai current rain/precipitation & hourly rain probability for transit advisory',
      verifiedEndpoint: 'https://api.open-meteo.com/v1/forecast',
      rateLimitPolicy: 'Cached 10 minutes server-side',
      freshnessThresholdSec: 900,
    },
    {
      id: 'osm_tiles',
      name: 'OpenStreetMap / MapTiler Vector & Raster Tiles',
      provider: 'OpenStreetMap / MapTiler (if key set)',
      url: 'https://tile.openstreetmap.org/',
      dataType: 'map_tiles',
      officialStatus: 'open_data',
      licence: 'ODbL (© OpenStreetMap contributors)',
      attribution: '© OpenStreetMap contributors',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Uses server-proxied MapTiler (MAPTILER_API_KEY) or CARTO Voyager (CARTO_API_KEY) when configured, otherwise CartoDB/OSM compliant tile layer with attribution',
      verifiedEndpoint: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      rateLimitPolicy: 'Browser tile cache; configurable provider',
      freshnessThresholdSec: 86400,
    },
    {
      id: 'reclaim_road_speeds',
      name: 'Reclaim Chennai Bus-Corridor Road Speeds',
      provider: 'Reclaim City (MTC Bus GPS Probes)',
      url: 'https://api.reclaim.city/traffic/v1/chennai/speeds',
      dataType: 'traffic_api',
      officialStatus: 'third_party',
      licence: 'Public Transit/Traffic API (~120 req/min/IP, Cache-Control max-age=30)',
      attribution: 'MTC fleet speed segments via api.reclaim.city',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: '5,000 Chennai bus-corridor road segments with live km/h, typical km/h, free-flow km/h, and congestion index',
      verifiedEndpoint: 'https://api.reclaim.city/traffic/v1/chennai/speeds?min_buses=2&limit=5000',
      rateLimitPolicy: 'Cache-Control max-age=30; polled every 60s',
      freshnessThresholdSec: 300,
    },
    {
      id: 'mtc_bus_deviations',
      name: 'MTC Bus GPS Operational Deviation Detector',
      provider: 'ZTransit Analytics over Reclaim MTC GTFS-RT + Static GTFS',
      url: 'https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb',
      dataType: 'gtfs_realtime',
      officialStatus: 'community_derived',
      licence: 'Derived telemetry signal (INFERRED confidence tier)',
      attribution: 'Derived from MTC GTFS-RT vehicle positions & GTFS shapes via Reclaim Chennai',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Detects INFERRED bus diversions via GPS displacement (>=35m), terminal exclusion (>300m), and >280m off-shape distance without relying on speed=0',
      verifiedEndpoint: 'https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb',
      rateLimitPolicy: 'Evaluated locally every 20s from cached GTFS-RT snapshot',
      freshnessThresholdSec: 180,
    },
    {
      id: 'osm_overpass_construction',
      name: 'OpenStreetMap Overpass Construction Tags',
      provider: 'OpenStreetMap / Overpass API',
      url: 'https://overpass-api.de/api/interpreter',
      dataType: 'traffic_api',
      officialStatus: 'open_data',
      licence: 'ODbL (© OpenStreetMap contributors)',
      attribution: '© OpenStreetMap contributors via Overpass API',
      lastSuccessAt: null,
      lastError: null,
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: 'VERIFIED',
      coverageNotes: 'Community-mapped highway construction ways in Chennai across Overpass mirrors (with automatic fallback when primary mirror times out)',
      verifiedEndpoint: 'https://overpass-api.de/api/interpreter',
      rateLimitPolicy: 'Cached 15 minutes server-side; 20s timeout per mirror with multi-mirror fallback; degrades honestly on total outage',
      freshnessThresholdSec: 3600,
    },
    {
      id: 'tomtom_traffic',
      name: 'TomTom Traffic Incidents & Flow v5 (Optional Keyed)',
      provider: 'TomTom',
      url: 'https://developer.tomtom.com/traffic-api/documentation/product-information/introduction',
      dataType: 'traffic_api',
      officialStatus: 'third_party',
      licence: 'Commercial / Developer Free Tier (2,500 non-tile req/day)',
      attribution: '© TomTom (requires TOMTOM_API_KEY)',
      lastSuccessAt: null,
      lastError: getTomTomApiKey() ? null : 'Not configured — TOMTOM_API_KEY not set',
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: getTomTomApiKey() ? 'VERIFIED' : 'UNAVAILABLE',
      coverageNotes: 'Optional keyed source for lane closures & car-traffic speeds; disabled unless TOMTOM_API_KEY is supplied',
      verifiedEndpoint: 'https://api.tomtom.com/traffic/services/5/incidentDetails',
      rateLimitPolicy: '2,500 req/day free tier; short-lived cache only',
      freshnessThresholdSec: 300,
    },
    {
      id: 'here_traffic',
      name: 'HERE Traffic API v7 (Optional Keyed)',
      provider: 'HERE Technologies',
      url: 'https://developer.here.com/documentation/traffic-api/dev_guide/index.html',
      dataType: 'traffic_api',
      officialStatus: 'third_party',
      licence: 'HERE Freemium Base Plan (requires HERE_API_KEY)',
      attribution: '© HERE Technologies (requires HERE_API_KEY)',
      lastSuccessAt: null,
      lastError: getHereApiKey() ? null : 'Not configured — HERE_API_KEY not set',
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: getHereApiKey() ? 'VERIFIED' : 'UNAVAILABLE',
      coverageNotes: 'Optional keyed source for roadwork closures and jam factor; disabled unless HERE_API_KEY is supplied',
      verifiedEndpoint: 'https://data.traffic.hereapi.com/v7/incidents',
      rateLimitPolicy: 'Base free quota; no permanent hoarding',
      freshnessThresholdSec: 300,
    },
    {
      id: 'google_routes_traffic',
      name: 'Google Maps Routes API Traffic (Optional Keyed)',
      provider: 'Google Maps Platform',
      url: 'https://developers.google.com/maps/documentation/routes',
      dataType: 'traffic_api',
      officialStatus: 'third_party',
      licence: 'Google Maps Platform Terms ($200/mo free credit; caching restricted)',
      attribution: 'Google Maps Platform (requires GOOGLE_MAPS_API_KEY)',
      lastSuccessAt: null,
      lastError: getGoogleMapsApiKey() ? null : 'Not configured — GOOGLE_MAPS_API_KEY not set',
      feedVersion: null,
      serviceStart: null,
      serviceEnd: null,
      checksum: null,
      status: getGoogleMapsApiKey() ? 'VERIFIED' : 'UNAVAILABLE',
      coverageNotes: 'Optional keyed live-traffic travel time check; Google TOS forbids caching route geometries/times',
      verifiedEndpoint: 'https://routes.googleapis.com/directions/v2:computeRoutes',
      rateLimitPolicy: 'Monthly credit capped; no persistent storage',
      freshnessThresholdSec: 300,
    },
  ];

  const stmt = db.prepare(`
    INSERT INTO data_sources (
      id, name, provider, url, data_type, official_status, licence, attribution,
      last_success_at, last_error, feed_version, service_start, service_end, checksum,
      status, coverage_notes, verified_endpoint, rate_limit_policy, freshness_threshold_sec
    ) VALUES (
      @id, @name, @provider, @url, @dataType, @officialStatus, @licence, @attribution,
      @lastSuccessAt, @lastError, @feedVersion, @serviceStart, @serviceEnd, @checksum,
      @status, @coverageNotes, @verifiedEndpoint, @rateLimitPolicy, @freshnessThresholdSec
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      provider = excluded.provider,
      url = excluded.url,
      licence = excluded.licence,
      attribution = excluded.attribution,
      coverage_notes = excluded.coverage_notes,
      verified_endpoint = excluded.verified_endpoint,
      rate_limit_policy = excluded.rate_limit_policy,
      freshness_threshold_sec = excluded.freshness_threshold_sec
  `);

  const tx = db.transaction(() => {
    for (const s of sources) {
      stmt.run(s);
    }
  });
  tx();
}

export function updateDataSourceHealth(
  sourceId: string,
  ok: boolean,
  error: string | null,
  meta?: { feedVersion?: string; serviceStart?: string; serviceEnd?: string; checksum?: string }
): void {
  const db = getDb();
  const now = new Date().toISOString();
  if (ok) {
    db.prepare(`
      UPDATE data_sources
      SET last_success_at = ?,
          last_error = NULL,
          status = 'HEALTHY',
          feed_version = COALESCE(?, feed_version),
          service_start = COALESCE(?, service_start),
          service_end = COALESCE(?, service_end),
          checksum = COALESCE(?, checksum)
      WHERE id = ?
    `).run(
      now,
      meta?.feedVersion ?? null,
      meta?.serviceStart ?? null,
      meta?.serviceEnd ?? null,
      meta?.checksum ?? null,
      sourceId
    );
  } else {
    db.prepare(`
      UPDATE data_sources
      SET last_error = ?,
          status = 'UNAVAILABLE'
      WHERE id = ?
    `).run(error || 'Request failed', sourceId);
  }
}

export function listDataSources(): DataSourceRecord[] {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM data_sources ORDER BY id ASC`).all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    provider: String(r.provider),
    url: String(r.url),
    dataType: r.data_type as DataSourceRecord['dataType'],
    officialStatus: r.official_status as DataSourceRecord['officialStatus'],
    licence: String(r.licence),
    attribution: String(r.attribution),
    lastSuccessAt: r.last_success_at ? String(r.last_success_at) : null,
    lastError: r.last_error ? String(r.last_error) : null,
    feedVersion: r.feed_version ? String(r.feed_version) : null,
    serviceStart: r.service_start ? String(r.service_start) : null,
    serviceEnd: r.service_end ? String(r.service_end) : null,
    checksum: r.checksum ? String(r.checksum) : null,
    status: r.status as DataSourceRecord['status'],
    coverageNotes: String(r.coverage_notes),
    verifiedEndpoint: String(r.verified_endpoint),
    rateLimitPolicy: String(r.rate_limit_policy),
    freshnessThresholdSec: Number(r.freshness_threshold_sec),
  }));
}
