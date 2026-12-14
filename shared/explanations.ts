import type {
  AlternativeVerificationCode,
  BusDeviationEventRecord,
  DataStatus,
  IncidentFeedFreshnessStatus,
  IncidentFeedStatus,
  NormalizedDisruptionSignal,
  OverpassConstructionRecord,
  RoadSpeedAnomalyRecord,
  RouteVerificationResult,
  SignalConfidenceTier,
  StoredIncidentRecord,
  SupportedLang,
  TrafficSpeedSummary,
  TransitAlert,
  VerifiedAlternativeOption,
} from './types.ts';

export type ExplanationSeverity = 'high' | 'medium' | 'info' | 'clear' | 'unknown';

export interface ExplanationEvidenceItem {
  label: string;
  value: string;
}

export interface PassengerExplanation {
  severity: ExplanationSeverity;
  confidenceTier: SignalConfidenceTier;
  statusBadge: string;
  title: string;
  whatHappened: string;
  whereItHappened: string;
  journeyImpact: string;
  evidenceItems: ExplanationEvidenceItem[];
  freshnessText: string;
  certaintyLabel: string;
  certaintyText: string;
  uncertaintyNote: string | null;
  nextAction: string | null;
  sourceUrl?: string | null;
  technicalDetails?: string[];
}

export function getSafeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatChennaiTime(
  isoOrUnix: string | number | null | undefined,
  lang: SupportedLang = 'en'
): string {
  if (isoOrUnix === null || isoOrUnix === undefined || isoOrUnix === '') {
    return lang === 'ta' ? 'நேரம் தெரியவில்லை' : 'Time unknown';
  }
  const ms =
    typeof isoOrUnix === 'number'
      ? isoOrUnix > 1e12
        ? isoOrUnix
        : isoOrUnix * 1000
      : Date.parse(isoOrUnix);
  if (!Number.isFinite(ms)) {
    return String(isoOrUnix);
  }
  return new Date(ms).toLocaleTimeString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatChennaiDateTime(
  isoOrUnix: string | number | null | undefined,
  lang: SupportedLang = 'en'
): string {
  if (isoOrUnix === null || isoOrUnix === undefined || isoOrUnix === '') {
    return lang === 'ta' ? 'பதிவாகவில்லை' : 'Not yet recorded';
  }
  const ms =
    typeof isoOrUnix === 'number'
      ? isoOrUnix > 1e12
        ? isoOrUnix
        : isoOrUnix * 1000
      : Date.parse(isoOrUnix);
  if (!Number.isFinite(ms)) return String(isoOrUnix);
  return new Date(ms).toLocaleString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function isUnknownStopLabel(name: string | null | undefined): boolean {
  if (!name) return true;
  const cleaned = name.trim().toLowerCase();
  return (
    cleaned === '' ||
    cleaned === 'unknown' ||
    cleaned === 'unknown stop' ||
    cleaned === 'n/a' ||
    cleaned === 'null' ||
    cleaned === 'unnamed' ||
    cleaned === 'unnamed road'
  );
}

export function describeRoadStretch(
  fromStopName: string | null | undefined,
  toStopName: string | null | undefined,
  lang: SupportedLang = 'en'
): { locationText: string; hasUnknownStop: boolean; caveat: string | null } {
  const fromUnknown = isUnknownStopLabel(fromStopName);
  const toUnknown = isUnknownStopLabel(toStopName);
  const fromClean = (fromStopName || '').trim();
  const toClean = (toStopName || '').trim();

  if (fromUnknown && toUnknown) {
    return {
      locationText:
        lang === 'ta'
          ? 'இந்த வழித்தடத்தின் ஒரு சாலைப் பகுதியில் (சரியான நிறுத்தப் பெயர்கள் இல்லை)'
          : 'On a section of this corridor (exact stop names could not be identified)',
      hasUnknownStop: true,
      caveat:
        lang === 'ta'
          ? 'இந்த சாலைப் பகுதியின் தொடக்க மற்றும் முடிவு நிறுத்தங்களை அடையாளம் காண முடியவில்லை.'
          : "We couldn't identify the exact starting or ending stops for this road section.",
    };
  }
  if (fromUnknown && !toUnknown) {
    return {
      locationText:
        lang === 'ta'
          ? `${toClean} நோக்கிச் செல்லும் சாலையில்`
          : `On the road leading towards ${toClean}`,
      hasUnknownStop: true,
      caveat:
        lang === 'ta'
          ? 'தொடக்க நிறுத்தத்தை அடையாளம் காண முடியவில்லை.'
          : "We couldn't identify the starting stop.",
    };
  }
  if (!fromUnknown && toUnknown) {
    return {
      locationText:
        lang === 'ta'
          ? `${fromClean} பகுதியிலிருந்து செல்லும் சாலையில்`
          : `On the road leaving ${fromClean}`,
      hasUnknownStop: true,
      caveat:
        lang === 'ta'
          ? 'அடுத்த நிறுத்தத்தை அடையாளம் காண முடியவில்லை.'
          : "We couldn't identify the ending stop.",
    };
  }
  return {
    locationText:
      lang === 'ta'
        ? `${fromClean} முதல் ${toClean} வரையிலான சாலையில்`
        : `Between ${fromClean} and ${toClean}`,
    hasUnknownStop: false,
    caveat: null,
  };
}

export function explainDataStatus(
  status: DataStatus,
  lang: SupportedLang = 'en',
  opts?: { ageSec?: number | null }
): { label: string; description: string } {
  const ageSec = opts?.ageSec;
  if (lang === 'ta') {
    switch (status) {
      case 'LIVE':
        return {
          label: ageSec != null ? `நேரலை · ${ageSec} விநாடி முன்` : 'நேரலைத் தரவு',
          description: 'தரவு இப்போது பெறப்பட்டு சமீபத்தில் சரிபார்க்கப்பட்டது.',
        };
      case 'PREDICTED':
        return {
          label: 'நேரலை கணிப்பு',
          description: 'பேருந்து இயக்கத்தின் அடிப்படையில் கணிக்கப்பட்ட நேரம்.',
        };
      case 'SCHEDULED':
        return {
          label: 'அட்டவணை நேரம்',
          description: 'அதிகாரப்பூர்வ கால அட்டவணையின் அடிப்படையில் (நேரலை GPS இல்லை).',
        };
      case 'STALE': {
        const mins = ageSec != null ? Math.max(1, Math.round(ageSec / 60)) : null;
        return {
          label: mins ? `பழைய தரவு · ${mins} நிமிடம் முன்` : 'பழைய தரவு',
          description: 'தரவு சமீபத்தில் புதுப்பிக்கப்படவில்லை; கடைசியாகப் பெற்ற தகவல் காட்டப்படுகிறது.',
        };
      }
      case 'UNAVAILABLE':
        return {
          label: 'தரவு கிடைக்கவில்லை',
          description: 'இந்தத் தரவு மூலத்தை இப்போது அணுக முடியவில்லை.',
        };
      case 'UNMATCHED':
        return {
          label: 'பயணத்துடன் இணையவில்லை',
          description: 'பேருந்து GPS தெரிந்தாலும் அட்டவணை பயணத்துடன் பொருத்த முடியவில்லை.',
        };
    }
  }

  switch (status) {
    case 'LIVE':
      return {
        label: ageSec != null ? `Live · ${ageSec}s ago` : 'Live data',
        description: 'Data is being received and was recently checked.',
      };
    case 'PREDICTED':
      return {
        label: 'Live estimate',
        description: 'Estimated from current vehicle updates.',
      };
    case 'SCHEDULED':
      return {
        label: 'Scheduled time',
        description: 'Based on the published timetable (no live bus tracking for this trip).',
      };
    case 'STALE': {
      const mins = ageSec != null ? Math.max(1, Math.round(ageSec / 60)) : null;
      return {
        label: mins ? `Outdated · ${mins} min ago` : 'Outdated data',
        description: 'This information has not updated recently. Showing the last received copy.',
      };
    }
    case 'UNAVAILABLE':
      return {
        label: 'Unavailable',
        description: 'We could not reach this information source right now.',
      };
    case 'UNMATCHED':
      return {
        label: 'Not linked to a trip',
        description: 'Bus location is visible, but it could not be matched to a scheduled trip.',
      };
  }
}

export function explainFeedStatus(
  status: IncidentFeedStatus | 'LIVE' | 'REPLAY' | 'REPLAY_BYPASSED' | string,
  lang: SupportedLang = 'en'
): { shortLabel: string; explanation: string } {
  const upper = String(status || '').toUpperCase();
  if (lang === 'ta') {
    if (upper === 'CURRENT' || upper === 'LIVE') {
      return {
        shortLabel: 'சமீபத்தில் சரிபார்க்கப்பட்டது',
        explanation: 'தரவு பெறப்பட்டு சமீபத்தில் சரிபார்க்கப்பட்டது.',
      };
    }
    if (upper === 'STALE') {
      return {
        shortLabel: 'பழைய தகவல்',
        explanation: 'தரவு சமீபத்தில் புதுப்பிக்கப்படவில்லை; கடைசியாகப் பெற்ற தகவல் மட்டுமே உள்ளது.',
      };
    }
    if (upper === 'REPLAY' || upper === 'REPLAY_BYPASSED') {
      return {
        shortLabel: 'மறுபதிவு சோதனை (நேரலை அல்ல)',
        explanation: 'இது சோதனைக்காகப் பயன்படுத்தப்படும் பழைய பதிவு — தற்போதைய நேரலைத் தகவல் அல்ல.',
      };
    }
    return {
      shortLabel: 'இப்போது கிடைக்கவில்லை',
      explanation: 'இந்தத் தரவு மூலத்தை இப்போது சரிபார்க்க முடியவில்லை. சில இடையூறுகள் காட்டப்படாமல் இருக்கலாம்.',
    };
  }

  if (upper === 'CURRENT' || upper === 'LIVE') {
    return {
      shortLabel: 'Recently checked',
      explanation: 'Data is being received and was recently checked.',
    };
  }
  if (upper === 'STALE') {
    return {
      shortLabel: 'Outdated data',
      explanation: 'Updates have been delayed; showing the last received copy. Conditions may have changed.',
    };
  }
  if (upper === 'REPLAY' || upper === 'REPLAY_BYPASSED') {
    return {
      shortLabel: 'Replay test (not live)',
      explanation: 'Historical sample data used for testing — not current live Chennai road conditions.',
    };
  }
  return {
    shortLabel: 'Temporarily unavailable',
    explanation: "We couldn't check this information source right now. Some disruptions may not be included.",
  };
}

export function explainFriendlySourceName(rawNameOrId: string, lang: SupportedLang = 'en'): string {
  const s = rawNameOrId.toLowerCase();
  if (s.includes('overpass') || s.includes('osm')) {
    return lang === 'ta' ? 'சாலைப் பணித் தகவல் (OpenStreetMap)' : 'Roadwork & construction map data';
  }
  if (s.includes('speed')) {
    return lang === 'ta' ? 'நேரலை பேருந்து சாலை வேகத் தரவு' : 'Live bus road-speed data';
  }
  if (s.includes('deviation') || s.includes('gps')) {
    return lang === 'ta' ? 'நேரலை பேருந்து GPS இயக்கத் தரவு' : 'Live bus movement data';
  }
  if (s.includes('cmrl') || s.includes('metro')) {
    return lang === 'ta' ? 'சென்னை மெட்ரோ (CMRL) அறிவிப்புகள்' : 'Chennai Metro (CMRL) service alerts';
  }
  if (s.includes('traffic') || s.includes('alert') || s.includes('incident') || s.includes('reclaim')) {
    return lang === 'ta' ? 'அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்புகள்' : 'Official traffic & transit announcements';
  }
  return rawNameOrId;
}

export function explainUnavailableSourceNotice(rawSourceName: string, lang: SupportedLang = 'en'): string {
  const lower = rawSourceName.toLowerCase();
  if (lower.includes('overpass') || lower.includes('osm') || lower.includes('construction')) {
    return lang === 'ta'
      ? 'எங்களது சாலைப் பணி மூலங்களில் ஒன்றிலிருந்து கட்டுமானத் தகவலை இப்போது சரிபார்க்க முடியவில்லை. சில இடையூறுகள் இதில் சேர்க்கப்படாமல் இருக்கலாம்.'
      : "We couldn't check construction information from one of our roadwork sources right now. Some disruptions may not be included.";
  }
  if (lower.includes('speed')) {
    return lang === 'ta'
      ? 'நேரலை சாலை வேகத் தரவு இப்போது கிடைக்கவில்லை. சில இடங்களில் போக்குவரத்து நெரிசல் தெரியாமல் இருக்கலாம்.'
      : "Live road-speed information isn't available right now, so traffic slowdowns may not appear.";
  }
  if (lower.includes('deviation') || lower.includes('gps') || lower.includes('rt')) {
    return lang === 'ta'
      ? 'நேரலை பேருந்து இருப்பிடத் தரவு இப்போது கிடைக்கவில்லை. அறிவிக்கப்படாத வழிமாற்றங்களைக் கண்டறிய முடியவில்லை.'
      : "Live bus location data isn't available right now, so unannounced bus detours cannot be checked.";
  }
  if (lower.includes('traffic') || lower.includes('alert')) {
    return lang === 'ta'
      ? 'அதிகாரப்பூர்வ போக்குவரத்து எச்சரிக்கை தரவு இப்போது புதுப்பிக்கப்படவில்லை. சாலைகள் தெளிவாக இருப்பதை உறுதிப்படுத்த முடியாது.'
      : "Official traffic announcements couldn't be refreshed right now, so we can't confirm whether roads are clear.";
  }
  return lang === 'ta'
    ? `${explainFriendlySourceName(rawSourceName, 'ta')} இப்போது கிடைக்கவில்லை. சில இடையூறுகள் விடுபட்டிருக்கலாம்.`
    : `${explainFriendlySourceName(rawSourceName, 'en')} is temporarily unavailable. Some disruptions may not be included.`;
}

export function explainConfidenceTier(
  tier: SignalConfidenceTier,
  lang: SupportedLang = 'en',
  opts?: { isClear?: boolean }
): { label: string; explanation: string } {
  if (opts?.isClear) {
    return lang === 'ta'
      ? {
          label: 'சரிபார்க்கப்பட்ட மூலங்களில் இடையூறு இல்லை',
          explanation: 'கிடைக்கக்கூடிய நேரலைத் தரவுகளில் இடையூறு கண்டறியப்படவில்லை. இருப்பினும் அறிக்கையிடப்படாத உள்ளூர் தாமதங்கள் இருக்கலாம்.',
        }
      : {
          label: 'No issues found in checked sources',
          explanation: 'Nothing unusual appeared in the sources we could check, though unreported local delays are still possible.',
        };
  }
  if (lang === 'ta') {
    switch (tier) {
      case 'CONFIRMED':
        return {
          label: 'உறுதிப்படுத்தப்பட்ட இடையூறு',
          explanation: 'அதிகாரப்பூர்வ அறிவிப்பும் நேரலை பேருந்துத் தரவும் இதை உறுதிப்படுத்துகின்றன.',
        };
      case 'REPORTED':
        return {
          label: 'அதிகாரப்பூர்வ அறிவிப்பு',
          explanation: 'போக்குவரத்து காவல்துறை அல்லது போக்குவரத்து நிறுவனத்தின் அறிவிப்பின் அடிப்படையில்.',
        };
      case 'INFERRED':
        return {
          label: 'நேரலை பேருந்து இயக்கத்திலிருந்து கண்டறியப்பட்டது',
          explanation: 'நேரலை பேருந்து இயக்கத்திலிருந்து கண்டறியப்பட்டது. இது அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பால் உறுதிப்படுத்தப்படவில்லை.',
        };
      case 'UNKNOWN':
        return {
          label: 'முழுமையாகச் சரிபார்க்க முடியவில்லை',
          explanation: 'இந்த வழியின் நிலையை உறுதிப்படுத்த போதுமான நேரலைத் தரவு இல்லை.',
        };
    }
  }
  switch (tier) {
    case 'CONFIRMED':
      return {
        label: 'Confirmed by official report & live data',
        explanation: 'Both an official announcement and live bus data point to a disruption here.',
      };
    case 'REPORTED':
      return {
        label: 'Officially announced',
        explanation: 'Published by traffic police or transit authorities.',
      };
    case 'INFERRED':
      return {
        label: 'Detected from live bus movement (unconfirmed)',
        explanation: 'Detected from live bus movement. This has not been confirmed by an official traffic announcement.',
      };
    case 'UNKNOWN':
      return {
        label: 'Could not fully verify',
        explanation: 'There is not enough current data to confirm whether this route is clear.',
      };
  }
}

export function explainSpeedAnomaly(
  anomaly: RoadSpeedAnomalyRecord,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const stretch = describeRoadStretch(anomaly.fromStopName, anomaly.toStopName, lang);
  const isSevere = anomaly.severity === 'SEVERE';
  const obsTime = formatChennaiTime(anomaly.observedAtIso, lang);
  const cert = explainConfidenceTier('INFERRED', lang);

  if (lang === 'ta') {
    return {
      severity: isSevere ? 'high' : 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: isSevere ? 'மிக மெதுவான போக்குவரத்து' : 'வழக்கத்தை விட மெதுவான போக்குவரத்து',
      title: isSevere ? 'போக்குவரத்து மிகவும் மெதுவாக நகர்கிறது' : 'போக்குவரத்து வழக்கத்தை விட மெதுவாக உள்ளது',
      whatHappened: isSevere
        ? `${stretch.locationText} பேருந்துகள் வழக்கத்தை விட மிகவும் மெதுவாகச் செல்கின்றன.${stretch.caveat ? ` ${stretch.caveat}` : ''}`
        : `${stretch.locationText} போக்குவரத்து வழக்கத்தை விட மெதுவாக நகர்கிறது.${stretch.caveat ? ` ${stretch.caveat}` : ''}`,
      whereItHappened: stretch.locationText,
      journeyImpact: isSevere
        ? 'நேரலை பேருந்துத் தரவின்படி இந்தப் பகுதியில் கணிசமான தாமதம் ஏற்பட வாய்ப்புள்ளது.'
        : 'நேரலை பேருந்துத் தரவின்படி உங்கள் பயணத்திற்கு கூடுதல் நேரம் ஆகலாம்.',
      evidenceItems: [
        { label: 'தற்போதைய வேகம்', value: `${anomaly.speedNowKmph} km/h` },
        { label: 'வழக்கமான வேகம்', value: `${anomaly.speedTypicalKmph} km/h` },
        { label: 'கவனிக்கப்பட்ட பேருந்துகள்', value: `மணிக்கு ${anomaly.busesLastHour}` },
        { label: 'கவனிக்கப்பட்ட நேரம்', value: obsTime },
        { label: 'தரவு மூலம்', value: 'Reclaim Chennai சாலை வேகத் தரவு' },
      ],
      freshnessText: `${obsTime} மணிக்கு கவனிக்கப்பட்டது`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote:
        'மெதுவான போக்குவரத்து கண்டறியப்பட்டுள்ளது, ஆனால் அதன் சரியான காரணமும் கூடுதல் பயண நேரமும் தெரியவில்லை.',
      nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
      technicalDetails: [
        `Segment: ${anomaly.fromStopName} → ${anomaly.toStopName} (${anomaly.lengthM}m)`,
        `Free-flow: ${anomaly.freeFlowKmph} km/h · Congestion ratio: ${Math.round(anomaly.congestion * 100)}% (${anomaly.congestionBasis})`,
        `Severity: ${anomaly.severity} · Source: Reclaim Chennai road-speed data`,
      ],
    };
  }

  return {
    severity: isSevere ? 'high' : 'medium',
    confidenceTier: 'INFERRED',
    statusBadge: isSevere ? 'Heavy slowdown' : 'Slower traffic',
    title: isSevere ? 'Traffic is moving much slower than usual' : 'Traffic is slower than usual',
    whatHappened: isSevere
      ? `Live bus data shows vehicles moving much more slowly than normal ${stretch.locationText.charAt(0).toLowerCase()}${stretch.locationText.slice(1)}.${stretch.caveat ? ` ${stretch.caveat}` : ''}`
      : `Slower traffic was detected ${stretch.locationText.charAt(0).toLowerCase()}${stretch.locationText.slice(1)}.${stretch.caveat ? ` ${stretch.caveat}` : ''}`,
    whereItHappened: stretch.locationText,
    journeyImpact: isSevere
      ? 'Your journey through this section may face noticeable delays.'
      : 'Live bus data suggests your journey may take longer than usual.',
    evidenceItems: [
      { label: 'Current speed', value: `${anomaly.speedNowKmph} km/h` },
      { label: 'Usual speed', value: `${anomaly.speedTypicalKmph} km/h` },
      { label: 'Buses observed', value: `${anomaly.busesLastHour} per hour` },
      { label: 'Observation time', value: obsTime },
      { label: 'Source', value: 'Reclaim Chennai road-speed data' },
    ],
    freshnessText: `Observed at ${obsTime}`,
    certaintyLabel: cert.label,
    certaintyText: cert.explanation,
    uncertaintyNote:
      'We detected slower traffic, but the exact cause and additional travel time are unknown.',
    nextAction: 'Check alternative journeys',
    technicalDetails: [
      `Segment: ${anomaly.fromStopName} → ${anomaly.toStopName} (${anomaly.lengthM}m)`,
      `Free-flow: ${anomaly.freeFlowKmph} km/h · Congestion index: ${Math.round(anomaly.congestion * 100)}% (${anomaly.congestionBasis})`,
      `Severity: ${anomaly.severity} · Classification: INFERRED`,
    ],
  };
}

export function explainBusDeviation(
  dev: BusDeviationEventRecord,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const obsTime = formatChennaiTime(dev.lastObservedAt, lang);
  const cert = explainConfidenceTier('INFERRED', lang);
  const vehicleCount = dev.vehicleIds.length;
  const isMultiBus = dev.corroborationType === 'CORRIDOR_MULTI_VEHICLE' || vehicleCount >= 2;

  if (lang === 'ta') {
    return {
      severity: 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: 'வழிமாற்றம் இருக்கலாம் (உறுதிப்படுத்தப்படவில்லை)',
      title: `பேருந்து ${dev.routeShortName} வழக்கமான பாதையை விட்டு விலகிச் செல்கிறது`,
      whatHappened: isMultiBus
        ? `பேருந்து ${dev.routeShortName} வழித்தடத்தில் ${vehicleCount} பேருந்துகள் திட்டமிட்ட சாலையிலிருந்து சுமார் ${dev.offRouteMeters} மீட்டர் விலகிச் செல்வது நேரலை GPS-இல் பதிவாகியுள்ளது.`
        : `பேருந்து ${dev.routeShortName} திட்டமிட்ட சாலையிலிருந்து சுமார் ${dev.offRouteMeters} மீட்டர் விலகி தொடர்ந்து பயணிப்பது நேரலை GPS-இல் பதிவாகியுள்ளது.`,
      whereItHappened: `பேருந்து ${dev.routeShortName} வழித்தடத்தில் (முனைய நிறுத்தத்திலிருந்து ${dev.terminalDistanceMeters} மீ தொலைவில்)`,
      journeyImpact:
        'இந்தப் பேருந்து சில வழக்கமான நிறுத்தங்களைத் தவிர்த்து மாற்றுச் சாலையில் செல்ல வாய்ப்புள்ளது. கூடுதல் பயண நேரம் தெரியவில்லை.',
      evidenceItems: [
        { label: 'பாதிக்கப்படக்கூடிய பேருந்து', value: `Route ${dev.routeShortName}` },
        { label: 'விலகிய தூரம்', value: `சுமார் ${dev.offRouteMeters} மீ` },
        { label: 'கவனிக்கப்பட்ட பேருந்துகள்', value: `${vehicleCount} (${dev.vehicleIds.join(', ')})` },
        { label: 'கடைசியாகப் பார்த்த நேரம்', value: obsTime },
        { label: 'தரவு மூலம்', value: 'MTC நேரலை பேருந்து GPS' },
      ],
      freshnessText: `${obsTime} மணிக்கு கவனிக்கப்பட்டது`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote:
        'இது அதிகாரப்பூர்வ MTC வழிமாற்ற அறிவிப்பு அல்ல. வழிமாற்றத்தின் காரணம் மற்றும் எந்த நிறுத்தங்கள் தவிர்க்கப்படுகின்றன என்பது உறுதிப்படுத்தப்படவில்லை.',
      nextAction: 'நிறுத்தத்தில் உறுதிப்படுத்தவும் அல்லது மாற்று வழியைப் பார்க்கவும்',
      technicalDetails: [
        `Corroboration: ${dev.corroborationType} · Moved: ${dev.movedMeters}m · Terminal distance: ${dev.terminalDistanceMeters}m`,
        `Vehicles: ${dev.vehicleIds.join(', ')} · Classification: INFERRED`,
      ],
    };
  }

  return {
    severity: 'medium',
    confidenceTier: 'INFERRED',
    statusBadge: 'Possible detour (unconfirmed)',
    title: `Bus ${dev.routeShortName} appears to be taking a different road`,
    whatHappened: isMultiBus
      ? `Live bus locations show ${vehicleCount} buses on Route ${dev.routeShortName} traveling about ${dev.offRouteMeters} m away from their scheduled road.`
      : `Live bus tracking shows a moving Route ${dev.routeShortName} bus traveling about ${dev.offRouteMeters} m off its scheduled road across consecutive updates.`,
    whereItHappened: `Along Route ${dev.routeShortName} (away from terminal depots)`,
    journeyImpact:
      'Buses on this route may be taking a local detour and could skip regular stops. Exact extra travel time is unknown.',
    evidenceItems: [
      { label: 'Bus route', value: `Route ${dev.routeShortName}` },
      { label: 'Distance off scheduled road', value: `About ${dev.offRouteMeters} m` },
      { label: 'Buses observed', value: `${vehicleCount} (${dev.vehicleIds.join(', ')})` },
      { label: 'Last seen', value: obsTime },
      { label: 'Source', value: 'MTC live bus GPS' },
    ],
    freshnessText: `Last observed at ${obsTime}`,
    certaintyLabel: cert.label,
    certaintyText: cert.explanation,
    uncertaintyNote:
      'This has not been confirmed by an official traffic or MTC announcement. The reason for the detour and which stops are skipped are unknown.',
    nextAction: 'Check alternative journeys or verify at the bus stop',
    technicalDetails: [
      `Corroboration: ${dev.corroborationType} · Displacement: ${dev.movedMeters}m · Terminal dist: ${dev.terminalDistanceMeters}m`,
      `Raw evidence: ${dev.evidenceSummary}`,
    ],
  };
}

function classifyIncidentKind(type: string, text: string): 'road_closure' | 'construction' | 'diversion' | 'delay' | 'general' {
  const combined = `${type} ${text}`.toLowerCase();
  if (combined.includes('closure') || combined.includes('closed') || combined.includes('block')) {
    return 'road_closure';
  }
  if (
    combined.includes('construction') ||
    combined.includes('roadwork') ||
    combined.includes('bridge') ||
    combined.includes('metro work') ||
    combined.includes('flyover') ||
    combined.includes('excavat')
  ) {
    return 'construction';
  }
  if (combined.includes('diversion') || combined.includes('divert') || combined.includes('detour')) {
    return 'diversion';
  }
  if (combined.includes('delay') || combined.includes('congestion') || combined.includes('slow')) {
    return 'delay';
  }
  return 'general';
}

export function explainOfficialIncident(
  incident: Pick<
    StoredIncidentRecord,
    | 'type'
    | 'place'
    | 'text'
    | 'agency'
    | 'normalizedRoutes'
    | 'routeIds'
    | 'lastSeenAt'
    | 'startIso'
    | 'endIso'
    | 'lifecycleState'
    | 'sourceUrl'
    | 'isReplay'
  >,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const kind = classifyIncidentKind(incident.type, incident.text);
  const placeClean = isUnknownStopLabel(incident.place)
    ? lang === 'ta'
      ? 'சரியான இடம் அறிவிப்பில் குறிப்பிடப்படவில்லை'
      : 'Exact location not specified in the announcement'
    : incident.place.trim();
  const routes = incident.normalizedRoutes.length > 0 ? incident.normalizedRoutes : incident.routeIds;
  const seenTime = formatChennaiTime(incident.lastSeenAt, lang);
  const isNotReturned = incident.lifecycleState === 'NOT_RETURNED';
  const isCleared =
    incident.lifecycleState === 'CLEARED_INFERRED' || incident.lifecycleState === 'EXPIRED';
  const cert = explainConfidenceTier(isNotReturned ? 'UNKNOWN' : 'REPORTED', lang);

  if (lang === 'ta') {
    const titleMap = {
      road_closure: 'சாலை மூடப்பட்டதாக அறிவிப்பு',
      construction: 'சாலை அல்லது பாலம் கட்டுமானப் பணி',
      diversion: 'அதிகாரப்பூர்வ போக்குவரத்து வழிமாற்றம்',
      delay: 'போக்குவரத்து தாமத அறிவிப்பு',
      general: 'அதிகாரப்பூர்வ போக்குவரத்து எச்சரிக்கை',
    };
    const impactMap = {
      road_closure: 'இந்தச் சாலை மூடப்பட்டுள்ளதால் பேருந்துகள் மாற்று வழியில் செல்லலாம் அல்லது தாமதமாகலாம். கூடுதல் பயண நேரம் அறிவிக்கப்படவில்லை.',
      construction: 'கட்டுமானப் பணி காரணமாக பேருந்துகள் மெதுவாகச் செல்லலாம் அல்லது வழிமாற்றம் செய்யப்படலாம். கூடுதல் பயண நேரம் தெரியவில்லை.',
      diversion: 'இந்தப் பகுதியில் செல்லும் பேருந்துகள் வேறு வழியில் திருப்பி விடப்படலாம். கூடுதல் பயண நேரம் அறிவிக்கப்படவில்லை.',
      delay: 'இந்தப் பகுதியில் பயணிக்கும் பேருந்துகள் தாமதமாக வர வாய்ப்புள்ளது. சரியான தாமத நேரம் தெரியவில்லை.',
      general: 'இந்தப் பகுதியில் உங்கள் பேருந்துப் பயணம் பாதிக்கப்பட வாய்ப்புள்ளது. சரியான தாமத நேரம் தெரியவில்லை.',
    };
    const badge = incident.isReplay
      ? 'மறுபதிவு சோதனை (நேரலை அல்ல)'
      : isCleared
        ? 'தற்போது செயல்பாட்டில் பட்டியலிடப்படவில்லை'
        : isNotReturned
          ? 'நிலை உறுதிப்படுத்தப்படவில்லை'
          : 'அதிகாரப்பூர்வ அறிவிப்பு';

    return {
      severity: isCleared ? 'info' : isNotReturned ? 'medium' : 'high',
      confidenceTier: isNotReturned ? 'UNKNOWN' : 'REPORTED',
      statusBadge: badge,
      title: titleMap[kind],
      whatHappened: incident.text.trim(),
      whereItHappened: placeClean,
      journeyImpact: isCleared
        ? 'இந்த அறிவிப்பு இப்போது செயல்பாட்டில் இல்லை; இருப்பினும் சாலை இயல்பு நிலைக்குத் திரும்பியதை அதிகாரப்பூர்வமாக உறுதிப்படுத்த முடியவில்லை.'
        : impactMap[kind],
      evidenceItems: [
        { label: 'அறிவித்த நிறுவனம்', value: incident.agency || 'போக்குவரத்து அதிகாரிகள்' },
        { label: 'இடம்', value: placeClean },
        ...(routes.length > 0
          ? [{ label: 'குறிப்பிடப்பட்ட பேருந்துகள்', value: routes.slice(0, 8).join(', ') + (routes.length > 8 ? ` (+${routes.length - 8})` : '') }]
          : []),
        { label: 'கடைசியாகப் பார்த்த நேரம்', value: seenTime },
      ],
      freshnessText: `${seenTime} மணிக்கு கடைசியாகப் பதிவானது`,
      certaintyLabel: cert.label,
      certaintyText: isNotReturned
        ? 'சமீபத்திய புதுப்பிப்பில் இந்த அறிவிப்பு இடம்பெறவில்லை — இது முடிந்ததா என்பதை இன்னும் உறுதிப்படுத்த முடியவில்லை.'
        : cert.explanation,
      uncertaintyNote: isUnknownStopLabel(incident.place)
        ? 'அறிவிப்பில் சரியான சாலை/நிறுத்த இடம் குறிப்பிடப்படவில்லை. கூடுதல் பயண நேரமும் தெரியவில்லை.'
        : !incident.endIso
          ? 'இந்த இடையூறு எப்போது முடிவடையும் என்பதும் கூடுதல் பயண நேரமும் அறிவிக்கப்படவில்லை.'
          : 'கூடுதல் பயண நேரம் அதிகாரப்பூர்வமாக அறிவிக்கப்படவில்லை.',
      nextAction: isCleared ? null : 'மாற்று வழிகளைப் பார்க்கவும்',
      sourceUrl: getSafeExternalUrl(incident.sourceUrl),
      technicalDetails: [
        `Type: ${incident.type} · Lifecycle: ${incident.lifecycleState}`,
        `Routes listed: ${routes.length}`,
      ],
    };
  }

  const titleMap = {
    road_closure: 'Official road closure announced',
    construction: 'Road or bridge construction reported',
    diversion: 'Official traffic diversion announced',
    delay: 'Traffic delay reported',
    general: 'Official traffic advisory',
  };
  const impactMap = {
    road_closure: 'Buses using this road may be rerouted or delayed. Extra travel time is not specified.',
    construction: 'Construction work may slow buses down or require a local detour. Exact delay time is unknown.',
    diversion: 'Buses in this area may follow a diverted path and take longer than scheduled. Exact delay time is unknown.',
    delay: 'Buses passing this area may arrive later than scheduled. Exact delay time is unknown.',
    general: 'Your bus trip through this area may be affected. Exact delay time is unknown.',
  };
  const badge = incident.isReplay
    ? 'Replay test (not live)'
    : isCleared
      ? 'No longer listed as active'
      : isNotReturned
        ? 'Status currently unconfirmed'
        : 'Official announcement';

  return {
    severity: isCleared ? 'info' : isNotReturned ? 'medium' : 'high',
    confidenceTier: isNotReturned ? 'UNKNOWN' : 'REPORTED',
    statusBadge: badge,
    title: titleMap[kind],
    whatHappened: incident.text.trim(),
    whereItHappened: placeClean,
    journeyImpact: isCleared
      ? 'This alert is no longer listed as active, though full road clearance has not been officially confirmed.'
      : impactMap[kind],
    evidenceItems: [
      { label: 'Announced by', value: incident.agency || 'Traffic authorities' },
      { label: 'Location', value: placeClean },
      ...(routes.length > 0
        ? [{ label: 'Listed bus routes', value: routes.slice(0, 8).join(', ') + (routes.length > 8 ? ` (+${routes.length - 8})` : '') }]
        : []),
      { label: 'Last checked', value: seenTime },
    ],
    freshnessText: `Last seen in official feed at ${seenTime}`,
    certaintyLabel: cert.label,
    certaintyText: isNotReturned
      ? 'This alert was missing from the latest update, so we cannot yet confirm whether the disruption has cleared.'
      : cert.explanation,
    uncertaintyNote: isUnknownStopLabel(incident.place)
      ? 'The exact road or stop location was not provided in the announcement, and extra travel time is unknown.'
      : !incident.endIso
        ? 'The end time and exact extra travel time were not published in the announcement.'
        : 'Exact additional travel time was not published in the announcement.',
    nextAction: isCleared ? null : 'Check alternative journeys',
    sourceUrl: getSafeExternalUrl(incident.sourceUrl),
    technicalDetails: [
      `Type: ${incident.type} · Lifecycle: ${incident.lifecycleState}`,
      `Routes listed: ${routes.length}${incident.endIso ? ` · Scheduled end: ${formatChennaiDateTime(incident.endIso, 'en')}` : ''}`,
    ],
  };
}

export function explainTransitAlert(alert: TransitAlert, lang: SupportedLang = 'en'): PassengerExplanation {
  return explainOfficialIncident(
    {
      type: alert.alertType,
      place: alert.place,
      text: alert.text,
      agency: alert.agency,
      normalizedRoutes: alert.routeIds,
      routeIds: alert.routeIds,
      lastSeenAt: alert.startIso || new Date().toISOString(),
      startIso: alert.startIso,
      endIso: alert.endIso,
      lifecycleState: 'ACTIVE',
      sourceUrl: alert.sourceUrl,
      isReplay: false,
    },
    lang
  );
}

export function explainOsmConstruction(
  way: OverpassConstructionRecord,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const placeClean = isUnknownStopLabel(way.name)
    ? lang === 'ta'
      ? 'பெயரிடப்படாத சாலைப் பகுதி'
      : 'Unnamed road section'
    : way.name;
  const fetchedTime = formatChennaiTime(way.fetchedAt, lang);

  if (lang === 'ta') {
    return {
      severity: 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: 'வரைபட சாலைப் பணி குறிப்பு',
      title: 'சாலை கட்டுமானப் பணி குறிக்கப்பட்டுள்ளது',
      whatHappened: `${placeClean} பகுதியில் சாலைப் பணி நடப்பதாக OpenStreetMap வரைபடத்தில் குறிக்கப்பட்டுள்ளது.`,
      whereItHappened: placeClean,
      journeyImpact: 'இந்தச் சாலையில் செல்லும் பேருந்துகள் மெதுவாகச் செல்லலாம் அல்லது வழிமாற்றம் இருக்கலாம். கூடுதல் பயண நேரம் தெரியவில்லை.',
      evidenceItems: [
        { label: 'சாலை', value: placeClean },
        { label: 'கடைசியாகச் சரிபார்த்த நேரம்', value: fetchedTime },
        { label: 'தரவு மூலம்', value: 'OpenStreetMap சாலைப் பணி குறிப்புகள்' },
      ],
      freshnessText: `${fetchedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
      certaintyLabel: 'சமூக வரைபடக் குறிப்பு (அதிகாரப்பூர்வ அறிவிப்பு அல்ல)',
      certaintyText: 'இது OpenStreetMap தன்னார்வலர்கள் குறித்த சாலைப் பணித் தகவல் — அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பு அல்ல.',
      uncertaintyNote: 'கட்டுமானப் பணி இப்போது நடக்கிறதா என்பதும் அது பேருந்துகளை எவ்வளவு தாமதப்படுத்தும் என்பதும் உறுதிப்படுத்தப்படவில்லை.',
      nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
      technicalDetails: [
        `OSM ${way.osmType}/${way.osmId} · highway=${way.highwayTag}${way.constructionTag ? ` · construction=${way.constructionTag}` : ''}`,
      ],
    };
  }

  return {
    severity: 'medium',
    confidenceTier: 'INFERRED',
    statusBadge: 'Mapped roadworks',
    title: 'Road construction is marked on map data',
    whatHappened: `OpenStreetMap marks ${placeClean} as undergoing road or construction work.`,
    whereItHappened: placeClean,
    journeyImpact: 'Buses using this road may slow down or detour. Exact extra travel time is unknown.',
    evidenceItems: [
      { label: 'Road', value: placeClean },
      { label: 'Last checked', value: fetchedTime },
      { label: 'Source', value: 'OpenStreetMap roadwork data' },
    ],
    freshnessText: `Checked at ${fetchedTime}`,
    certaintyLabel: 'Community map tag (not an official traffic alert)',
    certaintyText: 'This comes from OpenStreetMap roadwork tags rather than an official traffic police announcement.',
    uncertaintyNote: 'We cannot confirm whether active lane closures are occurring right now or how much delay to expect.',
    nextAction: 'Check alternative journeys',
    technicalDetails: [
      `OSM ${way.osmType}/${way.osmId} · highway=${way.highwayTag}${way.constructionTag ? ` · construction=${way.constructionTag}` : ''}`,
    ],
  };
}

export function explainRouteVerification(
  verification: RouteVerificationResult,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const checkedTime = formatChennaiTime(verification.verifiedAtIso, lang);
  const unavailableFriendly = verification.unavailableSources.map((s) =>
    explainUnavailableSourceNotice(s, lang)
  );
  const hasOfficial = verification.officialIncidentCount > 0;
  const hasTelemetry = verification.speedAnomalyCount > 0 || verification.busDeviationCount > 0;
  const hasOsm = verification.osmConstructionCount > 0;
  const isClear = verification.verdict === 'No disruption found in checked sources';
  const isInsufficient =
    verification.verdict === 'Insufficient data to verify route conditions' ||
    verification.confidenceTier === 'UNKNOWN';

  // Detect conflicting sources: e.g., live bus movement/slowdown flags an issue while official announcements report nothing
  const hasConflictingSignals =
    (!hasOfficial && (verification.busDeviationCount > 0 || verification.speedAnomalyCount > 0)) ||
    (hasOfficial && verification.speedAnomalyCount === 0 && verification.busDeviationCount === 0 && verification.checkedSources.some((s) => s.id === 'reclaim_road_speeds' && s.checked));

  const primarySignal: NormalizedDisruptionSignal | null =
    verification.matchedSignals.find((s) => s.kind === 'official_incident' || s.kind === 'metro_alert') ||
    verification.matchedSignals.find((s) => s.kind === 'bus_gps_deviation') ||
    verification.matchedSignals.find((s) => s.kind === 'road_speed_anomaly') ||
    verification.matchedSignals[0] ||
    null;

  const whereText = primarySignal
    ? isUnknownStopLabel(primarySignal.place)
      ? lang === 'ta'
        ? 'உங்கள் வழித்தடத்தின் ஒரு பகுதியில் (சரியான இடம் குறிப்பிடப்படவில்லை)'
        : 'On a section of your route (exact stop could not be identified)'
      : primarySignal.place
    : lang === 'ta'
      ? 'உங்கள் தேர்ந்தெடுக்கப்பட்ட பயண வழித்தடம் முழுவதும்'
      : 'Along your selected route';

  const evidenceItems: ExplanationEvidenceItem[] = [];
  if (verification.officialIncidentCount > 0) {
    evidenceItems.push({
      label: lang === 'ta' ? 'அதிகாரப்பூர்வ அறிவிப்புகள்' : 'Official announcements',
      value:
        lang === 'ta'
          ? `${verification.officialIncidentCount} தொடர்புடைய அறிவிப்பு`
          : `${verification.officialIncidentCount} matching alert${verification.officialIncidentCount > 1 ? 's' : ''}`,
    });
  }
  if (verification.busDeviationCount > 0) {
    evidenceItems.push({
      label: lang === 'ta' ? 'பேருந்து வழிமாற்ற அறிகுறி' : 'Bus detour signals',
      value:
        lang === 'ta'
          ? `${verification.busDeviationCount} பேருந்து வழிமாற்றம் (நேரலை GPS)`
          : `${verification.busDeviationCount} off-route bus signal${verification.busDeviationCount > 1 ? 's' : ''} (live GPS)`,
    });
  }
  if (verification.speedAnomalyCount > 0) {
    evidenceItems.push({
      label: lang === 'ta' ? 'மெதுவான சாலைப் பகுதிகள்' : 'Slower road sections',
      value:
        lang === 'ta'
          ? `${verification.speedAnomalyCount} பகுதியில் மெதுவான போக்குவரத்து`
          : `${verification.speedAnomalyCount} slower section${verification.speedAnomalyCount > 1 ? 's' : ''} (live bus speeds)`,
    });
  }
  if (verification.osmConstructionCount > 0) {
    evidenceItems.push({
      label: lang === 'ta' ? 'வரைபட சாலைப் பணிகள்' : 'Mapped roadworks',
      value:
        lang === 'ta'
          ? `${verification.osmConstructionCount} கட்டுமானப் பகுதி`
          : `${verification.osmConstructionCount} mapped construction area${verification.osmConstructionCount > 1 ? 's' : ''}`,
    });
  }
  evidenceItems.push({
    label: lang === 'ta' ? 'சரிபார்க்கப்பட்ட நேரம்' : 'Checked at',
    value: checkedTime,
  });

  const cert = explainConfidenceTier(verification.confidenceTier, lang, { isClear });

  const uncertaintyParts: string[] = [];
  if (unavailableFriendly.length > 0) {
    uncertaintyParts.push(unavailableFriendly[0]);
  }
  if (hasConflictingSignals && !hasOfficial && hasTelemetry) {
    uncertaintyParts.push(
      lang === 'ta'
        ? 'நேரலை பேருந்துத் தரவு சிக்கலைக் காட்டுகிறது, ஆனால் அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பு எதுவும் வெளியிடப்படவில்லை.'
        : 'Live bus data shows unusual conditions, but no official traffic announcement has been posted yet.'
    );
  } else if (hasOfficial && !hasTelemetry && !isInsufficient) {
    uncertaintyParts.push(
      lang === 'ta'
        ? 'அதிகாரப்பூர்வ அறிவிப்பு உள்ளது; ஆனால் தற்போதைய பேருந்து வேகத்தில் பெரிய தாமதம் பதிவாகவில்லை. கூடுதல் பயண நேரம் தெரியவில்லை.'
        : 'An official alert is active, though live bus speeds have not yet shown a severe slowdown. Exact extra travel time is unknown.'
    );
  } else if (!isClear && !isInsufficient) {
    uncertaintyParts.push(
      lang === 'ta'
        ? 'சரியான காரணமும் கூடுதல் பயண நேரமும் தெரியவில்லை.'
        : 'Exact cause and additional travel time are unknown.'
    );
  }
  if (isClear && unavailableFriendly.length === 0) {
    uncertaintyParts.push(
      lang === 'ta'
        ? 'அறிக்கையிடப்படாத உள்ளூர் சாலைப் பணிகள் அல்லது திடீர் நெரிசல் இதில் இல்லாமல் இருக்கலாம்.'
        : 'Unreported local roadworks or sudden traffic jams may still occur.'
    );
  }

  const technicalDetails = [
    ...verification.checkedSources.map(
      (s) => `${s.name}: ${s.status}${s.note ? ` (${s.note})` : ''}`
    ),
    ...verification.matchedSignals.slice(0, 4).map(
      (sig) => `[${sig.confidenceTier}] ${sig.title} — ${sig.sourceLabels.join(' + ')}`
    ),
  ];

  if (lang === 'ta') {
    if (isInsufficient) {
      return {
        severity: 'unknown',
        confidenceTier: 'UNKNOWN',
        statusBadge: 'சரிபார்க்க முடியவில்லை',
        title: 'இந்த வழியின் தற்போதைய நிலையைச் சரிபார்க்க முடியவில்லை',
        whatHappened:
          unavailableFriendly[0] ||
          'முக்கிய நேரலை போக்குவரத்துத் தரவுகள் இப்போது கிடைக்கவில்லை அல்லது புதுப்பிக்கப்படவில்லை.',
        whereItHappened: whereText,
        journeyImpact: 'சாலைகள் தெளிவாக இருக்கின்றனவா என்பதை இப்போது உறுதிப்படுத்த முடியாது. பயணத்திற்கு கூடுதல் நேரம் ஒதுக்கவும்.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' '),
        nextAction: 'பிறகு மீண்டும் சரிபார்க்கவும் அல்லது மாற்று வழிகளைப் பார்க்கவும்',
        technicalDetails,
      };
    }

    if (verification.verdict === 'Confirmed disruption') {
      return {
        severity: 'high',
        confidenceTier: 'CONFIRMED',
        statusBadge: 'உறுதிப்படுத்தப்பட்ட இடையூறு',
        title: 'உங்கள் வழியில் போக்குவரத்து இடையூறு உறுதிப்படுத்தப்பட்டுள்ளது',
        whatHappened:
          'அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பும் நேரலை பேருந்துத் தரவும் உங்கள் வழியில் இடையூறு இருப்பதை உறுதிப்படுத்துகின்றன.',
        whereItHappened: whereText,
        journeyImpact: 'உங்கள் பேருந்து தாமதமாக வரலாம் அல்லது மாற்று வழியில் செல்லலாம். மாற்று பயண வழியைக் கருத்தில் கொள்ளவும்.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' ') || null,
        nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
        sourceUrl: getSafeExternalUrl(primarySignal?.sourceUrl),
        technicalDetails,
      };
    }

    if (verification.verdict === 'Officially reported disruption') {
      return {
        severity: 'high',
        confidenceTier: 'REPORTED',
        statusBadge: 'அதிகாரப்பூர்வ அறிவிப்பு',
        title: 'உங்கள் வழியில் அதிகாரப்பூர்வ போக்குவரத்து எச்சரிக்கை உள்ளது',
        whatHappened: primarySignal
          ? `${whereText} பகுதியில் அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பு வெளியிடப்பட்டுள்ளது.`
          : 'உங்கள் வழியில் அதிகாரப்பூர்வ போக்குவரத்து இடையூறு அறிவிக்கப்பட்டுள்ளது.',
        whereItHappened: whereText,
        journeyImpact: 'பேருந்துகள் மாற்று வழியில் செல்லலாம் அல்லது வழக்கத்தை விட அதிக நேரம் ஆகலாம்.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' ') || null,
        nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
        sourceUrl: getSafeExternalUrl(primarySignal?.sourceUrl),
        technicalDetails,
      };
    }

    if (verification.verdict === 'Likely operational diversion') {
      return {
        severity: 'medium',
        confidenceTier: 'INFERRED',
        statusBadge: 'வழிமாற்றம் இருக்கலாம்',
        title: 'இந்த வழியில் பேருந்துகள் வேறு சாலையில் செல்வது போல் தெரிகிறது',
        whatHappened:
          'நேரலை பேருந்து இயக்கத்திலிருந்து பேருந்துகள் வழக்கமான பாதையை விட்டு விலகிச் செல்வது கண்டறியப்பட்டுள்ளது. இது அதிகாரப்பூர்வ அறிவிப்பால் உறுதிப்படுத்தப்படவில்லை.',
        whereItHappened: whereText,
        journeyImpact: 'சில வழக்கமான நிறுத்தங்கள் தவிர்க்கப்படலாம் அல்லது பயண நேரம் அதிகரிக்கலாம்.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' ') || null,
        nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
        technicalDetails,
      };
    }

    if (verification.verdict === 'Traffic congestion detected') {
      const segCount = verification.speedAnomalyCount;
      return {
        severity: 'medium',
        confidenceTier: 'INFERRED',
        statusBadge: 'மெதுவான போக்குவரத்து',
        title: 'உங்கள் வழியில் போக்குவரத்து வழக்கத்தை விட மெதுவாக உள்ளது',
        whatHappened: `உங்கள் வழியின் ${segCount} பகுதியில் போக்குவரத்து வழக்கத்தை விட மெதுவாக நகர்கிறது. நேரலை பேருந்துத் தரவின்படி தாமதம் ஏற்படலாம்.`,
        whereItHappened: whereText,
        journeyImpact: 'உங்கள் பயணம் திட்டமிட்ட நேரத்தை விட அதிக நேரம் எடுக்கலாம். கூடுதல் பயண நேரம் தெரியவில்லை.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' ') || null,
        nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
        technicalDetails,
      };
    }

    if (verification.verdict === 'Possible disruption' || hasOsm) {
      return {
        severity: 'medium',
        confidenceTier: 'INFERRED',
        statusBadge: 'சாலைப் பணி இருக்கலாம்',
        title: 'உங்கள் வழியில் சாலைப் பணி குறிக்கப்பட்டுள்ளது',
        whatHappened: 'வரைபடத் தரவில் இந்த வழித்தடத்தில் சாலை அல்லது கட்டுமானப் பணி குறிக்கப்பட்டுள்ளது.',
        whereItHappened: whereText,
        journeyImpact: 'பேருந்துகள் மெதுவாகச் செல்லலாம் அல்லது உள்ளூர் வழிமாற்றம் இருக்கலாம்.',
        evidenceItems,
        freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
        certaintyLabel: cert.label,
        certaintyText: cert.explanation,
        uncertaintyNote: uncertaintyParts.join(' ') || null,
        nextAction: 'மாற்று வழிகளைப் பார்க்கவும்',
        technicalDetails,
      };
    }

    return {
      severity: unavailableFriendly.length > 0 ? 'info' : 'clear',
      confidenceTier: verification.confidenceTier,
      statusBadge:
        unavailableFriendly.length > 0
          ? 'கிடைத்த தரவுகளில் இடையூறு இல்லை'
          : 'சரிபார்க்கப்பட்ட மூலங்களில் இடையூறு இல்லை',
      title:
        unavailableFriendly.length > 0
          ? 'கிடைத்த தரவுகளில் இடையூறு இல்லை (சில மூலங்கள் கிடைக்கவில்லை)'
          : 'சரிபார்க்கப்பட்ட மூலங்களில் இடையூறு எதுவும் இல்லை',
      whatHappened:
        unavailableFriendly.length > 0
          ? 'கிடைக்கக்கூடிய நேரலைத் தரவுகளில் இடையூறு எதுவும் பதிவாகவில்லை, ஆனால் சில தரவு மூலங்களை இப்போது சரிபார்க்க முடியவில்லை.'
          : 'அதிகாரப்பூர்வ அறிவிப்புகள் மற்றும் நேரலை பேருந்துத் தரவுகளில் இந்த வழியில் இடையூறு எதுவும் இல்லை.',
      whereItHappened: whereText,
      journeyImpact: 'தற்போதைக்கு உங்கள் திட்டமிட்ட பயணத்தைத் தொடரலாம்.',
      evidenceItems,
      freshnessText: `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: null,
      technicalDetails,
    };
  }

  // English explanations
  if (isInsufficient) {
    return {
      severity: 'unknown',
      confidenceTier: 'UNKNOWN',
      statusBadge: 'Could not verify',
      title: "We couldn't fully check this route right now",
      whatHappened:
        unavailableFriendly[0] ||
        'Key live traffic or bus tracking sources are currently unavailable or outdated.',
      whereItHappened: whereText,
      journeyImpact:
        "We can't confirm whether this route is clear. Allow extra time or check conditions at your stop.",
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      technicalDetails,
    };
  }

  if (verification.verdict === 'Confirmed disruption') {
    return {
      severity: 'high',
      confidenceTier: 'CONFIRMED',
      statusBadge: 'Confirmed disruption',
      title: 'Disruption confirmed on your route',
      whatHappened:
        'Both an official traffic announcement and live bus data show a disruption affecting this route.',
      whereItHappened: whereText,
      journeyImpact:
        'Your bus may be delayed or taking a detour. We recommend checking alternative journeys.',
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      sourceUrl: getSafeExternalUrl(primarySignal?.sourceUrl),
      technicalDetails,
    };
  }

  if (verification.verdict === 'Officially reported disruption') {
    return {
      severity: 'high',
      confidenceTier: 'REPORTED',
      statusBadge: 'Official alert',
      title: 'Official traffic disruption reported on your route',
      whatHappened:
        'Traffic or transit authorities have published an active disruption alert along part of this journey.',
      whereItHappened: whereText,
      journeyImpact:
        'Your bus may be diverted or take longer than scheduled. Exact extra travel time is unknown.',
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      sourceUrl: getSafeExternalUrl(primarySignal?.sourceUrl),
      technicalDetails,
    };
  }

  if (verification.verdict === 'Likely operational diversion') {
    return {
      severity: 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: 'Possible bus detour',
      title: 'Buses on this route appear to be detouring',
      whatHappened:
        'Detected from live bus movement. Buses are traveling away from their normal road, though this has not been confirmed by an official traffic announcement.',
      whereItHappened: whereText,
      journeyImpact:
        'Your bus may skip regular stops or take extra time. Exact cause and delay time are unknown.',
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      technicalDetails,
    };
  }

  if (verification.verdict === 'Traffic congestion detected') {
    const segCount = verification.speedAnomalyCount;
    return {
      severity: 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: 'Slower traffic',
      title: 'Traffic is slower than usual',
      whatHappened:
        segCount === 1
          ? 'Traffic is moving slower than usual on one section of your route. Live bus data suggests you may experience a delay.'
          : `Traffic is moving slower than usual on ${segCount} sections of your route. Live bus data suggests you may experience a delay.`,
      whereItHappened: whereText,
      journeyImpact: 'Your journey may take longer than scheduled. Exact additional travel time is unknown.',
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      technicalDetails,
    };
  }

  if (verification.verdict === 'Possible disruption' || hasOsm) {
    return {
      severity: 'medium',
      confidenceTier: 'INFERRED',
      statusBadge: 'Mapped roadworks',
      title: 'Roadworks are marked along this route',
      whatHappened:
        'Map data marks construction or roadworks on a road used by this journey. No official bus detour has been announced.',
      whereItHappened: whereText,
      journeyImpact: 'Traffic may move slower near the work zone. Exact delay time is unknown.',
      evidenceItems,
      freshnessText: `Checked at ${checkedTime}`,
      certaintyLabel: cert.label,
      certaintyText: cert.explanation,
      uncertaintyNote: uncertaintyParts.join(' ') || null,
      nextAction: 'Check alternative journeys',
      technicalDetails,
    };
  }

  return {
    severity: unavailableFriendly.length > 0 ? 'info' : 'clear',
    confidenceTier: verification.confidenceTier,
    statusBadge:
      unavailableFriendly.length > 0 ? 'No issues in available data' : 'No issues found',
    title:
      unavailableFriendly.length > 0
        ? 'No issues found in available sources'
        : 'No disruptions found in checked sources',
    whatHappened:
      unavailableFriendly.length > 0
        ? 'Nothing unusual appeared in the live sources we could check, though one or more sources could not be reached.'
        : 'Official announcements and live bus data do not show any active disruptions along this route right now.',
    whereItHappened: whereText,
    journeyImpact: 'You can continue with this journey as planned, while keeping an eye on live updates.',
    evidenceItems,
    freshnessText: `Checked at ${checkedTime}`,
    certaintyLabel: cert.label,
    certaintyText: cert.explanation,
    uncertaintyNote: uncertaintyParts.join(' ') || null,
    nextAction: null,
    technicalDetails,
  };
}

export function explainAlternativeCode(
  code: AlternativeVerificationCode,
  lang: SupportedLang = 'en'
): { badge: string; headline: string; severity: ExplanationSeverity; actionLabel: string } {
  if (lang === 'ta') {
    switch (code) {
      case 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES':
        return {
          badge: 'சரிபார்க்கப்பட்ட மூலங்களில் தெளிவாக உள்ளது',
          headline: 'சரிபார்க்கப்பட்ட நேரலைத் தரவுகளில் இந்த வழியில் இடையூறு இல்லை.',
          severity: 'clear',
          actionLabel: 'இந்த வழிக்கு மாறவும்',
        };
      case 'KNOWN_DISRUPTION':
        return {
          badge: 'இடையூறு பதிவாகியுள்ளது',
          headline: 'இந்த மாற்று வழியும் அறியப்பட்ட போக்குவரத்து இடையூறால் பாதிக்கப்படுகிறது.',
          severity: 'high',
          actionLabel: 'அபாயத்துடன் மாறவும்',
        };
      case 'LIKELY_DISRUPTION':
        return {
          badge: 'தாமதம் அல்லது வழிமாற்றம் இருக்கலாம்',
          headline: 'நேரலை பேருந்துத் தரவின்படி இந்த வழியிலும் நெரிசல் அல்லது வழிமாற்றம் இருக்கலாம்.',
          severity: 'medium',
          actionLabel: 'எச்சரிக்கையுடன் மாறவும்',
        };
      case 'UNVERIFIED_INSUFFICIENT_COVERAGE':
        return {
          badge: 'பகுதியளவே சரிபார்க்கப்பட்டது',
          headline: 'இந்த வழியின் சில பகுதிகளுக்கு போதுமான நேரலைத் தரவு இல்லை.',
          severity: 'medium',
          actionLabel: 'முழு தரவின்றி மாறவும்',
        };
      case 'STALE_SOURCE_UNAVAILABLE':
        return {
          badge: 'சரிபார்க்க முடியவில்லை',
          headline: 'போக்குவரத்துத் தரவு புதுப்பிக்கப்படாததால் இந்த வழியை உறுதிப்படுத்த முடியவில்லை.',
          severity: 'unknown',
          actionLabel: 'உறுதிப்படுத்தாமல் மாறவும்',
        };
    }
  }

  switch (code) {
    case 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES':
      return {
        badge: 'Clear in checked sources',
        headline: 'No disruptions were found along this route in our checked live sources.',
        severity: 'clear',
        actionLabel: 'Switch to this journey',
      };
    case 'KNOWN_DISRUPTION':
      return {
        badge: 'Known disruption',
        headline: 'This option also passes through a known traffic or transit disruption.',
        severity: 'high',
        actionLabel: 'Switch anyway (known issue)',
      };
    case 'LIKELY_DISRUPTION':
      return {
        badge: 'Possible slowdown or detour',
        headline: 'Live bus data suggests slower traffic or a possible detour on this option too.',
        severity: 'medium',
        actionLabel: 'Switch anyway (possible delay)',
      };
    case 'UNVERIFIED_INSUFFICIENT_COVERAGE':
      return {
        badge: 'Partially checked',
        headline: 'No disruptions were found, but parts of this route could not be checked.',
        severity: 'medium',
        actionLabel: 'Switch anyway (partially checked)',
      };
    case 'STALE_SOURCE_UNAVAILABLE':
      return {
        badge: 'Could not verify',
        headline: 'Traffic sources are outdated or unavailable, so we cannot confirm this option is clear.',
        severity: 'unknown',
        actionLabel: 'Switch anyway (unverified)',
      };
  }
}

export function explainAlternativeCandidate(
  alt: VerifiedAlternativeOption,
  lang: SupportedLang = 'en'
): PassengerExplanation {
  const code = alt.verificationCode || 'UNVERIFIED_INSUFFICIENT_COVERAGE';
  const meta = explainAlternativeCode(code, lang);
  const ver = alt.verification;
  const checkedTime = formatChennaiTime(ver?.verifiedAtIso, lang);

  const deltaText =
    lang === 'ta'
      ? alt.deltaMinutesVsOriginal === 0
        ? 'அதே வருகை நேரம்'
        : alt.deltaMinutesVsOriginal > 0
          ? `அசல் பயணத்தை விட +${alt.deltaMinutesVsOriginal} நிமிடம் அதிகம்`
          : `அசல் பயணத்தை விட ${Math.abs(alt.deltaMinutesVsOriginal)} நிமிடம் விரைவு`
      : alt.deltaMinutesVsOriginal === 0
        ? 'Same scheduled arrival time as your current journey'
        : alt.deltaMinutesVsOriginal > 0
          ? `${alt.deltaMinutesVsOriginal} min later than your current scheduled arrival`
          : `${Math.abs(alt.deltaMinutesVsOriginal)} min earlier than your current scheduled arrival`;

  const degradedNames = (ver?.sourceAvailability.degradedSources || []).map((s) =>
    explainUnavailableSourceNotice(s, lang)
  );
  const uncertaintyParts: string[] = [];
  if (ver && ver.unverifiedSegments.length > 0) {
    uncertaintyParts.push(...ver.unverifiedSegments.slice(0, 2));
  }
  if (degradedNames.length > 0) {
    uncertaintyParts.push(degradedNames[0]);
  }
  if (code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES' && uncertaintyParts.length === 0) {
    uncertaintyParts.push(
      lang === 'ta'
        ? 'இது சரிபார்க்கப்பட்ட தரவுகளின் அடிப்படையில் மட்டுமே; அறிவிக்கப்படாத உள்ளூர் தாமதங்கள் இருக்கலாம்.'
        : 'Cleared only within checked sources; unreported local delays are still possible.'
    );
  }

  const evidenceItems: ExplanationEvidenceItem[] = [];
  if (ver) {
    evidenceItems.push({
      label: lang === 'ta' ? 'வழித்தடப் பொருத்தம்' : 'Routes checked',
      value:
        lang === 'ta'
          ? `${ver.routeMappingCoverage.mappedBusLegs}/${ver.routeMappingCoverage.totalBusLegs} பேருந்து பகுதிகள்`
          : `${ver.routeMappingCoverage.mappedBusLegs} of ${ver.routeMappingCoverage.totalBusLegs} bus legs matched`,
    });
    evidenceItems.push({
      label: lang === 'ta' ? 'சாலை வேகத் தரவு' : 'Road-speed coverage',
      value:
        lang === 'ta'
          ? `${ver.roadSpeedEvidence.checkedSegmentsCount} சாலைப் பகுதிகள் சரிபார்க்கப்பட்டன`
          : `${ver.roadSpeedEvidence.checkedSegmentsCount} road section${ver.roadSpeedEvidence.checkedSegmentsCount === 1 ? '' : 's'} checked`,
    });
    evidenceItems.push({
      label: lang === 'ta' ? 'கிடைத்த தரவு மூலங்கள்' : 'Sources checked',
      value: `${ver.sourceAvailability.availableSources.length}/${ver.sourceFreshness.length}`,
    });
    evidenceItems.push({
      label: lang === 'ta' ? 'சரிபார்க்கப்பட்ட நேரம்' : 'Checked at',
      value: checkedTime,
    });
  }

  const confidenceTier: SignalConfidenceTier =
    code === 'KNOWN_DISRUPTION'
      ? 'REPORTED'
      : code === 'LIKELY_DISRUPTION'
        ? 'INFERRED'
        : code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES'
          ? 'REPORTED'
          : 'UNKNOWN';

  const cert = explainConfidenceTier(confidenceTier, lang, {
    isClear: code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES',
  });

  return {
    severity: meta.severity,
    confidenceTier,
    statusBadge: meta.badge,
    title: meta.headline,
    whatHappened:
      ver && ver.knownConflicts.length > 0
        ? ver.knownConflicts[0]
        : meta.headline,
    whereItHappened:
      lang === 'ta'
        ? `${alt.replanOriginName} நிறுத்தத்திலிருந்து புறப்படும் வழி`
        : `Starting from ${alt.replanOriginName}`,
    journeyImpact: deltaText,
    evidenceItems,
    freshnessText:
      lang === 'ta' ? `${checkedTime} மணிக்குச் சரிபார்க்கப்பட்டது` : `Checked at ${checkedTime}`,
    certaintyLabel: cert.label,
    certaintyText: cert.explanation,
    uncertaintyNote: uncertaintyParts.join(' ') || null,
    nextAction: meta.actionLabel,
    technicalDetails: ver
      ? [
          `Code: ${code}`,
          `Detailed shapes: ${ver.geometrySummary.legsWithDetailedShape}/${ver.geometrySummary.busLegsCount} bus legs`,
          ...ver.sourceFreshness.map((s) => `${s.name}: ${s.status}`),
        ]
      : undefined,
  };
}

export function explainCityRoadSpeed(
  summary: TrafficSpeedSummary | null,
  lang: SupportedLang = 'en'
): { headline: string; detail: string; status: DataStatus } {
  if (!summary || summary.medianKmphNow === null) {
    return {
      headline:
        lang === 'ta'
          ? 'சென்னை சாலை வேகத் தரவு இப்போது கிடைக்கவில்லை'
          : 'Chennai bus road-speed data is currently unavailable',
      detail:
        lang === 'ta'
          ? 'நேரலை பேருந்து வேகத் தரவு திரும்பியதும் காட்டப்படும்.'
          : 'We will show citywide traffic pace again once live bus speeds reconnect.',
      status: summary?.status || 'UNAVAILABLE',
    };
  }
  const speed = summary.medianKmphNow;
  const paceEn =
    speed < 15
      ? 'Heavy citywide traffic — buses are moving slowly across Chennai.'
      : speed < 21
        ? 'Moderate citywide traffic — buses are moving at a steady urban pace.'
        : 'Buses are moving smoothly across most of Chennai right now.';
  const paceTa =
    speed < 15
      ? 'சென்னையில் போக்குவரத்து நெரிசல் அதிகம் — பேருந்துகள் மெதுவாக நகர்கின்றன.'
      : speed < 21
        ? 'சென்னையில் மிதமான போக்குவரத்து — பேருந்துகள் சாதாரண வேகத்தில் செல்கின்றன.'
        : 'சென்னையின் பெரும்பாலான பகுதிகளில் பேருந்துகள் சீராக இயங்குகின்றன.';

  return {
    headline: lang === 'ta' ? paceTa : paceEn,
    detail:
      lang === 'ta'
        ? `சராசரி பேருந்து வேகம்: ${speed} km/h (கடந்த ${summary.nowWindowMin ?? 60} நிமிடங்களில்)`
        : `Typical bus speed right now: ${speed} km/h (past ${summary.nowWindowMin ?? 60} min)`,
    status: summary.status,
  };
}

export function explainIncidentFeedSummary(
  feedStatus: IncidentFeedFreshnessStatus,
  lang: SupportedLang = 'en'
): { badge: string; summary: string; freshnessNote: string } {
  const mapped = explainFeedStatus(feedStatus.feedStatus, lang);
  const lastPoll = formatChennaiTime(feedStatus.lastSuccessfulPollIso, lang);

  if (lang === 'ta') {
    return {
      badge: mapped.shortLabel,
      summary: mapped.explanation,
      freshnessNote: feedStatus.lastSuccessfulPollIso
        ? `கடைசியாகச் சரிபார்க்கப்பட்டது: ${lastPoll}`
        : 'இன்னும் சரிபார்க்கப்படவில்லை',
    };
  }
  return {
    badge: mapped.shortLabel,
    summary: mapped.explanation,
    freshnessNote: feedStatus.lastSuccessfulPollIso
      ? `Last checked at ${lastPoll}`
      : 'Not checked yet',
  };
}

/**
 * Deterministic safety guardrail validator.
 * Verifies that any passenger-facing explanation strictly adheres to the supplied evidence
 * and never invents delays, upgrades inferred signals to official, or falsely claims clear
 * when data is missing or degraded.
 */
export function validateExplanationFidelity(
  explanation: PassengerExplanation,
  constraints: {
    hasKnownDelayMinutes?: boolean;
    isInferredOnly?: boolean;
    isSourceDegradedOrUnavailable?: boolean;
    hasActiveDisruption?: boolean;
  }
): { valid: boolean; violations: string[] } {
  const violations: string[] = [];
  const combined = `${explanation.title} ${explanation.whatHappened} ${explanation.journeyImpact} ${explanation.certaintyText}`.toLowerCase();

  if (constraints.hasKnownDelayMinutes === false) {
    // Must not invent concrete delay durations like "15 minute delay" or "delayed by 10 min"
    if (/\b\d+\s*(min|minute|minutes|hr|hour|hours)\s*(delay|late|extra|longer)\b/i.test(combined) ||
        /\bdelayed\s+by\s+\d+/i.test(combined)) {
      violations.push('Explanation invented a specific delay duration without supporting evidence.');
    }
  }

  if (constraints.isInferredOnly) {
    if (
      explanation.confidenceTier === 'CONFIRMED' ||
      explanation.confidenceTier === 'REPORTED' ||
      /\bofficially\s+(confirmed|announced|diverted)\b/i.test(combined)
    ) {
      violations.push('Explanation upgraded an inferred signal to official or confirmed.');
    }
  }

  if (constraints.isSourceDegradedOrUnavailable) {
    const clearClaimPattern = /\b(route is clear|roads are clear|guaranteed clear|no disruptions exist)\b/gi;
    let hasFalseClearClaim = false;
    for (const match of combined.matchAll(clearClaimPattern)) {
      const idx = match.index ?? 0;
      const prefix = combined.slice(Math.max(0, idx - 45), idx);
      const isNegatedUncertainty = /\b(not|cannot|can't|couldn't|unable|whether)\b/.test(prefix);
      if (!isNegatedUncertainty) {
        hasFalseClearClaim = true;
        break;
      }
    }
    if (explanation.severity === 'clear' || hasFalseClearClaim) {
      violations.push('Explanation claimed route is clear while sources are degraded or unavailable.');
    }
  }

  if (constraints.hasActiveDisruption) {
    if (explanation.severity === 'clear') {
      violations.push('Explanation reported clear severity despite an active disruption.');
    }
  }

  return { valid: violations.length === 0, violations };
}
