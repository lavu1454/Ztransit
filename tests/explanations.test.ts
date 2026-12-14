import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeRoadStretch,
  explainAlternativeCandidate,
  explainBusDeviation,
  explainCityRoadSpeed,
  explainDataStatus,
  explainFeedStatus,
  explainOfficialIncident,
  explainOsmConstruction,
  explainRouteVerification,
  explainSpeedAnomaly,
  explainUnavailableSourceNotice,
  getSafeExternalUrl,
  validateExplanationFidelity,
} from '../shared/explanations.ts';
import type {
  BusDeviationEventRecord,
  JourneyOption,
  OverpassConstructionRecord,
  RoadSpeedAnomalyRecord,
  RouteVerificationResult,
  VerifiedAlternativeOption,
} from '../shared/types.ts';

function sampleOption(id = 'opt-1'): JourneyOption {
  return {
    journeyId: id,
    leaveTime: '09:00',
    arriveTime: '09:42',
    totalMin: 42,
    changes: 0,
    walkMin: 5,
    waitMin: 2,
    rideMin: 35,
    status: 'SCHEDULED',
    legs: [
      {
        legId: 'leg-1',
        mode: 'BUS',
        routeShortName: '21G',
        canonicalRouteId: 'mtc:21G',
        headsign: 'Broadway',
        boardStopName: 'Guindy',
        alightStopName: 'Central',
        boardAt: '09:05',
        arriveAt: '09:40',
        stopsCount: 14,
        status: 'SCHEDULED',
      },
    ],
  };
}

function sampleSpeedAnomaly(overrides: Partial<RoadSpeedAnomalyRecord> = {}): RoadSpeedAnomalyRecord {
  return {
    id: 'seg-1',
    segmentId: 'S1->S2',
    fromStopName: 'Saidapet',
    toStopName: 'Teynampet',
    lengthM: 1200,
    speedNowKmph: 9,
    speedTypicalKmph: 20,
    freeFlowKmph: 30,
    congestion: 0.7,
    congestionBasis: 'typical_ratio',
    busesLastHour: 12,
    severity: 'MODERATE',
    observedAtIso: '2026-12-12T04:30:00.000Z',
    coords: [
      [13.02, 80.22],
      [13.04, 80.25],
    ],
    ...overrides,
  };
}

function sampleBusDeviation(overrides: Partial<BusDeviationEventRecord> = {}): BusDeviationEventRecord {
  return {
    id: 'dev-1',
    routeId: 'mtc:56A',
    sourceRouteId: '56A',
    routeShortName: '56A',
    tripId: 'trip-1',
    shapeId: 'shape-1',
    vehicleIds: ['TN01N1234', 'TN01N5678'],
    lat: 13.105,
    lon: 80.292,
    offRouteMeters: 460,
    movedMeters: 180,
    terminalDistanceMeters: 950,
    corroborationType: 'CORRIDOR_MULTI_VEHICLE',
    confidenceTier: 'INFERRED',
    confidenceLabel: 'Inferred from live bus GPS',
    status: 'ACTIVE',
    evidenceSummary: '2 moving vehicles off shape near Ennore High Road',
    firstDetectedAt: '2026-12-12T04:20:00.000Z',
    lastObservedAt: '2026-12-12T04:30:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

function sampleVerification(overrides: Partial<RouteVerificationResult> = {}): RouteVerificationResult {
  return {
    verdict: 'No disruption found in checked sources',
    confidenceTier: 'REPORTED',
    summary: 'No disruptions matched in checked sources.',
    officialIncidentCount: 0,
    speedAnomalyCount: 0,
    busDeviationCount: 0,
    osmConstructionCount: 0,
    unavailableSources: [],
    checkedSources: [
      { id: 'reclaim_traffic_alerts', name: 'Reclaim Chennai Traffic Alerts', status: 'CURRENT', checked: true, note: 'Fresh' },
      { id: 'reclaim_road_speeds', name: 'Reclaim Road Speeds', status: 'CURRENT', checked: true, note: 'Fresh' },
      { id: 'mtc_bus_deviations', name: 'MTC Bus GPS Deviations', status: 'LIVE', checked: true, note: 'Fresh' },
    ],
    matchedSignals: [],
    caveats: [],
    verifiedAtIso: '2026-12-12T04:30:00.000Z',
    ...overrides,
  };
}

function sampleAlt(
  code: VerifiedAlternativeOption['verificationCode'],
  overrides: Partial<VerifiedAlternativeOption> = {}
): VerifiedAlternativeOption {
  const isStale = code === 'STALE_SOURCE_UNAVAILABLE';
  const isPartial = code === 'UNVERIFIED_INSUFFICIENT_COVERAGE';
  return {
    option: sampleOption('alt-1'),
    deltaMinutesVsOriginal: 6,
    replanOriginName: 'Guindy',
    isLaterDeparture: false,
    verificationStatus:
      code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES'
        ? 'NO_REPORTED_INCIDENT_FOUND'
        : code === 'KNOWN_DISRUPTION'
          ? 'KNOWN_DISRUPTION'
          : code === 'LIKELY_DISRUPTION'
            ? 'LIKELY_DISRUPTION'
            : 'UNCERTAIN',
    verificationCode: code,
    verificationLabel: 'Sample label',
    verification: {
      code,
      label: 'Sample label',
      confidenceTier:
        code === 'KNOWN_DISRUPTION'
          ? 'REPORTED'
          : code === 'LIKELY_DISRUPTION'
            ? 'INFERRED'
            : code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES'
              ? 'REPORTED'
              : 'UNKNOWN',
      candidateRouteIds: ['mtc:21G'],
      candidateRouteShortNames: ['21G'],
      busLegIds: ['leg-1'],
      verifiedAtIso: '2026-12-12T04:30:00.000Z',
      journeyTimeWindow: {
        serviceDate: '2026-12-12',
        departureIso: '2026-12-12T03:30:00.000Z',
        arrivalIso: '2026-12-12T04:12:00.000Z',
        departureTs: 1797046200,
        arrivalTs: 1797048720,
      },
      routeMappingCoverage: {
        totalBusLegs: 1,
        mappedBusLegs: isPartial ? 0 : 1,
        unmappedBusRoutes: isPartial ? ['99X'] : [],
        fullyMapped: !isPartial,
      },
      geometrySummary: {
        totalLegs: 1,
        busLegsCount: 1,
        metroLegsCount: 0,
        walkLegsCount: 0,
        legsWithDetailedShape: 1,
        legsMissingShape: 0,
        measuredSpeedSegmentsCount: 4,
        relevantRoadSegments: ['S1->S2'],
      },
      incidentMatches: [],
      constructionMatches: [],
      roadSpeedEvidence: {
        status: isStale ? 'STALE' : 'CURRENT',
        checkedSegmentsCount: 4,
        severeAnomaliesCount: 0,
        moderateAnomaliesCount: 0,
        anomalies: [],
      },
      busDeviationEvidence: {
        status: isStale ? 'STALE' : 'LIVE',
        matchedDeviationsCount: 0,
        deviations: [],
      },
      sourceFreshness: [
        {
          id: 'reclaim_traffic_alerts',
          name: 'Official traffic alerts',
          status: isStale ? 'STALE' : 'CURRENT',
          fresh: !isStale,
          lastSuccessIso: '2026-12-12T04:30:00.000Z',
          note: '',
        },
      ],
      sourceAvailability: {
        requiredSourcesHealthy: !isStale,
        availableSources: isStale ? [] : ['Official traffic alerts'],
        degradedSources: isStale ? ['Official traffic alerts'] : [],
      },
      knownConflicts:
        code === 'KNOWN_DISRUPTION' ? ['Official road closure affects Route 21G near T. Nagar.'] : [],
      unverifiedSegments: isPartial
        ? ['Route 99X could not be fully matched to live traffic data.']
        : [],
      reasons: [],
    },
    ...overrides,
  };
}

test('Case 1 & 2: Moderate and severe congestion produce plain EN/TA explanations without inventing delay minutes', () => {
  for (const lang of ['en', 'ta'] as const) {
    const mod = explainSpeedAnomaly(sampleSpeedAnomaly({ severity: 'MODERATE' }), lang);
    assert.equal(mod.severity, 'medium');
    assert.equal(mod.confidenceTier, 'INFERRED');
    assert.ok(mod.whatHappened.length > 10);
    assert.ok(mod.uncertaintyNote && mod.uncertaintyNote.length > 10);
    assert.equal(
      validateExplanationFidelity(mod, { hasKnownDelayMinutes: false, isInferredOnly: true, hasActiveDisruption: true }).valid,
      true
    );

    const sev = explainSpeedAnomaly(sampleSpeedAnomaly({ severity: 'SEVERE', speedNowKmph: 4 }), lang);
    assert.equal(sev.severity, 'high');
    assert.equal(sev.confidenceTier, 'INFERRED');
    assert.equal(
      validateExplanationFidelity(sev, { hasKnownDelayMinutes: false, isInferredOnly: true, hasActiveDisruption: true }).valid,
      true
    );
  }
});

test('Case 3: No congestion / clear within checked sources stays honest about unreported local delays', () => {
  for (const lang of ['en', 'ta'] as const) {
    const clear = explainRouteVerification(sampleVerification(), lang);
    assert.equal(clear.severity, 'clear');
    assert.ok(clear.uncertaintyNote && clear.uncertaintyNote.length > 10);
    assert.equal(validateExplanationFidelity(clear, { hasKnownDelayMinutes: false }).valid, true);
  }
});

test('Case 4: Inferred bus diversion is clearly labeled unconfirmed and never upgraded to official', () => {
  for (const lang of ['en', 'ta'] as const) {
    const dev = explainBusDeviation(sampleBusDeviation(), lang);
    assert.equal(dev.confidenceTier, 'INFERRED');
    assert.equal(dev.severity, 'medium');
    assert.ok(dev.uncertaintyNote && dev.uncertaintyNote.length > 15);
    assert.equal(
      validateExplanationFidelity(dev, {
        hasKnownDelayMinutes: false,
        isInferredOnly: true,
        hasActiveDisruption: true,
      }).valid,
      true
    );
  }
});

test('Case 5, 6 & 7: Official diversion, road closure, and construction (official + OSM) explanations', () => {
  const baseInc = {
    place: 'Mount Road (Anna Salai)',
    agency: 'Greater Chennai Traffic Police',
    normalizedRoutes: ['21G', '18A'],
    routeIds: ['21G', '18A'],
    lastSeenAt: '2026-12-12T04:30:00.000Z',
    startIso: '2026-12-12T03:00:00.000Z',
    endIso: null,
    lifecycleState: 'ACTIVE' as const,
    sourceUrl: 'https://x.com/ChennaiTraffic/status/12345',
    isReplay: false,
  };

  for (const lang of ['en', 'ta'] as const) {
    const div = explainOfficialIncident({ ...baseInc, type: 'diversion', text: 'Traffic diverted via Whites Road' }, lang);
    assert.equal(div.severity, 'high');
    assert.equal(div.confidenceTier, 'REPORTED');
    assert.equal(div.sourceUrl, 'https://x.com/ChennaiTraffic/status/12345');

    const closure = explainOfficialIncident({ ...baseInc, type: 'road_closure', text: 'Road closed for utility work' }, lang);
    assert.equal(closure.severity, 'high');
    assert.equal(validateExplanationFidelity(closure, { hasKnownDelayMinutes: false, hasActiveDisruption: true }).valid, true);

    const construction = explainOfficialIncident({ ...baseInc, type: 'construction', text: 'Bridge construction near IOC' }, lang);
    assert.equal(construction.severity, 'high');

    const osm: OverpassConstructionRecord = {
      id: 'way/123',
      osmType: 'way',
      osmId: 123,
      name: 'Ennore High Road',
      highwayTag: 'construction',
      constructionTag: 'primary',
      note: null,
      centroidLat: 13.11,
      centroidLon: 80.29,
      coords: [[13.11, 80.29]],
      fetchedAt: '2026-12-12T04:30:00.000Z',
    };
    const osmExp = explainOsmConstruction(osm, lang);
    assert.equal(osmExp.confidenceTier, 'INFERRED');
    assert.equal(validateExplanationFidelity(osmExp, { isInferredOnly: true, hasKnownDelayMinutes: false }).valid, true);
  }
});

test('Case 8 & 9: Stale data and unavailable sources never claim route is clear', () => {
  for (const lang of ['en', 'ta'] as const) {
    const staleStatus = explainDataStatus('STALE', lang, { ageSec: 360 });
    assert.ok(staleStatus.label.length > 0);
    const staleFeed = explainFeedStatus('STALE', lang);
    assert.ok(staleFeed.explanation.length > 10);

    const overpassNotice = explainUnavailableSourceNotice('OSM Overpass Construction Tags', lang);
    assert.ok(!overpassNotice.includes('UNAVAILABLE'));
    assert.ok(overpassNotice.length > 20);

    const degradedVer = explainRouteVerification(
      sampleVerification({
        verdict: 'Insufficient data to verify route conditions',
        confidenceTier: 'UNKNOWN',
        unavailableSources: ['OSM Overpass Construction Tags', 'Reclaim Chennai Traffic Alerts'],
      }),
      lang
    );
    assert.equal(degradedVer.severity, 'unknown');
    assert.equal(
      validateExplanationFidelity(degradedVer, { isSourceDegradedOrUnavailable: true }).valid,
      true
    );

    const noSpeed = explainCityRoadSpeed(null, lang);
    assert.equal(noSpeed.status, 'UNAVAILABLE');
  }
});

test('Case 10: Conflicting sources (live bus telemetry vs official announcements) are surfaced honestly', () => {
  for (const lang of ['en', 'ta'] as const) {
    const liveOnly = explainRouteVerification(
      sampleVerification({
        verdict: 'Likely operational diversion',
        confidenceTier: 'INFERRED',
        officialIncidentCount: 0,
        busDeviationCount: 1,
      }),
      lang
    );
    assert.equal(liveOnly.confidenceTier, 'INFERRED');
    assert.ok(liveOnly.uncertaintyNote && liveOnly.uncertaintyNote.length > 20);
    assert.equal(
      validateExplanationFidelity(liveOnly, { isInferredOnly: true, hasActiveDisruption: true }).valid,
      true
    );

    const officialOnly = explainRouteVerification(
      sampleVerification({
        verdict: 'Officially reported disruption',
        confidenceTier: 'REPORTED',
        officialIncidentCount: 1,
        speedAnomalyCount: 0,
        busDeviationCount: 0,
      }),
      lang
    );
    assert.equal(officialOnly.severity, 'high');
    assert.ok(officialOnly.uncertaintyNote && officialOnly.uncertaintyNote.length > 20);
  }
});

test('Case 11 & 12: Unknown stop/location never leaks raw "Unknown stop → X" and never invents delay minutes', () => {
  const stretch = describeRoadStretch('Unknown stop', 'Koyambedu', 'en');
  assert.equal(stretch.hasUnknownStop, true);
  assert.equal(stretch.locationText, 'On the road leading towards Koyambedu');
  assert.ok(!stretch.locationText.toLowerCase().includes('unknown stop'));

  const stretchTa = describeRoadStretch('Unknown stop', 'Koyambedu', 'ta');
  assert.equal(stretchTa.hasUnknownStop, true);
  assert.ok(stretchTa.locationText.includes('Koyambedu'));

  const speedWithUnknown = explainSpeedAnomaly(
    sampleSpeedAnomaly({ fromStopName: 'Unknown stop', toStopName: 'Broadway' }),
    'en'
  );
  assert.ok(!speedWithUnknown.whatHappened.includes('Unknown stop'));
  assert.ok(speedWithUnknown.whatHappened.includes('Broadway'));
  assert.equal(
    validateExplanationFidelity(speedWithUnknown, {
      hasKnownDelayMinutes: false,
      isInferredOnly: true,
    }).valid,
    true
  );

  const incUnknownPlace = explainOfficialIncident(
    {
      type: 'delay',
      place: 'Unknown',
      text: 'Traffic moving slowly due to breakdown',
      agency: 'Chennai Traffic Police',
      normalizedRoutes: [],
      routeIds: [],
      lastSeenAt: '2026-12-12T04:30:00.000Z',
      startIso: null,
      endIso: null,
      lifecycleState: 'ACTIVE',
      sourceUrl: null,
      isReplay: false,
    },
    'en'
  );
  assert.ok(incUnknownPlace.uncertaintyNote?.toLowerCase().includes('location'));
});

test('Case 13 & 14: Rerouting alternative explanations cover clear, partially verified, stale, and known disruption', () => {
  for (const lang of ['en', 'ta'] as const) {
    const clearAlt = explainAlternativeCandidate(sampleAlt('VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES'), lang);
    assert.equal(clearAlt.severity, 'clear');

    const partialAlt = explainAlternativeCandidate(sampleAlt('UNVERIFIED_INSUFFICIENT_COVERAGE'), lang);
    assert.equal(partialAlt.severity, 'medium');
    assert.ok(partialAlt.uncertaintyNote && partialAlt.uncertaintyNote.length > 10);

    const staleAlt = explainAlternativeCandidate(sampleAlt('STALE_SOURCE_UNAVAILABLE'), lang);
    assert.equal(staleAlt.severity, 'unknown');
    assert.equal(
      validateExplanationFidelity(staleAlt, { isSourceDegradedOrUnavailable: true }).valid,
      true
    );

    const knownAlt = explainAlternativeCandidate(sampleAlt('KNOWN_DISRUPTION'), lang);
    assert.equal(knownAlt.severity, 'high');
    assert.equal(validateExplanationFidelity(knownAlt, { hasActiveDisruption: true }).valid, true);
  }
});

test('Safety guardrails reject unsafe URLs and detect fabricated delays or upgraded confidence', () => {
  assert.equal(getSafeExternalUrl('javascript:alert(1)'), null);
  assert.equal(getSafeExternalUrl('data:text/html,hi'), null);
  assert.equal(getSafeExternalUrl('https://reclaimchennai.city/alerts'), 'https://reclaimchennai.city/alerts');

  const badExplanation = {
    ...explainSpeedAnomaly(sampleSpeedAnomaly(), 'en'),
    whatHappened: 'Officially confirmed 15 minute delay; route is clear.',
    severity: 'clear' as const,
    confidenceTier: 'CONFIRMED' as const,
  };
  const check = validateExplanationFidelity(badExplanation, {
    hasKnownDelayMinutes: false,
    isInferredOnly: true,
    isSourceDegradedOrUnavailable: true,
    hasActiveDisruption: true,
  });
  assert.equal(check.valid, false);
  assert.ok(check.violations.length >= 3);
});
