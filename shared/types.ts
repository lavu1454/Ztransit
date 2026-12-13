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
  routeVerification?: RouteVerificationResult;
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

export type IncidentFeedStatus = 'CURRENT' | 'STALE' | 'UNAVAILABLE';

export type IncidentLifecycleState =
  | 'NEW'
  | 'ACTIVE'
  | 'NOT_RETURNED'
  | 'CLEARED_INFERRED'
  | 'EXPIRED';

export type IncidentEventType =
  | 'NEW'
  | 'UPDATED'
  | 'NOT_RETURNED'
  | 'REAPPEARED'
  | 'CLEARED_INFERRED'
  | 'EXPIRED'
  | 'END_PASSED_REASSESS';

export interface ParsedIncidentGeometry {
  rawType: string;
  centroidLat: number | null;
  centroidLon: number | null;
  points: Array<[number, number]>;
  lines: Array<Array<[number, number]>>;
}

export interface StoredIncidentRecord {
  id: string;
  provider: string;
  city: string;
  providerIncidentId: string;
  agency: string;
  type: string;
  kind: string | null;
  severity: number | null;
  providerStatus: string | null;
  place: string;
  direction: string | null;
  text: string;
  startTs: number | null;
  startIso: string | null;
  endTs: number | null;
  endIso: string | null;
  sourceUrl: string | null;
  routeIds: string[];
  normalizedRoutes: string[];
  stopIds: string[];
  tags: string[];
  vehicles: string[];
  geometry: unknown | null;
  parsedGeometry: ParsedIncidentGeometry | null;
  firstSeenAt: string;
  lastSeenAt: string;
  lastChangedAt: string;
  lifecycleState: IncidentLifecycleState;
  lifecycleLabel: string;
  missedFreshPolls: number;
  isReplay: boolean;
  replayLabel: string | null;
}

export type SignalConfidenceTier = 'CONFIRMED' | 'REPORTED' | 'INFERRED' | 'UNKNOWN';

export type RouteVerificationVerdict =
  | 'Confirmed disruption'
  | 'Officially reported disruption'
  | 'Likely operational diversion'
  | 'Traffic congestion detected'
  | 'Possible disruption'
  | 'No disruption found in checked sources'
  | 'Insufficient data to verify route conditions';

export type MultiSourceSignalKind =
  | 'official_incident'
  | 'metro_alert'
  | 'road_speed_anomaly'
  | 'bus_gps_deviation'
  | 'osm_construction';

export interface RoadSpeedAnomalyRecord {
  id: string;
  segmentId: string;
  fromStopName: string;
  toStopName: string;
  lengthM: number;
  speedNowKmph: number;
  speedTypicalKmph: number;
  freeFlowKmph: number;
  busesLastHour: number;
  congestion: number;
  congestionBasis: string;
  severity: 'SEVERE' | 'MODERATE';
  coords: Array<[number, number]>;
  observedAtIso: string;
}

export interface RoadSpeedsSnapshotStatus {
  status: IncidentFeedStatus;
  statusLabel: string;
  source: string;
  endpoint: string;
  lastSuccessIso: string | null;
  lastAttemptIso: string | null;
  lastError: string | null;
  totalSegments: number;
  qualifyingSegments: number;
  anomaliesCount: number;
  severeCount: number;
  cityMedianKmphNow: number | null;
  attribution: string;
}

export interface BusDeviationEventRecord {
  id: string;
  routeId: string;
  sourceRouteId: string;
  routeShortName: string;
  tripId: string | null;
  shapeId: string | null;
  vehicleIds: string[];
  corroborationType: 'CONSECUTIVE_VEHICLE' | 'CORRIDOR_MULTI_VEHICLE';
  confidenceTier: 'INFERRED';
  confidenceLabel: string;
  offRouteMeters: number;
  movedMeters: number;
  terminalDistanceMeters: number;
  lat: number;
  lon: number;
  status: 'ACTIVE' | 'RESOLVED';
  evidenceSummary: string;
  firstDetectedAt: string;
  lastObservedAt: string;
  resolvedAt: string | null;
}

export interface BusDeviationsSnapshotStatus {
  status: 'LIVE' | 'STALE' | 'UNAVAILABLE';
  lastEvaluatedIso: string | null;
  vehiclesEvaluated: number;
  movingVehiclesEvaluated: number;
  activeCount: number;
  thresholds: {
    offRouteMeters: number;
    terminalExclusionMeters: number;
    minMovementMeters: number;
  };
  limitations: string[];
}

export interface OverpassConstructionRecord {
  id: string;
  osmType: 'way' | 'node' | 'relation';
  osmId: number;
  name: string;
  highwayTag: string;
  constructionTag: string | null;
  note: string | null;
  centroidLat: number;
  centroidLon: number;
  coords: Array<[number, number]>;
  fetchedAt: string;
}

export interface OverpassStatus {
  status: IncidentFeedStatus;
  endpoint: string;
  lastSuccessIso: string | null;
  lastAttemptIso: string | null;
  lastError: string | null;
  waysCount: number;
  cacheTtlSec: number;
  attribution: string;
}

export interface NormalizedDisruptionSignal {
  id: string;
  kind: MultiSourceSignalKind;
  sourceIds: string[];
  sourceLabels: string[];
  confidenceTier: SignalConfidenceTier;
  confidenceLabel: string;
  title: string;
  place: string;
  description: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  routeTokens: string[];
  matchedGtfsRoutes: string[];
  startIso: string | null;
  endIso: string | null;
  isLongTermConstruction: boolean;
  centroidLat: number | null;
  centroidLon: number | null;
  coords: Array<[number, number]>;
  corroboratedBy: string[];
  observedAtIso: string;
  isReplay: boolean;
}

export interface RouteVerificationResult {
  verdict: RouteVerificationVerdict;
  confidenceTier: SignalConfidenceTier;
  summary: string;
  checkedSources: Array<{
    id: string;
    name: string;
    status: string;
    checked: boolean;
    note: string;
  }>;
  unavailableSources: string[];
  matchedSignals: NormalizedDisruptionSignal[];
  officialIncidentCount: number;
  speedAnomalyCount: number;
  busDeviationCount: number;
  osmConstructionCount: number;
  caveats: string[];
  verifiedAtIso: string;
}

export interface CorridorCoverageItem {
  corridorName: string;
  description: string;
  staticRoutesPresent: boolean;
  realtimeVehiclesPresent: boolean;
  speedSegmentsCount: number;
  officialIncidentsCount: number;
  inferredDeviationsCount: number;
  osmConstructionCount: number;
  verifiableCaseStudyNote: string;
}

export interface MissingCredentialRecord {
  id: string;
  provider: string;
  envVar: string;
  configured: boolean;
  purpose: string;
  freeTier: string;
  paidPricing: string;
  cachingTermsRule: string;
  withoutItImpact: string;
}

export interface CoverageMatrixResponse {
  generatedAtIso: string;
  networkSummary: {
    mtcRoutesCount: number;
    mtcStopsCount: number;
    gtfsRtVehiclesCount: number;
    gtfsRtStatus: DataStatus;
    gtfsRtVehiclesWithNonZeroSpeed: number;
    reclaimSpeedSegmentsCount: number;
    reclaimSpeedAnomaliesCount: number;
    reclaimSpeedsStatus: IncidentFeedStatus;
    reclaimActiveIncidentsCount: number;
    reclaimAlertsStatus: IncidentFeedStatus;
    cmrlServiceAlertsCount: number;
    activeBusDeviationsCount: number;
    osmConstructionWaysCount: number;
    osmOverpassStatus: IncidentFeedStatus;
  };
  corridors: CorridorCoverageItem[];
  missingCredentials: MissingCredentialRecord[];
  knownBlindSpots: string[];
}


export interface IncidentFeedFreshnessStatus {
  city: string;
  endpoint: string;
  feedStatus: IncidentFeedStatus;
  statusLabel: string;
  providerOk: boolean | null;
  sourceUpdatedTs: number | null;
  sourceUpdatedIso: string | null;
  providerFetchedTs: number | null;
  providerFetchedIso: string | null;
  lastSuccessfulPollIso: string | null;
  lastQualifyingPollIso: string | null;
  lastPollAttemptIso: string | null;
  lastPollHttpStatus: number | null;
  lastPollError: string | null;
  cacheMaxAgeSec: number | null;
  pollIntervalSec: number;
  sourceSilenceNotice: string | null;
  activeIncidentsCount: number;
  notReturnedCount: number;
  attribution: string;
}

export type RouteMappingMethod = 'exact' | 'normalized' | 'alias';

export interface RouteMappingMatch {
  providerRouteId: string;
  gtfsRouteId: string;
  gtfsShortName: string;
  feedId: string;
  routeLongName: string;
  method: RouteMappingMethod;
  variantKind: 'primary' | 'case_variant' | 'alias';
  verifiedAt: string;
}

export interface UnmappedProviderRouteRecord {
  providerRouteId: string;
  normalizedToken: string;
  sampleIncidentId: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  count: number;
}

export interface RouteMappingReport {
  summary: {
    totalDistinctTokens: number;
    mappedTokensCount: number;
    unmappedTokensCount: number;
    mappedPct: number | null;
    totalGtfsMappingsCount: number;
    gtfsBusRoutesCount: number;
    verifiedAt: string | null;
    limitations: string[];
  };
  mappedRoutes: Array<{
    providerRouteId: string;
    method: RouteMappingMethod;
    matches: RouteMappingMatch[];
  }>;
  unmappedRoutes: UnmappedProviderRouteRecord[];
}

export type MonitoredJourneyState =
  | 'PLANNED'
  | 'ACTIVE'
  | 'PAUSED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ImpactConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface ImpactEvidence {
  timeOverlap: boolean;
  incidentWindow: { startTs: number | null; endTs: number | null; effectiveEndOpen: boolean };
  legWindow: { startTs: number; endTs: number };
  routeMatched: boolean;
  routeMappingMethod: RouteMappingMethod | null;
  matchedGtfsRouteIds: string[];
  unmappedProviderRoutesOnIncident: string[];
  stopInRange: boolean;
  stopMatchingNote: string;
  geometryIntersects: boolean;
  minDistanceMeters: number | null;
  bufferMeters: number;
  directionCheck: 'MATCH' | 'MISMATCH' | 'UNKNOWN';
  directionReason: string | null;
  legPassed: boolean;
  positionNote: string;
}

export interface ImpactAssessmentRecord {
  id: string;
  journeyId: string;
  incidentId: string;
  legIndex: number;
  legId: string;
  confidence: ImpactConfidence;
  incidentLifecycleState: IncidentLifecycleState;
  incidentLifecycleLabel: string;
  incidentPlace: string;
  incidentType: string;
  incidentText: string;
  incidentStartIso: string | null;
  incidentEndIso: string | null;
  incidentSourceUrl: string | null;
  incidentAgency: string;
  incidentFirstSeenAt: string;
  affectedRouteShortName: string | null;
  summary: string;
  evidence: ImpactEvidence;
  assessedAt: string;
  notifiedAt: string | null;
  dismissedAt: string | null;
  supersededAt: string | null;
  isReplay: boolean;
  replayLabel: string | null;
}

export interface MonitoredJourneyRecord {
  id: string;
  origin: LocationCandidate;
  destination: LocationCandidate;
  itinerary: JourneyOption;
  serviceDate: string;
  plannedDepartureTs: number;
  plannedArrivalTs: number;
  plannedDepartureIso: string;
  plannedArrivalIso: string;
  state: MonitoredJourneyState;
  boardedLegIndex: number | null;
  lastKnownLat: number | null;
  lastKnownLon: number | null;
  lastPositionAt: string | null;
  consentAt: string;
  expiresAt: string;
  version: number;
  parentId: string | null;
  isReplay: boolean;
  replayLabel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitoredJourneySnapshot {
  journey: MonitoredJourneyRecord;
  feedStatus: IncidentFeedFreshnessStatus;
  impacts: ImpactAssessmentRecord[];
  activeAlertCount: number;
  highestConfidence: ImpactConfidence | null;
  consolidatedBanner: {
    title: string;
    subtitle: string;
    impactLabel: string;
    delayLabel: string;
    incidentUpdatedIso: string | null;
    incidentCount: number;
    hasFollowUpNotice: boolean;
    followUpMessage: string | null;
    isReplay: boolean;
    replayLabel: string | null;
  } | null;
  multiSourceVerification?: RouteVerificationResult;
}

export interface VerifiedAlternativeOption {
  option: JourneyOption;
  deltaMinutesVsOriginal: number;
  verificationStatus: 'NO_REPORTED_INCIDENT_FOUND' | 'UNCERTAIN';
  verificationLabel: string;
  isLaterDeparture: boolean;
  replanOriginName: string;
}

export interface AlternativeVerificationResponse {
  journeyId: string;
  replanOrigin: {
    name: string;
    lat: number;
    lon: number;
    requestedTime: string;
    note: string;
  };
  plannerCallsUsed: number;
  candidatesChecked: number;
  rejectedCount: number;
  rejectedReasons: Array<{
    routeSummary: string;
    reason: string;
    confidence?: ImpactConfidence;
  }>;
  alternatives: VerifiedAlternativeOption[];
  uncertainAlternatives: VerifiedAlternativeOption[];
  keptOriginalReason: string | null;
  feedStatus: IncidentFeedFreshnessStatus;
  isReplay: boolean;
  replayLabel: string | null;
}


