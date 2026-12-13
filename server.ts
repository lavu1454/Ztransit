import './server/env.ts';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type { LocationCandidate, LiveVehicle } from './shared/types.ts';
import { getDb } from './server/db.ts';
import { isReplayEnabled } from './server/env.ts';
import {
  CHENNAI_GTFS_FEEDS,
  ensureAllChennaiFeedsIngested,
  getActiveFeedVersions,
  ingestGtfsFeedIfNeeded,
} from './server/gtfs.ts';
import {
  clearReplayIncidents,
  DEFAULT_TRAFFIC_CITY,
  getIncidentFeedStatus,
  ingestTrafficAlertsPoll,
  listIncidentEvents,
  listStoredIncidents,
  REPLAY_TRAFFIC_PROVIDER,
  startIncidentPoller,
  stopIncidentPoller,
  TRAFFIC_ATTRIBUTION,
} from './server/incidents.ts';
import { getInspectorLogs, listDataSources, seedDataSourceRegistry } from './server/inspector.ts';
import {
  getBusDeviationsStatus,
  listActiveBusDeviations,
  pollBusDeviationsOnce,
  startBusDeviationMonitor,
  stopBusDeviationMonitor,
} from './server/busDeviations.ts';
import { buildCoverageMatrix } from './server/coverage.ts';
import {
  createMonitoredJourney,
  DEFAULT_MONITOR_ATTRIBUTION,
  deleteMonitoredJourneyByToken,
  dismissAssessmentByToken,
  getMonitoredJourneyByToken,
  getMonitoredJourneySnapshotByToken,
  parseIstDateTimeToUnix,
  registerMonitoringIncidentHooks,
  registerSnapshotMultiSourceVerifier,
  subscribeJourneyStream,
  updateMonitoredJourneyControl,
} from './server/monitoring.ts';
import {
  buildNormalizedSignals,
  verifyItineraryConditions,
} from './server/multiSource.ts';
import { getRealtimeSnapshot, getRouteReliabilityFromObservations } from './server/realtime.ts';
import {
  acceptMonitoredAlternative,
  generateAndVerifyAlternatives,
} from './server/rerouting.ts';
import {
  getRouteMappingReport,
  syncRouteMappingFromStoredIncidents,
} from './server/routeMapping.ts';
import {
  fetchTrafficNear,
  getOverpassStatus,
  getRoadSpeedsStatus,
  listOverpassConstructionWays,
  listRoadSpeedAnomalies,
  pollOverpassConstructionOnce,
  pollTrafficSpeedsOnce,
  startOverpassPoller,
  startTrafficSpeedsPoller,
  stopOverpassPoller,
  stopTrafficSpeedsPoller,
} from './server/trafficSpeeds.ts';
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
  registerMonitoringIncidentHooks();
  registerSnapshotMultiSourceVerifier((journey, nowSec) =>
    verifyItineraryConditions({
      option: journey.itinerary,
      serviceDate: journey.serviceDate,
      plannedDepartureTs: journey.plannedDepartureTs,
      isReplay: journey.isReplay,
      nowSec,
      rtStatus: getBusDeviationsStatus().status,
    })
  );
  startIncidentPoller();
  startTrafficSpeedsPoller();
  startOverpassPoller();

  let gtfsReady = false;
  const gtfsReadyPromise = ensureAllChennaiFeedsIngested()
    .then((feeds) => {
      gtfsReady = feeds.length > 0;
      if (gtfsReady) {
        syncRouteMappingFromStoredIncidents();
        startBusDeviationMonitor();
      }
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
      replayEnabled: isReplayEnabled(),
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
      const [plan, rtSnap] = await Promise.all([
        planJourney({
          from: { ...body.from, lat: Number(body.from.lat), lon: Number(body.from.lon) },
          to: { ...body.to, lat: Number(body.to.lat), lon: Number(body.to.lon) },
          date: body.date,
          time: body.time,
        }),
        getRealtimeSnapshot(false).catch(() => ({ feedStatus: 'UNAVAILABLE' as const })),
      ]);

      const nowSec = Math.floor(Date.now() / 1000);
      const verifiedOptions = plan.options.map((opt) => {
        const depTs = parseIstDateTimeToUnix(plan.serviceDate, opt.leaveTime || plan.requestedTime);
        return {
          ...opt,
          routeVerification: verifyItineraryConditions({
            option: opt,
            serviceDate: plan.serviceDate,
            plannedDepartureTs: depTs,
            isReplay: false,
            nowSec,
            rtStatus: rtSnap.feedStatus,
          }),
        };
      });

      res.json({
        ...plan,
        options: verifiedOptions,
      });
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

  // 9. Phase 1 Traffic Incident Store, Feed Status & Gated Replay
  app.get('/api/incidents/feed-status', (req, res) => {
    const city =
      typeof req.query.city === 'string' && req.query.city.trim()
        ? req.query.city.trim().toLowerCase()
        : DEFAULT_TRAFFIC_CITY;
    res.json(getIncidentFeedStatus(city));
  });

  app.get('/api/incidents', (req, res) => {
    const city =
      typeof req.query.city === 'string' && req.query.city.trim()
        ? req.query.city.trim().toLowerCase()
        : DEFAULT_TRAFFIC_CITY;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const bbox = typeof req.query.bbox === 'string' ? req.query.bbox : undefined;
    const includeCleared = req.query.include_cleared === 'true';
    const includeReplay = req.query.include_replay === 'true' && isReplayEnabled();
    const includeEvents = req.query.include_events === 'true';
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 100;

    const incidents = listStoredIncidents({
      city,
      state,
      type,
      bbox,
      includeCleared,
      includeReplay,
      limit: Number.isFinite(limit) ? limit : 100,
    });

    const payload = includeEvents
      ? incidents.map((inc) => ({
          ...inc,
          events: listIncidentEvents(inc.id),
        }))
      : incidents;

    res.json({
      city,
      count: incidents.length,
      feedStatus: getIncidentFeedStatus(city),
      attribution: TRAFFIC_ATTRIBUTION,
      incidents: payload,
    });
  });

  app.post('/api/dev/replay', (req, res) => {
    if (!isReplayEnabled()) {
      res.status(403).json({
        error: 'Replay mode is disabled in production unless ENABLE_REPLAY=true is explicitly configured',
      });
      return;
    }

    const body = (req.body || {}) as {
      city?: string;
      clearMissedPolls?: number;
      type?: string;
      freshness?: { ok?: boolean; source_updated?: number | null; fetched?: number | null };
      features?: unknown[];
      payload?: unknown;
    };

    const city =
      typeof body.city === 'string' && body.city.trim()
        ? body.city.trim().toLowerCase()
        : DEFAULT_TRAFFIC_CITY;
    const clearMissedPolls =
      typeof body.clearMissedPolls === 'number' && Number.isFinite(body.clearMissedPolls)
        ? body.clearMissedPolls
        : undefined;

    let rawPayload: unknown = body.payload ?? body;
    if (
      rawPayload &&
      typeof rawPayload === 'object' &&
      !Array.isArray(rawPayload) &&
      (rawPayload as { type?: unknown }).type !== 'FeatureCollection' &&
      Array.isArray((rawPayload as { features?: unknown[] }).features)
    ) {
      const nowSec = Math.floor(Date.now() / 1000);
      rawPayload = {
        type: 'FeatureCollection',
        city,
        freshness: body.freshness && typeof body.freshness.ok === 'boolean'
          ? body.freshness
          : { ok: true, source_updated: nowSec, fetched: nowSec },
        features: (rawPayload as { features: unknown[] }).features,
      };
    }

    const summary = ingestTrafficAlertsPoll({
      provider: REPLAY_TRAFFIC_PROVIDER,
      city,
      endpoint: '/api/dev/replay',
      httpStatus: 200,
      fetchOk: true,
      rawPayload,
      isReplay: true,
      clearMissedPolls,
    });

    if (!summary.pollOk) {
      res.status(400).json({
        ok: false,
        error: summary.error || 'Invalid replay FeatureCollection payload',
      });
      return;
    }

    const replayIncidents = listStoredIncidents({
      city,
      includeCleared: true,
      includeReplay: true,
      limit: 200,
    }).filter((inc) => inc.isReplay);

    res.json({
      ok: true,
      isReplay: true,
      replayLabel: 'REPLAY — not live',
      city,
      summary,
      incidents: replayIncidents,
    });
  });

  app.delete('/api/dev/replay', (req, res) => {
    if (!isReplayEnabled()) {
      res.status(403).json({
        error: 'Replay mode is disabled in production unless ENABLE_REPLAY=true is explicitly configured',
      });
      return;
    }
    const city =
      typeof req.query.city === 'string' && req.query.city.trim()
        ? req.query.city.trim().toLowerCase()
        : undefined;
    const deleted = clearReplayIncidents(city);
    res.json({ ok: true, deleted });
  });

  // 10. Phase 2 Route Mapping Diagnostics
  app.get('/api/admin/route-mapping', async (_req, res) => {
    await gtfsReadyPromise;
    res.json(getRouteMappingReport());
  });

  app.post('/api/admin/route-mapping/sync', async (_req, res) => {
    await gtfsReadyPromise;
    res.json(syncRouteMappingFromStoredIncidents());
  });

  // 11. Phase 3 Journey Monitoring, Privacy & Impact Matcher
  app.post('/api/monitor', async (req, res) => {
    await gtfsReadyPromise;
    const body = (req.body || {}) as {
      consentAccepted?: boolean;
      origin?: LocationCandidate;
      destination?: LocationCandidate;
      option?: import('./shared/types.ts').JourneyOption;
      journeyId?: string;
      serviceDate?: string;
      isReplay?: boolean;
    };

    if (body.consentAccepted !== true) {
      res.status(400).json({
        error: 'Explicit passenger consent (consentAccepted: true) is required before monitoring a journey',
      });
      return;
    }

    const isReplay = Boolean(body.isReplay);
    if (isReplay && !isReplayEnabled()) {
      res.status(403).json({
        error: 'Replay monitoring is disabled in production unless ENABLE_REPLAY=true is configured',
      });
      return;
    }

    let origin = body.origin;
    let destination = body.destination;
    let option = body.option;
    let serviceDate = body.serviceDate;

    if (!option && typeof body.journeyId === 'string' && body.journeyId.trim()) {
      const stored = getJourneyOptionById(body.journeyId.trim());
      if (stored.option) {
        option = stored.option;
        origin = origin || stored.origin;
        destination = destination || stored.destination;
        serviceDate = serviceDate || stored.serviceDate;
      }
    }

    if (
      !option ||
      !Array.isArray(option.legs) ||
      !origin ||
      !destination ||
      !Number.isFinite(Number(origin.lat)) ||
      !Number.isFinite(Number(origin.lon)) ||
      !Number.isFinite(Number(destination.lat)) ||
      !Number.isFinite(Number(destination.lon))
    ) {
      res.status(400).json({
        error: 'Valid origin, destination, and itinerary option (or journeyId) are required',
      });
      return;
    }

    const resolvedDate =
      typeof serviceDate === 'string' && serviceDate.trim()
        ? serviceDate.trim()
        : new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date());

    try {
      const { token, snapshot } = createMonitoredJourney({
        origin,
        destination,
        option,
        serviceDate: resolvedDate,
        consentAccepted: true,
        isReplay,
      });
      res.status(201).json({
        token,
        attribution: DEFAULT_MONITOR_ATTRIBUTION,
        ...snapshot,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start journey monitoring',
      });
    }
  });

  app.get('/api/monitor/:token', async (req, res) => {
    await gtfsReadyPromise;
    const snap = getMonitoredJourneySnapshotByToken(req.params.token);
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({
      attribution: DEFAULT_MONITOR_ATTRIBUTION,
      ...snap,
    });
  });

  app.delete('/api/monitor/:token', (req, res) => {
    const deleted = deleteMonitoredJourneyByToken(req.params.token);
    if (!deleted) {
      res.status(404).json({ error: 'Monitored journey not found or already deleted' });
      return;
    }
    res.json({ ok: true, deleted: true });
  });

  app.post('/api/monitor/:token/boarded', (req, res) => {
    const body = (req.body || {}) as { legIndex?: number; lat?: number; lon?: number };
    const snap = updateMonitoredJourneyControl(req.params.token, 'boarded', {
      legIndex: typeof body.legIndex === 'number' ? body.legIndex : undefined,
      lat: typeof body.lat === 'number' ? body.lat : undefined,
      lon: typeof body.lon === 'number' ? body.lon : undefined,
    });
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.post('/api/monitor/:token/pause', (req, res) => {
    const snap = updateMonitoredJourneyControl(req.params.token, 'pause');
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.post('/api/monitor/:token/resume', (req, res) => {
    const snap = updateMonitoredJourneyControl(req.params.token, 'resume');
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.post('/api/monitor/:token/cancel', (req, res) => {
    const snap = updateMonitoredJourneyControl(req.params.token, 'cancel');
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.post('/api/monitor/:token/dismiss', (req, res) => {
    const body = (req.body || {}) as { assessmentId?: string };
    const snap = dismissAssessmentByToken(
      req.params.token,
      typeof body.assessmentId === 'string' ? body.assessmentId : undefined
    );
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.get('/api/monitor/:token/impacts', async (req, res) => {
    await gtfsReadyPromise;
    const snap = getMonitoredJourneySnapshotByToken(req.params.token);
    if (!snap) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    const passengerImpacts = snap.impacts.filter((im) => im.confidence !== 'LOW');
    res.json({
      journey: snap.journey,
      feedStatus: snap.feedStatus,
      activeAlertCount: snap.activeAlertCount,
      highestConfidence: snap.highestConfidence,
      consolidatedBanner: snap.consolidatedBanner,
      impacts: passengerImpacts,
      lowConfidenceDiagnosticsCount: snap.impacts.length - passengerImpacts.length,
      attribution: DEFAULT_MONITOR_ATTRIBUTION,
    });
  });

  app.post('/api/monitor/:token/alternatives', async (req, res) => {
    await gtfsReadyPromise;
    const body = (req.body || {}) as { lat?: number; lon?: number };
    const result = await generateAndVerifyAlternatives(req.params.token, {
      userLat: typeof body.lat === 'number' ? body.lat : undefined,
      userLon: typeof body.lon === 'number' ? body.lon : undefined,
    });
    if (!result) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.json({
      ...result,
      attribution: DEFAULT_MONITOR_ATTRIBUTION,
    });
  });

  app.post('/api/monitor/:token/accept', async (req, res) => {
    await gtfsReadyPromise;
    const body = (req.body || {}) as {
      option?: import('./shared/types.ts').JourneyOption;
    };
    if (!body.option || !Array.isArray(body.option.legs)) {
      res.status(400).json({ error: 'Valid alternative option object is required to accept' });
      return;
    }
    const result = acceptMonitoredAlternative(req.params.token, body.option);
    if (!result) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }
    res.status(201).json({
      ok: true,
      token: result.token,
      previousJourneyId: result.previousJourneyId,
      attribution: DEFAULT_MONITOR_ATTRIBUTION,
      ...result.snapshot,
    });
  });

  app.get('/api/monitor/:token/stream', async (req, res) => {
    await gtfsReadyPromise;
    const rawToken = req.params.token;
    const journey = getMonitoredJourneyByToken(rawToken);
    if (!journey) {
      res.status(404).json({ error: 'Monitored journey not found or expired' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const snap = getMonitoredJourneySnapshotByToken(rawToken);
    const connectedPayload = {
      type: 'connected',
      journeyId: journey.id,
      at: new Date().toISOString(),
      data: snap,
    };
    res.write(`event: connected\ndata: ${JSON.stringify(connectedPayload)}\n\n`);

    const unsubscribe = subscribeJourneyStream(journey.id, (evt) => {
      if (res.writableEnded) return;
      res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25_000);
    heartbeat.unref?.();

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    });
  });

  // 12. Multi-Source Road Speeds, Bus GPS Deviations, Overpass Construction & Coverage Matrix
  app.get('/api/traffic/speeds', async (req, res) => {
    if (req.query.force === 'true') {
      await pollTrafficSpeedsOnce({ force: true });
    }
    const severity =
      req.query.severity === 'SEVERE' || req.query.severity === 'MODERATE'
        ? req.query.severity
        : undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 250;
    const status = getRoadSpeedsStatus();
    const anomalies = listRoadSpeedAnomalies({
      severity,
      limit: Number.isFinite(limit) ? limit : 250,
    });
    res.json({
      status,
      anomaliesCount: anomalies.length,
      anomalies,
    });
  });

  app.get('/api/traffic/near', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const radius = req.query.radius !== undefined ? Number(req.query.radius) : 1200;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(400).json({ error: 'Valid numeric lat and lon query parameters are required' });
      return;
    }
    const result = await fetchTrafficNear(lat, lon, Number.isFinite(radius) ? radius : 1200);
    if (!result.ok) {
      res.status(503).json({
        ok: false,
        error: result.error || 'Upstream /traffic/v1/near unavailable',
      });
      return;
    }
    res.json(result.data);
  });

  app.get('/api/deviations', async (req, res) => {
    await gtfsReadyPromise;
    if (req.query.force === 'true') {
      await pollBusDeviationsOnce();
    }
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 100;
    res.json({
      status: getBusDeviationsStatus(),
      deviations: listActiveBusDeviations(Number.isFinite(limit) ? limit : 100),
    });
  });

  app.get('/api/construction', async (req, res) => {
    if (req.query.force === 'true') {
      await pollOverpassConstructionOnce({ force: true });
    }
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 200;
    res.json({
      status: getOverpassStatus(),
      ways: listOverpassConstructionWays(Number.isFinite(limit) ? limit : 200),
    });
  });

  app.get('/api/disruptions', async (req, res) => {
    await gtfsReadyPromise;
    const includeReplay = req.query.include_replay === 'true' && isReplayEnabled();
    const { alerts } = await getAllAlerts().catch(() => ({ alerts: [] }));
    const cmrlAlerts = alerts.filter((a) => a.agency === 'CMRL');
    const signals = buildNormalizedSignals({
      includeReplay,
      cmrlAlerts,
    });
    res.json({
      generatedAtIso: new Date().toISOString(),
      feedStatus: getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY),
      speedsStatus: getRoadSpeedsStatus(),
      deviationsStatus: getBusDeviationsStatus(),
      overpassStatus: getOverpassStatus(),
      count: signals.length,
      signals,
    });
  });

  app.get('/api/coverage', async (_req, res) => {
    await gtfsReadyPromise;
    const matrix = await buildCoverageMatrix();
    res.json(matrix);
  });

  // 13. Mandatory API Inspector Endpoint (§15)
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

  app.get('/download-recovery', (_req, res) => {
    const filePath = path.resolve(process.cwd(), 'ZTransit_Complete_Recovery.zip');
    if (fs.existsSync(filePath)) {
      res.download(filePath, 'ZTransit_Complete_Recovery.zip', (err) => {
        if (err && !res.headersSent) {
          console.error('[ZTransit] Download error:', err);
          res.status(500).send('Error downloading recovery archive');
        }
      });
    } else {
      res.status(404).send('Recovery archive not found');
    }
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

  app.get('/download-recovery', (_req, res) => {
    const filePath = path.resolve(process.cwd(), 'ZTransit_Complete_Recovery.zip');
    if (fs.existsSync(filePath)) {
      res.download(filePath, 'ZTransit_Complete_Recovery.zip', (err) => {
        if (err && !res.headersSent) {
          console.error('[ZTransit] Download error:', err);
          res.status(500).send('Error downloading recovery archive');
        }
      });
    } else {
      res.status(404).send('Recovery archive not found');
    }
  });

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ZTransit] Server listening on http://0.0.0.0:${PORT}`);
  });
  httpServer.on('error', (err) => {
    console.error('[ZTransit] HTTP server error:', err);
  });
}

process.once('SIGTERM', () => {
  stopIncidentPoller();
  stopTrafficSpeedsPoller();
  stopOverpassPoller();
  stopBusDeviationMonitor();
});

process.once('SIGINT', () => {
  stopIncidentPoller();
  stopTrafficSpeedsPoller();
  stopOverpassPoller();
  stopBusDeviationMonitor();
});

process.on('unhandledRejection', (err) => {
  console.error('[ZTransit] Unhandled promise rejection:', err);
});

bootstrap().catch((err) => {
  console.error('[ZTransit] Fatal bootstrap error:', err);
  process.exit(1);
});
