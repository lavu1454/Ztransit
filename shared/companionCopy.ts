import type {
  CompanionBoardingCandidate,
  CompanionPositionMethod,
  CompanionSnapshot,
  CompanionWarning,
  SupportedLang,
  TrackingConfidenceLevel,
} from './types.ts';

/**
 * Central plain-language copy layer for Live Journey Companion (Section 11).
 * Rules enforced on every passenger sentence:
 * - Short sentences (< 25 words max, target avg < 20 words), active voice.
 * - Zero technical jargon (no GTFS, protobuf, trip_id, headsign, confidence score, raw IDs, coords).
 * - 12-hour IST clock times with AM/PM.
 * - Honest uncertainty: never pretend scheduled or inferred data is live GPS.
 */

export function formatClock12h(hhmm: string | null | undefined): string {
  if (!hhmm) return '';
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!m) return hhmm;
  const h24 = Number(m[1]) % 24;
  const min = m[2];
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${suffix}`;
}

export function formatFixAgePlain(ageSec: number | null | undefined, lang: SupportedLang): string {
  if (ageSec == null || !Number.isFinite(ageSec)) {
    return lang === 'ta' ? 'நேரலை நேரம் தெரியவில்லை' : 'Live time unavailable';
  }
  const s = Math.max(0, Math.round(ageSec));
  if (s < 60) {
    return lang === 'ta' ? `${s} வினாடி முன்` : `${s} seconds ago`;
  }
  const min = Math.round(s / 60);
  if (lang === 'ta') {
    return `${min} நிமிடம் முன்`;
  }
  return min === 1 ? '1 minute ago' : `${min} minutes ago`;
}

export function formatDelayPlain(delaySec: number | null | undefined, lang: SupportedLang): string | null {
  if (delaySec == null || !Number.isFinite(delaySec)) return null;
  const min = Math.round(delaySec / 60);
  if (Math.abs(min) < 2) {
    return lang === 'ta' ? 'நேரத்திற்கு வருகிறது' : 'on time';
  }
  if (min > 0) {
    return lang === 'ta' ? `சுமார் ${min} நிமிடம் தாமதம்` : `about ${min} min late`;
  }
  const early = Math.abs(min);
  return lang === 'ta' ? `சுமார் ${early} நிமிடம் முன்` : `about ${early} min early`;
}

export function describeTrackingConfidence(
  level: TrackingConfidenceLevel,
  fixAgeSec: number | null,
  routeName: string | null,
  nextInMin: number | null,
  lang: SupportedLang
): { badge: string; line: string } {
  const ageText = formatFixAgePlain(fixAgeSec, lang);
  const route = routeName || (lang === 'ta' ? 'இந்த வழி' : 'this route');

  if (lang === 'ta') {
    switch (level) {
      case 'HIGH':
        return {
          badge: 'நேரலை',
          line: `உங்கள் பேருந்தைக் கண்காணிக்கிறோம் · ${ageText} புதுப்பிக்கப்பட்டது.`,
        };
      case 'MEDIUM':
        return {
          badge: 'பழைய நேரலை',
          line: `${ageText} கடைசியாகத் தெரிந்தது. நேரக் கணிப்பு மாறலாம்.`,
        };
      case 'LOW':
        return {
          badge: 'எதிர்பார்க்கப்படும் நேரம்',
          line:
            nextInMin != null
              ? `வழி ${route} பேருந்து சுமார் ${nextInMin} நிமிடத்தில் வரலாம்.`
              : `வழி ${route} பேருந்து இயக்கத்தில் உள்ளது. உங்கள் பயணத்துடன் இணைக்க முடியவில்லை.`,
        };
      case 'NONE':
        return {
          badge: 'அட்டவணை',
          line: 'நேரலைத் தரவு கிடைக்கவில்லை. அட்டவணை நேரத்தைக் காட்டுகிறோம்.',
        };
    }
  }

  switch (level) {
    case 'HIGH':
      return {
        badge: 'Live',
        line: `Tracking your bus · updated ${ageText}.`,
      };
    case 'MEDIUM':
      return {
        badge: 'Delayed update',
        line: `Last seen ${ageText}. Position may have changed.`,
      };
    case 'LOW':
      return {
        badge: 'Expected',
        line:
          nextInMin != null
            ? `A bus on route ${route} is about ${nextInMin} min away.`
            : `A bus on route ${route}. We can't link it to your timetable trip.`,
      };
    case 'NONE':
      return {
        badge: 'Timetable',
        line: 'Live tracking is not available. Showing the timetable instead.',
      };
  }
}

export function describePositionMethod(
  method: CompanionPositionMethod,
  lang: SupportedLang
): string {
  if (lang === 'ta') {
    switch (method) {
      case 'PASSENGER_GPS':
        return 'உங்கள் தொலைபேசி இருப்பிடம் மூலம்';
      case 'BOUND_BUS':
        return 'நீங்கள் ஏறிய பேருந்தின் நேரலைத் தரவு மூலம்';
      case 'MANUAL_STOP':
        return 'நீங்கள் தேர்ந்தெடுத்த நிறுத்தம் மூலம்';
      case 'SCHEDULE_ONLY':
        return 'அட்டவணை நேரத்தின் அடிப்படையில்';
    }
  }
  switch (method) {
    case 'PASSENGER_GPS':
      return 'Using your phone location';
    case 'BOUND_BUS':
      return 'Using live updates from your bus';
    case 'MANUAL_STOP':
      return 'Using the stop you picked';
    case 'SCHEDULE_ONLY':
      return 'Using the published timetable';
  }
}

export function describeGlanceInstruction(
  snapshot: CompanionSnapshot,
  lang: SupportedLang
): {
  headline: string;
  subline: string;
  primaryActionLabel: string | null;
  primaryActionKind:
    | 'AT_STOP'
    | 'BOARD_BUS'
    | 'VIEW_ALTERNATIVES'
    | 'NEXT_LEG'
    | 'FINISH_TRIP'
    | 'PICK_STOP'
    | null;
} {
  const { stepState, state } = snapshot.journey;
  const leg = snapshot.activeLeg;
  const route = leg?.routeShortName || (lang === 'ta' ? 'பேருந்து' : 'bus');
  const boardStop = leg?.boardStopName || (lang === 'ta' ? 'உங்கள் நிறுத்தம்' : 'your stop');
  const alightStop = leg?.alightStopName || (lang === 'ta' ? 'இறங்கும் நிறுத்தம்' : 'your stop');
  const rem = snapshot.progress.remainingStops;

  if (state === 'COMPLETED' || stepState === 'ARRIVED') {
    return lang === 'ta'
      ? {
          headline: `${snapshot.journey.destination.name} சேர்ந்துவிட்டீர்கள்.`,
          subline: 'பயணக் கண்காணிப்பு நிறுத்தப்பட்டது. இனிய நாள் அமையட்டும்.',
          primaryActionLabel: null,
          primaryActionKind: null,
        }
      : {
          headline: `You have arrived at ${snapshot.journey.destination.name}.`,
          subline: 'Live tracking and alerts have stopped.',
          primaryActionLabel: null,
          primaryActionKind: null,
        };
  }

  if (state === 'CANCELLED' || state === 'EXPIRED') {
    return lang === 'ta'
      ? {
          headline: 'இந்தப் பயணக் கண்காணிப்பு முடிந்தது.',
          subline: 'நேரலைத் தகவலும் எச்சரிக்கைகளும் நிறுத்தப்பட்டன.',
          primaryActionLabel: null,
          primaryActionKind: null,
        }
      : {
          headline: 'This journey is no longer active.',
          subline: 'Live tracking and alerts have stopped.',
          primaryActionLabel: null,
          primaryActionKind: null,
        };
  }

  if (stepState === 'DISRUPTED') {
    return lang === 'ta'
      ? {
          headline: 'உங்கள் வழியில் இடையூறு இருக்கலாம்.',
          subline: 'தாமத நேரம் தெரியவில்லை. மாற்று பேருந்து வழிகளைப் பாருங்கள்.',
          primaryActionLabel: 'மாற்று வழிகளைப் பார்க்க',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        }
      : {
          headline: 'Possible disruption ahead on your journey.',
          subline: 'Delay is unknown. Check safe alternative buses now.',
          primaryActionLabel: 'View alternatives',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        };
  }

  if (stepState === 'CONNECTION_AT_RISK') {
    return lang === 'ta'
      ? {
          headline: 'அடுத்த பேருந்து மாறுவது தாமதமாகலாம்.',
          subline: 'மாற்று பேருந்து அல்லது அடுத்த நேரத்தைப் பாருங்கள்.',
          primaryActionLabel: 'மாற்று வழிகளைப் பார்க்க',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        }
      : {
          headline: 'Your next bus connection may be tight.',
          subline: 'Check the next bus or a better alternative now.',
          primaryActionLabel: 'View alternatives',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        };
  }

  if (stepState === 'MISSED_BUS') {
    return lang === 'ta'
      ? {
          headline: `${route} பேருந்து கடந்து சென்றது போல் தெரிகிறது.`,
          subline: 'கீழே உள்ள அடுத்த பேருந்தையோ மாற்று வழியையோ தேர்வு செய்யுங்கள்.',
          primaryActionLabel: 'மாற்று வழிகளைப் பார்க்க',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        }
      : {
          headline: `You may have missed bus ${route}.`,
          subline: 'Pick the next bus below or check alternatives.',
          primaryActionLabel: 'View alternatives',
          primaryActionKind: 'VIEW_ALTERNATIVES',
        };
  }

  if (stepState === 'TRACKING_LOST') {
    return lang === 'ta'
      ? {
          headline: 'பேருந்து நேரலைத் தரவு இப்போது கிடைக்கவில்லை.',
          subline: 'நீங்கள் இருக்கும் நிறுத்தத்தைத் தேர்ந்தெடுத்து பயணத்தைத் தொடரலாம்.',
          primaryActionLabel: 'என் நிறுத்தத்தைத் தேர்வு செய்க',
          primaryActionKind: 'PICK_STOP',
        }
      : {
          headline: 'Live updates paused for your bus.',
          subline: 'Pick your current stop below to keep tracking.',
          primaryActionLabel: 'Pick my stop',
          primaryActionKind: 'PICK_STOP',
        };
  }

  if (stepState === 'AT_ALIGHT_STOP') {
    const hasMoreLegs = (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1);
    if (hasMoreLegs) {
      return lang === 'ta'
        ? {
            headline: `${alightStop} நிறுத்தத்தில் இறங்குங்கள்.`,
            subline: 'அடுத்த பேருந்துக்கு மாறத் தயாராகுங்கள்.',
            primaryActionLabel: 'அடுத்த பேருந்து பகுதிக்குச் செல்ல',
            primaryActionKind: 'NEXT_LEG',
          }
        : {
            headline: `Get off now at ${alightStop}.`,
            subline: 'Move to your next boarding stop.',
            primaryActionLabel: 'Continue to next bus',
            primaryActionKind: 'NEXT_LEG',
          };
    }
    return lang === 'ta'
      ? {
          headline: `${alightStop} நிறுத்தத்தில் இறங்குங்கள்.`,
          subline: 'உங்கள் இறுதி நிறுத்தம் வந்துவிட்டது.',
          primaryActionLabel: 'பயணத்தை முடிக்க',
          primaryActionKind: 'FINISH_TRIP',
        }
      : {
          headline: `Get off now at ${alightStop}.`,
          subline: 'You have reached your stop.',
          primaryActionLabel: 'End journey',
          primaryActionKind: 'FINISH_TRIP',
        };
  }

  if (stepState === 'APPROACHING_ALIGHT') {
    return lang === 'ta'
      ? {
          headline: `${alightStop} விரைவில் வருகிறது. இறங்கத் தயாராகுங்கள்.`,
          subline:
            rem === 1
              ? 'அடுத்த நிறுத்தத்தில் இறங்க வேண்டும்.'
              : rem != null
                ? `இன்னும் ${rem} நிறுத்தங்கள் உள்ளன.`
                : 'விரைவில் இறங்கத் தயாராகுங்கள்.',
          primaryActionLabel: 'இறங்கிவிட்டேன்',
          primaryActionKind:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1) ? 'NEXT_LEG' : 'FINISH_TRIP',
        }
      : {
          headline: `Get ready to get off at ${alightStop}.`,
          subline:
            rem === 1
              ? 'Your stop is the very next stop.'
              : rem != null
                ? `${rem} stops to go before you get off.`
                : 'Your stop is coming up soon.',
          primaryActionLabel:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1)
              ? 'Continue to next bus'
              : 'I got off — end trip',
          primaryActionKind:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1) ? 'NEXT_LEG' : 'FINISH_TRIP',
        };
  }

  if (stepState === 'BOARDED' || stepState === 'IN_TRANSIT') {
    return lang === 'ta'
      ? {
          headline: `பேருந்து ${route}-ல் பயணிக்கிறீர்கள். ${alightStop}-ல் இறங்குங்கள்.`,
          subline:
            rem != null
              ? `இன்னும் ${rem} நிறுத்தங்கள் உள்ளன.`
              : 'உங்கள் நிறுத்தம் அருகில் வந்ததும் அறிவிப்போம்.',
          primaryActionLabel:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1)
              ? 'அடுத்த பேருந்துக்கு மாறுகிறேன்'
              : 'சேர்ந்துவிட்டேன்',
          primaryActionKind:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1) ? 'NEXT_LEG' : 'FINISH_TRIP',
        }
      : {
          headline: `Stay on bus ${route} until ${alightStop}.`,
          subline:
            rem != null
              ? `${rem} stops to go.`
              : 'We will alert you before your stop.',
          primaryActionLabel:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1)
              ? 'Continue to next bus'
              : 'I arrived — end trip',
          primaryActionKind:
            (leg?.busLegNumber ?? 1) < (leg?.totalBusLegs ?? 1) ? 'NEXT_LEG' : 'FINISH_TRIP',
        };
  }

  if (stepState === 'WAITING_AT_STOP') {
    return lang === 'ta'
      ? {
          headline: `${boardStop} நிறுத்தத்தில் பேருந்து ${route}-க்காக காத்திருங்கள்.`,
          subline: 'நீங்கள் ஏறிய பேருந்தைக் கீழே தேர்வு செய்யுங்கள்.',
          primaryActionLabel: 'நான் பேருந்தில் ஏறிவிட்டேன்',
          primaryActionKind: 'BOARD_BUS',
        }
      : {
          headline: `Wait for bus ${route} at ${boardStop}.`,
          subline: 'Pick the bus you board below for live tracking.',
          primaryActionLabel: "I'm on the bus",
          primaryActionKind: 'BOARD_BUS',
        };
  }

  // Default: PRE_BOARDING
  return lang === 'ta'
    ? {
        headline: `${boardStop} நிறுத்தத்தில் பேருந்து ${route}-ல் ஏறுங்கள்.`,
        subline: 'நிறுத்தத்தை அடைந்ததும் கீழே உள்ள பொத்தானை அழுத்துங்கள்.',
        primaryActionLabel: 'நான் நிறுத்தத்தில் இருக்கிறேன்',
        primaryActionKind: 'AT_STOP',
      }
    : {
        headline: `Board bus ${route} at ${boardStop}.`,
        subline: 'Tap below when you reach the bus stop.',
        primaryActionLabel: "I'm at the stop",
        primaryActionKind: 'AT_STOP',
      };
}

export function describeCompanionWarning(
  warning: CompanionWarning,
  lang: SupportedLang
): { title: string; body: string } {
  if (lang === 'ta') {
    switch (warning.code) {
      case 'WRONG_BUS':
        return {
          title: 'இந்தப் பேருந்து உங்கள் நிறுத்தத்திற்குச் செல்லாமல் இருக்கலாம்.',
          body: `இந்தப் பேருந்து வழி ${warning.busRouteName || ''} எனக் காட்டுகிறது. உங்கள் வழி ${warning.routeName || ''}.`,
        };
      case 'TRIP_REASSIGNED':
        return {
          title: 'பேருந்து கண்காணிப்பு மாறியது.',
          body: 'இந்தப் பேருந்தின் பயண இணைப்பு மாறியது. வழித்தட அளவில் கண்காணிக்கிறோம்.',
        };
      case 'TRACKING_LOST':
        return {
          title: 'பேருந்து நேரலைத் தரவு நின்றது.',
          body: 'கடைசி நேரலைத் தகவல் பழையதாகிவிட்டது. உங்கள் நிறுத்தத்தைத் தேர்வு செய்யலாம்.',
        };
      case 'CONNECTION_AT_RISK':
        return {
          title: 'அடுத்த பேருந்து மாறுவது சிரமமாகலாம்.',
          body: `${warning.stopName || 'மாற்று நிறுத்தத்தில்'} அடுத்த பேருந்து ${warning.nextLegRoute || ''} தவறலாம்.`,
        };
      case 'MISSED_BUS':
        return {
          title: 'இந்தப் பேருந்து சென்றிருக்கலாம்.',
          body: 'அடுத்த பேருந்தையோ மாற்று வழியையோ கீழே பாருங்கள்.',
        };
      case 'STALE_FIX':
        return {
          title: 'நேரலை இடம் சில நிமிடங்கள் பழையது.',
          body: `${formatFixAgePlain(warning.fixAgeSec, 'ta')} புதுப்பிக்கப்பட்டது. இடம் மாறியிருக்கலாம்.`,
        };
      case 'POOR_GPS_ACCURACY':
        return {
          title: 'உங்கள் தொலைபேசி GPS துல்லியம் குறைவு.',
          body: `துல்லியம் சுமார் ${warning.accuracyM ?? 200} மீ. நிறுத்தத்தை நீங்களே தேர்வு செய்யலாம்.`,
        };
      case 'FEED_UNAVAILABLE':
        return {
          title: 'நேரலை பேருந்துத் தரவு இப்போது கிடைக்கவில்லை.',
          body: 'அட்டவணை நேரத்தைக் காட்டுகிறோம். சிறிது நேரத்தில் மீண்டும் முயற்சிக்கலாம்.',
        };
    }
  }

  switch (warning.code) {
    case 'WRONG_BUS':
      return {
        title: 'This bus is not going to your stop.',
        body: `This vehicle shows route ${warning.busRouteName || 'another route'}, not ${warning.routeName || 'your route'}.`,
      };
    case 'TRIP_REASSIGNED':
      return {
        title: 'Bus tracking switched to route level.',
        body: 'This bus changed its matched trip. Pick your bus again if needed.',
      };
    case 'TRACKING_LOST':
      return {
        title: 'Live updates stopped for your bus.',
        body: 'Showing timetable times. Use Pick my stop to stay on track.',
      };
    case 'CONNECTION_AT_RISK':
      return {
        title: 'Your next bus connection is at risk.',
        body: `You may miss bus ${warning.nextLegRoute || ''} at ${warning.stopName || 'your transfer stop'}.`,
      };
    case 'MISSED_BUS':
      return {
        title: 'This bus may have already passed.',
        body: 'Check the next buses below or view alternative routes.',
      };
    case 'STALE_FIX':
      return {
        title: 'Bus location is a few minutes old.',
        body: `Last seen ${formatFixAgePlain(warning.fixAgeSec, 'en')}. Position may have changed.`,
      };
    case 'POOR_GPS_ACCURACY':
      return {
        title: 'Phone GPS signal is weak right now.',
        body: `Accuracy is about ${warning.accuracyM ?? 200} m. Pick your stop manually if needed.`,
      };
    case 'FEED_UNAVAILABLE':
      return {
        title: "We couldn't get live bus data.",
        body: 'Showing the timetable instead. Try refreshing in a moment.',
      };
  }
}

export function describeEtaFact(snapshot: CompanionSnapshot, lang: SupportedLang): {
  label: string;
  value: string;
  note: string;
} {
  const { predictedArrivalAtAlight, scheduledArrivalAtAlight, delaySec, etaStatus } = snapshot.progress;
  const clock = formatClock12h(
    etaStatus === 'PREDICTED' ? predictedArrivalAtAlight : scheduledArrivalAtAlight
  );
  const delayPlain = etaStatus === 'PREDICTED' ? formatDelayPlain(delaySec, lang) : null;

  if (lang === 'ta') {
    if (etaStatus === 'PREDICTED' && clock) {
      return {
        label: 'எதிர்பார்க்கப்படும் வருகை',
        value: clock,
        note: delayPlain ? `எதிர்பார்க்கப்படும் நேரம் (${delayPlain})` : 'நேரலைக் கணிப்பு',
      };
    }
    return {
      label: 'அட்டவணை வருகை',
      value: clock || 'தெரியவில்லை',
      note: 'நேரலைத் தரவு இல்லை · அட்டவணை நேரம்',
    };
  }

  if (etaStatus === 'PREDICTED' && clock) {
    return {
      label: 'Expected arrival',
      value: clock,
      note: delayPlain ? `Expected (${delayPlain})` : 'Predicted by MTC feed',
    };
  }
  return {
    label: 'Timetable arrival',
    value: clock || 'Unknown',
    note: 'Timetable · live tracking not available',
  };
}

export function describeBusLookForFeatures(
  cand: Pick<CompanionBoardingCandidate, 'workingRoute' | 'routeShortName' | 'serviceClass' | 'ac' | 'electric' | 'lowFloor' | 'ladiesOnly'>,
  lang: SupportedLang
): string[] {
  const parts: string[] = [];
  if (cand.workingRoute && cand.workingRoute !== cand.routeShortName) {
    parts.push(
      lang === 'ta'
        ? `பலகையில்: ${cand.workingRoute}`
        : `Board sign: ${cand.workingRoute}`
    );
  }
  if (cand.serviceClass) parts.push(cand.serviceClass);
  if (cand.ac) parts.push('AC');
  if (cand.electric) parts.push(lang === 'ta' ? 'மின்சாரப் பேருந்து' : 'Electric');
  if (cand.lowFloor) parts.push(lang === 'ta' ? 'தாழ்ந்த தளம் (சக்கர நாற்காலி வசதி)' : 'Low-floor accessible');
  if (cand.ladiesOnly && !/ladies/i.test(cand.serviceClass || '')) {
    parts.push(lang === 'ta' ? 'பெண்கள் மட்டும்' : 'Ladies only');
  }
  return parts;
}
