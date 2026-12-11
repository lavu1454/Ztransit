import type { SupportedLang } from '../shared/types.ts';

export const COPY: Record<
  SupportedLang,
  {
    nav: {
      planner: string;
      routes: string;
      stops: string;
      live: string;
      alerts: string;
      inspector: string;
      sources: string;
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
    };
    common: {
      loading: string;
      search: string;
      refresh: string;
      retry: string;
      clear: string;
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
    };
  }
> = {
  en: {
    nav: {
      planner: 'Planner',
      routes: 'Routes',
      stops: 'Stops',
      live: 'Live Buses',
      alerts: 'Alerts',
      inspector: 'API Inspector',
      sources: 'Sources',
    },
    planner: {
      title: 'Chennai Journey Planner',
      subtitle: 'MTC bus & transit routing backed by verified GTFS schedules and live vehicle feeds.',
      originLabel: 'Origin stop or place',
      destinationLabel: 'Destination stop or place',
      originPlaceholder: 'Search stop or place (e.g. T. Nagar, Adyar)',
      destPlaceholder: 'Search destination (e.g. Central, Guindy)',
      dateLabel: 'Service date',
      timeLabel: 'Leave after',
      departNow: 'Depart now',
      leaveAt: 'Leave at',
      useMyLocation: 'Use my location',
      planButton: 'Find Routes',
      planning: 'Planning...',
      swap: 'Swap',
      emptyState: 'Enter an origin and destination in Chennai to compute verified transit itineraries.',
      noOptions: 'No matching transit itinerary found for this origin, destination, and time.',
      selectOptionPrompt: 'Select an itinerary to highlight its route shape, stops, and matched live buses on the map.',
      walk: 'Walk',
      board: 'Board',
      alight: 'Alight',
      every: 'Every',
      stops: 'stops',
      alsoRuns: 'Also on this stretch',
      matchedBuses: 'Matched Live Buses on Journey Routes',
      journeyAlerts: 'Relevant Service Alerts',
      followJourney: 'Follow Journey',
      hideFollowJourney: 'Hide Stop Timeline',
      backToList: 'All Options',
      mapView: 'Map',
      listView: 'Planner',
    },
    common: {
      loading: 'Loading...',
      search: 'Search',
      refresh: 'Refresh',
      retry: 'Retry',
      clear: 'Clear',
      nearMe: 'Near Me',
      showRealtime: 'Live Bus Overlay',
      acOnly: 'AC',
      electricOnly: 'Electric',
      lowFloorOnly: 'Low-Floor',
      source: 'Source',
      updated: 'Updated',
      ghostBus: 'No matched bus in live feed',
      skipToContent: 'Skip to main content',
      skipIntro: 'Skip',
      offlineBanner: 'You appear to be offline. Live bus feeds and upstream requests cannot refresh until connection returns.',
      lightTheme: 'Light',
      darkTheme: 'Dark',
      motionEnabled: 'Motion on',
      motionReduced: 'Reduced motion',
    },
  },
  ta: {
    nav: {
      planner: 'பயண திட்டம்',
      routes: 'வழித்தடங்கள்',
      stops: 'நிறுத்தங்கள்',
      live: 'நேரலை பேருந்துகள்',
      alerts: 'எச்சரிக்கைகள்',
      inspector: 'API ஆய்வாளர்',
      sources: 'தரவு மூலங்கள்',
    },
    planner: {
      title: 'சென்னை பயணத் திட்டமிடல்',
      subtitle: 'சரிபார்க்கப்பட்ட MTC அட்டவணை மற்றும் நேரலை GPS தரவுகளுடன் பயணத்தைத் திட்டமிடுங்கள்.',
      originLabel: 'புறப்படும் இடம் / நிறுத்தம்',
      destinationLabel: 'சேரும் இடம் / நிறுத்தம்',
      originPlaceholder: 'நிறுத்தம் தேடுக (எ.கா. T. Nagar, Adyar)',
      destPlaceholder: 'சேரும் இடம் தேடுக (எ.கா. Central, Guindy)',
      dateLabel: 'பயண தேதி',
      timeLabel: 'புறப்படும் நேரம்',
      departNow: 'இப்போது புறப்படு',
      leaveAt: 'நேரம் தேர்வு',
      useMyLocation: 'என் இருப்பிடம்',
      planButton: 'வழி தேடு',
      planning: 'தேடுகிறது...',
      swap: 'மாற்று',
      emptyState: 'சென்னையில் உள்ள புறப்படும் மற்றும் சேரும் இடங்களை உள்ளிடவும்.',
      noOptions: 'இந்த நேரத்திற்கு பொருத்தமான பேருந்து வழித்தடம் கிடைக்கவில்லை.',
      selectOptionPrompt: 'வரைபடத்தில் வழித்தடம் மற்றும் நேரலை பேருந்துகளைப் பார்க்க ஒரு பயணத்தைத் தேர்ந்தெடுக்கவும்.',
      walk: 'நடைபயணம்',
      board: 'ஏறும் நிறுத்தம்',
      alight: 'இறங்கும் நிறுத்தம்',
      every: 'இடைவெளி',
      stops: 'நிறுத்தங்கள்',
      alsoRuns: 'இதே வழித்தடத்தில்',
      matchedBuses: 'இந்த வழித்தடத்தின் நேரலை பேருந்துகள்',
      journeyAlerts: 'தொடர்புடைய போக்குவரத்து எச்சரிக்கைகள்',
      followJourney: 'பயண வழிகாட்டி',
      hideFollowJourney: 'வழிமுறை மறை',
      backToList: 'எல்லா வழிகள்',
      mapView: 'வரைபடம்',
      listView: 'திட்டம்',
    },
    common: {
      loading: 'ஏற்றுகிறது...',
      search: 'தேடு',
      refresh: 'புதுப்பி',
      retry: 'மீண்டும் முயல்க',
      clear: 'அழி',
      nearMe: 'அருகிலுள்ளவை',
      showRealtime: 'நேரலை பேருந்து அடுக்கு',
      acOnly: 'ஏசி (AC)',
      electricOnly: 'மின்சார பேருந்து',
      lowFloorOnly: 'தாழ்தள பேருந்து',
      source: 'மூலம்',
      updated: 'புதுப்பிப்பு',
      ghostBus: 'நேரலை GPS பொருந்தவில்லை',
      skipToContent: 'முதன்மை உள்ளடக்கத்திற்கு செல்',
      skipIntro: 'தவிர்',
      offlineBanner: 'இணைய இணைப்பு இல்லை. இணைப்பு திரும்பும் வரை நேரலைத் தரவு புதுப்பிக்கப்படாது.',
      lightTheme: 'வெளிச்சம்',
      darkTheme: 'இருள்',
      motionEnabled: 'அசைவு இயக்கத்தில்',
      motionReduced: 'குறைந்த அசைவு',
    },
  },
};
