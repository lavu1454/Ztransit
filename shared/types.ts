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

export interface JourneyIncomingBusPreview {
  vehicleId: string;
  tripId: string | null;
  routeShortName: string;
  towards: string | null;
  inMin: number | null;
  predictedClock: string | null;
  currentStopName: string | null;
  stopsAway: number | null;
  fixAgeSec: number | null;
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
  serviceClass: string | null;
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
  liveIncomingCount?: number;
  liveIncomingPreview?: JourneyIncomingBusPreview[];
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
  isReplay?: boolean;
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
  endReassessedAt?: string | null;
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
  providerIds?: string[];
  sourceUrl?: string | null;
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
    cmrlRoutesCount?: number;
    cmrlStopsCount?: number;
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

export type AlternativeVerificationCode =
  | 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES'
  | 'KNOWN_DISRUPTION'
  | 'LIKELY_DISRUPTION'
  | 'UNVERIFIED_INSUFFICIENT_COVERAGE'
  | 'STALE_SOURCE_UNAVAILABLE';

export interface CandidateAlternativeVerification {
  code: AlternativeVerificationCode;
  label: string;
  confidenceTier: SignalConfidenceTier;
  candidateRouteIds: string[];
  candidateRouteShortNames: string[];
  busLegIds: string[];
  geometrySummary: {
    totalLegs: number;
    busLegsCount: number;
    metroLegsCount: number;
    walkLegsCount: number;
    legsWithDetailedShape: number;
    legsMissingShape: number;
    measuredSpeedSegmentsCount: number;
    relevantRoadSegments: string[];
  };
  journeyTimeWindow: {
    serviceDate: string;
    departureIso: string;
    arrivalIso: string;
    departureTs: number;
    arrivalTs: number;
  };
  incidentMatches: Array<{
    incidentId: string;
    place: string;
    type: string;
    confidence: ImpactConfidence;
    lifecycleState: IncidentLifecycleState;
    isLongTermConstruction: boolean;
    uncertainEndDate: boolean;
    summary: string;
  }>;
  constructionMatches: Array<{
    source: 'official_incident' | 'osm_overpass';
    id: string;
    place: string;
    isLongTerm: boolean;
    uncertainEndDate: boolean;
    note: string;
  }>;
  roadSpeedEvidence: {
    status: IncidentFeedStatus;
    checkedSegmentsCount: number;
    severeAnomaliesCount: number;
    moderateAnomaliesCount: number;
    anomalies: Array<{
      segmentId: string;
      stretch: string;
      speedNowKmph: number;
      speedTypicalKmph: number;
      busesLastHour: number;
      severity: 'SEVERE' | 'MODERATE';
    }>;
  };
  busDeviationEvidence: {
    status: 'LIVE' | 'STALE' | 'UNAVAILABLE';
    matchedDeviationsCount: number;
    deviations: Array<{
      id: string;
      routeShortName: string;
      offRouteMeters: number;
      corroborationType: 'CONSECUTIVE_VEHICLE' | 'CORRIDOR_MULTI_VEHICLE';
      evidenceSummary: string;
    }>;
  };
  routeMappingCoverage: {
    totalBusLegs: number;
    mappedBusLegs: number;
    unmappedBusRoutes: string[];
    fullyMapped: boolean;
  };
  sourceFreshness: Array<{
    id: string;
    name: string;
    status: string;
    fresh: boolean;
    lastSuccessIso: string | null;
    note: string;
  }>;
  sourceAvailability: {
    requiredSourcesHealthy: boolean;
    availableSources: string[];
    degradedSources: string[];
  };
  knownConflicts: string[];
  unverifiedSegments: string[];
  reasons: string[];
  verifiedAtIso: string;
}

export interface VerifiedAlternativeOption {
  option: JourneyOption;
  deltaMinutesVsOriginal: number;
  verificationStatus:
    | 'NO_REPORTED_INCIDENT_FOUND'
    | 'UNCERTAIN'
    | 'KNOWN_DISRUPTION'
    | 'LIKELY_DISRUPTION';
  verificationCode: AlternativeVerificationCode;
  verificationLabel: string;
  verification: CandidateAlternativeVerification;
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
    verificationCode?: AlternativeVerificationCode;
  }>;
  alternatives: VerifiedAlternativeOption[];
  uncertainAlternatives: VerifiedAlternativeOption[];
  affectedAlternatives: VerifiedAlternativeOption[];
  allCandidates: VerifiedAlternativeOption[];
  keptOriginalReason: string | null;
  feedStatus: IncidentFeedFreshnessStatus;
  isReplay: boolean;
  replayLabel: string | null;
}

// ============================================================================
// Live Journey Companion Types (Phases 1-6)
// ============================================================================

export type CompanionStepState =
  | 'PRE_BOARDING'
  | 'WAITING_AT_STOP'
  | 'BOARDED'
  | 'IN_TRANSIT'
  | 'APPROACHING_ALIGHT'
  | 'AT_ALIGHT_STOP'
  | 'TRANSFER_WALK'
  | 'ARRIVED'
  | 'DISRUPTED'
  | 'CONNECTION_AT_RISK'
  | 'MISSED_BUS'
  | 'TRACKING_LOST';

export type TrackingConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

export type CompanionBindingMode = 'VEHICLE' | 'ROUTE_ONLY' | 'UNBOUND';

export type CompanionPositionMethod =
  | 'PASSENGER_GPS'
  | 'BOUND_BUS'
  | 'MANUAL_STOP'
  | 'SCHEDULE_ONLY';

export interface CompanionBoardingCandidate {
  vehicleId: string | null;
  tripId: string | null;
  routeShortName: string;
  workingRoute: string | null;
  headsign: string | null;
  serviceClass: string | null;
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
  ladiesOnly: boolean;
  predictedBoardClock: string | null;
  predictedBoardTs: number | null;
  inMin: number | null;
  predictedAlightClock: string | null;
  delaySec: number | null;
  fixAgeSec: number | null;
  status: DataStatus;
  tripKind: 'scheduled' | 'new' | 'none';
  matchConfidence: TrackingConfidenceLevel;
  source: string;
  lat?: number | null;
  lon?: number | null;
  currentStopName?: string | null;
  nextStopName?: string | null;
  stopsAway?: number | null;
}

export interface CompanionStopTimelineItem {
  stopId: string;
  stopName: string;
  stopLat?: number | null;
  stopLon?: number | null;
  stopSequence: number | null;
  status: 'PASSED' | 'CURRENT' | 'UPCOMING';
  etaMin: number | null;
  predictedClock: string | null;
  timingSource: 'EXPECTED' | 'TIMETABLE';
  isBoardStop: boolean;
  isAlightStop: boolean;
}

export interface CompanionWarning {
  code:
    | 'TRIP_REASSIGNED'
    | 'WRONG_BUS'
    | 'TRACKING_LOST'
    | 'CONNECTION_AT_RISK'
    | 'MISSED_BUS'
    | 'STALE_FIX'
    | 'POOR_GPS_ACCURACY'
    | 'FEED_UNAVAILABLE';
  severity: 'info' | 'medium' | 'high';
  routeName?: string | null;
  busRouteName?: string | null;
  fixAgeSec?: number | null;
  accuracyM?: number | null;
  stopName?: string | null;
  nextLegRoute?: string | null;
  transferGapMin?: number | null;
}

export interface CompanionEventRecord {
  id: number;
  journeyId: string;
  event: string;
  at: string;
  details: Record<string, unknown> | null;
}

export interface CompanionSnapshot {
  journey: {
    id: string;
    version: number;
    state: MonitoredJourneyState;
    stepState: CompanionStepState;
    origin: LocationCandidate;
    destination: LocationCandidate;
    serviceDate: string;
    plannedDepartureIso: string;
    plannedArrivalIso: string;
    itinerary: JourneyOption;
    isReplay: boolean;
    replayLabel: string | null;
    createdAt: string;
    updatedAt: string;
  };
  activeLeg: {
    index: number;
    totalLegs: number;
    busLegNumber: number;
    totalBusLegs: number;
    mode: 'BUS' | 'WALK' | 'METRO' | 'RAIL';
    legId: string;
    routeShortName: string | null;
    canonicalRouteId: string | null;
    workingRoute: string | null;
    headsign: string | null;
    boardStopId: string | null;
    boardStopName: string | null;
    boardLat: number | null;
    boardLon: number | null;
    alightStopId: string | null;
    alightStopName: string | null;
    alightLat: number | null;
    alightLon: number | null;
    scheduledBoardAt: string | null;
    scheduledArriveAt: string | null;
    walkMin: number | null;
    walkMeters: number | null;
    intermediateStops: RouteStopItem[];
    shapeCoords: Array<[number, number]>;
  } | null;
  binding: {
    mode: CompanionBindingMode;
    vehicleId: string | null;
    tripId: string | null;
    boundAt: string | null;
    confidence: TrackingConfidenceLevel;
    tripReassigned: boolean;
    wrongBusDetected: boolean;
    wrongBusActualRoute: string | null;
  };
  tracking: {
    level: TrackingConfidenceLevel;
    positionMethod: CompanionPositionMethod;
    vehicle: {
      vehicleId: string;
      lat: number;
      lon: number;
      bearing: number | null;
      fixAgeSec: number;
      status: DataStatus;
      serviceClass: string | null;
      workingRoute: string | null;
      ac: boolean;
      electric: boolean;
      lowFloor: boolean;
      ladiesOnly: boolean;
      operatorStatus: string | null;
      tripKind: 'scheduled' | 'new' | 'none';
    } | null;
    passengerLocation: {
      lat: number;
      lon: number;
      accuracyM: number;
      atIso: string;
      nearStopName: string | null;
      nearStopDistM: number | null;
      poorAccuracy: boolean;
    } | null;
    source: string;
    fetchedAtIso: string;
  };
  progress: {
    currentStopId: string | null;
    currentStopName: string | null;
    nextStopId: string | null;
    nextStopName: string | null;
    remainingStops: number | null;
    remainingStopsList: Array<{
      stopId: string;
      stopName: string;
      stopSequence: number | null;
      predictedClock: string | null;
      etaMin?: number | null;
      timingSource?: 'EXPECTED' | 'TIMETABLE';
      isAlightStop: boolean;
    }>;
    stopsTimeline?: CompanionStopTimelineItem[];
    derived: boolean;
    predictedArrivalAtAlight: string | null;
    scheduledArrivalAtAlight: string | null;
    delaySec: number | null;
    etaStatus: 'PREDICTED' | 'SCHEDULED';
    getReadyLevel: 'NONE' | 'APPROACHING' | 'NEXT_STOP' | 'AT_STOP';
    transferRisk: {
      atRisk: boolean;
      transferStopName: string | null;
      nextLegRoute: string | null;
      nextLegScheduledBoardAt: string | null;
      bufferMin: number;
      estimatedGapMin: number | null;
    } | null;
  };
  boarding: {
    candidates: CompanionBoardingCandidate[];
    source: string;
    fetchedAtIso: string;
    status: DataStatus;
  };
  impacts: ImpactAssessmentRecord[];
  consolidatedBanner: MonitoredJourneySnapshot['consolidatedBanner'];
  multiSourceVerification?: RouteVerificationResult;
  alternatives: VerifiedAlternativeOption[];
  standbyAlternative: VerifiedAlternativeOption | null;
  reliability: RouteReliabilityStat | null;
  freshness: {
    rtFeedStatus: DataStatus;
    rtFeedAgeSec: number | null;
    incidentFeedStatus: IncidentFeedStatus;
    incidentUpdatedIso: string | null;
    fetchedAtIso: string;
  };
  warnings: CompanionWarning[];
  events: CompanionEventRecord[];
  config: {
    fixFreshSec: number;
    fixMediumMaxSec: number;
    atStopRadiusM: number;
    getReadyStops: number;
    getReadyMin: number;
    minTransferBufferMin: number;
  };
}

export interface LocalJourneyHistoryItem {
  id: string;
  originName: string;
  destinationName: string;
  routeSummary: string;
  serviceDate: string;
  leaveTime: string;
  arriveTime: string;
  state: MonitoredJourneyState;
  savedAtIso: string;
  reroutedCount: number;
}

// ============================================================================
// Chalo-Simple Live Bus & Stop Tracker Types
// ============================================================================

export interface LiveStopBusItem {
  id: string;
  vehicleId: string | null;
  tripId: string | null;
  routeShortName: string;
  canonicalRouteId: string | null;
  towards: string;
  inMin: number | null;
  clockTime: string | null;
  isLive: boolean;
  status: DataStatus;
  fixAgeSec: number | null;
  lat: number | null;
  lon: number | null;
  currentStopName: string | null;
  nextStopName: string | null;
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
  ladiesOnly: boolean;
  serviceClass: string | null;
  source: string;
  stopsAway?: number | null;
}

export interface LiveStopBusesResponse {
  mode: 'stop' | 'route';
  stop: CanonicalStop | null;
  routeQuery: string | null;
  routeLongName: string | null;
  fetchedAtIso: string;
  feedStatus: DataStatus;
  feedAgeSec: number | null;
  liveCount: number;
  scheduledCount: number;
  buses: LiveStopBusItem[];
  directions?: RouteDirectionSummary[];
}

export interface LiveBusStopTimelineItem {
  stopId: string;
  sourceStopId: string;
  stopName: string;
  stopLat: number;
  stopLon: number;
  stopSequence: number;
  status: 'PASSED' | 'CURRENT' | 'UPCOMING';
  etaMin: number | null;
  clockTime: string | null;
  timingSource?: 'EXPECTED' | 'TIMETABLE';
  isUserStop: boolean;
  isDestinationStop: boolean;
}

export interface LiveBusTrackerResponse {
  fetchedAtIso: string;
  feedStatus: DataStatus;
  vehicle: {
    vehicleId: string;
    tripId: string | null;
    routeShortName: string;
    canonicalRouteId: string | null;
    workingRoute: string | null;
    towards: string;
    lat: number;
    lon: number;
    bearing: number | null;
    fixAgeSec: number;
    status: DataStatus;
    ac: boolean;
    electric: boolean;
    lowFloor: boolean;
    ladiesOnly: boolean;
    serviceClass: string | null;
    currentStopName: string | null;
    nextStopName: string | null;
    stopsAwayFromUserStop: number | null;
    etaMinToUserStop: number | null;
    etaClockToUserStop: string | null;
    stopsAwayFromDestStop: number | null;
    etaMinToDestStop: number | null;
    etaClockToDestStop: string | null;
  };
  userStop: CanonicalStop | null;
  destStop: CanonicalStop | null;
  routeDirection: RouteDirectionSummary | null;
  stopsTimeline: LiveBusStopTimelineItem[];
  activeAlerts: Array<{
    id: string;
    headline: string;
    place: string;
    severity: string;
  }>;
}

export interface SuggestedPlace {
  id: string;
  stopId: string;
  sourceStopId: string;
  feedId: string;
  name: string;
  lat: number;
  lon: number;
  servingRoutesCount: number;
  groupedStopsCount: number;
}

export interface PlaceSuggestResponse {
  kind: 'quick' | 'hub';
  source: string;
  count: number;
  places: SuggestedPlace[];
}

export type SharedJourneyStatus =
  | 'PLANNED'
  | 'ACTIVE'
  | 'REROUTED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface SharedJourneyRecord {
  journeyId: string;
  version: number;
  status: SharedJourneyStatus;
  origin: LocationCandidate;
  destination: LocationCandidate;
  serviceDate: string;
  requestedTime: string;
  itinerary: JourneyOption;
  activeLegIndex: number;
  binding: {
    mode?: CompanionBindingMode;
    vehicleId?: string | null;
    tripId?: string | null;
  };
  alarm: {
    enabled: boolean;
    targetStopId: string | null;
    targetStopName: string | null;
    stopsBefore: number;
  };
  watching: {
    enabled: boolean;
    lastCheckedAt: string | null;
  };
  isReplay?: boolean;
  acceptedAlternativeOf?: string | null;
  updatedAt: string;
}

export type JourneyAlarmStatus = 'ON' | 'STALE_WARN' | 'PAUSED' | 'OFF';

export type JourneyAlarmPauseReason =
  | 'BUS_NOT_SEEN'
  | 'TRACKING_LOST'
  | 'FEED_UNAVAILABLE'
  | 'MANUAL_MODE'
  | null;

export interface JourneyAlarmInfo {
  enabled: boolean;
  status: JourneyAlarmStatus;
  pauseReason: JourneyAlarmPauseReason;
  targetStopId: string | null;
  targetStopName: string | null;
  stopsBefore: number;
  staleWarnSec: number;
  lostMin: number;
  fixAgeSec: number | null;
}

export interface JourneySpeedHint {
  place: string;
  speedNowKmph: number;
  speedTypicalKmph: number;
  severity: 'SEVERE' | 'MODERATE';
}

export interface JourneyStatusResponse {
  snapshot: CompanionSnapshot;
  alarm: JourneyAlarmInfo;
  skippedStop: {
    skipped: boolean;
    stopName: string | null;
  };
  speedHint: JourneySpeedHint | null;
  deviationHint: {
    routeShortName: string;
    offRouteMeters: number;
  } | null;
  ghostNote: boolean;
  longRunningDiversionNote: string | null;
  pollIntervalSec: number;
}

export interface JourneyBackupResponse {
  journeyId: string;
  alternative: VerifiedAlternativeOption | null;
  alternatives?: VerifiedAlternativeOption[];
  uncertainAlternatives?: VerifiedAlternativeOption[];
  affectedAlternatives?: VerifiedAlternativeOption[];
  rejectedReasons?: AlternativeVerificationResponse['rejectedReasons'];
  keptOriginalReason?: string | null;
  replanOrigin?: AlternativeVerificationResponse['replanOrigin'];
  feedStatus?: IncidentFeedFreshnessStatus;
  candidatesChecked: number;
  rejectedCount: number;
  messageCode: 'FOUND' | 'NO_SUITABLE_ALTERNATIVE';
  isReplay: boolean;
  replayLabel: string | null;
}

export interface BusSearchResponse {
  query: string;
  routes: CanonicalRoute[];
  stops: CanonicalStop[];
}
