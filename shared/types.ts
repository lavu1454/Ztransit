export type DataStatus =
  | 'LIVE'
  | 'PREDICTED'
  | 'SCHEDULED'
  | 'STALE'
  | 'UNAVAILABLE'
  | 'UNMATCHED';

export type SupportedLang = 'en' | 'ta';

export interface DataSourceRecord {
  id: string;
  name: string;
  provider: string;
  url: string;
  dataType:
    | 'static_gtfs'
    | 'gtfs_realtime'
    | 'transit_api'
    | 'traffic_api'
    | 'geocoding'
    | 'map_tiles'
    | 'weather'
    | 'walking';
  officialStatus: 'official' | 'third_party' | 'community_derived' | 'open_data';
  licence: string;
  attribution: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  feedVersion: string | null;
  serviceStart: string | null;
  serviceEnd: string | null;
  checksum: string | null;
  status: 'VERIFIED' | 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE';
  coverageNotes: string;
  verifiedEndpoint: string;
  rateLimitPolicy: string;
  freshnessThresholdSec: number;
}

export interface FeedVersionRecord {
  id: number;
  feedId: string;
  sourceUrl: string;
  sha256: string;
  feedVersion: string;
  serviceStart: string;
  serviceEnd: string;
  ingestedAt: string;
  isActive: boolean;
  routesCount: number;
  stopsCount: number;
  tripsCount: number;
  stopTimesCount: number;
  shapesCount: number;
}

export interface LocationCandidate {
  id: string;
  feedId?: string;
  sourceStopId?: string;
  name: string;
  lat: number;
  lon: number;
  kind: 'gtfs_stop' | 'reclaim_place' | 'geocoded_place';
  source: string;
  confidence: 'exact' | 'high' | 'ambiguous';
  subtitle?: string;
  stopIds?: string[];
  tripsADay?: number;
}

export interface CanonicalStop {
  id: string;
  feedId: string;
  sourceStopId: string;
  stopCode: string | null;
  stopName: string;
  stopLat: number;
  stopLon: number;
  locationType: number;
  parentStation: string | null;
  routesServing?: Array<{
    routeId: string;
    sourceRouteId: string;
    shortName: string;
    longName: string;
    routeType: number;
  }>;
}

export interface CanonicalRoute {
  id: string;
  feedId: string;
  sourceRouteId: string;
  routeShortName: string;
  routeLongName: string;
  routeType: number;
  agencyId: string;
  agencyName: string;
  tripsCount?: number;
}

export interface RouteStopItem {
  stopId: string;
  sourceStopId: string;
  stopName: string;
  stopLat: number;
  stopLon: number;
  stopSequence: number;
  arrivalTime?: string;
  departureTime?: string;
  minFromStart?: number;
}

export interface RouteDirectionSummary {
  directionId: number;
  headsign: string;
  tripsCount: number;
  firstDeparture: string;
  lastDeparture: string;
  shapeId: string | null;
  stops: RouteStopItem[];
  shape: Array<[number, number]>;
}

export interface RouteDetailResponse {
  route: CanonicalRoute;
  directions: RouteDirectionSummary[];
  feedVersion: string;
  source: string;
  status: DataStatus;
}

export interface VehicleCapabilities {
  ac?: boolean;
  electric?: boolean;
  lowFloor?: boolean;
  service?: string;
  operator?: string;
  depot?: string;
  operatorStatus?: string;
  nextStop?: string;
  working?: string;
  tripKind?: string;
}

export interface LiveVehicle {
  vehicleId: string;
  lat: number;
  lon: number;
  bearing: number | null;
  speedMps: number | null;
  timestamp: number;
  observedAtIso: string;
  fixAgeSec: number;
  feedAgeSec: number;
  sourceRouteId: string | null;
  canonicalRouteId: string | null;
  sourceTripId: string | null;
  canonicalTripId: string | null;
  currentStatus: string;
  status: DataStatus;
  matchEvidence: string;
  capabilities: VehicleCapabilities;
}

export interface StopDeparture {
  tripId: string;
  sourceTripId: string;
  routeId: string;
  sourceRouteId: string;
  routeShortName: string;
  headsign: string;
  directionId: number;
  serviceTier: string | null;
  scheduledDeparture: string;
  scheduledSeconds: number;
  predictedDeparture: string | null;
  delaySec: number | null;
  vehicleId: string | null;
  vehicleCapabilities: VehicleCapabilities | null;
  status: DataStatus;
  source: string;
  observedAt: string | null;
  matchEvidence: string;
  isGhostBus: boolean;
  ghostBusEvidence: string | null;
}

export interface StopDeparturesResponse {
  stop: CanonicalStop;
  serviceDate: string;
  timezone: string;
  feedVersion: string;
  calendarActive: boolean;
  calendarNote: string;
  realtimeFeedStatus: DataStatus;
  realtimeFeedAgeSec: number | null;
  realtimeMessage: string;
  departures: StopDeparture[];
  source: string;
}

export interface JourneyLeg {
  legId: string;
  mode: 'WALK' | 'BUS' | 'METRO' | 'RAIL';
  role?: string;
  walkMin?: number;
  walkMeters?: number;
  routeShortName?: string;
  canonicalRouteId?: string | null;
  headsign?: string;
  boardStopName?: string;
  boardStopId?: string;
  boardCanonicalStopId?: string | null;
  boardLat?: number | null;
  boardLon?: number | null;
  boardAt?: string;
  alightStopName?: string;
  alightStopId?: string;
  alightCanonicalStopId?: string | null;
  alightLat?: number | null;
  alightLon?: number | null;
  arriveAt?: string;
  stopsCount?: number;
  everyMin?: number | null;
  otherRoutesSameStretch?: string[];
  shapeCoords?: Array<[number, number]>;
  intermediateStops?: RouteStopItem[];
  status: DataStatus;
}

export interface JourneyOption {
  journeyId: string;
  label?: string;
  leaveTime: string;
  arriveTime: string;
  totalMin: number;
  walkMin: number;
  waitMin: number;
  rideMin: number;
  changes: number;
  legs: JourneyLeg[];
  status: DataStatus;
}

export interface JourneyPlanResponse {
  planId: string;
  origin: LocationCandidate;
  destination: LocationCandidate;
  serviceDate: string;
  requestedTime: string;
  timezone: string;
  source: string;
  status: DataStatus;
  message?: string;
  options: JourneyOption[];
  rainAdvisory?: WeatherAdvisory | null;
  trafficSummary?: TrafficSpeedSummary | null;
}

export interface TransitAlert {
  id: string;
  source: string;
  agency: string;
  city: string;
  alertType: string;
  severity: number | null;
  status: string;
  place: string;
  text: string;
  startIso: string | null;
  endIso: string | null;
  sourceUrl: string | null;
  lat: number | null;
  lon: number | null;
  routeIds: string[];
  dataStatus: DataStatus;
}

export interface TrafficSpeedSummary {
  city: string;
  fleet: string;
  medianKmphNow: number | null;
  nowWindowMin: number | null;
  medianKmphByHour: number[];
  slowestHour: number | null;
  fastestHour: number | null;
  sourceUpdatedIso: string | null;
  status: DataStatus;
  source: string;
}

export interface WeatherAdvisory {
  latitude: number;
  longitude: number;
  observedAtIso: string;
  temperatureC: number | null;
  precipitationMm: number | null;
  rainMm: number | null;
  windSpeedKmh: number | null;
  weatherCode: number | null;
  nextHoursMaxPrecipProb: number | null;
  advisoryLevel: 'none' | 'watch' | 'rain_alert';
  advisoryText: string;
  source: string;
  status: DataStatus;
}

export interface RouteReliabilityStat {
  routeId: string;
  sampleCount: number;
  avgDelaySec: number | null;
  onTimePct: number | null;
  oldestSampleIso: string | null;
  newestSampleIso: string | null;
  methodology: string;
  sufficientData: boolean;
}

export interface ApiInspectorEntry {
  id: string;
  timestamp: string;
  feature: string;
  upstreamUrl: string;
  method: string;
  httpStatus: number | null;
  latencyMs: number;
  contentType: string;
  rateLimitHeaders: Record<string, string>;
  cacheControl: string | null;
  rawPayloadPreview: string;
  rawPayloadFormat: 'json' | 'protobuf_decoded' | 'text' | 'error';
  processedSummary: unknown;
  error?: string;
}
