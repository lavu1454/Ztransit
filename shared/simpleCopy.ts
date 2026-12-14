import type { SupportedLang } from './types.ts';

/**
 * Unified plain-language copy layer for ZTransit (EN + Tamil).
 *
 * Strict writing rules (Final Merged Plan Section 6 + Phase 1 Amendments):
 * - Sentences under 25 words (target average under 20), active voice, everyday words.
 * - Times in 12-hour IST (e.g. 3:42 PM); durations as "12 min".
 * - Zero technical jargon or raw identifiers (no GTFS, protobuf, trip_id, stop_id, headsign, confidence, undefined, null).
 * - Evidence-only wording: never claim "road clear", "safe", "verified detour", or label predictions as "Live GPS".
 * - Zero hard-coded Chennai stop names, route numbers, or hub lists.
 */

export interface SimpleShellCopy {
  nav: {
    plan: string;
    buses: string;
    alertsBell: string;
    more: string;
    skipToContent: string;
    activeTripDot: string;
  };
  bell: {
    title: string;
    activeTripHeading: string;
    noTripAlert: string;
    noActiveTrip: string;
    cityRoadUpdatesLink: string;
    close: string;
    viewTrip: string;
  };
  more: {
    title: string;
    close: string;
    settingsHeading: string;
    languageLabel: string;
    switchToOtherLang: string;
    themeLabel: string;
    lightTheme: string;
    darkTheme: string;
    motionLabel: string;
    motionOn: string;
    motionReduced: string;
    directoryHeading: string;
    routesDirectory: string;
    stopsDirectory: string;
    aboutDataTitle: string;
    privacyHeading: string;
    privacyStatement: string;
    limitsHeading: string;
    honestLimits: readonly string[];
    sourcesLink: string;
    developersHeading: string;
    apiInspectorLink: string;
    dataHealthLink: string;
    fleetMapLink: string;
  };
  credit: {
    prefix: string;
    reclaimName: string;
    reclaimUrl: string;
    middle: string;
    agencies: string;
    others: string;
  };
  offlineBanner: string;
  tracking: {
    movingNormally: string;
    noLiveDataTimetable: string;
    unmatchedBusOnRoute: string;
    lostTrackFallback: string;
    expectedLabel: string;
    timetableLabel: string;
    liveLabel: string;
  };
  disruption: {
    possibleRouteDeviation: string;
    noReportedDetour: string;
    incidentNoLongerListed: string;
    checkedAgainstDetours: string;
    noAlternativeFound: string;
    upstreamBusy: string;
    retry: string;
    seeAnotherBus: string;
    keepMyBus: string;
    whySeeingThis: string;
    readOriginalNotice: string;
    insufficientLiveCheck: string;
    verificationDetails: string;
    checkedSourcesLabel: string;
    unavailableSourcesLabel: string;
  };
  alarm: {
    onKeepOpen: string;
    off: string;
    pausedFeedUnavailable: string;
    pausedLostTrack: string;
    pausedManualMode: string;
    useMyLocation: string;
    pickMyStop: string;
    soundBlockedFallback: string;
    keepOpenNote: string;
  };
  buses: {
    searchPlaceholder: string;
    searchLabel: string;
    nearMe: string;
    findingLocation: string;
    emptyPromptTitle: string;
    emptyPromptBody: string;
    searching: string;
    noMatches: string;
    busNumbersHeading: string;
    busStopsHeading: string;
    tryAgain: string;
    clearFilter: string;
    showAllBuses: string;
    now: string;
    trackNow: string;
    mapView: string;
    listView: string;
    passed: string;
    busIsHere: string;
    yourStop: string;
    getOffHere: string;
    liveOnMapOnly: string;
    guideSteps: readonly string[];
    routeDirectionStopsHeading: string;
    allDirectionsLabel: string;
    busIdLabel: string;
    currentlyNearLabel: string;
    liveBusesHereLabel: string;
    trackStopsAction: string;
  };
  planner: {
    heading: string;
    destinationLabel: string;
    destinationPlaceholder: string;
    originLabel: string;
    originPlaceholder: string;
    originNearMeDefault: string;
    swapLabel: string;
    leaveNow: string;
    chooseTime: string;
    dateLabel: string;
    timeLabel: string;
    findBuses: string;
    findingBuses: string;
    trackMyBus: string;
    popularStops: string;
    recentPlaces: string;
    clearRecent: string;
    searchAddressAction: string;
    direct: string;
    oneTransfer: string;
    walkPrefix: string;
    boardAt: string;
    arrivesAt: string;
    viewStops: string;
    hideStops: string;
    optionsHeading: string;
    noOptions: string;
    emptyPrompt: string;
    switchTripTitle: string;
    switchTripBody: string;
    switchTripConfirm: string;
    switchTripCancel: string;
    rainNoticePrefix: string;
    mapView: string;
    listView: string;
    pickOriginFirst: string;
    liveIncomingHeading: string;
    selectYourBusHint: string;
    cityRoadUpdatesBanner: string;
    viewRoadUpdates: string;
  };
  track: {
    activeTripLabel: string;
    arrivalLabel: string;
    stopsToGoLabel: string;
    nextStopLabel: string;
    boardAtLabel: string;
    getOffAtLabel: string;
    imOnThisBus: string;
    imAtStop: string;
    missedBusBtn: string;
    nextLegBtn: string;
    switchToRouteLevel: string;
    upcomingBusesHeading: string;
    noUpcomingBuses: string;
    allStops: string;
    hideStops: string;
    showMap: string;
    hideMap: string;
    whatToLookFor: string;
    detailsHeading: string;
    serviceTypeLabel: string;
    shownOnBusLabel: string;
    ghostBusNote: string;
    arrivedBtn: string;
    endTripBtn: string;
    arrivedHeading: string;
    planAnotherTrip: string;
    checkingBackup: string;
    backupOptionHeading: string;
    switchToThisBus: string;
    switchingBus: string;
    approximateStopsNote: string;
    alarmTriggeredHeading: string;
    alarmNextStopHeading: string;
    alarmAtStopHeading: string;
    tapStopForAlarmNote: string;
    longRunningDiversionNote: string;
    connectionTightNote: string;
    savedTripsHeading: string;
    deleteTrip: string;
    clearSavedTrips: string;
    browseSelectedBusPrompt: string;
    backToBuses: string;
    replayBadge: string;
    trackerTitle: string;
    browseAllBusesBtn: string;
    preBoardingGuide: readonly string[];
    busIdLabel: string;
    currentlyNearLabel: string;
    boardHereLabel: string;
    getOffHereLabel: string;
    liveBusHereLabel: string;
    changeBusBtn: string;
    passedStopsToggle: string;
    stopsAwayLabel: string;
    timelineHeading: string;
    watchingBusPrefix: string;
    watchThisBusBtn: string;
    watchingThisBus: string;
    preBoardingTimelineNote: string;
    tapRowToWatchNote: string;
    savedMinutesSuffix: string;
    laterMinutesSuffix: string;
    unverifiedBackupWarning: string;
    skippedAlternativesToggle: string;
    moreBackupOptions: string;
    degradedFeedBanner: string;
  };
  alerts: {
    title: string;
    subtitle: string;
    filterAll: string;
    filterDetours: string;
    filterTraffic: string;
    filterSlowRoads: string;
    emptyTitle: string;
    emptyBody: string;
    detourTag: string;
    trafficTag: string;
    roadWorkTag: string;
    accidentTag: string;
    slowRoadTag: string;
    metroTag: string;
    busesPrefix: string;
    untilPrefix: string;
    noEndTime: string;
    whyDetourBody: string;
    whyTrafficBody: string;
    whyRoadWorkBody: string;
    whyAccidentBody: string;
    whySlowRoadBody: string;
    weatherSummaryPrefix: string;
    tapCardMapHint: string;
  };
}

export const SIMPLE_COPY: Record<SupportedLang, SimpleShellCopy> = {
  en: {
    nav: {
      plan: 'Plan',
      buses: 'Buses',
      alertsBell: 'Journey alerts',
      more: 'More',
      skipToContent: 'Skip to main content',
      activeTripDot: 'Active trip',
    },
    bell: {
      title: 'Alerts',
      activeTripHeading: 'Your current trip',
      noTripAlert: 'No reported detour on this route right now.',
      noActiveTrip: 'Start a trip from Plan to watch for route alerts.',
      cityRoadUpdatesLink: 'City road updates',
      close: 'Close alerts',
      viewTrip: 'View trip',
    },
    more: {
      title: 'More',
      close: 'Close menu',
      settingsHeading: 'Settings',
      languageLabel: 'Language',
      switchToOtherLang: 'தமிழ்',
      themeLabel: 'Theme',
      lightTheme: 'Light',
      darkTheme: 'Dark',
      motionLabel: 'Reduce motion',
      motionOn: 'Standard',
      motionReduced: 'Reduced',
      directoryHeading: 'Routes & stops directory',
      routesDirectory: 'Browse bus routes',
      stopsDirectory: 'Browse bus stops',
      aboutDataTitle: 'About our data',
      privacyHeading: 'Your privacy',
      privacyStatement:
        'Your start and end points are saved for 24 hours, then deleted. No account, name, or phone number is needed. Phone location stays on your device.',
      limitsHeading: 'What to know',
      honestLimits: [
        'MTC bus locations refresh roughly every 3 minutes.',
        'Bus trip matching is inferred and can sometimes change mid-trip.',
        'Trip watching and get-off alarms work only while ZTransit stays open.',
        'Journey planning covers Chennai MTC buses only. Metro appears as service updates only, with no fares.',
        'Detour alerts depend on Greater Chennai Traffic Police and MTC public posts.',
      ],
      sourcesLink: 'Data sources & freshness',
      developersHeading: 'For developers',
      apiInspectorLink: 'API Inspector',
      dataHealthLink: 'Feed health & coverage',
      fleetMapLink: 'Live fleet explorer',
    },
    credit: {
      prefix: 'Live transit & traffic via',
      reclaimName: 'Reclaim Chennai',
      reclaimUrl: 'https://reclaimchennai.city',
      middle: 'from',
      agencies: 'MTC & Greater Chennai Traffic Police',
      others: 'OpenStreetMap · Open-Meteo',
    },
    offlineBanner: 'You are offline. Showing saved trip details until your connection returns.',
    tracking: {
      movingNormally: 'Moving normally',
      noLiveDataTimetable: "Live data isn't available. Showing the timetable.",
      unmatchedBusOnRoute: "A bus on this route. We can't link it to your timetable trip.",
      lostTrackFallback: 'We lost track of your bus. Showing route-level times.',
      expectedLabel: 'Expected',
      timetableLabel: 'Timetable',
      liveLabel: 'Live',
    },
    disruption: {
      possibleRouteDeviation: 'Possible route deviation',
      noReportedDetour: 'No reported detour on this route right now',
      incidentNoLongerListed: "No longer listed as active. We can't confirm the road is clear.",
      checkedAgainstDetours: 'Checked against reported detours',
      noAlternativeFound: 'No suitable alternative found right now.',
      upstreamBusy: 'Live data is busy right now. Trying again in a moment.',
      retry: 'Retry',
      seeAnotherBus: 'See another bus',
      keepMyBus: 'Keep my bus',
      whySeeingThis: 'Why am I seeing this?',
      readOriginalNotice: 'Read the original notice',
      insufficientLiveCheck: 'Live road feeds are delayed. We cannot verify this route right now.',
      verificationDetails: 'Checks',
      checkedSourcesLabel: 'Sources checked',
      unavailableSourcesLabel: 'Delayed or unavailable',
    },
    alarm: {
      onKeepOpen: 'Alarm on - keep ZTransit open',
      off: 'Alarm off',
      pausedFeedUnavailable: 'Alarm paused - live data is unavailable',
      pausedLostTrack: 'Alarm paused - we lost track of this bus',
      pausedManualMode: 'Alarm paused - update your stop to stay on track',
      useMyLocation: 'Use my location',
      pickMyStop: 'Pick my stop',
      soundBlockedFallback: 'Sound was blocked by your browser. Watch this screen for your stop alert.',
      keepOpenNote: 'Works while ZTransit stays open on your screen.',
    },
    buses: {
      searchPlaceholder: 'Search a bus stop or bus number',
      searchLabel: 'Search a bus stop or bus number',
      nearMe: 'Near me',
      findingLocation: 'Finding...',
      emptyPromptTitle: 'Check live buses in Chennai',
      emptyPromptBody: 'Search for a bus stop or bus number above, or tap Near me.',
      searching: 'Searching stops and buses...',
      noMatches: 'No matching stop or bus number found.',
      busNumbersHeading: 'Bus numbers',
      busStopsHeading: 'Bus stops',
      tryAgain: 'Try again',
      clearFilter: 'Clear filter',
      showAllBuses: 'Show all buses',
      now: 'Now',
      trackNow: 'Track now',
      mapView: 'Map',
      listView: 'List',
      passed: 'Passed',
      busIsHere: 'Bus is here right now',
      yourStop: 'Your stop',
      getOffHere: 'Get off here',
      liveOnMapOnly: 'Live bus position is shown on the map.',
      guideSteps: [
        'Search any bus number or stop name above',
        'Check Bus ID and current stop to tell buses apart',
        'Tap Track now to see live stops and times',
      ],
      routeDirectionStopsHeading: 'Stops along this route',
      allDirectionsLabel: 'All directions',
      busIdLabel: 'Bus ID',
      currentlyNearLabel: 'Near',
      liveBusesHereLabel: 'Live buses here',
      trackStopsAction: 'Stops',
    },
    planner: {
      heading: 'Where do you want to go?',
      destinationLabel: 'Destination',
      destinationPlaceholder: 'Type a bus stop or place',
      originLabel: 'Starting from',
      originPlaceholder: 'Near me, or type a stop',
      originNearMeDefault: 'Near me',
      swapLabel: 'Swap',
      leaveNow: 'Leave now',
      chooseTime: 'Choose time',
      dateLabel: 'Date',
      timeLabel: 'Time',
      findBuses: 'Find buses',
      findingBuses: 'Finding buses...',
      trackMyBus: 'Track my bus',
      popularStops: 'Busy bus hubs',
      recentPlaces: 'Recent places',
      clearRecent: 'Clear',
      searchAddressAction: 'Search address',
      direct: 'Direct',
      oneTransfer: '1 transfer',
      walkPrefix: 'Walk',
      boardAt: 'Board at',
      arrivesAt: 'Arrives',
      viewStops: 'All stops',
      hideStops: 'Hide stops',
      optionsHeading: 'Bus options',
      noOptions: 'No bus options found for this time. Try another time or nearby stop.',
      emptyPrompt: 'Pick where you want to go and where you are starting from.',
      switchTripTitle: 'Switch to the new trip?',
      switchTripBody: 'You already have an active trip. Switching will replace it.',
      switchTripConfirm: 'Switch trip',
      switchTripCancel: 'Keep current trip',
      rainNoticePrefix: 'Rain alert for Chennai:',
      mapView: 'Map',
      listView: 'Options',
      pickOriginFirst: 'Tap Near me or type your starting stop.',
      liveIncomingHeading: 'Live buses coming now',
      selectYourBusHint: 'Match this Bus ID when you board.',
      cityRoadUpdatesBanner: 'Live traffic, road work, and detours',
      viewRoadUpdates: 'City road updates',
    },
    track: {
      activeTripLabel: 'Current trip',
      arrivalLabel: 'Arrival',
      stopsToGoLabel: 'Stops to go',
      nextStopLabel: 'Next stop',
      boardAtLabel: 'Board at',
      getOffAtLabel: 'Get off at',
      imOnThisBus: "I'm on this bus",
      imAtStop: "I'm at the stop",
      missedBusBtn: 'Missed bus',
      nextLegBtn: 'Move to next bus',
      switchToRouteLevel: 'Follow route times',
      upcomingBusesHeading: 'Incoming buses on your route',
      noUpcomingBuses: 'No live bus predicted right now. Check the timetable time above.',
      allStops: 'All stops',
      hideStops: 'Hide stops',
      showMap: 'Map',
      hideMap: 'Hide map',
      whatToLookFor: 'What to look for',
      detailsHeading: 'Bus details',
      serviceTypeLabel: 'Service type',
      shownOnBusLabel: 'Shown on bus',
      ghostBusNote: 'No live bus seen for this timetable trip.',
      arrivedBtn: "I've arrived",
      endTripBtn: 'End trip',
      arrivedHeading: 'Trip finished',
      planAnotherTrip: 'Plan another trip',
      checkingBackup: 'Checking other buses...',
      backupOptionHeading: 'Another bus option',
      switchToThisBus: 'Switch to this bus',
      switchingBus: 'Switching...',
      approximateStopsNote: 'Stop count is approximate for this bus.',
      alarmTriggeredHeading: 'Get ready to get off soon.',
      alarmNextStopHeading: 'Get off at the next stop.',
      alarmAtStopHeading: 'Your stop is next or right here.',
      tapStopForAlarmNote: 'Tap any stop on the timeline to change your alarm stop.',
      longRunningDiversionNote: 'Long-running road work is already listed on this corridor.',
      connectionTightNote: 'Transfer time looks tight. Check the next bus at your change stop.',
      savedTripsHeading: 'Recent trips on this device',
      deleteTrip: 'Remove',
      clearSavedTrips: 'Clear all',
      browseSelectedBusPrompt: 'Tracking this live bus.',
      backToBuses: 'Back to search',
      replayBadge: 'REPLAY — not live',
      trackerTitle: 'Live Trip Tracker',
      browseAllBusesBtn: 'Browse all buses',
      preBoardingGuide: [
        'Pick your incoming bus below',
        'Watch stops and times live',
        'Get alerted before your stop',
      ],
      busIdLabel: 'Bus ID',
      currentlyNearLabel: 'Near',
      boardHereLabel: 'Board here',
      getOffHereLabel: 'Get off here',
      liveBusHereLabel: 'Live bus is here',
      changeBusBtn: 'Change bus',
      passedStopsToggle: 'earlier stops',
      stopsAwayLabel: 'stops away',
      timelineHeading: 'Stops along your ride',
      watchingBusPrefix: 'Watching',
      watchThisBusBtn: 'Show stops',
      watchingThisBus: 'Showing stops',
      preBoardingTimelineNote: 'Live stop progress for this approaching bus',
      tapRowToWatchNote: 'Pick a bus below to see its live stops timeline',
      savedMinutesSuffix: 'min faster',
      laterMinutesSuffix: 'min later',
      unverifiedBackupWarning: 'Live checks could not verify this bus. Check before boarding.',
      skippedAlternativesToggle: 'Why other buses were skipped',
      moreBackupOptions: 'Other checked options',
      degradedFeedBanner: 'Live road updates are delayed. Some disruptions may not appear.',
    },
    alerts: {
      title: 'City road updates',
      subtitle: 'Reported detours, traffic blocks, and slower bus corridors in Chennai.',
      filterAll: 'All',
      filterDetours: 'Detours',
      filterTraffic: 'Traffic',
      filterSlowRoads: 'Slow roads',
      emptyTitle: 'No matching updates listed right now',
      emptyBody: 'Reported notices from traffic feeds appear here as they are posted.',
      detourTag: 'Detour',
      trafficTag: 'Traffic',
      roadWorkTag: 'Road work',
      accidentTag: 'Accident',
      slowRoadTag: 'Slow road',
      metroTag: 'Metro notice',
      busesPrefix: 'Buses',
      untilPrefix: 'Until',
      noEndTime: 'End time not listed',
      whyDetourBody: 'Posted by traffic authorities and matched to bus routes.',
      whyTrafficBody: 'Reported traffic or road work affecting Chennai streets.',
      whyRoadWorkBody: 'OpenStreetMap or traffic reports show road work or construction here.',
      whyAccidentBody: 'A traffic incident or accident was reported near this stretch.',
      whySlowRoadBody: 'Measured from recent MTC bus speeds compared with normal pace.',
      weatherSummaryPrefix: 'Chennai weather:',
      tapCardMapHint: 'Tap an update to center it on the map.',
    },
  },
  ta: {
    nav: {
      plan: 'திட்டம்',
      buses: 'பேருந்துகள்',
      alertsBell: 'பயண எச்சரிக்கைகள்',
      more: 'மேலும்',
      skipToContent: 'முதன்மை உள்ளடக்கத்திற்குச் செல்ல',
      activeTripDot: 'செயலில் உள்ள பயணம்',
    },
    bell: {
      title: 'எச்சரிக்கைகள்',
      activeTripHeading: 'உங்கள் தற்போதைய பயணம்',
      noTripAlert: 'இந்த வழியில் இப்போது வழிமாற்றம் எதுவும் அறிவிக்கப்படவில்லை.',
      noActiveTrip: 'வழி எச்சரிக்கைகளைப் பெற திட்டம் பக்கத்தில் பயணத்தைத் தொடங்குங்கள்.',
      cityRoadUpdatesLink: 'நகர சாலை அறிவிப்புகள்',
      close: 'எச்சரிக்கைகளை மூடு',
      viewTrip: 'பயணத்தைப் பார்',
    },
    more: {
      title: 'மேலும்',
      close: 'பட்டியலை மூடு',
      settingsHeading: 'அமைப்புகள்',
      languageLabel: 'மொழி',
      switchToOtherLang: 'English',
      themeLabel: 'தோற்றம்',
      lightTheme: 'வெளிச்சம்',
      darkTheme: 'இருள்',
      motionLabel: 'அசைவைக் குறை',
      motionOn: 'இயல்பு',
      motionReduced: 'குறைக்கப்பட்டது',
      directoryHeading: 'வழித்தடம் & நிறுத்தப் பட்டியல்',
      routesDirectory: 'பேருந்து வழித்தடங்கள்',
      stopsDirectory: 'பேருந்து நிறுத்தங்கள்',
      aboutDataTitle: 'எங்கள் தரவு பற்றி',
      privacyHeading: 'உங்கள் தனியுரிமை',
      privacyStatement:
        'உங்கள் தொடக்க மற்றும் சேரும் இடங்கள் 24 மணி நேரம் சேமிக்கப்பட்டு பின்னர் நீக்கப்படும். கணக்கு, பெயர் அல்லது கைபேசி எண் தேவையில்லை. உங்கள் இருப்பிடம் உங்கள் சாதனத்திலேயே இருக்கும்.',
      limitsHeading: 'தெரிந்து கொள்ள வேண்டியவை',
      honestLimits: [
        'MTC பேருந்து இடங்கள் சுமார் 3 நிமிடங்களுக்கு ஒருமுறை புதுப்பிக்கப்படும்.',
        'பேருந்து பயண இணைப்பு கணிக்கப்படுவதால் பயணத்தின் நடுவில் மாறலாம்.',
        'பயணக் கண்காணிப்பும் இறங்கும் எச்சரிக்கையும் ZTransit திறந்திருக்கும் போது மட்டுமே இயங்கும்.',
        'பயணத் திட்டம் சென்னை MTC பேருந்துகளுக்கு மட்டுமே. மெட்ரோ சேவை அறிவிப்புகள் மட்டும் காட்டப்படும்; கட்டண விவரம் இல்லை.',
        'வழிமாற்ற அறிவிப்புகள் சென்னை போக்குவரத்து காவல்துறை மற்றும் MTC அறிவிப்புகளைச் சார்ந்தவை.',
      ],
      sourcesLink: 'தரவு ஆதாரங்கள் & புதுப்பிப்பு',
      developersHeading: 'உருவாக்குநர்களுக்கு',
      apiInspectorLink: 'API ஆய்வாளர்',
      dataHealthLink: 'தரவு நிலை & கவரேஜ்',
      fleetMapLink: 'நேரலை பேருந்து வரைபடம்',
    },
    credit: {
      prefix: 'நேரலை போக்குவரத்துத் தரவு:',
      reclaimName: 'Reclaim Chennai',
      reclaimUrl: 'https://reclaimchennai.city',
      middle: 'வழியாக',
      agencies: 'MTC & சென்னை போக்குவரத்து காவல்துறை',
      others: 'OpenStreetMap · Open-Meteo',
    },
    offlineBanner: 'இணைய இணைப்பு இல்லை. இணைப்பு திரும்பும் வரை சேமித்த பயண விவரம் காட்டப்படும்.',
    tracking: {
      movingNormally: 'இயல்பாகச் செல்கிறது',
      noLiveDataTimetable: 'நேரலைத் தரவு கிடைக்கவில்லை. நேர அட்டவணை காட்டப்படுகிறது.',
      unmatchedBusOnRoute: 'இந்த வழியில் செல்லும் பேருந்து. அட்டவணைப் பயணத்துடன் இணைக்க முடியவில்லை.',
      lostTrackFallback: 'உங்கள் பேருந்தின் கண்காணிப்பு நின்றது. வழித்தட நேரங்கள் காட்டப்படுகின்றன.',
      expectedLabel: 'எதிர்பார்க்கப்படும்',
      timetableLabel: 'அட்டவணை',
      liveLabel: 'நேரலை',
    },
    disruption: {
      possibleRouteDeviation: 'வழித்தடம் மாறியிருக்கலாம்',
      noReportedDetour: 'இந்த வழியில் இப்போது வழிமாற்றம் எதுவும் அறிவிக்கப்படவில்லை',
      incidentNoLongerListed: 'செயலில் உள்ளதாகக் காட்டப்படவில்லை. சாலை முழுமையாகத் தெளிவானதை உறுதிப்படுத்த முடியாது.',
      checkedAgainstDetours: 'அறிவிக்கப்பட்ட வழிமாற்றங்களுடன் சரிபார்க்கப்பட்டது',
      noAlternativeFound: 'இப்போது பொருத்தமான மாற்றுப் பேருந்து கிடைக்கவில்லை.',
      upstreamBusy: 'நேரலைத் தரவு இப்போது பரபரப்பாக உள்ளது. சிறிது நேரத்தில் மீண்டும் முயல்கிறது.',
      retry: 'மீண்டும் முயல்க',
      seeAnotherBus: 'வேறு பேருந்தைப் பார்',
      keepMyBus: 'இதே பேருந்தில் செல்',
      whySeeingThis: 'இது ஏன் காட்டப்படுகிறது?',
      readOriginalNotice: 'அசல் அறிவிப்பைப் படி',
      insufficientLiveCheck: 'நேரலை சாலைத் தரவு தாமதமாகிறது. இந்த வழியை இப்போது உறுதிப்படுத்த முடியவில்லை.',
      verificationDetails: 'சரிபார்ப்பு',
      checkedSourcesLabel: 'சரிபார்க்கப்பட்ட ஆதாரங்கள்',
      unavailableSourcesLabel: 'தாமதம் அல்லது கிடைக்காதவை',
    },
    alarm: {
      onKeepOpen: 'எச்சரிக்கை இயக்கத்தில் - ZTransit திறந்தே வைத்திருங்கள்',
      off: 'எச்சரிக்கை நிறுத்தப்பட்டது',
      pausedFeedUnavailable: 'எச்சரிக்கை இடைநிறுத்தம் - நேரலைத் தரவு கிடைக்கவில்லை',
      pausedLostTrack: 'எச்சரிக்கை இடைநிறுத்தம் - பேருந்தின் கண்காணிப்பு நின்றது',
      pausedManualMode: 'எச்சரிக்கை இடைநிறுத்தம் - தொடர உங்கள் நிறுத்தத்தைப் புதுப்பிக்கவும்',
      useMyLocation: 'என் இருப்பிடத்தைப் பயன்படுத்து',
      pickMyStop: 'என் நிறுத்தத்தைத் தேர்வு செய்',
      soundBlockedFallback: 'ஒலி தடுக்கப்பட்டது. நிறுத்த எச்சரிக்கைக்கு இந்தத் திரையைக் கவனிக்கவும்.',
      keepOpenNote: 'ZTransit திரையில் திறந்திருக்கும் போது மட்டுமே இயங்கும்.',
    },
    buses: {
      searchPlaceholder: 'பேருந்து நிறுத்தம் அல்லது பேருந்து எண்ணைத் தேடுங்கள்',
      searchLabel: 'பேருந்து நிறுத்தம் அல்லது பேருந்து எண்ணைத் தேடுங்கள்',
      nearMe: 'என் அருகில்',
      findingLocation: 'தேடுகிறது...',
      emptyPromptTitle: 'சென்னை நேரலைப் பேருந்துகளைப் பாருங்கள்',
      emptyPromptBody: 'மேலே நிறுத்தம் அல்லது பேருந்து எண்ணைத் தேடுங்கள், அல்லது என் அருகில் அழுத்துங்கள்.',
      searching: 'நிறுத்தங்கள் மற்றும் பேருந்துகளைத் தேடுகிறது...',
      noMatches: 'பொருத்தமான நிறுத்தம் அல்லது பேருந்து எண் கிடைக்கவில்லை.',
      busNumbersHeading: 'பேருந்து எண்கள்',
      busStopsHeading: 'பேருந்து நிறுத்தங்கள்',
      tryAgain: 'மீண்டும் முயல்க',
      clearFilter: 'வடிப்பானை நீக்கு',
      showAllBuses: 'அனைத்து பேருந்துகளையும் காட்டு',
      now: 'இப்போது',
      trackNow: 'இடத்தைப் பார்',
      mapView: 'வரைபடம்',
      listView: 'பட்டியல்',
      passed: 'கடந்தது',
      busIsHere: 'பேருந்து இப்போது இங்கே உள்ளது',
      yourStop: 'உங்கள் நிறுத்தம்',
      getOffHere: 'இங்கே இறங்கவும்',
      liveOnMapOnly: 'பேருந்தின் நேரலை இடம் வரைபடத்தில் காட்டப்படுகிறது.',
      guideSteps: [
        'மேலே பேருந்து எண் அல்லது நிறுத்தத்தைத் தேடுங்கள்',
        'பேருந்து எண் மற்றும் தற்போதைய நிறுத்தத்தால் வேறுபடுத்துங்கள்',
        'நேரலை நிறுத்தப் பட்டியலுக்கு இடத்தைப் பார் என்பதைத் தட்டவும்',
      ],
      routeDirectionStopsHeading: 'இந்த வழித்தட நிறுத்தங்கள்',
      allDirectionsLabel: 'அனைத்து திசைகளும்',
      busIdLabel: 'பேருந்து எண்',
      currentlyNearLabel: 'அருகில்',
      liveBusesHereLabel: 'இங்கே உள்ள நேரலைப் பேருந்துகள்',
      trackStopsAction: 'நிறுத்தங்கள்',
    },
    planner: {
      heading: 'நீங்கள் எங்கு செல்ல வேண்டும்?',
      destinationLabel: 'சேரும் இடம்',
      destinationPlaceholder: 'பேருந்து நிறுத்தம் அல்லது இடத்தைத் தட்டச்சு செய்',
      originLabel: 'புறப்படும் இடம்',
      originPlaceholder: 'என் அருகில், அல்லது நிறுத்தத்தைத் தட்டச்சு செய்',
      originNearMeDefault: 'என் அருகில்',
      swapLabel: 'மாற்று',
      leaveNow: 'இப்போது புறப்படு',
      chooseTime: 'நேரம் தேர்வு',
      dateLabel: 'தேதி',
      timeLabel: 'நேரம்',
      findBuses: 'பேருந்துகளைத் தேடு',
      findingBuses: 'பேருந்துகளைத் தேடுகிறது...',
      trackMyBus: 'என் பேருந்தைக் கண்காணி',
      popularStops: 'முக்கிய பேருந்து நிலையங்கள்',
      recentPlaces: 'சமீபத்திய இடங்கள்',
      clearRecent: 'அழி',
      searchAddressAction: 'முகவரி தேடு',
      direct: 'நேரடி',
      oneTransfer: '1 மாற்றம்',
      walkPrefix: 'நடை',
      boardAt: 'ஏறும் நிறுத்தம்:',
      arrivesAt: 'வந்து சேரும் நேரம்',
      viewStops: 'அனைத்து நிறுத்தங்கள்',
      hideStops: 'நிறுத்தங்களை மறை',
      optionsHeading: 'பேருந்து வழிகள்',
      noOptions: 'இந்த நேரத்திற்குப் பேருந்து வழி கிடைக்கவில்லை. வேறொரு நேரத்தை முயற்சிக்கவும்.',
      emptyPrompt: 'நீங்கள் செல்லும் இடத்தையும் புறப்படும் இடத்தையும் தேர்வு செய்யவும்.',
      switchTripTitle: 'புதிய பயணத்திற்கு மாறவா?',
      switchTripBody: 'தற்போது ஒரு பயணம் செயலில் உள்ளது. மாற்றினால் அது நீக்கப்படும்.',
      switchTripConfirm: 'புதிய பயணத்திற்கு மாறு',
      switchTripCancel: 'தற்போதைய பயணத்தை வைத்திரு',
      rainNoticePrefix: 'சென்னை மழை எச்சரிக்கை:',
      mapView: 'வரைபடம்',
      listView: 'வழிகள்',
      pickOriginFirst: 'என் அருகில் என்பதைத் தட்டவும் அல்லது புறப்படும் நிறுத்தத்தைத் தட்டச்சு செய்யவும்.',
      liveIncomingHeading: 'இப்போது வரும் நேரலைப் பேருந்துகள்',
      selectYourBusHint: 'ஏறும்போது இந்தப் பேருந்து எண்ணைச் சரிபார்க்கவும்.',
      cityRoadUpdatesBanner: 'நேரலை போக்குவரத்து, சாலைப் பணி & வழிமாற்றங்கள்',
      viewRoadUpdates: 'நகர சாலை அறிவிப்புகள்',
    },
    track: {
      activeTripLabel: 'தற்போதைய பயணம்',
      arrivalLabel: 'சேரும் நேரம்',
      stopsToGoLabel: 'மீதி நிறுத்தங்கள்',
      nextStopLabel: 'அடுத்த நிறுத்தம்',
      boardAtLabel: 'ஏறும் நிறுத்தம்',
      getOffAtLabel: 'இறங்கும் நிறுத்தம்',
      imOnThisBus: 'நான் இந்தப் பேருந்தில் உள்ளேன்',
      imAtStop: 'நான் நிறுத்தத்தில் உள்ளேன்',
      missedBusBtn: 'பேருந்தைத் தவறவிட்டேன்',
      nextLegBtn: 'அடுத்த பேருந்துக்குச் செல்',
      switchToRouteLevel: 'வழித்தட நேரத்தைப் பார்',
      upcomingBusesHeading: 'உங்கள் வழியில் வரும் பேருந்துகள்',
      noUpcomingBuses: 'இப்போது நேரலைப் பேருந்து இல்லை. மேலே உள்ள அட்டவணை நேரத்தைப் பாருங்கள்.',
      allStops: 'அனைத்து நிறுத்தங்கள்',
      hideStops: 'நிறுத்தங்களை மறை',
      showMap: 'வரைபடம்',
      hideMap: 'வரைபடத்தை மறை',
      whatToLookFor: 'எதைப் பார்க்க வேண்டும்',
      detailsHeading: 'பேருந்து விவரங்கள்',
      serviceTypeLabel: 'சேவை வகை',
      shownOnBusLabel: 'பேருந்தில் காட்டப்படும் எண்',
      ghostBusNote: 'இந்த அட்டவணைப் பயணத்திற்கு நேரலைப் பேருந்து தெரியவில்லை.',
      arrivedBtn: 'நான் வந்துவிட்டேன்',
      endTripBtn: 'பயணத்தை முடி',
      arrivedHeading: 'பயணம் முடிந்தது',
      planAnotherTrip: 'மற்றொரு பயணத்தைத் திட்டமிடு',
      checkingBackup: 'மற்ற பேருந்துகளைச் சரிபார்க்கிறது...',
      backupOptionHeading: 'மாற்றுப் பேருந்து வழி',
      switchToThisBus: 'இந்தப் பேருந்துக்கு மாறு',
      switchingBus: 'மாற்றுகிறது...',
      approximateStopsNote: 'நிறுத்த எண்ணிக்கை தோராயமானது.',
      alarmTriggeredHeading: 'விரைவில் இறங்கத் தயாராகுங்கள்.',
      alarmNextStopHeading: 'அடுத்த நிறுத்தத்தில் இறங்கவும்.',
      alarmAtStopHeading: 'உங்கள் நிறுத்தம் வந்துவிட்டது.',
      tapStopForAlarmNote: 'எச்சரிக்கை அமைக்க நிறுத்தப் பட்டியலில் எந்த நிறுத்தத்தையும் தட்டவும்.',
      longRunningDiversionNote: 'இந்த வழியில் நீண்டகால சாலைப் பணி ஏற்கனவே அறிவிக்கப்பட்டுள்ளது.',
      connectionTightNote: 'மாறும் நேரம் குறைவாக உள்ளது. அடுத்த பேருந்தைச் சரிபார்க்கவும்.',
      savedTripsHeading: 'இந்த சாதனத்தில் உள்ள சமீபத்திய பயணங்கள்',
      deleteTrip: 'நீக்கு',
      clearSavedTrips: 'அனைத்தையும் அழி',
      browseSelectedBusPrompt: 'இந்த நேரலைப் பேருந்தைக் கண்காணிக்கிறது.',
      backToBuses: 'தேடலுக்குத் திரும்பு',
      replayBadge: 'REPLAY — நேரலை அல்ல',
      trackerTitle: 'நேரலைப் பயணக் கண்காணிப்பு',
      browseAllBusesBtn: 'அனைத்து பேருந்துகளையும் பார்',
      preBoardingGuide: [
        'கீழே வரும் உங்கள் பேருந்தைத் தேர்வு செய்யுங்கள்',
        'நிறுத்தங்கள் மற்றும் நேரத்தை நேரலையில் பாருங்கள்',
        'உங்கள் நிறுத்தத்திற்கு முன் எச்சரிக்கை பெறுங்கள்',
      ],
      busIdLabel: 'பேருந்து எண்',
      currentlyNearLabel: 'அருகில்',
      boardHereLabel: 'இங்கே ஏறவும்',
      getOffHereLabel: 'இங்கே இறங்கவும்',
      liveBusHereLabel: 'நேரலைப் பேருந்து இங்கே உள்ளது',
      changeBusBtn: 'பேருந்தை மாற்று',
      passedStopsToggle: 'கடந்த நிறுத்தங்கள்',
      stopsAwayLabel: 'நிறுத்தங்கள் தள்ளி',
      timelineHeading: 'உங்கள் பயண நிறுத்தங்கள்',
      watchingBusPrefix: 'கண்காணிப்பது',
      watchThisBusBtn: 'நிறுத்தங்களைக் காட்டு',
      watchingThisBus: 'நிறுத்தங்கள் காட்டப்படுகிறது',
      preBoardingTimelineNote: 'வரும் பேருந்தின் நேரலை நிறுத்த நிலை',
      tapRowToWatchNote: 'பேருந்தின் நிறுத்தங்களைக் காண கீழே உள்ள பேருந்தைத் தட்டவும்',
      savedMinutesSuffix: 'நிமிடம் விரைவு',
      laterMinutesSuffix: 'நிமிடம் கூடுதல்',
      unverifiedBackupWarning: 'நேரலைச் சோதனை இந்தப் பேருந்தை உறுதிப்படுத்தவில்லை. ஏறும் முன் சரிபார்க்கவும்.',
      skippedAlternativesToggle: 'மற்ற பேருந்துகள் ஏன் தவிர்க்கப்பட்டன',
      moreBackupOptions: 'சரிபார்க்கப்பட்ட மற்ற வழிகள்',
      degradedFeedBanner: 'நேரலை சாலை அறிவிப்புகள் தாமதமாகின்றன. சில இடையூறுகள் தெரியாமல் இருக்கலாம்.',
    },
    alerts: {
      title: 'நகர சாலை அறிவிப்புகள்',
      subtitle: 'சென்னையில் அறிவிக்கப்பட்ட வழிமாற்றங்கள் மற்றும் மெதுவான பேருந்துப் பாதைகள்.',
      filterAll: 'அனைத்தும்',
      filterDetours: 'வழிமாற்றம்',
      filterTraffic: 'போக்குவரத்து',
      filterSlowRoads: 'மெதுவான சாலைகள்',
      emptyTitle: 'பொருத்தமான அறிவிப்புகள் எதுவும் இப்போது இல்லை',
      emptyBody: 'போக்குவரத்துத் துறை அறிவிப்புகள் வெளியாகும்போது இங்கே தோன்றும்.',
      detourTag: 'வழிமாற்றம்',
      trafficTag: 'போக்குவரத்து',
      roadWorkTag: 'சாலைப் பணி',
      accidentTag: 'விபத்து',
      slowRoadTag: 'மெதுவான சாலை',
      metroTag: 'மெட்ரோ அறிவிப்பு',
      busesPrefix: 'பேருந்துகள்',
      untilPrefix: 'வரை',
      noEndTime: 'முடியும் நேரம் குறிப்பிடப்படவில்லை',
      whyDetourBody: 'போக்குவரத்து காவல்துறை வெளியிட்டு பேருந்து வழித்தடங்களுடன் இணைக்கப்பட்டது.',
      whyTrafficBody: 'சென்னை சாலைகளில் அறிவிக்கப்பட்ட போக்குவரத்து அல்லது சாலைப் பணி.',
      whyRoadWorkBody: 'இங்கு சாலைப் பணி அல்லது கட்டுமானப் பணி நடைபெறுவதாகப் பதிவாகியுள்ளது.',
      whyAccidentBody: 'இந்தப் பகுதியில் போக்குவரத்து விபத்து அல்லது இடையூறு பதிவாகியுள்ளது.',
      whySlowRoadBody: 'சமீபத்திய MTC பேருந்து வேகத்தை இயல்பு வேகத்துடன் ஒப்பிட்டு கணக்கிடப்பட்டது.',
      weatherSummaryPrefix: 'சென்னை வானிலை:',
      tapCardMapHint: 'வரைபடத்தில் பார்க்க ஒரு அறிவிப்பைத் தட்டவும்.',
    },
  },
};

export function formatClock12hIst(hhmm: string | null | undefined): string {
  if (!hhmm) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!match) return hhmm;
  const h24 = Number(match[1]) % 24;
  const min = match[2];
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${suffix}`;
}

export function formatDurationMin(minutes: number, lang: SupportedLang): string {
  const m = Math.max(0, Math.round(minutes));
  if (m === 0) return lang === 'ta' ? 'இப்போது' : 'Now';
  return lang === 'ta' ? `${m} நிமி` : `${m} min`;
}

export function formatLeaveInMin(leaveMinutesFromNow: number | null, leaveClockHhmm: string, lang: SupportedLang): string {
  if (leaveMinutesFromNow !== null && leaveMinutesFromNow >= 0 && leaveMinutesFromNow <= 90) {
    if (leaveMinutesFromNow === 0) {
      return lang === 'ta' ? 'இப்போது புறப்பாடு' : 'Leave now';
    }
    return lang === 'ta'
      ? `${leaveMinutesFromNow} நிமிடத்தில் புறப்பாடு`
      : `Leave in ${leaveMinutesFromNow} min`;
  }
  const clock = formatClock12hIst(leaveClockHhmm);
  return lang === 'ta' ? `${clock} புறப்பாடு` : `Leave ${clock}`;
}

export function formatTransfersLabel(changes: number, lang: SupportedLang): string {
  if (changes <= 0) return SIMPLE_COPY[lang].planner.direct;
  if (changes === 1) return SIMPLE_COPY[lang].planner.oneTransfer;
  return lang === 'ta' ? `${changes} மாற்றங்கள்` : `${changes} transfers`;
}

export function formatLiveAge(ageSec: number | null | undefined, lang: SupportedLang, freshSec = 180): string {
  if (ageSec == null || !Number.isFinite(ageSec)) {
    return SIMPLE_COPY[lang].tracking.noLiveDataTimetable;
  }
  const s = Math.max(0, Math.round(ageSec));
  if (s <= freshSec) {
    if (s < 60) {
      return lang === 'ta'
        ? `நேரலை - ${s} வினாடிகளுக்கு முன் புதுப்பிக்கப்பட்டது`
        : `Live - updated ${s} ${s === 1 ? 'second' : 'seconds'} ago`;
    }
    const min = Math.round(s / 60);
    return lang === 'ta'
      ? `நேரலை - ${min} நிமிடத்திற்கு முன் புதுப்பிக்கப்பட்டது`
      : `Live - updated ${min} ${min === 1 ? 'minute' : 'minutes'} ago`;
  }
  const min = Math.max(1, Math.round(s / 60));
  return lang === 'ta'
    ? `கடைசியாக ${min} நிமிடங்களுக்கு முன் தெரிந்தது`
    : `Last seen ${min} ${min === 1 ? 'minute' : 'minutes'} ago`;
}

export function formatExpectedTime(hhmm: string | null | undefined, lang: SupportedLang): string {
  const clock = formatClock12hIst(hhmm);
  if (!clock) return SIMPLE_COPY[lang].tracking.expectedLabel;
  return lang === 'ta' ? `எதிர்பார்க்கப்படும் ${clock}` : `Expected ${clock}`;
}

export function formatTimetableTime(hhmm: string | null | undefined, lang: SupportedLang): string {
  const clock = formatClock12hIst(hhmm);
  if (!clock) return SIMPLE_COPY[lang].tracking.timetableLabel;
  return lang === 'ta' ? `அட்டவணை ${clock}` : `Timetable ${clock}`;
}

/**
 * Amendment 4: Plain-language bus speed hint wording.
 */
export function formatSlowerBusesNear(place: string, lang: SupportedLang): string {
  const cleanPlace = place.trim();
  if (!cleanPlace) {
    return lang === 'ta'
      ? 'உங்கள் வழியில் பேருந்துகள் வழக்கத்தை விட மெதுவாகச் செல்கின்றன.'
      : 'Buses are running slower than usual on this stretch.';
  }
  return lang === 'ta'
    ? `${cleanPlace} அருகில் பேருந்துகள் வழக்கத்தை விட மெதுவாகச் செல்கின்றன.`
    : `Buses are running slower than usual near ${cleanPlace}.`;
}

export function formatDetourNear(
  place: string,
  level: 'HIGH' | 'MEDIUM',
  lang: SupportedLang
): string {
  const cleanPlace = place.trim() || (lang === 'ta' ? 'உங்கள் வழி' : 'your route');
  if (level === 'MEDIUM') {
    return lang === 'ta'
      ? `${cleanPlace} அருகில் உள்ள வழிமாற்றம் இந்தப் பேருந்தைப் பாதிக்கலாம்.`
      : `Detour near ${cleanPlace} may affect this bus.`;
  }
  return lang === 'ta'
    ? `${cleanPlace} அருகில் வழிமாற்றம் அறிவிக்கப்பட்டுள்ளது.`
    : `Detour reported near ${cleanPlace}.`;
}

export function formatAlarmSwitchLabel(stopName: string, stopsBefore: number, lang: SupportedLang): string {
  const count = Math.max(1, Math.round(stopsBefore));
  const cleanStop = stopName.trim() || (lang === 'ta' ? 'என் நிறுத்தம்' : 'my stop');
  if (lang === 'ta') {
    return `${cleanStop} வருவதற்கு ${count} நிறுத்தங்களுக்கு முன் எச்சரி`;
  }
  return `Alert me ${count} ${count === 1 ? 'stop' : 'stops'} before ${cleanStop}`;
}

/**
 * Amendment 6: Pre-alarm stale position warning (~360s / 6 min).
 */
export function formatAlarmStaleWarning(staleSec: number, lang: SupportedLang): string {
  const min = Math.max(1, Math.round(staleSec / 60));
  if (lang === 'ta') {
    return `பேருந்து சிக்னல் ${min} நிமிடமாகப் புதுப்பிக்கப்படவில்லை. எச்சரிக்கை இன்னும் இயக்கத்தில் உள்ளது.`;
  }
  return `Bus signal hasn't updated for ${min} min. Alarm is still on.`;
}

/**
 * Amendment 6: Paused alarm when bus not seen for 900s (15 min) or configured cutoff.
 */
export function formatAlarmPausedNotSeen(minutes: number, lang: SupportedLang): string {
  const min = Math.max(1, Math.round(minutes));
  if (lang === 'ta') {
    return `எச்சரிக்கை இடைநிறுத்தம் - பேருந்து ${min} நிமிடமாகத் தெரியவில்லை`;
  }
  return `Alarm paused - bus not seen for ${min} min`;
}

export function formatSkippedStopWarning(stopName: string, lang: SupportedLang): string {
  const cleanStop = stopName.trim() || (lang === 'ta' ? 'உங்கள் நிறுத்தம்' : 'your stop');
  return lang === 'ta'
    ? `இந்தப் பேருந்து ${cleanStop} நிறுத்தத்தில் நிற்காமல் செல்லலாம்.`
    : `This bus may not stop at ${cleanStop}.`;
}

export function formatBoardRouteAt(
  routeName: string | null | undefined,
  stopName: string | null | undefined,
  inMin: number | null | undefined,
  lang: SupportedLang
): string {
  const busLabel = routeName?.trim() || (lang === 'ta' ? 'உங்கள் பேருந்தில்' : 'your bus');
  const stopLabel = stopName?.trim() || (lang === 'ta' ? 'நிறுத்தத்தில்' : 'your stop');
  if (lang === 'ta') {
    if (inMin !== null && inMin !== undefined) {
      return inMin === 0
        ? `${stopLabel} நிறுத்தத்தில் ${busLabel} ஏறவும். இப்போது வருகிறது.`
        : `${stopLabel} நிறுத்தத்தில் ${busLabel} ஏறவும். சுமார் ${inMin} நிமிடத்தில் வரும்.`;
    }
    return `${stopLabel} நிறுத்தத்தில் ${busLabel} ஏறவும்.`;
  }
  if (inMin !== null && inMin !== undefined) {
    return inMin === 0
      ? `Board ${busLabel} at ${stopLabel}. Arriving now.`
      : `Board ${busLabel} at ${stopLabel}. About ${inMin} min away.`;
  }
  return `Board ${busLabel} at ${stopLabel}.`;
}

export function formatStopsToGoHero(
  remainingStops: number | null,
  nextStopName: string | null,
  alightStopName: string | null,
  lang: SupportedLang
): string {
  const alight = alightStopName?.trim() || (lang === 'ta' ? 'உங்கள் நிறுத்தம்' : 'your stop');
  const next = nextStopName?.trim();
  if (lang === 'ta') {
    const countText =
      remainingStops === 0
        ? `${alight} நிறுத்தத்திற்கு வந்துவிட்டீர்கள்.`
        : remainingStops === 1
          ? 'இன்னும் 1 நிறுத்தம்.'
          : remainingStops != null
            ? `இன்னும் ${remainingStops} நிறுத்தங்கள்.`
            : `${alight} நோக்கிச் செல்கிறது.`;
    return [countText, next ? `அடுத்து: ${next}.` : '', remainingStops !== 0 ? `${alight} இல் இறங்கவும்.` : '']
      .filter(Boolean)
      .join(' ');
  }
  if (remainingStops === 0) {
    return `You are at ${alight}. Get off here.`;
  }
  const stopsPart =
    remainingStops === 1
      ? '1 stop to go.'
      : remainingStops != null
        ? `${remainingStops} stops to go.`
        : `Heading to ${alight}.`;
  return [stopsPart, next ? `Next: ${next}.` : '', `Get off at ${alight}.`]
    .filter(Boolean)
    .join(' ');
}

export function formatArrivedAt(stopName: string | null | undefined, lang: SupportedLang): string {
  const clean = stopName?.trim() || (lang === 'ta' ? 'உங்கள் நிறுத்தம்' : 'your stop');
  return lang === 'ta' ? `${clean} நிறுத்தத்திற்கு வந்துவிட்டீர்கள்.` : `You've arrived at ${clean}.`;
}

export function formatRouteLevelBusLabel(routeName: string | null | undefined, lang: SupportedLang): string {
  const r = routeName?.trim() || (lang === 'ta' ? 'இந்த வழித்தடம்' : 'this route');
  return lang === 'ta' ? `வழி ${r} இல் செல்லும் பேருந்து` : `A bus on route ${r}`;
}

export function formatReliabilityUsuallyLate(
  avgLateMin: number,
  sampleCount: number,
  lang: SupportedLang
): string {
  const mins = Math.max(0, Math.round(avgLateMin));
  if (lang === 'ta') {
    return mins === 0
      ? `இந்த நேரத்தில் பொதுவாக நேரத்திற்கு வருகிறது (${sampleCount} பயணங்களின் அடிப்படையில்).`
      : `இந்த நேரத்தில் சுமார் ${mins} நிமிடம் தாமதமாகும் (${sampleCount} பயணங்களின் அடிப்படையில்).`;
  }
  return mins === 0
    ? `Usually on time around this hour (based on ${sampleCount} trips).`
    : `Usually about ${mins} min late around this hour (based on ${sampleCount} trips).`;
}

export function formatRoadWorkNear(place: string, lang: SupportedLang): string {
  const clean = place.trim();
  if (lang === 'ta') {
    return clean
      ? `${clean} அருகே சாலைப் பணி. தாமதம் ஏற்படலாம்.`
      : 'இந்த வழித்தடத்தில் சாலைப் பணி உள்ளது.';
  }
  return clean
    ? `Road work near ${clean}. Delays possible.`
    : 'Road work reported along this route.';
}

export function formatAccidentNear(place: string, lang: SupportedLang): string {
  const clean = place.trim();
  if (lang === 'ta') {
    return clean
      ? `${clean} அருகே போக்குவரத்து இடையூறு. தாமதம் ஏற்படலாம்.`
      : 'இந்த வழித்தடத்தில் போக்குவரத்து இடையூறு உள்ளது.';
  }
  return clean
    ? `Traffic incident near ${clean}. Expect delays.`
    : 'Traffic incident reported along this route.';
}


