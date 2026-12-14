import './server/env.ts';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { LocationCandidate, LiveVehicle } from './shared/types.ts';
import { getDb, purgeExpiredJourneys } from './server/db.ts';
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
import {
  fetchOptionalKeyedDisruptionSignals,
  getCachedOptionalKeyedSignalsSnapshot,
} from './server/optionalProviders.ts';
import { getRealtimeSnapshot, getRouteReliabilityFromObservations } from './server/realtime.ts';
import {
  acceptMonitoredAlternative,
  generateAndVerifyAlternatives,
} from './server/rerouting.ts';
import {
  acceptCompanionAlternative,
  boardCompanionBus,
  buildJourneyStatusById,
  endCompanionJourney,
  fetchCompanionAlternatives,
  getCompanionSnapshotByToken,
  getIncomingBusPreviewForLeg,
  getJourneyStatusByToken,
  markCompanionAtStop,
  startCompanionJourney,
  updateCompanionAlarm,
  updateCompanionLocation,
  updateCompanionManualAction,
} from './server/companion.ts';
import {
  getLiveBusesAtStop,
  getLiveBusesOnRoute,
  getLiveBusTracker,
} from './server/liveBusTracker.ts';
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
  getSuggestedPlaces,
  getTrafficSpeedSummary,
  planJourney,
  searchRoutes,
  searchStops,
} from './server/transitService.ts';

const PORT = Number(process.env.PORT || 3000);

async function bootstrap() {
  getDb();
  const initialPurge = purgeExpiredJourneys();
  if (initialPurge.deleted > 0) {
    console.log(
      `[ZTransit] Purged ${initialPurge.deleted} expired planned journey rows (remaining: ${initialPurge.remaining}).`
    );
  }
  const journeyPurgeTimer = setInterval(() => {
    try {
      purgeExpiredJourneys();
    } catch {
      // ignore transient cleanup errors
    }
  }, 3600 * 1000);
  journeyPurgeTimer.unref?.();
  seedDataSourceRegistry();
  registerMonitoringIncidentHooks();
  registerSnapshotMultiSourceVerifier((journey, nowSec) => {
    const cachedOptional = getCachedOptionalKeyedSignalsSnapshot();
    return verifyItineraryConditions({
      option: journey.itinerary,
      serviceDate: journey.serviceDate,
      plannedDepartureTs: journey.plannedDepartureTs,
      isReplay: journey.isReplay,
      nowSec,
      rtStatus: getBusDeviationsStatus().status,
      extraSignals: cachedOptional.signals,
      extraCheckedSources: cachedOptional.statuses.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        checked: s.status === 'CURRENT',
        note: s.note,
      })),
    });
  });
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
  const handleSearchStops = async (req: express.Request, res: express.Response) => {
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
  };

  app.get('/api/search/stops', handleSearchStops);
  app.get('/api/stops', handleSearchStops);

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

  app.get('/api/places/suggest', async (req, res) => {
    await gtfsReadyPromise;
    const kind = req.query.kind === 'hub' ? 'hub' : 'quick';
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 4;
    const limit = Number.isFinite(rawLimit) ? Math.min(4, Math.max(1, Math.floor(rawLimit))) : 4;
    res.json(getSuggestedPlaces({ kind, limit }));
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
      isReplay?: boolean;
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

    const useReplay = Boolean(body.isReplay) && isReplayEnabled();

    try {
      const [plan, rtSnap, alertsData, optionalSignals] = await Promise.all([
        planJourney({
          from: { ...body.from, lat: Number(body.from.lat), lon: Number(body.from.lon) },
          to: { ...body.to, lat: Number(body.to.lat), lon: Number(body.to.lon) },
          date: body.date,
          time: body.time,
        }),
        getRealtimeSnapshot(false).catch(() => ({ feedStatus: 'UNAVAILABLE' as const })),
        getAllAlerts().catch(() => ({ alerts: [] })),
        fetchOptionalKeyedDisruptionSignals().catch(() => ({ signals: [], statuses: [] })),
      ]);

      const cmrlAlerts = (alertsData.alerts || []).filter((a) => a.agency === 'CMRL');
      const extraCheckedSources = optionalSignals.statuses.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        checked: s.status === 'CURRENT',
        note: s.note,
      }));
      const nowSec = Math.floor(Date.now() / 1000);
      const fullRtSnap = 'vehicles' in rtSnap ? rtSnap : null;
      const verifiedOptions = plan.options.map((opt) => {
        const depTs = parseIstDateTimeToUnix(plan.serviceDate, opt.leaveTime || plan.requestedTime);
        const firstBusLeg = opt.legs.find((l) => l.mode === 'BUS');
        const preview = getIncomingBusPreviewForLeg(firstBusLeg, fullRtSnap, nowSec);
        return {
          ...opt,
          liveIncomingCount: preview.liveIncomingCount,
          liveIncomingPreview: preview.liveIncomingPreview,
          routeVerification: verifyItineraryConditions({
            option: opt,
            serviceDate: plan.serviceDate,
            plannedDepartureTs: depTs,
            isReplay: useReplay,
            nowSec,
            rtStatus: rtSnap.feedStatus,
            cmrlAlerts,
            extraSignals: optionalSignals.signals,
            extraCheckedSources,
          }),
        };
      });

      res.json({
        ...plan,
        isReplay: useReplay,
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

  // 5b. Live Journey Companion Aggregation & Lifecycle Endpoints (Section 9)
  function extractCompanionToken(req: express.Request): string | null {
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const t = auth.slice(7).trim();
      if (t) return t;
    }
    const headerTok = req.headers['x-monitor-token'];
    if (typeof headerTok === 'string' && headerTok.trim()) {
      return headerTok.trim();
    }
    if (typeof req.query.token === 'string' && req.query.token.trim()) {
      return req.query.token.trim();
    }
    return null;
  }

  app.post('/api/journeys/:id/start', async (req, res) => {
    await gtfsReadyPromise;
    const body = (req.body || {}) as {
      consentAccepted?: boolean;
      origin?: LocationCandidate;
      destination?: LocationCandidate;
      option?: import('./shared/types.ts').JourneyOption;
      serviceDate?: string;
      isReplay?: boolean;
    };
    if (body.consentAccepted !== true) {
      res.status(400).json({ error: 'Explicit passenger consent (consentAccepted: true) is required.' });
      return;
    }
    if (body.isReplay && !isReplayEnabled()) {
      res.status(403).json({ error: 'Replay mode is disabled unless ENABLE_REPLAY=true.' });
      return;
    }
    try {
      const started = await startCompanionJourney({
        journeyIdOrOption: req.params.id,
        option: body.option,
        origin: body.origin,
        destination: body.destination,
        serviceDate: body.serviceDate,
        consentAccepted: true,
        isReplay: Boolean(body.isReplay),
      });
      res.status(201).json(started);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start journey companion.' });
    }
  });

  app.get('/api/journeys/:id/companion', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    try {
      const snapshot = await getCompanionSnapshotByToken(token, req.params.id);
      if (!snapshot) {
        res.status(404).json({ error: 'Active journey not found or token does not match.' });
        return;
      }
      res.json(snapshot);
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'Companion snapshot unavailable.' });
    }
  });

  app.post('/api/journeys/:id/at-stop', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const snapshot = await markCompanionAtStop(token, req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(snapshot);
  });

  app.post('/api/journeys/:id/board', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as {
      vehicleId?: string | null;
      tripId?: string | null;
      mode?: 'VEHICLE' | 'ROUTE_ONLY';
    };
    const snapshot = await boardCompanionBus(token, {
      vehicleId: typeof body.vehicleId === 'string' ? body.vehicleId.trim() : null,
      tripId: typeof body.tripId === 'string' ? body.tripId.trim() : null,
      mode: body.mode === 'ROUTE_ONLY' ? 'ROUTE_ONLY' : body.vehicleId ? 'VEHICLE' : 'ROUTE_ONLY',
      expectedJourneyId: req.params.id,
    });
    if (!snapshot) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(snapshot);
  });

  app.post('/api/journeys/:id/manual-stop', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as {
      action?: 'PICK_STOP' | 'MISSED_BUS' | 'NEXT_LEG' | 'ARRIVED';
      stopId?: string;
      stopName?: string;
    };
    const allowed = new Set(['PICK_STOP', 'MISSED_BUS', 'NEXT_LEG', 'ARRIVED']);
    if (!body.action || !allowed.has(body.action)) {
      res.status(400).json({ error: 'Valid action (PICK_STOP, MISSED_BUS, NEXT_LEG, ARRIVED) is required.' });
      return;
    }
    const snapshot = await updateCompanionManualAction(token, {
      action: body.action,
      stopId: typeof body.stopId === 'string' ? body.stopId.trim() : undefined,
      stopName: typeof body.stopName === 'string' ? body.stopName.trim() : undefined,
      expectedJourneyId: req.params.id,
    });
    if (!snapshot) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(snapshot);
  });

  app.post('/api/journeys/:id/location', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as { lat?: number; lon?: number; accuracyM?: number };
    const lat = Number(body.lat);
    const lon = Number(body.lon);
    const accuracyM = Number(body.accuracyM ?? 50);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      res.status(400).json({ error: 'Valid finite lat and lon coordinates are required.' });
      return;
    }
    const snapshot = await updateCompanionLocation(token, {
      lat,
      lon,
      accuracyM: Number.isFinite(accuracyM) && accuracyM >= 0 ? accuracyM : 50,
      expectedJourneyId: req.params.id,
    });
    if (!snapshot) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(snapshot);
  });

  app.post('/api/journeys/:id/alternatives', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const [{ alerts }, optionalSignals] = await Promise.all([
      getAllAlerts().catch(() => ({ alerts: [] })),
      fetchOptionalKeyedDisruptionSignals().catch(() => ({ signals: [], statuses: [] })),
    ]);
    const cmrlAlerts = alerts.filter((a) => a.agency === 'CMRL');
    const result = await fetchCompanionAlternatives(token, req.params.id, {
      cmrlAlerts,
      extraSignals: optionalSignals.signals,
      extraSourceFreshness: optionalSignals.statuses.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        fresh: s.status === 'CURRENT',
        lastSuccessIso: null,
        note: s.note,
      })),
    });
    if (!result) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/journeys/:id/accept-alternative', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as { option?: import('./shared/types.ts').JourneyOption };
    if (!body.option || !Array.isArray(body.option.legs)) {
      res.status(400).json({ error: 'A valid alternative journey option is required.' });
      return;
    }
    const accepted = await acceptCompanionAlternative(token, {
      option: body.option,
      expectedJourneyId: req.params.id,
    });
    if (!accepted) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(accepted);
  });

  app.post('/api/journeys/:id/end', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as { reason?: 'COMPLETED' | 'CANCELLED' };
    const reason = body.reason === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED';
    const snapshot = await endCompanionJourney(token, reason, req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(snapshot);
  });

  app.get('/api/journeys/:id/status', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    try {
      if (token) {
        const status = await getJourneyStatusByToken(token, req.params.id);
        if (!status) {
          res.status(404).json({ error: 'Active journey not found or token does not match.' });
          return;
        }
        res.json(status);
        return;
      }
      const status = await buildJourneyStatusById(req.params.id);
      if (!status) {
        res.status(404).json({ error: 'Active journey not found.' });
        return;
      }
      res.json(status);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Live journey status is temporarily unavailable.',
      });
    }
  });

  app.post('/api/journeys/:id/status', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    const body = (req.body || {}) as {
      sharedJourney?: import('./shared/types.ts').SharedJourneyRecord;
    };
    try {
      if (token) {
        const existing = await getJourneyStatusByToken(token, req.params.id);
        if (existing) {
          res.json({ restored: false, status: existing });
          return;
        }
      }
      // If server lost ephemeral DB row on restart and client sent its local itinerary backup, re-register
      const shared = body.sharedJourney;
      if (
        shared &&
        shared.itinerary &&
        Array.isArray(shared.itinerary.legs) &&
        shared.origin &&
        shared.destination
      ) {
        const useReplay = Boolean(shared.isReplay) && isReplayEnabled();
        const started = await startCompanionJourney({
          option: shared.itinerary,
          origin: shared.origin,
          destination: shared.destination,
          serviceDate: shared.serviceDate,
          consentAccepted: true,
          isReplay: useReplay,
        });
        if (
          typeof shared.activeLegIndex === 'number' &&
          Number.isInteger(shared.activeLegIndex) &&
          shared.activeLegIndex >= 0 &&
          shared.activeLegIndex < shared.itinerary.legs.length
        ) {
          const db = getDb();
          db.prepare(
            `UPDATE journey_companion_state SET active_leg_index = ? WHERE journey_id = ?`
          ).run(shared.activeLegIndex, started.journeyId);
          db.prepare(
            `UPDATE monitored_journeys SET boarded_leg_index = ? WHERE id = ?`
          ).run(shared.activeLegIndex, started.journeyId);
        }
        const bindingMode = shared.binding?.mode;
        if (bindingMode === 'ROUTE_ONLY') {
          await boardCompanionBus(started.token, {
            vehicleId: null,
            tripId: null,
            mode: 'ROUTE_ONLY',
            expectedJourneyId: started.journeyId,
          });
        } else if (shared.binding?.vehicleId) {
          await boardCompanionBus(started.token, {
            vehicleId: shared.binding.vehicleId,
            tripId: shared.binding.tripId ?? null,
            mode: 'VEHICLE',
            expectedJourneyId: started.journeyId,
          });
        }
        if (shared.alarm) {
          await updateCompanionAlarm(started.token, {
            enabled: shared.alarm.enabled,
            targetStopId: shared.alarm.targetStopId,
            targetStopName: shared.alarm.targetStopName,
            stopsBefore: shared.alarm.stopsBefore,
            expectedJourneyId: started.journeyId,
          });
        }
        const restoredStatus = await getJourneyStatusByToken(started.token, started.journeyId);
        res.json({
          restored: true,
          token: started.token,
          journeyId: started.journeyId,
          status: restoredStatus,
        });
        return;
      }
      res.status(404).json({ error: 'Active journey not found.' });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Live journey status is temporarily unavailable.',
      });
    }
  });

  app.post('/api/journeys/:id/alarm', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as {
      enabled?: boolean;
      targetStopId?: string | null;
      targetStopName?: string | null;
      stopsBefore?: number | null;
    };
    const updated = await updateCompanionAlarm(token, {
      enabled: body.enabled !== false,
      targetStopId: typeof body.targetStopId === 'string' ? body.targetStopId.trim() : null,
      targetStopName: typeof body.targetStopName === 'string' ? body.targetStopName.trim() : null,
      stopsBefore: typeof body.stopsBefore === 'number' ? body.stopsBefore : null,
      expectedJourneyId: req.params.id,
    });
    if (!updated) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/journeys/:id/dismiss', (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as { assessmentId?: string };
    const snap = dismissAssessmentByToken(
      token,
      typeof body.assessmentId === 'string' ? body.assessmentId : undefined
    );
    if (!snap) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    res.json({ ok: true, ...snap });
  });

  app.get('/api/journeys/:id/backup', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    try {
      const [{ alerts }, optionalSignals] = await Promise.all([
        getAllAlerts().catch(() => ({ alerts: [] })),
        fetchOptionalKeyedDisruptionSignals().catch(() => ({ signals: [], statuses: [] })),
      ]);
      const cmrlAlerts = alerts.filter((a) => a.agency === 'CMRL');
      const result = await fetchCompanionAlternatives(token, req.params.id, {
        cmrlAlerts,
        extraSignals: optionalSignals.signals,
        extraSourceFreshness: optionalSignals.statuses.map((s) => ({
          id: s.id,
          name: s.name,
          status: s.status,
          fresh: s.status === 'CURRENT',
          lastSuccessIso: null,
          note: s.note,
        })),
      });
      if (!result) {
        res.status(404).json({ error: 'Active journey not found.' });
        return;
      }
      const best = result.alternatives[0] || null;
      const payload: import('./shared/types.ts').JourneyBackupResponse = {
        journeyId: result.journeyId,
        alternative: best,
        alternatives: result.alternatives,
        uncertainAlternatives: result.uncertainAlternatives,
        affectedAlternatives: result.affectedAlternatives,
        rejectedReasons: result.rejectedReasons,
        keptOriginalReason: result.keptOriginalReason,
        replanOrigin: result.replanOrigin,
        feedStatus: result.feedStatus,
        candidatesChecked: result.candidatesChecked,
        rejectedCount: result.rejectedCount,
        messageCode: best ? 'FOUND' : 'NO_SUITABLE_ALTERNATIVE',
        isReplay: result.isReplay,
        replayLabel: result.replayLabel,
      };
      res.json(payload);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to check backup buses right now.',
      });
    }
  });

  app.post('/api/journeys/:id/accept', async (req, res) => {
    await gtfsReadyPromise;
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const body = (req.body || {}) as { option?: import('./shared/types.ts').JourneyOption };
    if (!body.option || !Array.isArray(body.option.legs)) {
      res.status(400).json({ error: 'A valid alternative journey option is required.' });
      return;
    }
    const accepted = await acceptCompanionAlternative(token, {
      option: body.option,
      expectedJourneyId: req.params.id,
    });
    if (!accepted) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }
    const status = await getJourneyStatusByToken(accepted.token, accepted.snapshot.journey.id);
    res.json({
      token: accepted.token,
      previousJourneyId: accepted.previousJourneyId,
      snapshot: accepted.snapshot,
      status,
    });
  });

  app.get('/api/journeys/:id/stream', async (req, res) => {
    const token = extractCompanionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Journey companion authorization token is required.' });
      return;
    }
    const initial = await getCompanionSnapshotByToken(token, req.params.id);
    if (!initial) {
      res.status(404).json({ error: 'Active journey not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('companion:snapshot', initial);

    const unsubscribe = subscribeJourneyStream(initial.journey.id, async () => {
      if (res.writableEnded) return;
      try {
        const updated = await getCompanionSnapshotByToken(token, initial.journey.id);
        if (updated) sendEvent('companion:snapshot', updated);
      } catch {
        // ignore transient errors; client will re-fetch on reconnect
      }
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25000);
    heartbeat.unref?.();

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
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
      ...(snap.multiSourceVerification ? { multiSourceVerification: snap.multiSourceVerification } : {}),
      attribution: DEFAULT_MONITOR_ATTRIBUTION,
    });
  });

  app.post('/api/monitor/:token/alternatives', async (req, res) => {
    await gtfsReadyPromise;
    const body = (req.body || {}) as { lat?: number; lon?: number };
    const [{ alerts }, optionalSignals] = await Promise.all([
      getAllAlerts().catch(() => ({ alerts: [] })),
      fetchOptionalKeyedDisruptionSignals().catch(() => ({ signals: [], statuses: [] })),
    ]);
    const cmrlAlerts = alerts.filter((a) => a.agency === 'CMRL');
    const result = await generateAndVerifyAlternatives(req.params.token, {
      userLat: typeof body.lat === 'number' ? body.lat : undefined,
      userLon: typeof body.lon === 'number' ? body.lon : undefined,
      cmrlAlerts,
      extraSignals: optionalSignals.signals,
      extraSourceFreshness: optionalSignals.statuses.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
        fresh: s.status === 'CURRENT',
        lastSuccessIso: null,
        note: s.note,
      })),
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
    const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    const tierFilter = typeof req.query.tier === 'string' ? req.query.tier.trim().toUpperCase() : '';
    const routeFilter = typeof req.query.route === 'string' ? req.query.route.trim().toUpperCase() : '';
    const bboxParam = typeof req.query.bbox === 'string' ? req.query.bbox.trim() : '';

    const [{ alerts }, optionalSignals] = await Promise.all([
      getAllAlerts().catch(() => ({ alerts: [] })),
      fetchOptionalKeyedDisruptionSignals().catch(() => ({ signals: [], statuses: [] })),
    ]);
    const cmrlAlerts = alerts.filter((a) => a.agency === 'CMRL');
    let signals = buildNormalizedSignals({
      includeReplay,
      cmrlAlerts,
      extraSignals: optionalSignals.signals,
    });

    if (kindFilter && kindFilter !== 'all') {
      signals = signals.filter((s) => s.kind === kindFilter);
    }
    if (tierFilter && tierFilter !== 'ALL') {
      signals = signals.filter((s) => s.confidenceTier === tierFilter);
    }
    if (routeFilter) {
      signals = signals.filter(
        (s) =>
          s.routeTokens.some((r) => r.toUpperCase() === routeFilter) ||
          s.matchedGtfsRoutes.some((r) => r.toUpperCase() === routeFilter)
      );
    }
    if (bboxParam) {
      const parts = bboxParam.split(',').map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        const [minLon, minLat, maxLon, maxLat] = parts;
        signals = signals.filter(
          (s) =>
            s.centroidLat !== null &&
            s.centroidLon !== null &&
            s.centroidLat >= minLat &&
            s.centroidLat <= maxLat &&
            s.centroidLon >= minLon &&
            s.centroidLon <= maxLon
        );
      }
    }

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

  // 12b. Chalo-Simple Live Bus & Stop Tracker (Read-Only, Zero Consent Friction)
  app.get('/api/live/buses', async (req, res) => {
    await gtfsReadyPromise;
    const stopId = typeof req.query.stopId === 'string' ? req.query.stopId.trim() : '';
    const stopQuery = typeof req.query.stop === 'string' ? req.query.stop.trim() : '';
    const routeQuery = typeof req.query.route === 'string' ? req.query.route.trim() : '';
    const routeFilter = typeof req.query.routeFilter === 'string' ? req.query.routeFilter.trim() : '';

    try {
      if (stopId || stopQuery) {
        const result = await getLiveBusesAtStop({
          stopId: stopId || undefined,
          stopQuery: stopQuery || undefined,
          routeFilter: routeFilter || undefined,
        });
        if (!result) {
          res.status(404).json({ error: 'Stop not found in Chennai bus directory' });
          return;
        }
        res.json(result);
        return;
      }

      if (routeQuery) {
        const result = await getLiveBusesOnRoute(routeQuery);
        if (!result) {
          res.status(404).json({ error: 'Bus number not found in Chennai MTC routes' });
          return;
        }
        res.json(result);
        return;
      }

      res.status(400).json({ error: 'Provide stopId, stop, or route query parameter' });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to load live buses right now',
      });
    }
  });

  app.get('/api/live/bus/:vehicleId', async (req, res) => {
    await gtfsReadyPromise;
    const vehicleId = String(req.params.vehicleId || '').trim();
    if (!vehicleId) {
      res.status(400).json({ error: 'vehicleId is required' });
      return;
    }
    const userStopId = typeof req.query.stopId === 'string' ? req.query.stopId.trim() : undefined;
    const destStopId = typeof req.query.destStopId === 'string' ? req.query.destStopId.trim() : undefined;
    const routeHint = typeof req.query.route === 'string' ? req.query.route.trim() : undefined;

    try {
      const result = await getLiveBusTracker({
        vehicleId,
        userStopId,
        destStopId,
        routeHint,
      });
      if (!result) {
        res.status(404).json({ error: 'This bus is not sending a live GPS signal right now' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to load bus location right now',
      });
    }
  });

  app.get('/api/buses/search', async (req, res) => {
    await gtfsReadyPromise;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ query: '', routes: [], stops: [] });
      return;
    }
    const routes = searchRoutes(q, { feedId: 'mtc', limit: 8 });
    const stops = searchStops(q, { feedId: 'mtc', limit: 12 });
    res.json({ query: q, routes, stops });
  });

  app.get('/api/buses/:vehicle/track', async (req, res) => {
    await gtfsReadyPromise;
    const vehicleId = String(req.params.vehicle || '').trim();
    if (!vehicleId) {
      res.status(400).json({ error: 'vehicle is required' });
      return;
    }
    const userStopId = typeof req.query.stopId === 'string' ? req.query.stopId.trim() : undefined;
    const destStopId = typeof req.query.destStopId === 'string' ? req.query.destStopId.trim() : undefined;
    const routeHint = typeof req.query.route === 'string' ? req.query.route.trim() : undefined;

    try {
      const result = await getLiveBusTracker({
        vehicleId,
        userStopId,
        destStopId,
        routeHint,
      });
      if (!result) {
        res.status(404).json({ error: 'This bus is not sending a live GPS signal right now' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to load bus location right now',
      });
    }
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

  app.get('/ZTransit_Project_Report.docx', (_req, res) => {
    const docsPath = path.resolve(process.cwd(), 'docs/ZTransit_Project_Report.docx');
    const publicPath = path.resolve(process.cwd(), 'public/ZTransit_Project_Report.docx');
    const filePath = fs.existsSync(docsPath) ? docsPath : publicPath;
    if (fs.existsSync(filePath)) {
      res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.download(filePath, 'ZTransit_Project_Report.docx', (err) => {
        if (err && !res.headersSent) {
          console.error('[ZTransit] Project report download error:', err);
          res.status(500).send('Error downloading project report');
        }
      });
    } else {
      res.status(404).send('Project report not found');
    }
  });

  // Vite / Static frontend serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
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
    } else {
      console.error(
        `[ZTransit] Production dist directory not found at ${distDir}. Run "npm run build" before starting in production.`
      );
    }
  }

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
