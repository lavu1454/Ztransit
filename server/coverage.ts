import type {
  CorridorCoverageItem,
  CoverageMatrixResponse,
  MissingCredentialRecord,
} from '../shared/types.ts';
import { listActiveBusDeviations } from './busDeviations.ts';
import { getDb } from './db.ts';
import {
  getGoogleMapsApiKey,
  getHereApiKey,
  getTomTomApiKey,
} from './env.ts';
import { DEFAULT_TRAFFIC_CITY, getIncidentFeedStatus, listStoredIncidents } from './incidents.ts';
import { fetchCmrlAlerts, getRealtimeSnapshot } from './realtime.ts';
import type { TransitAlert } from '../shared/types.ts';

import {
  getOverpassStatus,
  getRawSpeedSegmentsInMemory,
  getRoadSpeedsStatus,
  listOverpassConstructionWays,
  listRoadSpeedAnomalies,
} from './trafficSpeeds.ts';

function inBox(
  lat: number | null,
  lon: number | null,
  box: { minLat: number; maxLat: number; minLon: number; maxLon: number }
): boolean {
  if (lat === null || lon === null) return false;
  return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}

export async function buildCoverageMatrix(): Promise<CoverageMatrixResponse> {
  const db = getDb();
  const activeFeed = db
    .prepare(
      `SELECT feed_id, routes_count, stops_count FROM feed_versions WHERE is_active = 1 AND feed_id LIKE 'mtc%' ORDER BY id DESC LIMIT 1`
    )
    .get() as { feed_id: string; routes_count: number; stops_count: number } | undefined;

  const activeCmrlFeed = db
    .prepare(
      `SELECT feed_id, routes_count, stops_count FROM feed_versions WHERE is_active = 1 AND (feed_id LIKE '%metro%' OR feed_id LIKE '%cmrl%') ORDER BY id DESC LIMIT 1`
    )
    .get() as { feed_id: string; routes_count: number; stops_count: number } | undefined;

  const rtSnap = await getRealtimeSnapshot(false).catch(() => ({
    feedStatus: 'UNAVAILABLE' as const,
    vehicles: [],
  }));
  const alertsFeedStatus = getIncidentFeedStatus(DEFAULT_TRAFFIC_CITY);
  const speedsStatus = getRoadSpeedsStatus();
  const overpassStatus = getOverpassStatus();

  const activeIncidents = listStoredIncidents({
    city: DEFAULT_TRAFFIC_CITY,
    includeCleared: false,
    includeReplay: false,
    limit: 300,
  });
  const activeDeviations = listActiveBusDeviations();
  const speedAnomalies = listRoadSpeedAnomalies();
  const rawSegments = getRawSpeedSegmentsInMemory();
  const osmWays = listOverpassConstructionWays();

  const cmrlCheck = await fetchCmrlAlerts().catch(() => ({ alerts: [] as TransitAlert[] }));
  const cmrlAlertsCount = cmrlCheck.alerts.filter((a: TransitAlert) => a.agency?.includes('CMRL') || a.source?.includes('CMRL')).length;

  const nonZeroSpeedCount = rtSnap.vehicles.filter(
    (v) => v.speedMps !== null && v.speedMps > 0
  ).length;

  // Compute corridor metrics in real geographic bounding boxes
  const islandIocBox = { minLat: 13.07, maxLat: 13.15, minLon: 80.27, maxLon: 80.305 };
  const annaSalaiBox = { minLat: 13.005, maxLat: 13.075, minLon: 80.21, maxLon: 80.275 };
  const omrBox = { minLat: 12.82, maxLat: 12.995, minLon: 80.21, maxLon: 80.265 };

  const countSegmentsInBox = (box: typeof islandIocBox) =>
    rawSegments.filter((seg: { coords: Array<[number, number]> }) =>
      seg.coords.some(([lat, lon]: [number, number]) => inBox(lat, lon, box))
    ).length;

  const countIncidentsInBox = (box: typeof islandIocBox) =>
    activeIncidents.filter((inc) =>
      inBox(
        inc.parsedGeometry?.centroidLat ?? null,
        inc.parsedGeometry?.centroidLon ?? null,
        box
      )
    ).length;

  const countDeviationsInBox = (box: typeof islandIocBox) =>
    activeDeviations.filter((dev) => inBox(dev.lat, dev.lon, box)).length;

  const countOsmInBox = (box: typeof islandIocBox) =>
    osmWays.filter((w: { centroidLat: number | null; centroidLon: number | null }) => inBox(w.centroidLat, w.centroidLon, box)).length;

  const islandIocRoutesInDb = activeFeed
    ? (
        db
          .prepare(
            `SELECT COUNT(DISTINCT r.id) AS c
             FROM routes r
             JOIN trips t ON t.route_id = r.id
             JOIN stop_times st ON st.trip_id = t.id
             JOIN stops s ON s.id = st.stop_id
             WHERE r.feed_id = ?
               AND (LOWER(s.stop_name) LIKE '%island ground%'
                    OR LOWER(s.stop_name) LIKE '%tondiarpet%'
                    OR LOWER(s.stop_name) LIKE '%royapuram%'
                    OR LOWER(s.stop_name) LIKE '%ioc%')`
          )
          .get(activeFeed.feed_id) as { c: number }
      ).c
    : 0;

  const corridors: CorridorCoverageItem[] = [
    {
      corridorName: 'Island Grounds ↔ IOC (North Chennai / Ennore High Rd)',
      description:
        'Island Grounds & Broadway temporary termini north via Royapuram, Korukkupet / Washermanpet, and Tondiarpet to IOC.',
      staticRoutesPresent: islandIocRoutesInDb > 0,
      realtimeVehiclesPresent: rtSnap.vehicles.some((v) => inBox(v.lat, v.lon, islandIocBox)),
      speedSegmentsCount: countSegmentsInBox(islandIocBox),
      officialIncidentsCount: countIncidentsInBox(islandIocBox),
      inferredDeviationsCount: countDeviationsInBox(islandIocBox),
      osmConstructionCount: countOsmInBox(islandIocBox),
      verifiableCaseStudyNote:
        'Verified blind spot: GCC 448m LC2A / R.K. Nagar Flyover rail overbridge construction on Ennore High Road (between Vaidyanathan Flyover & R.K. Nagar Jn) plus Broadway Bus Terminus relocation (routes 44CT, 44C, 44, 56C/D/F/P, 1, 4, 32A, 101) redirect buses via Mint Jn / Kannan Roundabout / T.H. Road / Vaidyanathan Flyover, yet Reclaim /traffic/v1/chennai/alerts publishes 0 alerts for this corridor. Live MTC road speeds (~476 segments in bbox) and bus GPS deviation tracking bridge this gap.',
    },
    {
      corridorName: 'Anna Salai / T. Nagar / Guindy',
      description: 'Central arterial bus & Metro Blue Line corridor across Mount Road and Guindy.',
      staticRoutesPresent: Boolean(activeFeed && activeFeed.routes_count > 0),
      realtimeVehiclesPresent: rtSnap.vehicles.some((v) => inBox(v.lat, v.lon, annaSalaiBox)),
      speedSegmentsCount: countSegmentsInBox(annaSalaiBox),
      officialIncidentsCount: countIncidentsInBox(annaSalaiBox),
      inferredDeviationsCount: countDeviationsInBox(annaSalaiBox),
      osmConstructionCount: countOsmInBox(annaSalaiBox),
      verifiableCaseStudyNote:
        'Highest MTC fleet density (>40 buses/hr on peak links), giving high statistical confidence in Reclaim segment speeds and GPS deviation tracking.',
    },
    {
      corridorName: 'OMR IT Corridor (Madhya Kailash ↔ Siruseri)',
      description: 'Rajiv Gandhi Salai arterial corridor serving Metro Phase 2 construction zones.',
      staticRoutesPresent: Boolean(activeFeed && activeFeed.routes_count > 0),
      realtimeVehiclesPresent: rtSnap.vehicles.some((v) => inBox(v.lat, v.lon, omrBox)),
      speedSegmentsCount: countSegmentsInBox(omrBox),
      officialIncidentsCount: countIncidentsInBox(omrBox),
      inferredDeviationsCount: countDeviationsInBox(omrBox),
      osmConstructionCount: countOsmInBox(omrBox),
      verifiableCaseStudyNote:
        'Long arterial segments with sparse cross-street diversions; speed anomalies detect Metro construction bottlenecks better than sparse incident feeds.',
    },
    {
      corridorName: 'CMRL Metro Blue & Green Lines',
      description: 'Chennai Metro rail corridors (Airport–Wimco Nagar & Central–St. Thomas Mount).',
      staticRoutesPresent: Boolean(activeCmrlFeed && activeCmrlFeed.routes_count > 0),
      realtimeVehiclesPresent: false,
      speedSegmentsCount: 0,
      officialIncidentsCount: cmrlAlertsCount,
      inferredDeviationsCount: 0,
      osmConstructionCount: 0,
      verifiableCaseStudyNote:
        'Static CMRL GTFS (chennai-metro.zip) is imported in SQLite, while realtime provides GTFS-RT service_alerts.pb only (zero live train GPS positions on metro.reclaim.city).',
    },
  ];

  const missingCredentials: MissingCredentialRecord[] = [
    {
      id: 'tomtom_traffic',
      provider: 'TomTom Traffic Incidents & Flow v5',
      envVar: 'TOMTOM_API_KEY',
      configured: Boolean(getTomTomApiKey()),
      purpose: 'Real-time road closures, construction lanes, and car/mixed-traffic flow tiles across Chennai.',
      freeTier: '2,500 non-tile API requests/day (Developer Free tier, credit card not required initially for eval).',
      paidPricing: 'Pay-as-you-grow overage per 1,000 requests after daily/monthly free quota.',
      cachingTermsRule: 'TomTom developer terms restrict long-term redistribution or permanent archival of raw incident feeds.',
      withoutItImpact:
        'ZTransit relies on Reclaim traffic alerts (sparse municipal coverage), bus-probe speeds, and MTC bus GPS deviations — private-car-only lane closures without bus rerouting remain invisible.',
    },
    {
      id: 'here_traffic',
      provider: 'HERE Traffic API v7 (Flow & Incidents)',
      envVar: 'HERE_API_KEY',
      configured: Boolean(getHereApiKey()),
      purpose: 'Structured roadwork closures, bridge construction intervals, and jam-factor congestion geometry.',
      freeTier: 'Freemium Base Plan: up to 1,000 transactions/day or ~30,000–250,000 monthly transactions depending on endpoint tier.',
      paidPricing: 'Metered tiered pricing beyond free monthly transactions.',
      cachingTermsRule: 'HERE Location Services terms forbid persistent resale or offline hoarding outside short-lived cache windows.',
      withoutItImpact:
        'Multi-month municipal bridge closures not entered into OpenStreetMap or Reclaim alerts cannot be queried directly from a commercial roadworks feed.',
    },
    {
      id: 'google_routes_traffic',
      provider: 'Google Maps Routes API (ComputeRoutes Traffic)',
      envVar: 'GOOGLE_MAPS_API_KEY',
      configured: Boolean(getGoogleMapsApiKey()),
      purpose: 'Live travel-time-in-traffic comparison against scheduled bus headways.',
      freeTier: '$200 monthly credit / ~10,000–40,000 Routes Essentials requests depending on SKU tier (requires billing account).',
      paidPricing: '$5–$10+ per 1,000 requests after free tier.',
      cachingTermsRule: 'Google Maps Platform Terms Section 3.2.3 strictly prohibit caching or storing Google Maps/Routes travel times & geometries outside approved Maps JS display.',
      withoutItImpact:
        'ZTransit computes travel times strictly from MTC GTFS schedules, GTFS-RT trip_updates delays, and Reclaim MTC bus-probe speeds (zero proprietary map/routing lock-in).',
    },
  ];

  const knownBlindSpots = [
    'MTC GTFS-RT vehicle_positions.pb sets position.speed=0 for 100% of live buses (~2,090–2,525 vehicles); movement can only be inferred from multi-poll coordinate displacement.',
    'MTC GTFS-RT service_alerts.pb is not served as a live populated feed; operational bus diversions (e.g., Island Grounds → IOC LC2A bridge construction) are rarely published as machine-readable advisories.',
    'Greater Chennai Traffic Police (GCTP) does not publish an open real-time JSON/GeoJSON incident API (social posts / PDF press releases only).',
    'OpenStreetMap Overpass API intermittently returns HTTP 502/504 or 10s timeouts and only reflects community-mapped construction.',
    'OpenCity Chennai (HTTP 403 Cloudflare) and CUMTA Open Data portal (connection failure) are currently unreachable for automated runtime ingestion.',
  ];

  return {
    generatedAtIso: new Date().toISOString(),
    networkSummary: {
      mtcRoutesCount: activeFeed?.routes_count ?? 0,
      mtcStopsCount: activeFeed?.stops_count ?? 0,
      cmrlRoutesCount: activeCmrlFeed?.routes_count ?? 0,
      cmrlStopsCount: activeCmrlFeed?.stops_count ?? 0,
      gtfsRtVehiclesCount: rtSnap.vehicles.length,
      gtfsRtStatus: rtSnap.feedStatus,
      gtfsRtVehiclesWithNonZeroSpeed: nonZeroSpeedCount,
      reclaimSpeedSegmentsCount: rawSegments.length,
      reclaimSpeedAnomaliesCount: speedAnomalies.length,
      reclaimSpeedsStatus: speedsStatus.status,
      reclaimActiveIncidentsCount: activeIncidents.length,
      reclaimAlertsStatus: alertsFeedStatus.feedStatus,
      cmrlServiceAlertsCount: cmrlAlertsCount,
      activeBusDeviationsCount: activeDeviations.length,
      osmConstructionWaysCount: osmWays.length,
      osmOverpassStatus: overpassStatus.status,
    },
    corridors,
    missingCredentials,
    knownBlindSpots,
  };
}
