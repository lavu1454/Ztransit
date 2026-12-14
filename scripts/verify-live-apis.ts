import '../server/env.ts';
import fs from 'node:fs';
import path from 'node:path';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { getReclaimApiBase, getReclaimMapsBase, getReclaimMetroBase, getZTransitUserAgent } from '../server/env.ts';

interface ProbeSpec {
  id: string;
  category: string;
  url: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  kind: 'json' | 'protobuf_vp' | 'protobuf_tu' | 'protobuf_alerts' | 'text';
  timeoutMs?: number;
}

interface ProbeOutcome {
  id: string;
  category: string;
  url: string;
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  contentType: string;
  cacheControl: string | null;
  summary: unknown;
  error?: string;
}

async function runSingleProbe(spec: ProbeSpec): Promise<ProbeOutcome> {
  const t0 = Date.now();
  try {
    const res = await fetch(spec.url, {
      method: spec.method || 'GET',
      body: spec.body,
      headers: {
        'User-Agent': getZTransitUserAgent(),
        ...(spec.headers || {}),
      },
      signal: AbortSignal.timeout(spec.timeoutMs ?? 12000),
    });
    const latencyMs = Date.now() - t0;
    const contentType = res.headers.get('content-type') || 'unknown';
    const cacheControl = res.headers.get('cache-control');

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        id: spec.id,
        category: spec.category,
        url: spec.url,
        ok: false,
        httpStatus: res.status,
        latencyMs,
        contentType,
        cacheControl,
        summary: { preview: txt.slice(0, 300) },
        error: `HTTP ${res.status} (${res.statusText})`,
      };
    }

    if (spec.kind.startsWith('protobuf_')) {
      const buf = new Uint8Array(await res.arrayBuffer());
      const msg = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buf);
      const entities = msg.entity || [];
      let summary: Record<string, unknown> = {
        bytes: buf.byteLength,
        headerTimestamp: msg.header?.timestamp ? Number(msg.header.timestamp) : null,
        entityCount: entities.length,
      };
      if (spec.kind === 'protobuf_vp') {
        let nonZeroSpeed = 0;
        let hasBearing = 0;
        let onTrip = 0;
        for (const e of entities) {
          const vp = e.vehicle;
          if (!vp?.position) continue;
          if (vp.position.speed && Number(vp.position.speed) > 0) nonZeroSpeed++;
          if (vp.position.bearing !== undefined && vp.position.bearing !== null) hasBearing++;
          if (vp.trip?.tripId) onTrip++;
        }
        summary = { ...summary, nonZeroSpeed, hasBearing, onTrip };
      } else if (spec.kind === 'protobuf_tu') {
        summary = {
          ...summary,
          tripUpdateCount: entities.filter((e) => Boolean(e.tripUpdate)).length,
        };
      } else if (spec.kind === 'protobuf_alerts') {
        summary = {
          ...summary,
          alertCount: entities.filter((e) => Boolean(e.alert)).length,
        };
      }
      return {
        id: spec.id,
        category: spec.category,
        url: spec.url,
        ok: true,
        httpStatus: res.status,
        latencyMs,
        contentType,
        cacheControl,
        summary,
      };
    }

    const txt = await res.text();
    if (spec.kind === 'text') {
      return {
        id: spec.id,
        category: spec.category,
        url: spec.url,
        ok: true,
        httpStatus: res.status,
        latencyMs,
        contentType,
        cacheControl,
        summary: { bytes: txt.length, preview: txt.slice(0, 240) },
      };
    }

    let parsed: Record<string, unknown> | unknown[];
    try {
      parsed = JSON.parse(txt) as Record<string, unknown> | unknown[];
    } catch (e) {
      return {
        id: spec.id,
        category: spec.category,
        url: spec.url,
        ok: false,
        httpStatus: res.status,
        latencyMs,
        contentType,
        cacheControl,
        summary: { preview: txt.slice(0, 300) },
        error: `Non-JSON response: ${String(e)}`,
      };
    }

    let summary: Record<string, unknown> = {};
    if (Array.isArray(parsed)) {
      summary = {
        arrayLength: parsed.length,
        firstItemKeys: parsed[0] && typeof parsed[0] === 'object' ? Object.keys(parsed[0] as object) : [],
      };
    } else {
      const obj = parsed as Record<string, unknown>;
      if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
        const features = obj.features as Array<{ properties?: Record<string, unknown> }>;
        const busSample = features.filter((f) => Number(f.properties?.buses_last_hour || 0) >= 3);
        const severeSlow = busSample.filter((f) => {
          const now = Number(f.properties?.speed_kmph_now ?? 999);
          const typ = Number(f.properties?.speed_kmph_typical ?? 0);
          return typ > 0 && now <= typ * 0.55 && now <= 12;
        });
        summary = {
          featureCount: features.length,
          countField: obj.count ?? null,
          freshness: obj.freshness ?? null,
          busesGte3Count: busSample.length,
          severeSlowdownCount: severeSlow.length,
          sampleProperties: features[0]?.properties || null,
        };
      } else if (Array.isArray(obj.features)) {
        summary = {
          featureCount: obj.features.length,
          keys: Object.keys(obj).slice(0, 12),
        };
      } else if (Array.isArray(obj.elements)) {
        summary = {
          overpassElements: obj.elements.length,
          sampleElement: obj.elements[0] ?? null,
        };
      } else {
        summary = {
          keys: Object.keys(obj).slice(0, 14),
          alertsLen: Array.isArray(obj.alerts) ? obj.alerts.length : undefined,
          featuresLen: Array.isArray(obj.features) ? obj.features.length : undefined,
          vehiclesCount: obj.v && typeof obj.v === 'object' ? Object.keys(obj.v as object).length : undefined,
          ok: obj.ok,
          freshness: obj.freshness,
          from: obj.from,
          count: obj.count,
          total: obj.total,
        };
      }
    }

    return {
      id: spec.id,
      category: spec.category,
      url: spec.url,
      ok: true,
      httpStatus: res.status,
      latencyMs,
      contentType,
      cacheControl,
      summary,
    };
  } catch (err) {
    return {
      id: spec.id,
      category: spec.category,
      url: spec.url,
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - t0,
      contentType: 'error',
      cacheControl: null,
      summary: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const apiBase = getReclaimApiBase();
  const mapsBase = getReclaimMapsBase();
  const metroBase = getReclaimMetroBase();

  const mainSpecs: ProbeSpec[] = [
    {
      id: 'reclaim_traffic_alerts_active',
      category: 'Traffic Incidents',
      url: `${apiBase}/traffic/v1/chennai/alerts`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_alerts_state_all',
      category: 'Traffic Incidents',
      url: `${apiBase}/traffic/v1/chennai/alerts?state=all`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_alerts_history',
      category: 'Traffic Incidents',
      url: `${apiBase}/traffic/v1/chennai/alerts/history?limit=100`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_speeds',
      category: 'Traffic Speeds',
      url: `${apiBase}/traffic/v1/chennai/speeds?min_buses=2&limit=5000`,
      kind: 'json',
      timeoutMs: 20000,
    },
    {
      id: 'reclaim_traffic_speeds_island_ioc_bbox',
      category: 'Traffic Speeds (Island Grounds - IOC)',
      url: `${apiBase}/traffic/v1/chennai/speeds?bbox=80.270,13.070,80.305,13.150&limit=1000`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_speeds_city',
      category: 'Traffic Speeds',
      url: `${apiBase}/traffic/v1/chennai/speeds/city`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_hotspots',
      category: 'Traffic Hotspots',
      url: `${apiBase}/traffic/v1/chennai/hotspots`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_cameras',
      category: 'Traffic Cameras',
      url: `${apiBase}/traffic/v1/chennai/cameras`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_near_island_grounds',
      category: 'Traffic Near',
      url: `${apiBase}/traffic/v1/near?lat=13.0747&lon=80.2863&radius=1500&city=chennai`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_near_tnagar',
      category: 'Traffic Near',
      url: `${apiBase}/traffic/v1/near?lat=13.0418&lon=80.2341&radius=1500&city=chennai`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_near_guindy',
      category: 'Traffic Near',
      url: `${apiBase}/traffic/v1/near?lat=13.0067&lon=80.2030&radius=1500&city=chennai`,
      kind: 'json',
    },
    {
      id: 'reclaim_traffic_near_omr',
      category: 'Traffic Near',
      url: `${apiBase}/traffic/v1/near?lat=12.9682&lon=80.2449&radius=1500&city=chennai`,
      kind: 'json',
    },
    {
      id: 'reclaim_transit_plan_island_ioc',
      category: 'Transit Plan',
      url: `${apiBase}/transit/v1/plan?system=mtc&from=13.074700,80.286300&to=13.135500,80.292300&max=5`,
      kind: 'json',
    },
    {
      id: 'reclaim_transit_stops',
      category: 'Transit Stops',
      url: `${apiBase}/transit/v1/stops?system=mtc&q=Island&limit=5`,
      kind: 'json',
    },
    {
      id: 'reclaim_transit_buses_44ct',
      category: 'Transit Buses',
      url: `${apiBase}/transit/v1/buses?system=mtc&route=44CT`,
      kind: 'json',
    },
    {
      id: 'reclaim_transit_alerts_speeds',
      category: 'Transit Alerts',
      url: `${apiBase}/transit/v1/alerts?city=chennai&kind=speeds`,
      kind: 'json',
    },
    {
      id: 'mtc_rt_status',
      category: 'MTC GTFS-RT',
      url: `${mapsBase}/mapsv2/rt/status.json`,
      kind: 'json',
    },
    {
      id: 'mtc_rt_vehicle_positions',
      category: 'MTC GTFS-RT',
      url: `${mapsBase}/mapsv2/rt/vehicle_positions.pb`,
      kind: 'protobuf_vp',
      timeoutMs: 15000,
    },
    {
      id: 'mtc_rt_trip_updates',
      category: 'MTC GTFS-RT',
      url: `${mapsBase}/mapsv2/rt/trip_updates.pb`,
      kind: 'protobuf_tu',
      timeoutMs: 15000,
    },
    {
      id: 'mtc_rt_vehicles_info',
      category: 'MTC GTFS-RT',
      url: `${mapsBase}/mapsv2/rt/vehicles_info.json`,
      kind: 'json',
    },
    {
      id: 'cmrl_rt_status',
      category: 'CMRL GTFS-RT',
      url: `${metroBase}/rt/chennai/status.json`,
      kind: 'json',
    },
    {
      id: 'cmrl_rt_service_alerts',
      category: 'CMRL GTFS-RT',
      url: `${metroBase}/rt/chennai/service_alerts.pb`,
      kind: 'protobuf_alerts',
    },
    {
      id: 'nominatim_island_grounds',
      category: 'Geocoding',
      url: 'https://nominatim.openstreetmap.org/search?q=Island+Grounds+Chennai&format=jsonv2&limit=3',
      kind: 'json',
    },
    {
      id: 'open_meteo_chennai',
      category: 'Weather',
      url: 'https://api.open-meteo.com/v1/forecast?latitude=13.0827&longitude=80.2707&current=temperature_2m,precipitation,rain,weather_code',
      kind: 'json',
    },
    {
      id: 'osm_overpass_construction',
      category: 'OSM Roadworks',
      url: 'https://overpass-api.de/api/interpreter',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent('[out:json][timeout:8];way["highway"="construction"](12.95,80.15,13.18,80.33);out body geom 20;')}`,
      kind: 'json',
      timeoutMs: 10000,
    },
    {
      id: 'cmrl_wordpress_posts',
      category: 'CMRL Website',
      url: 'https://chennaimetrorail.org/wp-json/wp/v2/posts?per_page=3',
      kind: 'json',
      timeoutMs: 10000,
    },
    {
      id: 'opencity_chennai',
      category: 'OpenCity',
      url: 'https://data.opencity.in/api/3/action/package_search?q=chennai+traffic',
      kind: 'json',
      timeoutMs: 8000,
    },
    {
      id: 'cumta_opendata',
      category: 'CUMTA',
      url: 'https://opendata.cumta.org/',
      kind: 'text',
      timeoutMs: 6000,
    },
  ];

  const edgeSpecs: ProbeSpec[] = [
    {
      id: 'edge_unknown_city_404',
      category: 'Failure/Edge Test',
      url: `${apiBase}/traffic/v1/unknowncity_ztransit/alerts`,
      kind: 'json',
    },
    {
      id: 'edge_near_empty_radius',
      category: 'Failure/Edge Test',
      url: `${apiBase}/traffic/v1/near?lat=0&lon=0&radius=50&city=chennai`,
      kind: 'json',
    },
    {
      id: 'edge_unreachable_timeout',
      category: 'Failure/Edge Test',
      url: 'http://10.255.255.1:9999/unreachable',
      kind: 'json',
      timeoutMs: 1200,
    },
  ];

  console.log('[Verify] Running PASS 1 across', mainSpecs.length, 'live endpoints...');
  const pass1: ProbeOutcome[] = [];
  for (const s of mainSpecs) {
    pass1.push(await runSingleProbe(s));
  }

  console.log('[Verify] Waiting 2500ms before PASS 2...');
  await new Promise((r) => setTimeout(r, 2500));

  console.log('[Verify] Running PASS 2 across', mainSpecs.length, 'live endpoints +', edgeSpecs.length, 'edge tests...');
  const pass2: ProbeOutcome[] = [];
  for (const s of mainSpecs) {
    pass2.push(await runSingleProbe(s));
  }
  const edgeTests: ProbeOutcome[] = [];
  for (const s of edgeSpecs) {
    edgeTests.push(await runSingleProbe(s));
  }

  const out = {
    generatedAt: new Date().toISOString(),
    pass1Count: pass1.length,
    pass1OkCount: pass1.filter((x) => x.ok).length,
    pass2Count: pass2.length,
    pass2OkCount: pass2.filter((x) => x.ok).length,
    pass1,
    pass2,
    edgeTests,
  };

  const outDir = path.resolve(process.cwd(), 'docs/samples');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'live-audit-results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log(`[Verify] Wrote live audit results to ${outPath}`);
  console.log(`[Verify] PASS 1 ok=${out.pass1OkCount}/${out.pass1Count}, PASS 2 ok=${out.pass2OkCount}/${out.pass2Count}`);
  for (const p of pass2) {
    console.log(`  - ${p.id}: ok=${p.ok} status=${p.httpStatus} (${p.latencyMs}ms) ${p.error ? `ERR=${p.error}` : JSON.stringify(p.summary).slice(0, 140)}`);
  }
}

main().catch((err) => {
  console.error('[Verify] Fatal error:', err);
  process.exit(1);
});
