import './server/env.ts';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type { LocationCandidate, LiveVehicle } from './shared/types.ts';
import { getDb } from './server/db.ts';
import {
  CHENNAI_GTFS_FEEDS,
  ensureAllChennaiFeedsIngested,
  getActiveFeedVersions,
  ingestGtfsFeedIfNeeded,
} from './server/gtfs.ts';
import { getInspectorLogs, listDataSources, seedDataSourceRegistry } from './server/inspector.ts';
import { getRealtimeSnapshot, getRouteReliabilityFromObservations } from './server/realtime.ts';
import {
  geocodeOrResolveLocation,
  getAllAlerts,
  getChennaiWeatherAdvisory,
  getJourneyOptionById,
  getRouteDetail,
  getStopDepartures,
  getStopDetail,
  getTrafficSpeedSummary,
  planJourney,
  searchRoutes,
  searchStops,
} from './server/transitService.ts';

const PORT = Number(process.env.PORT || 3000);

async function bootstrap() {
  getDb();
  seedDataSourceRegistry();

  let gtfsReady = false;
  const gtfsReadyPromise = ensureAllChennaiFeedsIngested()
    .then((feeds) => {
      gtfsReady = feeds.length > 0;
    })
    .catch((err) => {
      console.error('[ZTransit] Initial GTFS ingestion warning:', err);
    });

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // 1. Health & Data Source Registry
  app.get('/api/health', (_req, res) => {
    const db = getDb();
    const feeds = getActiveFeedVersions();
    const stopCount = (db.prepare(`SELECT COUNT(*) as c FROM stops`).get() as { c: number }).c;
    const routeCount = (db.prepare(`SELECT COUNT(*) as c FROM routes`).get() as { c: number }).c;
    const isGtfsReady = gtfsReady || (feeds.length > 0 && stopCount > 0 && routeCount > 0);
    res.json({
      ok: true,
      gtfsReady: isGtfsReady,
      service: 'ZTransit Chennai Backend',
      timestamp: new Date().toISOString(),
      timezone: process.env.ZTRANSIT_TIMEZONE || 'Asia/Kolkata',
      feedsCount: feeds.length,
      stopsCount: stopCount,
      routesCount: routeCount,
    });
  });

  app.get('/api/data-sources/status', async (_req, res) => {
    await gtfsReadyPromise;
    res.json({
      sources: listDataSources(),
      feeds: getActiveFeedVersions(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/feeds/status', async (_req, res) => {
    await gtfsReadyPromise;
    res.json({
      feeds: getActiveFeedVersions(),
    });
  });

  app.post('/api/feeds/refresh', async (_req, res) => {
    await gtfsReadyPromise;
    const updated = [];
    const errors: string[] = [];
    for (const spec of CHENNAI_GTFS_FEEDS) {
      try {
        updated.push(await ingestGtfsFeedIfNeeded(spec, true));
      } catch (err) {
        errors.push(`${spec.feedId}: ${err instanceof Error ? err.message : 'Feed refresh failed'}`);
      }
    }
    if (updated.length > 0) {
      gtfsReady = true;
    }
    if (updated.length === 0 && errors.length > 0) {
      res.status(503).json({
        ok: false,
        error: errors.join('; '),
      });
      return;
    }
    res.json({
      ok: true,
      feeds: updated,
      ...(errors.length > 0 ? { warnings: errors } : {}),
    });
  });

  // Safe map tile configuration + optional server-side MapTiler/CARTO proxy (never exposes keys to client)
  app.get('/api/config/map', (_req, res) => {
    const hasMapTiler = Boolean(process.env.MAPTILER_API_KEY);
    const hasCartoKey = Boolean(process.env.CARTO_API_KEY);
    const useProxy = hasMapTiler || hasCartoKey;
    res.json({
      tileUrl: useProxy
        ? '/api/tiles/{z}/{x}/{y}.png'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: hasMapTiler
        ? '© MapTiler © OpenStreetMap contributors'
        : hasCartoKey
          ? '© OpenStreetMap contributors © CARTO'
          : '© OpenStreetMap contributors',
      provider: hasMapTiler
        ? 'MapTiler (server-proxied)'
        : hasCartoKey
          ? 'CARTO Voyager (authenticated, server-proxied)'
          : 'OpenStreetMap (Standard Raster)',
      center: [13.0827, 80.2707],
      zoom: 12,
    });
  });

  app.get('/api/tiles/:z/:x/:y.png', async (req, res) => {
    const mapTilerKey = process.env.MAPTILER_API_KEY;
    const cartoKey = process.env.CARTO_API_KEY;
    if (!mapTilerKey && !cartoKey) {
      res.status(404).json({ error: 'Map tile API key not configured' });
      return;
    }
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 20 || x < 0 || y < 0) {
      res.status(400).json({ error: 'Invalid tile coordinates' });
      return;
    }
    const upstreamUrl = mapTilerKey
      ? `https://api.maptiler.com/maps/streets-v2/256/${z}/${x}/${y}.png?key=${encodeURIComponent(mapTilerKey)}`
      : `https://basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png?key=${encodeURIComponent(cartoKey!)}`;
    try {
      const upstream = await fetch(upstreamUrl, { signal: AbortSignal.timeout(8000) });
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // 2. Search & Geocoding
  app.get('/api/search/stops', async (req, res) => {
    await gtfsReadyPromise;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const feedId = typeof req.query.feed === 'string' && req.query.feed ? req.query.feed : undefined;
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lon = req.query.lon !== undefined ? Number(req.query.lon) : undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 20;

    const stops = searchStops(q, {
      lat: Number.isFinite(lat) ? lat : undefined,
      lon: Number.isFinite(lon) ? lon : undefined,
      feedId,
      limit: Number.isFinite(limit) ? limit : 20,
    });
    res.json({ query: q, count: stops.length, stops });
  });

  app.get('/api/search/routes', async (req, res) => {
    await gtfsReadyPromise;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const feedId = typeof req.query.feed === 'string' && req.query.feed ? req.query.feed : undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 25;
    const routes = searchRoutes(q, {
      feedId,
      limit: Number.isFinite(limit) ? limit : 25,
    });
    res.json({ query: q, count: routes.length, routes });
  });

  app.get('/api/geocode', async (req, res) => {
    await gtfsReadyPromise;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.status(400).json({ error: 'Query parameter q is required' });
      return;
    }
    try {
      const result = await geocodeOrResolveLocation(q);
      res.json(result);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Geocoding failed',
      });
    }
  });

  // 3. Stops & Date-Aware Departures
  app.get('/api/stops/:stopId', async (req, res) => {
    await gtfsReadyPromise;
    const stop = getStopDetail(req.params.stopId);
    if (!stop) {
      res.status(404).json({ error: 'Stop not found in imported GTFS database' });
      return;
    }
    res.json({ stop });
  });

  app.get('/api/stops/:stopId/departures', async (req, res) => {
    await gtfsReadyPromise;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;
    const fromTime = typeof req.query.time === 'string' ? req.query.time : undefined;
    const windowMin = req.query.window_min !== undefined ? Number(req.query.window_min) : 90;

    try {
      const result = await getStopDepartures(req.params.stopId, {
        date,
        fromTime,
        windowMin: Number.isFinite(windowMin) ? windowMin : 90,
      });
      if (!result) {
        res.status(404).json({ error: 'Stop not found in imported GTFS database' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load departures' });
    }
  });

  // 4. Routes, Shapes & Reliability
  app.get('/api/routes/:routeId', async (req, res) => {
    await gtfsReadyPromise;
    const detail = getRouteDetail(req.params.routeId);
    if (!detail) {
      res.status(404).json({ error: 'Route not found in imported GTFS database' });
      return;
    }
    res.json(detail);
  });

  app.get('/api/routes/:routeId/shape', async (req, res) => {
    await gtfsReadyPromise;
    const detail = getRouteDetail(req.params.routeId);
    if (!detail) {
      res.status(404).json({ error: 'Route not found' });
      return;
    }
    res.json({
      routeId: detail.route.id,
      directions: detail.directions.map((d) => ({
        directionId: d.directionId,
        headsign: d.headsign,
        shapeId: d.shapeId,
        pointsCount: d.shape.length,
        shape: d.shape,
      })),
    });
  });

  app.get('/api/routes/:routeId/reliability', async (req, res) => {
    await gtfsReadyPromise;
    const detail = getRouteDetail(req.params.routeId);
    if (!detail) {
      res.status(404).json({ error: 'Route not found' });
      return;
    }
    res.json(getRouteReliabilityFromObservations(detail.route.sourceRouteId));
  });

  // 5. Journey Planning & Journey-Scoped Realtime / Alerts
  app.post('/api/journeys/plan', async (req, res) => {
    await gtfsReadyPromise;
    const body = req.body as {
      from?: LocationCandidate;
      to?: LocationCandidate;
      date?: string;
      time?: string;
    };
    if (
      !body?.from ||
      !body?.to ||
      !Number.isFinite(Number(body.from.lat)) ||
      !Number.isFinite(Number(body.from.lon)) ||
      !Number.isFinite(Number(body.to.lat)) ||
      !Number.isFinite(Number(body.to.lon))
    ) {
      res.status(400).json({ error: 'Valid origin and destination with lat/lon coordinates are required' });
      return;
    }

    try {
      const plan = await planJourney({
        from: { ...body.from, lat: Number(body.from.lat), lon: Number(body.from.lon) },
        to: { ...body.to, lat: Number(body.to.lat), lon: Number(body.to.lon) },
        date: body.date,
        time: body.time,
      });
      res.json(plan);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Journey planning failed',
      });
    }
  });

  app.get('/api/journeys/:journeyId', (req, res) => {
    const found = getJourneyOptionById(req.params.journeyId);
    if (!found.option) {
      res.status(404).json({ error: 'Journey not found' });
      return;
    }
    res.json(found);
  });

  app.get('/api/journeys/:journeyId/realtime', async (req, res) => {
    const found = getJourneyOptionById(req.params.journeyId);
    if (!found.option) {
      res.status(404).json({ error: 'Journey not found' });
      return;
    }

    const routeNames = new Set(
      found.option.legs
        .filter((l) => l.mode === 'BUS' && l.routeShortName)
        .map((l) => l.routeShortName!)
    );

    const snapshot = await getRealtimeSnapshot(false);
    const matchedVehicles = snapshot.vehicles.filter(
      (v) => v.sourceRouteId && routeNames.has(v.sourceRouteId) && v.status !== 'UNMATCHED'
    );

    res.json({
      journeyId: req.params.journeyId,
      feedStatus: snapshot.feedStatus,
      feedAgeSec: snapshot.feedAgeSec,
      statusMessage: snapshot.statusMessage,
      routesTracked: Array.from(routeNames),
      vehicles: matchedVehicles,
    });
  });

  app.get('/api/journeys/:journeyId/alerts', async (req, res) => {
    const found = getJourneyOptionById(req.params.journeyId);
    if (!found.option) {
      res.status(404).json({ error: 'Journey not found' });
      return;
    }

    const routeNames = new Set(
      found.option.legs
        .flatMap((l) => [l.routeShortName, ...(l.otherRoutesSameStretch || [])])
        .filter((r): r is string => Boolean(r))
    );

    const { alerts, statusMessage } = await getAllAlerts();
    const relevant = alerts.filter((a) =>
      a.routeIds.some((rid) => routeNames.has(rid))
    );

    res.json({
      journeyId: req.params.journeyId,
      relevantAlerts: relevant,
      cityWideAlertsCount: alerts.length,
      statusMessage,
    });
  });

  // 6. Live Vehicles (Strict Filtering + Bus-Type Capabilities)
  app.get('/api/realtime/vehicles', async (req, res) => {
    await gtfsReadyPromise;
    const routeFilter = typeof req.query.route_id === 'string' ? req.query.route_id.trim() : '';
    const tripFilter = typeof req.query.trip_id === 'string' ? req.query.trip_id.trim() : '';
    const acOnly = req.query.ac === 'true';
    const electricOnly = req.query.electric === 'true';
    const lowFloorOnly = req.query.low_floor === 'true';
    const includeUnmatched = req.query.include_unmatched === 'true';
    const force = req.query.force === 'true';
    const limit = Math.min(Number(req.query.limit || 200), 1000);

    const snapshot = await getRealtimeSnapshot(force);
    let list: LiveVehicle[] = snapshot.vehicles;

    if (!includeUnmatched) {
      list = list.filter((v) => v.status !== 'UNMATCHED');
    }
    if (routeFilter) {
      const normalized = routeFilter.replace(/^mtc:/i, '').toUpperCase();
      const upperFilter = routeFilter.toUpperCase();
      list = list.filter(
        (v) =>
          v.sourceRouteId?.toUpperCase() === normalized ||
          v.canonicalRouteId?.toUpperCase() === upperFilter
      );
    }
    if (tripFilter) {
      const normalized = tripFilter.replace(/^mtc:/, '');
      list = list.filter(
        (v) => v.sourceTripId === normalized || v.canonicalTripId === tripFilter
      );
    }
    if (acOnly) list = list.filter((v) => v.capabilities.ac === true);
    if (electricOnly) list = list.filter((v) => v.capabilities.electric === true);
    if (lowFloorOnly) list = list.filter((v) => v.capabilities.lowFloor === true);

    res.json({
      feedStatus: snapshot.feedStatus,
      feedAgeSec: snapshot.feedAgeSec,
      fetchedAtIso: snapshot.fetchedAtIso,
      statusMessage: snapshot.statusMessage,
      totalActiveInFeed: snapshot.vehicles.length,
      matchedCount: snapshot.vehicles.filter((v) => v.status === 'LIVE').length,
      unmatchedCount: snapshot.vehicles.filter((v) => v.status === 'UNMATCHED').length,
      filteredCount: list.length,
      vehicles: list.slice(0, limit),
    });
  });

  // 7. Alerts, Traffic Speeds & Open-Meteo Weather
  app.get('/api/alerts', async (_req, res) => {
    const [alertsRes, speeds] = await Promise.all([getAllAlerts(), getTrafficSpeedSummary()]);
    res.json({
      alerts: alertsRes.alerts,
      statusMessage: alertsRes.statusMessage,
      speeds,
    });
  });

  app.get('/api/weather', async (_req, res) => {
    const weather = await getChennaiWeatherAdvisory();
    res.json(weather);
  });

  // 8. Unified Map Features
  app.get('/api/map/features', async (req, res) => {
    await gtfsReadyPromise;
    const routeId = typeof req.query.route_id === 'string' ? req.query.route_id : '';
    const stopId = typeof req.query.stop_id === 'string' ? req.query.stop_id : '';
    const journeyId = typeof req.query.journey_id === 'string' ? req.query.journey_id : '';

    const features: Record<string, unknown> = {};
    if (stopId) features.stop = getStopDetail(stopId);
    if (routeId) features.route = getRouteDetail(routeId);
    if (journeyId) features.journey = getJourneyOptionById(journeyId);

    res.json(features);
  });

  // 9. Mandatory API Inspector Endpoint (§15)
  app.get('/api/inspector/logs', (req, res) => {
    const feature = typeof req.query.feature === 'string' ? req.query.feature : 'all';
    res.json({
      feature,
      logs: getInspectorLogs(feature),
    });
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Vite / Static frontend serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ZTransit] Server listening on http://0.0.0.0:${PORT}`);
  });
  httpServer.on('error', (err) => {
    console.error('[ZTransit] HTTP server error:', err);
  });
}

process.on('unhandledRejection', (err) => {
  console.error('[ZTransit] Unhandled promise rejection:', err);
});

bootstrap().catch((err) => {
  console.error('[ZTransit] Fatal bootstrap error:', err);
  process.exit(1);
});
