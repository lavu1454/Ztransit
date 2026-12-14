import type { SupportedLang } from '../shared/types.ts';

export const COPY: Record<
  SupportedLang,
  {
    nav: {
      planner: string;
      companion: string;
      routes: string;
      stops: string;
      live: string;
      alerts: string;
      inspector: string;
      sources: string;
      forDevelopers: string;
    };
    planner: {
      title: string;
      subtitle: string;
      originLabel: string;
      destinationLabel: string;
      originPlaceholder: string;
      destPlaceholder: string;
      dateLabel: string;
      timeLabel: string;
      departNow: string;
      leaveAt: string;
      useMyLocation: string;
      planButton: string;
      planning: string;
      swap: string;
      emptyState: string;
      noOptions: string;
      selectOptionPrompt: string;
      walk: string;
      board: string;
      alight: string;
      every: string;
      stops: string;
      alsoRuns: string;
      matchedBuses: string;
      journeyAlerts: string;
      followJourney: string;
      hideFollowJourney: string;
      backToList: string;
      mapView: string;
      listView: string;
      departingToday: string;
      rainAdvisoryTitle: string;
      roadSpeedTitle: string;
      optionsFound: string;
      transferSingular: string;
      transferPlural: string;
      directTrip: string;
      stopTimelineTitle: string;
      stopTimelineLiveNote: string;
      stopTimelineScheduleNote: string;
      noLiveBusesMatched: string;
      overlayHidden: string;
      liveMatchedCount: string;
      outdatedCount: string;
      selectedBusTitle: string;
      selectedBusLastSeen: string;
      geoUnavailable: string;
      geoSetNearest: string;
      geoNoneFound: string;
      geoLookupFailed: string;
      geoDenied: string;
      startCompanion: string;
      openCompanion: string;
    };
    search: {
      find: string;
      searching: string;
      locating: string;
      searchingHint: string;
      typeToSearch: string;
      noMatchPrefix: string;
      noMatchHint: string;
      selectLocation: string;
      matchesSingular: string;
      matchesPlural: string;
      clearLabel: string;
      retry: string;
      stopTag: string;
      metroTag: string;
      placeTag: string;
    };
    common: {
      loading: string;
      search: string;
      refresh: string;
      retry: string;
      clear: string;
      close: string;
      nearMe: string;
      showRealtime: string;
      acOnly: string;
      electricOnly: string;
      lowFloorOnly: string;
      source: string;
      updated: string;
      ghostBus: string;
      skipToContent: string;
      skipIntro: string;
      offlineBanner: string;
      lightTheme: string;
      darkTheme: string;
      motionEnabled: string;
      motionReduced: string;
      viewDetails: string;
      hideDetails: string;
      busLabel: string;
      metroLabel: string;
    };
    monitor: {
      consentTitle: string;
      consentExplain: string;
      consentCheckbox: string;
      startMonitoring: string;
      starting: string;
      startReplayDemo: string;
      replayLabel: string;
      pauseMonitoring: string;
      resumeMonitoring: string;
      deleteJourney: string;
      boardedLeg: string;
      boardedDone: string;
      viewAlternatives: string;
      checkingShort: string;
      keepOriginal: string;
      dismiss: string;
      acceptAlternative: string;
      checkingAlternatives: string;
      detailsToggle: string;
      delayUnknown: string;
      mapRelevantOnly: string;
      mapAllAlerts: string;
      stateActive: string;
      statePlanned: string;
      statePaused: string;
      stateCompleted: string;
      stateEnded: string;
      liveConnected: string;
      pollingBackup: string;
      offlineShort: string;
      offlineNotice: string;
      plannedNotice: string;
      alternativesTitle: string;
      noClearAltFallback: string;
      checkedCandidatesSummary: string;
      partiallyCheckedHeading: string;
      disruptedOptionsHeading: string;
      rejectedSummaryToggle: string;
      checkAlternativesAction: string;
      switchedNoticeTemplate: string;
      technicalPanelTitle: string;
      matchedOfficialHeading: string;
      openOriginalPost: string;
    };
    alerts: {
      title: string;
      subtitle: string;
      officialSection: string;
      officialEmpty: string;
      deviationsSection: string;
      deviationsSubtitle: string;
      deviationsEmpty: string;
      slowRoadsSection: string;
      slowRoadsSubtitle: string;
      slowRoadsEmpty: string;
      roadworksSection: string;
      roadworksSubtitle: string;
      roadworksEmpty: string;
      roadworksUnavailable: string;
      feedStatusToggle: string;
      trafficPaceTitle: string;
      routeImpactSummary: string;
    };
    live: {
      title: string;
      subtitle: string;
      filterPlaceholder: string;
      showingCount: string;
      emptyFiltered: string;
      busHeading: string;
      routeLabel: string;
      lastUpdatedLabel: string;
      statusLabel: string;
      featuresLabel: string;
      allTypes: string;
      viewOnMapHint: string;
      technicalDetailsToggle: string;
    };
    routes: {
      title: string;
      subtitle: string;
      searchPlaceholder: string;
      emptyList: string;
      selectPrompt: string;
      stopsHeading: string;
      liveBusesHeading: string;
      noLiveOnRoute: string;
      operatorLabel: string;
    };
    stops: {
      title: string;
      subtitle: string;
      searchPlaceholder: string;
      nearMeButton: string;
      emptyList: string;
      selectPrompt: string;
      departuresHeading: string;
      noDepartures: string;
      nearbyRoutesHeading: string;
    };
    sources: {
      title: string;
      subtitle: string;
      plainSummaryTitle: string;
      canSeeTitle: string;
      cannotSeeTitle: string;
      canSeePoints: string[];
      cannotSeePoints: string[];
      liveChecksHeading: string;
      technicalFeedsToggle: string;
    };
    inspector: {
      title: string;
      subtitle: string;
      audienceNotice: string;
    };
    mapLegend: {
      title: string;
      busRoute: string;
      metroRoute: string;
      walkPath: string;
      officialAlert: string;
      slowerTraffic: string;
      possibleDetour: string;
      liveBus: string;
      outdatedBus: string;
    };
  }
> = {
  en: {
    nav: {
      planner: 'Planner',
      companion: 'Live Trip',
      routes: 'Routes',
      stops: 'Stops',
      live: 'Live Buses',
      alerts: 'Alerts',
      inspector: 'API Inspector',
      sources: 'Sources',
      forDevelopers: 'For developers',
    },
    planner: {
      title: 'Chennai Journey Planner',
      subtitle: 'Plan MTC bus and Metro trips with real Chennai schedules, live bus locations, and road-condition checks.',
      originLabel: 'From (stop or area)',
      destinationLabel: 'To (stop or area)',
      originPlaceholder: 'Type a bus stop or area',
      destPlaceholder: 'Type your destination stop or area',
      dateLabel: 'Travel date',
      timeLabel: 'Leave after',
      departNow: 'Leave now',
      leaveAt: 'Choose time',
      useMyLocation: 'Use my location',
      planButton: 'Find Journeys',
      planning: 'Finding journeys...',
      swap: 'Swap',
      emptyState: 'Choose where you are starting from and where you want to go in Chennai to see bus and Metro options.',
      noOptions: 'No matching bus or Metro journeys were found for that time. Try adjusting your departure time or nearby stop.',
      selectOptionPrompt: 'Select any option to view step-by-step directions, live buses, and road checks on the map.',
      walk: 'Walk',
      board: 'Get on at',
      alight: 'Get off at',
      every: 'Usually every',
      stops: 'stops',
      alsoRuns: 'Other buses on this stretch',
      matchedBuses: 'Live buses currently on this route',
      journeyAlerts: 'Official alerts along this journey',
      followJourney: 'View all stops',
      hideFollowJourney: 'Hide stop list',
      backToList: 'All options',
      mapView: 'Map',
      listView: 'Journeys',
      departingToday: 'Leaving today',
      rainAdvisoryTitle: 'Chennai Weather & Walking Conditions',
      roadSpeedTitle: 'Chennai Road Traffic Pace',
      optionsFound: 'journey options',
      transferSingular: '1 transfer',
      transferPlural: 'transfers',
      directTrip: 'Direct (no transfer)',
      stopTimelineTitle: 'Stops Along Your Journey',
      stopTimelineLiveNote: 'Live buses are shown on the map. Stop-by-stop bus arrival times are based on the schedule.',
      stopTimelineScheduleNote: 'Showing the scheduled list of stops for this trip. Live bus tracking is not currently matched to this departure.',
      noLiveBusesMatched: 'No live bus GPS matched right now',
      overlayHidden: 'Live buses hidden on map',
      liveMatchedCount: 'live bus(es) on route',
      outdatedCount: 'outdated bus update(s)',
      selectedBusTitle: 'Selected Bus',
      selectedBusLastSeen: 'Last seen',
      geoUnavailable: 'Your browser cannot share location right now. Please type a stop name instead.',
      geoSetNearest: 'Starting point set to nearest stop:',
      geoNoneFound: 'No Chennai bus or Metro stops were found near your location.',
      geoLookupFailed: 'Could not look up the nearest Chennai stop right now.',
      geoDenied: 'Location permission was blocked or unavailable. Type a stop name instead.',
      startCompanion: 'Track bus live',
      openCompanion: 'Track bus live',
    },
    search: {
      find: 'Find',
      searching: 'Searching...',
      locating: 'Locating...',
      searchingHint: 'Looking up Chennai stops and places...',
      typeToSearch: 'Keep typing or press Find to choose a matching Chennai stop or area.',
      noMatchPrefix: 'No Chennai stops or places matched',
      noMatchHint: 'Try a nearby landmark, road name, or bus stop name.',
      selectLocation: 'Choose a stop or place',
      matchesSingular: 'match',
      matchesPlural: 'matches',
      clearLabel: 'Clear',
      retry: 'Try again',
      stopTag: 'Bus Stop',
      metroTag: 'Metro Station',
      placeTag: 'Chennai Area',
    },
    common: {
      loading: 'Loading...',
      search: 'Search',
      refresh: 'Refresh',
      retry: 'Try again',
      clear: 'Clear',
      close: 'Close',
      nearMe: 'Near Me',
      showRealtime: 'Show live buses',
      acOnly: 'AC',
      electricOnly: 'Electric',
      lowFloorOnly: 'Low-Floor',
      source: 'Source',
      updated: 'Updated',
      ghostBus: 'No live bus tracked right now',
      skipToContent: 'Skip to main content',
      skipIntro: 'Skip',
      offlineBanner: 'You appear to be offline. Live bus locations and traffic alerts cannot update until your connection returns.',
      lightTheme: 'Light',
      darkTheme: 'Dark',
      motionEnabled: 'Motion on',
      motionReduced: 'Reduced motion',
      viewDetails: 'View details',
      hideDetails: 'Hide details',
      busLabel: 'Bus',
      metroLabel: 'Metro',
    },
    monitor: {
      consentTitle: 'Watch this journey for traffic disruptions',
      consentExplain: 'We check official Chennai traffic alerts, live bus speeds, and possible bus detours while this tab is open. Only your trip details and a private session token are kept for up to 24 hours — no name, phone number, or login is needed.',
      consentCheckbox: 'Save this trip temporarily in this browser so ZTransit can alert me about disruptions while this tab is open.',
      startMonitoring: 'Watch this journey',
      starting: 'Starting...',
      startReplayDemo: 'Try sample disruption replay (not live)',
      replayLabel: 'Sample replay (not live)',
      pauseMonitoring: 'Pause alerts',
      resumeMonitoring: 'Resume alerts',
      deleteJourney: 'Stop & remove',
      boardedLeg: "I'm on Bus",
      boardedDone: 'On Bus',
      viewAlternatives: 'See alternative journeys',
      checkingShort: 'Checking...',
      keepOriginal: 'Keep my current journey',
      dismiss: 'Dismiss',
      acceptAlternative: 'Switch to this journey',
      checkingAlternatives: 'Checking alternative bus journeys against current traffic alerts, road speeds, and live bus routes...',
      detailsToggle: 'View monitoring & source details',
      delayUnknown: 'Extra travel time unknown',
      mapRelevantOnly: 'My journey alerts',
      mapAllAlerts: 'All Chennai alerts',
      stateActive: 'Watching your journey',
      statePlanned: 'Scheduled to watch',
      statePaused: 'Alerts paused',
      stateCompleted: 'Trip completed',
      stateEnded: 'Monitoring ended',
      liveConnected: 'Live updates on',
      pollingBackup: 'Auto-checking every minute',
      offlineShort: 'Offline',
      offlineNotice: 'You are offline — showing the last traffic check we received until your internet reconnects.',
      plannedNotice: 'Monitoring will start automatically 45 minutes before your scheduled departure so you are not alerted too early.',
      alternativesTitle: 'Alternative journeys compared to your current trip',
      noClearAltFallback: 'No clearly faster or trouble-free alternative was verified right now. You may want to stay with your current journey or check again shortly.',
      checkedCandidatesSummary: 'Checked options against live traffic and bus data',
      partiallyCheckedHeading: 'Partially checked options (some live data was missing — check at your stop)',
      disruptedOptionsHeading: 'Other available options (also show traffic or disruption risks)',
      rejectedSummaryToggle: 'Why other options were flagged or skipped',
      checkAlternativesAction: 'Check alternative journeys',
      switchedNoticeTemplate: 'Switched to your new journey. We checked it right away and are now watching it for updates.',
      technicalPanelTitle: 'Technical feed freshness & evidence',
      matchedOfficialHeading: 'Matched official announcements',
      openOriginalPost: 'Read original announcement',
    },
    alerts: {
      title: 'Chennai Traffic & Transit Conditions',
      subtitle: 'Plain-language updates from official Chennai traffic notices, live bus movement, and road speeds.',
      officialSection: 'Official Traffic & Transit Announcements',
      officialEmpty: 'No active official traffic or transit announcements are listed right now.',
      deviationsSection: 'Possible Bus Detours (Detected from Live GPS)',
      deviationsSubtitle: 'Detected when live MTC buses travel away from their normal route. These are not official MTC announcements.',
      deviationsEmpty: 'No unusual off-route bus detours are detected right now.',
      slowRoadsSection: 'Slower Traffic Roads Right Now',
      slowRoadsSubtitle: 'Roads where live Chennai buses are currently moving significantly slower than their usual pace.',
      slowRoadsEmpty: 'No major bus road slowdowns are detected right now.',
      roadworksSection: 'Mapped Road Construction Areas',
      roadworksSubtitle: 'Roads tagged as under construction on OpenStreetMap. Active lane closures are not always confirmed.',
      roadworksEmpty: 'No mapped construction areas returned in the latest check.',
      roadworksUnavailable: "We couldn't check construction map data right now. Some roadworks may not be shown.",
      feedStatusToggle: 'View feed freshness & technical diagnostics',
      trafficPaceTitle: 'Overall Chennai Bus Traffic Pace',
      routeImpactSummary: 'Currently monitored active alerts',
    },
    live: {
      title: 'Live Chennai Buses',
      subtitle: 'Real-time locations of MTC buses currently sharing GPS updates across Chennai.',
      filterPlaceholder: 'Filter by bus number',
      showingCount: 'buses shown',
      emptyFiltered: 'No live buses match your current filter. Try clearing the route number or bus-type filter.',
      busHeading: 'Bus',
      routeLabel: 'Route',
      lastUpdatedLabel: 'Last updated',
      statusLabel: 'Status',
      featuresLabel: 'Bus features',
      allTypes: 'All buses',
      viewOnMapHint: 'Tap any bus on the map or list to check when its location was last updated.',
      technicalDetailsToggle: 'Technical tracking details',
    },
    routes: {
      title: 'Chennai Bus & Metro Routes',
      subtitle: 'Look up any MTC bus number or Chennai Metro line to see its stops and live buses.',
      searchPlaceholder: 'Search by bus number or area',
      emptyList: 'No matching routes found. Try another bus number or area name.',
      selectPrompt: 'Choose a route from the list to view its stop sequence and live buses.',
      stopsHeading: 'Stops on this route',
      liveBusesHeading: 'Live buses on this route right now',
      noLiveOnRoute: 'No live buses are currently reporting GPS on this route.',
      operatorLabel: 'Service',
    },
    stops: {
      title: 'Chennai Bus Stops & Metro Stations',
      subtitle: 'Find a stop to check upcoming scheduled departures and connecting routes.',
      searchPlaceholder: 'Search by stop name or area',
      nearMeButton: 'Find stops near me',
      emptyList: 'No matching stops found. Try another area or stop name.',
      selectPrompt: 'Select a stop to view upcoming scheduled departures.',
      departuresHeading: 'Upcoming departures',
      noDepartures: 'No upcoming departures found in the next window.',
      nearbyRoutesHeading: 'Routes serving this stop',
    },
    sources: {
      title: 'How ZTransit Checks Your Journey',
      subtitle: 'Where our Chennai schedule, live bus, and traffic information comes from — and what we cannot see.',
      plainSummaryTitle: 'What ZTransit can and cannot verify',
      canSeeTitle: 'What we check automatically',
      cannotSeeTitle: 'What may still be missing',
      canSeePoints: [
        'Official MTC bus and Chennai Metro timetables and stop locations.',
        'Live MTC bus GPS locations and bus-speed slowdowns across Chennai roads.',
        'Official Greater Chennai Traffic Police and MTC advisories published via Reclaim Chennai.',
        'Repeated off-route MTC bus movement that may suggest an unannounced local detour.',
      ],
      cannotSeePoints: [
        'Unannounced street blockages, sudden waterlogging, or local police barricades that have not been published.',
        'Exact extra delay minutes when traffic authorities do not publish a delay estimate.',
        'Buses whose GPS tracker is turned off or temporarily not reporting.',
        'Road construction data whenever the community OpenStreetMap service is temporarily unreachable.',
      ],
      liveChecksHeading: 'Current status of each information source',
      technicalFeedsToggle: 'View technical dataset versions, checksums & feed metadata',
    },
    inspector: {
      title: 'Technical API & Feed Inspector',
      subtitle: 'Diagnostic view for developers and transit auditors inspecting raw upstream endpoints.',
      audienceNotice: 'This page shows raw technical data for troubleshooting. For everyday travel updates, use Planner or Alerts.',
    },
    mapLegend: {
      title: 'Map Guide',
      busRoute: 'Bus route',
      metroRoute: 'Metro line',
      walkPath: 'Walking path',
      officialAlert: 'Official traffic alert',
      slowerTraffic: 'Slower traffic road',
      possibleDetour: 'Possible bus detour (unconfirmed)',
      liveBus: 'Live bus',
      outdatedBus: 'Outdated bus location',
    },
  },
  ta: {
    nav: {
      planner: 'பயண திட்டம்',
      companion: 'நேரலை பயணம்',
      routes: 'வழித்தடங்கள்',
      stops: 'நிறுத்தங்கள்',
      live: 'நேரலை பேருந்துகள்',
      alerts: 'எச்சரிக்கைகள்',
      inspector: 'API ஆய்வாளர்',
      sources: 'தரவு மூலங்கள்',
      forDevelopers: 'உருவாக்குநர்களுக்கு',
    },
    planner: {
      title: 'சென்னை பயணத் திட்டமிடல்',
      subtitle: 'சென்னை MTC பேருந்து மற்றும் மெட்ரோ அட்டவணை, நேரலை பேருந்து இருப்பிடம் மற்றும் சாலை நிலைகளுடன் பயணத்தைத் திட்டமிடுங்கள்.',
      originLabel: 'புறப்படும் இடம் / நிறுத்தம்',
      destinationLabel: 'சேரும் இடம் / நிறுத்தம்',
      originPlaceholder: 'புறப்படும் நிறுத்தம் அல்லது பகுதியைத் தட்டச்சு செய்க',
      destPlaceholder: 'சேரும் நிறுத்தம் அல்லது பகுதியைத் தட்டச்சு செய்க',
      dateLabel: 'பயண தேதி',
      timeLabel: 'புறப்படும் நேரம்',
      departNow: 'இப்போது புறப்படு',
      leaveAt: 'நேரம் தேர்வு',
      useMyLocation: 'என் இருப்பிடம்',
      planButton: 'வழி தேடு',
      planning: 'வழிகளைத் தேடுகிறது...',
      swap: 'மாற்று',
      emptyState: 'பேருந்து மற்றும் மெட்ரோ பயண வழிகளைப் பார்க்க புறப்படும் மற்றும் சேரும் இடங்களைத் தேர்வு செய்யவும்.',
      noOptions: 'இந்த நேரத்திற்கு பொருத்தமான பேருந்து அல்லது மெட்ரோ வழி கிடைக்கவில்லை. புறப்படும் நேரத்தை மாற்றி முயற்சிக்கவும்.',
      selectOptionPrompt: 'வரைபடத்தில் வழிமுறைகள், நேரலை பேருந்துகள் மற்றும் சாலை நிலைகளைப் பார்க்க ஒரு வழியைத் தேர்ந்தெடுக்கவும்.',
      walk: 'நடைபயணம்',
      board: 'ஏறும் நிறுத்தம்',
      alight: 'இறங்கும் நிறுத்தம்',
      every: 'வழக்கமான இடைவெளி',
      stops: 'நிறுத்தங்கள்',
      alsoRuns: 'இதே வழியில் செல்லும் பிற பேருந்துகள்',
      matchedBuses: 'இந்த வழித்தடத்தில் உள்ள நேரலை பேருந்துகள்',
      journeyAlerts: 'இந்தப் பயணத்திற்கான அதிகாரப்பூர்வ அறிவிப்புகள்',
      followJourney: 'அனைத்து நிறுத்தங்கள்',
      hideFollowJourney: 'நிறுத்தப் பட்டியலை மறை',
      backToList: 'எல்லா வழிகள்',
      mapView: 'வரைபடம்',
      listView: 'வழிகள்',
      departingToday: 'இன்று புறப்பாடு',
      rainAdvisoryTitle: 'சென்னை வானிலை & நடைபயண நிலை',
      roadSpeedTitle: 'சென்னை சாலை போக்குவரத்து வேகம்',
      optionsFound: 'பயண வழிகள்',
      transferSingular: '1 மாற்றம்',
      transferPlural: 'மாற்றங்கள்',
      directTrip: 'நேரடி பயணம் (மாற்றம் இல்லை)',
      stopTimelineTitle: 'உங்கள் பயணத்தின் நிறுத்தங்கள்',
      stopTimelineLiveNote: 'நேரலை பேருந்துகள் வரைபடத்தில் காட்டப்படுகின்றன. ஒவ்வொரு நிறுத்தத்தின் நேரமும் அட்டவணை அடிப்படையிலானது.',
      stopTimelineScheduleNote: 'இந்தப் பயணத்திற்கான அட்டவணை நிறுத்தங்கள் காட்டப்படுகின்றன. இந்தப் புறப்பாட்டிற்கு நேரலை GPS இன்னும் இணையவில்லை.',
      noLiveBusesMatched: 'நேரலை பேருந்து GPS இப்போது பொருந்தவில்லை',
      overlayHidden: 'நேரலை பேருந்துகள் மறைக்கப்பட்டுள்ளன',
      liveMatchedCount: 'நேரலை பேருந்து(கள்)',
      outdatedCount: 'பழைய பேருந்துத் தகவல்',
      selectedBusTitle: 'தேர்ந்தெடுக்கப்பட்ட பேருந்து',
      selectedBusLastSeen: 'கடைசியாகப் பார்த்த நேரம்',
      geoUnavailable: 'உங்கள் உலாவியில் இருப்பிட சேவை இல்லை. நிறுத்தப் பெயரைத் தட்டச்சு செய்யவும்.',
      geoSetNearest: 'அருகிலுள்ள நிறுத்தம் தேர்ந்தெடுக்கப்பட்டது:',
      geoNoneFound: 'உங்கள் இருப்பிடத்திற்கு அருகில் சென்னை பேருந்து நிறுத்தம் எதுவும் கிடைக்கவில்லை.',
      geoLookupFailed: 'அருகிலுள்ள நிறுத்தத்தை இப்போது தேட முடியவில்லை.',
      geoDenied: 'இருப்பிட அனுமதி கிடைக்கவில்லை. நிறுத்தப் பெயரைத் தட்டச்சு செய்யவும்.',
      startCompanion: 'பேருந்தை நேரலையில் பார்',
      openCompanion: 'பேருந்தை நேரலையில் பார்',
    },
    search: {
      find: 'தேடு',
      searching: 'தேடுகிறது...',
      locating: 'தேடுகிறது...',
      searchingHint: 'சென்னை நிறுத்தங்கள் மற்றும் இடங்களைத் தேடுகிறது...',
      typeToSearch: 'சென்னை நிறுத்தத்தைத் தேட தட்டச்சு செய்யவும் அல்லது தேடு என்பதை அழுத்தவும்.',
      noMatchPrefix: 'பொருத்தமான சென்னை நிறுத்தம் கிடைக்கவில்லை:',
      noMatchHint: 'அருகிலுள்ள முக்கிய சாலை அல்லது பேருந்து நிறுத்தப் பெயரை முயற்சிக்கவும்.',
      selectLocation: 'ஒரு நிறுத்தம் அல்லது இடத்தைத் தேர்வு செய்க',
      matchesSingular: 'பொருத்தம்',
      matchesPlural: 'பொருத்தங்கள்',
      clearLabel: 'அழி',
      retry: 'மீண்டும் முயல்க',
      stopTag: 'பேருந்து நிறுத்தம்',
      metroTag: 'மெட்ரோ நிலையம்',
      placeTag: 'சென்னை பகுதி',
    },
    common: {
      loading: 'ஏற்றுகிறது...',
      search: 'தேடு',
      refresh: 'புதுப்பி',
      retry: 'மீண்டும் முயல்க',
      clear: 'அழி',
      close: 'மூடு',
      nearMe: 'அருகிலுள்ளவை',
      showRealtime: 'நேரலை பேருந்துகளைக் காட்டு',
      acOnly: 'ஏசி (AC)',
      electricOnly: 'மின்சாரம்',
      lowFloorOnly: 'தாழ்தளம்',
      source: 'மூலம்',
      updated: 'புதுப்பிப்பு',
      ghostBus: 'நேரலை பேருந்துத் தகவல் இப்போது இல்லை',
      skipToContent: 'முதன்மை உள்ளடக்கத்திற்கு செல்',
      skipIntro: 'தவிர்',
      offlineBanner: 'இணைய இணைப்பு இல்லை. இணைப்பு திரும்பும் வரை நேரலை பேருந்து மற்றும் போக்குவரத்துத் தகவல் புதுப்பிக்கப்படாது.',
      lightTheme: 'வெளிச்சம்',
      darkTheme: 'இருள்',
      motionEnabled: 'அசைவு இயக்கத்தில்',
      motionReduced: 'குறைந்த அசைவு',
      viewDetails: 'விவரங்களைப் பார்க்க',
      hideDetails: 'விவரங்களை மறைக்க',
      busLabel: 'பேருந்து',
      metroLabel: 'மெட்ரோ',
    },
    monitor: {
      consentTitle: 'போக்குவரத்து இடையூறுகளுக்காக இந்தப் பயணத்தைக் கண்காணிக்கவும்',
      consentExplain: 'இந்தப் பக்கம் திறந்திருக்கும்போது அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்புகள், நேரலை பேருந்து வேகம் மற்றும் வழிமாற்றங்களைச் சரிபார்ப்போம். பயண விவரமும் தனிப்பட்ட குறியீடும் மட்டுமே 24 மணி நேரம் சேமிக்கப்படும் — பெயர் அல்லது தொலைபேசி எண் தேவையில்லை.',
      consentCheckbox: 'இந்தப் பக்கம் திறந்திருக்கும்போது இடையூறு அறிவிப்புகளைப் பெற இந்தப் பயணத்தைத் தற்காலிகமாகச் சேமிக்க சம்மதிக்கிறேன்.',
      startMonitoring: 'இந்தப் பயணத்தைக் கண்காணி',
      starting: 'தொடங்குகிறது...',
      startReplayDemo: 'மாதிரி இடையூறு சோதனை (நேரலை அல்ல)',
      replayLabel: 'மாதிரி சோதனை (நேரலை அல்ல)',
      pauseMonitoring: 'அறிவிப்புகளை நிறுத்து',
      resumeMonitoring: 'அறிவிப்புகளைத் தொடர்க',
      deleteJourney: 'நிறுத்தி நீக்கு',
      boardedLeg: 'ஏறிவிட்டேன்: பேருந்து',
      boardedDone: 'பயணத்தில்: பேருந்து',
      viewAlternatives: 'மாற்று வழிகளைப் பார்க்க',
      checkingShort: 'சரிபார்க்கிறது...',
      keepOriginal: 'இப்போதைய வழியே தொடர்க',
      dismiss: 'மறை',
      acceptAlternative: 'இந்த வழிக்கு மாறவும்',
      checkingAlternatives: 'தற்போதைய போக்குவரத்து அறிவிப்புகள், சாலை வேகம் மற்றும் பேருந்து இயக்கத்திற்கு எதிராக மாற்று வழிகளைச் சரிபார்க்கிறது...',
      detailsToggle: 'கண்காணிப்பு & தரவு விவரங்கள்',
      delayUnknown: 'கூடுதல் பயண நேரம் தெரியவில்லை',
      mapRelevantOnly: 'என் பயண எச்சரிக்கைகள்',
      mapAllAlerts: 'அனைத்து சென்னை எச்சரிக்கைகள்',
      stateActive: 'பயணம் கண்காணிக்கப்படுகிறது',
      statePlanned: 'கண்காணிப்பு திட்டமிடப்பட்டது',
      statePaused: 'அறிவிப்புகள் நிறுத்தப்பட்டுள்ளன',
      stateCompleted: 'பயணம் முடிந்தது',
      stateEnded: 'கண்காணிப்பு முடிந்தது',
      liveConnected: 'நேரலை இணைப்பில் உள்ளது',
      pollingBackup: 'ஒவ்வொரு நிமிடமும் தானாகச் சரிபார்க்கப்படும்',
      offlineShort: 'இணையம் இல்லை',
      offlineNotice: 'இணைய இணைப்பு இல்லை — கடைசியாகப் பெற்ற போக்குவரத்துச் சரிபார்ப்பு மட்டுமே காட்டப்படுகிறது.',
      plannedNotice: 'உங்கள் புறப்பாட்டிற்கு 45 நிமிடங்கள் முன்பு கண்காணிப்பு தானாகத் தொடங்கும்.',
      alternativesTitle: 'தற்போதைய பயணத்துடன் மாற்று வழிகளின் ஒப்பீடு',
      noClearAltFallback: 'தெளிவான இடையூறற்ற மாற்று வழி இப்போது உறுதிப்படுத்தப்படவில்லை. தற்போதைய வழியிலேயே தொடரலாம் அல்லது சிறிது நேரம் கழித்து மீண்டும் சரிபார்க்கலாம்.',
      checkedCandidatesSummary: 'நேரலை போக்குவரத்து மற்றும் பேருந்துத் தரவுடன் மாற்று வழிகள் சரிபார்க்கப்பட்டன',
      partiallyCheckedHeading: 'பகுதியளவே சரிபார்க்கப்பட்ட வழிகள் (சில தரவு கிடைக்கவில்லை — நிறுத்தத்தில் உறுதிப்படுத்தவும்)',
      disruptedOptionsHeading: 'கிடைக்கும் பிற வழிகள் (இவற்றிலும் தாமதம் அல்லது இடையூறு இருக்கலாம்)',
      rejectedSummaryToggle: 'மற்ற வழிகள் ஏன் தவிர்க்கப்பட்டன',
      checkAlternativesAction: 'மாற்று வழிகளைச் சரிபார்',
      switchedNoticeTemplate: 'புதிய பயண வழிக்கு மாற்றப்பட்டது. உடனடிச் சரிபார்ப்பு முடிந்து தொடர் கண்காணிப்பு இயக்கத்தில் உள்ளது.',
      technicalPanelTitle: 'தொழில்நுட்ப தரவு புதுப்பிப்பு & சான்றுகள்',
      matchedOfficialHeading: 'பொருந்திய அதிகாரப்பூர்வ அறிவிப்புகள்',
      openOriginalPost: 'அதிகாரப்பூர்வ அறிவிப்பைப் படிக்க',
    },
    alerts: {
      title: 'சென்னை போக்குவரத்து & பேருந்து நிலை',
      subtitle: 'அதிகாரப்பூர்வ சென்னை போக்குவரத்து அறிவிப்புகள், நேரலை பேருந்து இயக்கம் மற்றும் சாலை வேகத்தின் எளிய விளக்கம்.',
      officialSection: 'அதிகாரப்பூர்வ போக்குவரத்து & பேருந்து அறிவிப்புகள்',
      officialEmpty: 'இப்போது செயல்பாட்டில் உள்ள அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்புகள் எதுவும் இல்லை.',
      deviationsSection: 'சாத்தியமான பேருந்து வழிமாற்றங்கள் (நேரலை GPS)',
      deviationsSubtitle: 'நேரலை MTC பேருந்துகள் வழக்கமான சாலையை விட்டு விலகிச் செல்லும்போது கண்டறியப்பட்டது. இவை அதிகாரப்பூர்வ அறிவிப்புகள் அல்ல.',
      deviationsEmpty: 'வழக்கமான பாதையை விட்டு விலகிச் செல்லும் பேருந்துகள் இப்போது கண்டறியப்படவில்லை.',
      slowRoadsSection: 'இப்போது மெதுவாக நகரும் சாலைகள்',
      slowRoadsSubtitle: 'சென்னை பேருந்துகள் வழக்கத்தை விட மிகவும் மெதுவாக நகரும் சாலைப் பகுதிகள்.',
      slowRoadsEmpty: 'பெரிய சாலை போக்குவரத்து மந்தம் எதுவும் இப்போது கண்டறியப்படவில்லை.',
      roadworksSection: 'வரைபடத்தில் குறிக்கப்பட்ட சாலைப் பணிகள்',
      roadworksSubtitle: 'OpenStreetMap வரைபடத்தில் கட்டுமானப் பணியாகக் குறிக்கப்பட்ட சாலைகள்.',
      roadworksEmpty: 'சமீபத்திய சரிபார்ப்பில் வரைபட சாலைப் பணிகள் எதுவும் இல்லை.',
      roadworksUnavailable: 'சாலைப் பணி வரைபடத் தரவை இப்போது சரிபார்க்க முடியவில்லை. சில கட்டுமானப் பணிகள் காட்டப்படாமல் இருக்கலாம்.',
      feedStatusToggle: 'தரவு புதுப்பிப்பு & தொழில்நுட்ப விவரங்களைப் பார்க்க',
      trafficPaceTitle: 'ஒட்டுமொத்த சென்னை பேருந்து வேகம்',
      routeImpactSummary: 'தற்போது கண்காணிக்கப்படும் அறிவிப்புகள்',
    },
    live: {
      title: 'நேரலை சென்னை பேருந்துகள்',
      subtitle: 'சென்னை முழுவதும் இப்போது GPS தகவலைப் பகிரும் MTC பேருந்துகளின் நேரலை இருப்பிடம்.',
      filterPlaceholder: 'பேருந்து எண்ணால் தேடுக',
      showingCount: 'பேருந்துகள் காட்டப்படுகின்றன',
      emptyFiltered: 'உங்கள் தேடலுக்குப் பொருந்தும் நேரலை பேருந்துகள் இல்லை. வடிகட்டியை நீக்கி முயற்சிக்கவும்.',
      busHeading: 'பேருந்து',
      routeLabel: 'வழித்தடம்',
      lastUpdatedLabel: 'கடைசிப் புதுப்பிப்பு',
      statusLabel: 'நிலை',
      featuresLabel: 'வசதிகள்',
      allTypes: 'அனைத்து பேருந்துகள்',
      viewOnMapHint: 'பேருந்து கடைசியாகப் புதுப்பிக்கப்பட்ட நேரத்தைப் பார்க்க வரைபடத்தில் அல்லது பட்டியலில் தட்டவும்.',
      technicalDetailsToggle: 'தொழில்நுட்ப GPS விவரங்கள்',
    },
    routes: {
      title: 'சென்னை பேருந்து & மெட்ரோ வழித்தடங்கள்',
      subtitle: 'எந்த MTC பேருந்து எண் அல்லது மெட்ரோ வழித்தடத்தின் நிறுத்தங்களையும் நேரலை பேருந்துகளையும் பார்க்கவும்.',
      searchPlaceholder: 'பேருந்து எண் அல்லது பகுதியைத் தேடுக',
      emptyList: 'பொருந்தும் வழித்தடங்கள் இல்லை. வேறொரு பேருந்து எண் அல்லது பகுதியைத் தேடிப் பார்க்கவும்.',
      selectPrompt: 'நிறுத்தப் பட்டியலையும் நேரலை பேருந்துகளையும் பார்க்க ஒரு வழித்தடத்தைத் தேர்வு செய்க.',
      stopsHeading: 'இந்த வழித்தடத்தின் நிறுத்தங்கள்',
      liveBusesHeading: 'இந்த வழித்தடத்தில் உள்ள நேரலை பேருந்துகள்',
      noLiveOnRoute: 'இந்த வழித்தடத்தில் நேரலை GPS பேருந்துகள் இப்போது இல்லை.',
      operatorLabel: 'சேவை',
    },
    stops: {
      title: 'சென்னை பேருந்து நிறுத்தங்கள் & மெட்ரோ நிலையங்கள்',
      subtitle: 'அடுத்து வரும் அட்டவணைப் பேருந்துகளையும் இணைக்கும் வழித்தடங்களையும் பார்க்க நிறுத்தத்தைத் தேடுங்கள்.',
      searchPlaceholder: 'நிறுத்தப் பெயர் அல்லது பகுதியைத் தேடுக',
      nearMeButton: 'எனக்கு அருகிலுள்ள நிறுத்தங்கள்',
      emptyList: 'பொருந்தும் நிறுத்தங்கள் இல்லை. வேறு பகுதிப் பெயரை முயற்சிக்கவும்.',
      selectPrompt: 'அடுத்து வரும் பேருந்துகளைப் பார்க்க ஒரு நிறுத்தத்தைத் தேர்வு செய்க.',
      departuresHeading: 'அடுத்து புறப்படும் பேருந்துகள்',
      noDepartures: 'அடுத்த நேர இடைவெளியில் புறப்படும் பேருந்துகள் இல்லை.',
      nearbyRoutesHeading: 'இந்த நிறுத்தத்திற்கு வரும் வழித்தடங்கள்',
    },
    sources: {
      title: 'ZTransit உங்கள் பயணத்தை எப்படிச் சரிபார்க்கிறது',
      subtitle: 'சென்னை அட்டவணை, நேரலை பேருந்து மற்றும் போக்குவரத்துத் தகவல்கள் எங்கிருந்து வருகின்றன — எவற்றைக் காட்ட முடியாது.',
      plainSummaryTitle: 'ZTransit எதைச் சரிபார்க்க முடியும் மற்றும் முடியாது',
      canSeeTitle: 'நாம் தானாகச் சரிபார்ப்பவை',
      cannotSeeTitle: 'இன்னும் விடுபடக்கூடியவை',
      canSeePoints: [
        'அதிகாரப்பூர்வ MTC பேருந்து மற்றும் சென்னை மெட்ரோ கால அட்டவணைகளும் நிறுத்தங்களும்.',
        'நேரலை MTC பேருந்து GPS இருப்பிடம் மற்றும் சென்னை சாலைகளில் பேருந்து வேக மந்தம்.',
        'Reclaim Chennai வழியாக வெளியிடப்படும் சென்னை போக்குவரத்து காவல்துறை மற்றும் MTC அறிவிப்புகள்.',
        'அறிவிக்கப்படாத வழிமாற்றத்தைக் குறிக்கக்கூடிய தொடர் பேருந்து பாதை விலகல்கள்.',
      ],
      cannotSeePoints: [
        'அதிகாரப்பூர்வமாக அறிவிக்கப்படாத திடீர் சாலைத் தடைகள் அல்லது மழைநீர் தேக்கம்.',
        'போக்குவரத்து அதிகாரிகள் குறிப்பிடாதபோது சரியான கூடுதல் தாமத நிமிடங்கள்.',
        'GPS இயங்காத அல்லது தற்காலிகமாகத் தகவல் அனுப்பாத பேருந்துகள்.',
        'OpenStreetMap சாலைப் பணிச் சேவை தற்காலிகமாகக் கிடைக்காதபோது கட்டுமானத் தகவல்கள்.',
      ],
      liveChecksHeading: 'ஒவ்வொரு தரவு மூலத்தின் தற்போதைய நிலை',
      technicalFeedsToggle: 'தொழில்நுட்ப தரவுப் பதிப்புகள் & சரிபார்ப்பு விவரங்களைப் பார்க்க',
    },
    inspector: {
      title: 'தொழில்நுட்ப API & தரவு ஆய்வாளர்',
      subtitle: 'தரவு இணைப்புகளைச் சரிபார்க்கும் தொழில்நுட்பப் பயனர்களுக்கான மூலத் தரவுப் பக்கம்.',
      audienceNotice: 'இது தொழில்நுட்ப சோதனைக்கான மூலத் தரவுப் பக்கம். அன்றாட பயணத் தகவல்களுக்கு பயண திட்டம் அல்லது எச்சரிக்கைகள் பக்கத்தைப் பயன்படுத்தவும்.',
    },
    mapLegend: {
      title: 'வரைபட வழிகாட்டி',
      busRoute: 'பேருந்து வழித்தடம்',
      metroRoute: 'மெட்ரோ பாதை',
      walkPath: 'நடைபாதை',
      officialAlert: 'அதிகாரப்பூர்வ எச்சரிக்கை',
      slowerTraffic: 'மெதுவான போக்குவரத்து சாலை',
      possibleDetour: 'வழிமாற்றம் இருக்கலாம் (உறுதிப்படுத்தப்படவில்லை)',
      liveBus: 'நேரலை பேருந்து',
      outdatedBus: 'பழைய பேருந்து இருப்பிடம்',
    },
  },
};
