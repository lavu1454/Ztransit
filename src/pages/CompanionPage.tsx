import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Bus,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Info,
  LocateFixed,
  Map as MapIcon,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type {
  CanonicalRoute,
  CanonicalStop,
  CompanionSnapshot,
  CompanionStopTimelineItem,
  JourneyBackupResponse,
  LiveBusTrackerResponse,
  LiveStopBusesResponse,
  LiveStopBusItem,
  LiveVehicle,
  PlaceSuggestResponse,
  StoredIncidentRecord,
  SuggestedPlace,
} from '../../shared/types.ts';
import {
  SIMPLE_COPY,
  formatAlarmPausedNotSeen,
  formatAlarmStaleWarning,
  formatAlarmSwitchLabel,
  formatArrivedAt,
  formatBoardRouteAt,
  formatClock12hIst,
  formatDetourNear,
  formatDurationMin,
  formatExpectedTime,
  formatLiveAge,
  formatReliabilityUsuallyLate,
  formatRoadWorkNear,
  formatRouteLevelBusLabel,
  formatSkippedStopWarning,
  formatSlowerBusesNear,
  formatStopsToGoHero,
  formatTimetableTime,
} from '../../shared/simpleCopy.ts';
import { type MapIncidentOverlay, TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';

const LAST_STOP_STORAGE_KEY = 'ztransit_live_last_stop_v1';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

async function triggerAlarmChime(): Promise<boolean> {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.48);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function CompanionPage() {
  const {
    lang,
    isOffline,
    sharedJourney,
    activateSharedJourney,
    clearSharedJourney,
    activeCompanion,
    setActiveCompanionSession,
    updateActiveCompanionSnapshot,
    offlineCachedSnapshot,
    journeyStatus,
    journeyStatusError,
    refreshJourneyStatus,
    ensureActiveCompanionSession,
    updateAlarmConfig,
    acceptAlternativeOption,
    localHistory,
    saveToLocalHistory,
    deleteLocalHistoryItem,
    clearLocalHistory,
  } = useTransit();
  const navigate = useNavigate();
  const location = useLocation();
  const isTa = lang === 'ta';
  const copy = SIMPLE_COPY[lang];

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const focusBusId = searchParams.get('focusBus');
  const forceBrowseMode = searchParams.get('browse') === '1';

  const hasActiveTrip = sharedJourney?.status === 'ACTIVE';
  const showActiveTrip = hasActiveTrip && !forceBrowseMode;
  const liveSnapshot: CompanionSnapshot | null =
    journeyStatus?.snapshot ||
    activeCompanion?.snapshot ||
    (isOffline ? offlineCachedSnapshot : null);

  // Track-screen secondary toggles & dialogs
  const [showAllStops, setShowAllStops] = useState(true);
  const [showPassedStops, setShowPassedStops] = useState(false);
  const [showCandidatePicker, setShowCandidatePicker] = useState(false);
  const [selectedRouteDirIdx, setSelectedRouteDirIdx] = useState(0);
  const [showMobileMap, setShowMobileMap] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showPickStop, setShowPickStop] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [arrivedSummaryStop, setArrivedSummaryStop] = useState<string | null>(null);
  const [disruptionWhyOpen, setDisruptionWhyOpen] = useState(false);
  const [disruptionOriginalOpen, setDisruptionOriginalOpen] = useState(false);
  const [secondaryWhyOpen, setSecondaryWhyOpen] = useState(false);
  const [trackIncidents, setTrackIncidents] = useState<MapIncidentOverlay[]>([]);

  // Backup bus flow state
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupData, setBackupData] = useState<JourneyBackupResponse | null>(null);
  const [switchingBackup, setSwitchingBackup] = useState(false);
  const [skippedOpen, setSkippedOpen] = useState(false);

  // Pre-boarding specific incoming bus Chalo timeline watcher
  const [watchedBusId, setWatchedBusId] = useState<string | null>(focusBusId);
  const [watchedBusTracker, setWatchedBusTracker] = useState<LiveBusTrackerResponse | null>(null);
  const [watchedBusLoading, setWatchedBusLoading] = useState(false);

  // Screen Wake Lock management (requested while open + alarm enabled; re-requested on visibilitychange)
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const alarmChimeStageRef = useRef<string | null>(null);

  // Browse-without-plan mode state
  const [browseMode, setBrowseMode] = useState<'stop' | 'route'>('stop');
  const [browseStopId, setBrowseStopId] = useState<string | null>(null);
  const [browseStopQuery, setBrowseStopQuery] = useState<string>('');
  const [browseRouteQuery, setBrowseRouteQuery] = useState<string>('');
  const [browseRouteFilter, setBrowseRouteFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [suggestedHubs, setSuggestedHubs] = useState<SuggestedPlace[]>([]);
  const [stopSuggestions, setStopSuggestions] = useState<CanonicalStop[]>([]);
  const [routeSuggestions, setRouteSuggestions] = useState<CanonicalRoute[]>([]);
  const [searching, setSearching] = useState(false);
  const [locatingBrowse, setLocatingBrowse] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);

  const [busesData, setBusesData] = useState<LiveStopBusesResponse | null>(null);
  const [busesLoading, setBusesLoading] = useState(false);
  const [busesError, setBusesError] = useState<string | null>(null);

  const [selectedBus, setSelectedBus] = useState<LiveStopBusItem | null>(null);
  const [busTracker, setBusTracker] = useState<LiveBusTrackerResponse | null>(null);
  const [busLoading, setBusLoading] = useState(false);
  const [busError, setBusError] = useState<string | null>(null);
  const [browseAlarmTargetId, setBrowseAlarmTargetId] = useState<string | null>(null);
  const [browseAlarmTargetName, setBrowseAlarmTargetName] = useState<string | null>(null);
  const [browseAlarmEnabled, setBrowseAlarmEnabled] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  // Load SQLite popular hubs for search focus (max 4, never hardcoded)
  useEffect(() => {
    fetch('/api/places/suggest?kind=hub&limit=4')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PlaceSuggestResponse | null) => {
        if (data?.places) setSuggestedHubs(data.places.slice(0, 4));
      })
      .catch(() => null);
  }, []);

  // Load map overlays for active trip (including replay incidents when in replay trip)
  useEffect(() => {
    if (!hasActiveTrip || isOffline) {
      setTrackIncidents([]);
      return;
    }
    const isTripReplay = Boolean(liveSnapshot?.journey.isReplay || sharedJourney?.isReplay);
    fetch(`/api/incidents?include_cleared=false&include_replay=${isTripReplay ? 'true' : 'false'}&limit=100`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { incidents?: StoredIncidentRecord[] } | null) => {
        if (!d?.incidents) return;
        const overlays: MapIncidentOverlay[] = d.incidents
          .filter((inc) => inc.isReplay === isTripReplay && inc.parsedGeometry)
          .map((inc) => ({
            id: inc.id,
            place: inc.place,
            agency: inc.agency,
            type: inc.type,
            text: inc.text,
            parsedGeometry: inc.parsedGeometry,
            isReplay: inc.isReplay,
          }));
        setTrackIncidents(overlays);
      })
      .catch(() => null);
  }, [hasActiveTrip, isOffline, liveSnapshot?.journey.isReplay, sharedJourney?.isReplay, liveSnapshot?.impacts?.length]);

  // Keep watchedBusId synced with ?focusBus or active trip candidates while PRE_BOARDING
  const prevTripIdRef = useRef<string | null>(sharedJourney?.journeyId ?? null);
  useEffect(() => {
    const curTripId = sharedJourney?.journeyId ?? null;
    if (prevTripIdRef.current !== curTripId) {
      prevTripIdRef.current = curTripId;
      setWatchedBusTracker(null);
      setWatchedBusId(focusBusId || null);
      setBackupOpen(false);
      setBackupData(null);
      setBackupError(null);
    } else if (focusBusId) {
      setWatchedBusId(focusBusId);
    }
  }, [focusBusId, sharedJourney?.journeyId]);

  useEffect(() => {
    if (!showActiveTrip || watchedBusId) return;
    const step = liveSnapshot?.journey.stepState || 'PRE_BOARDING';
    const bMode = liveSnapshot?.binding.mode || 'UNBOUND';
    if (bMode !== 'UNBOUND') return;
    if (step !== 'PRE_BOARDING' && step !== 'WAITING_AT_STOP' && step !== 'MISSED_BUS') return;
    const firstWithId = liveSnapshot?.boarding.candidates?.find((c) => Boolean(c.vehicleId));
    if (firstWithId?.vehicleId) {
      setWatchedBusId(firstWithId.vehicleId);
    }
  }, [showActiveTrip, watchedBusId, liveSnapshot]);

  // Poll specific watched incoming bus stops timeline during pre-boarding
  const watchedLeg =
    liveSnapshot?.activeLeg ||
    sharedJourney?.itinerary.legs.find((l) => l.mode === 'BUS') ||
    sharedJourney?.itinerary.legs[0] ||
    null;
  const watchedBoardStopId = watchedLeg?.boardStopId || '';
  const watchedAlightStopId = watchedLeg?.alightStopId || '';
  const watchedRouteShortName = watchedLeg?.routeShortName || '';

  useEffect(() => {
    if (!showActiveTrip || isOffline || !watchedBusId) {
      if (!watchedBusId) setWatchedBusTracker(null);
      return;
    }
    const step = liveSnapshot?.journey.stepState || 'PRE_BOARDING';
    const bMode = liveSnapshot?.binding.mode || 'UNBOUND';
    const preBoard = step === 'PRE_BOARDING' || step === 'WAITING_AT_STOP' || step === 'MISSED_BUS';
    if (!preBoard || bMode !== 'UNBOUND') {
      return;
    }

    const qs = new URLSearchParams();
    if (watchedBoardStopId) qs.set('stopId', watchedBoardStopId);
    if (watchedAlightStopId) qs.set('destStopId', watchedAlightStopId);
    if (watchedRouteShortName) qs.set('route', watchedRouteShortName);

    let cancelled = false;
    const fetchWatched = async (silent: boolean) => {
      if (!silent) setWatchedBusLoading(true);
      try {
        const res = await fetch(
          `/api/buses/${encodeURIComponent(watchedBusId)}/track?${qs.toString()}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as LiveBusTrackerResponse;
        if (!cancelled) setWatchedBusTracker(data);
      } catch {
        // silent fallback to leg timeline
      } finally {
        if (!cancelled && !silent) setWatchedBusLoading(false);
      }
    };

    void fetchWatched(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchWatched(true);
      }
    }, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [
    showActiveTrip,
    isOffline,
    watchedBusId,
    liveSnapshot?.journey.stepState,
    liveSnapshot?.binding.mode,
    watchedBoardStopId,
    watchedAlightStopId,
    watchedRouteShortName,
  ]);

  // Restore last browsed stop on device when in Browse mode
  useEffect(() => {
    if (showActiveTrip) return;
    try {
      const raw = localStorage.getItem(LAST_STOP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { stopId?: string; stopName?: string };
        if (parsed.stopId || parsed.stopName) {
          setBrowseStopId(parsed.stopId || null);
          setBrowseStopQuery(parsed.stopName || '');
        }
      }
    } catch {
      // ignore
    }
  }, [showActiveTrip]);

  // Close search suggestions on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Screen Wake Lock lifecycle for active alarm (Trip OR Browse mode)
  const effectiveAlarmOn = showActiveTrip
    ? Boolean(
        journeyStatus?.alarm.enabled ?? sharedJourney?.alarm.enabled
      ) &&
      journeyStatus?.alarm.status !== 'OFF' &&
      !arrivedSummaryStop
    : browseAlarmEnabled && Boolean(selectedBus);

  useEffect(() => {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };

    const acquire = async () => {
      if (!effectiveAlarmOn || document.visibilityState !== 'visible' || !nav.wakeLock) return;
      try {
        if (!wakeLockRef.current || wakeLockRef.current.released) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // Wake Lock unsupported or denied quietly
      }
    };

    const release = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {
          // ignore
        }
        wakeLockRef.current = null;
      }
    };

    if (effectiveAlarmOn) {
      void acquire();
    } else {
      void release();
    }

    const onVisChange = () => {
      if (document.visibilityState === 'visible' && effectiveAlarmOn) {
        void acquire();
      } else if (document.visibilityState === 'hidden') {
        wakeLockRef.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      void release();
    };
  }, [effectiveAlarmOn]);

  // Active Trip alarm threshold sound trigger (2 stops before + 1 stop reminder)
  const tripRemainingStops = liveSnapshot?.progress.remainingStops ?? null;
  const tripAlarmStopsBefore =
    journeyStatus?.alarm.stopsBefore ?? sharedJourney?.alarm.stopsBefore ?? 2;
  const tripGetReadyLevel = liveSnapshot?.progress.getReadyLevel ?? 'NONE';

  useEffect(() => {
    if (!hasActiveTrip || !effectiveAlarmOn || !liveSnapshot) return;
    if (journeyStatus?.alarm.status === 'PAUSED' || journeyStatus?.alarm.status === 'OFF') return;
    const isManualOrSched =
      liveSnapshot.tracking.positionMethod === 'SCHEDULE_ONLY';
    if (isManualOrSched) return;

    let stageKey: string | null = null;
    if (tripRemainingStops === 0 || tripGetReadyLevel === 'AT_STOP') {
      stageKey = `${liveSnapshot.journey.id}:0`;
    } else if (tripRemainingStops === 1 || tripGetReadyLevel === 'NEXT_STOP') {
      stageKey = `${liveSnapshot.journey.id}:1`;
    } else if (
      (tripRemainingStops !== null && tripRemainingStops <= tripAlarmStopsBefore) ||
      tripGetReadyLevel === 'APPROACHING'
    ) {
      stageKey = `${liveSnapshot.journey.id}:approach`;
    }

    if (stageKey && alarmChimeStageRef.current !== stageKey) {
      alarmChimeStageRef.current = stageKey;
      void triggerAlarmChime().then((played) => {
        if (!played) setSoundBlocked(true);
      });
    }
  }, [
    hasActiveTrip,
    effectiveAlarmOn,
    liveSnapshot,
    journeyStatus?.alarm.status,
    tripRemainingStops,
    tripAlarmStopsBefore,
    tripGetReadyLevel,
  ]);

  // Browse-mode alarm trigger
  useEffect(() => {
    if (showActiveTrip || !browseAlarmEnabled || !busTracker) return;
    const remaining = busTracker.vehicle.stopsAwayFromDestStop;
    if (remaining === null || remaining > 2) return;
    const stageKey = `browse:${busTracker.vehicle.vehicleId}:${remaining <= 1 ? '1' : '2'}`;
    if (alarmChimeStageRef.current !== stageKey) {
      alarmChimeStageRef.current = stageKey;
      void triggerAlarmChime().then((played) => {
        if (!played) setSoundBlocked(true);
      });
    }
  }, [showActiveTrip, browseAlarmEnabled, busTracker]);

  // Action helpers for Active Trip
  const handleBoardVehicle = async (vehicleId: string | null, tripId: string | null, mode: 'VEHICLE' | 'ROUTE_ONLY') => {
    if (!sharedJourney) return;
    setActionPending(true);
    setActionError(null);
    try {
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/board`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ vehicleId, tripId, mode }),
      });
      if (!res.ok) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      const snap = (await res.json()) as CompanionSnapshot;
      updateActiveCompanionSnapshot(snap);
      activateSharedJourney({
        ...sharedJourney,
        binding: { mode, vehicleId, tripId },
        updatedAt: new Date().toISOString(),
      });
      await refreshJourneyStatus();
    } catch {
      setActionError(copy.disruption.upstreamBusy);
    } finally {
      setActionPending(false);
    }
  };

  const handleManualAction = async (
    action: 'PICK_STOP' | 'MISSED_BUS' | 'NEXT_LEG' | 'ARRIVED',
    stopId?: string,
    stopName?: string
  ) => {
    if (!sharedJourney) return;
    setActionPending(true);
    setActionError(null);
    try {
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/manual-stop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ action, stopId, stopName }),
      });
      if (!res.ok) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      const snap = (await res.json()) as CompanionSnapshot;
      updateActiveCompanionSnapshot(snap);
      if (action === 'NEXT_LEG' || action === 'MISSED_BUS') {
        activateSharedJourney({
          ...sharedJourney,
          activeLegIndex: snap.activeLeg?.index ?? sharedJourney.activeLegIndex,
          binding: { mode: 'UNBOUND', vehicleId: null, tripId: null },
          updatedAt: new Date().toISOString(),
        });
      }
      setShowPickStop(false);
      await refreshJourneyStatus();
    } catch {
      setActionError(copy.disruption.upstreamBusy);
    } finally {
      setActionPending(false);
    }
  };

  const handleUseMyLocationForTrip = () => {
    if (!navigator.geolocation || !sharedJourney) return;
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const session = (await ensureActiveCompanionSession()) || activeCompanion;
          if (session?.token) {
            const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/location`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.token}`,
              },
              body: JSON.stringify({
                lat: pos.coords.latitude,
                lon: pos.coords.longitude,
                accuracyM: Math.round(pos.coords.accuracy || 40),
              }),
            });
            if (res.ok) {
              const snap = (await res.json()) as CompanionSnapshot;
              updateActiveCompanionSnapshot(snap);
              await refreshJourneyStatus();
            }
          }
        } finally {
          setLocatingGps(false);
        }
      },
      () => {
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 9000 }
    );
  };

  const handleToggleTripAlarm = async () => {
    if (!sharedJourney) return;
    const currentlyEnabled = journeyStatus?.alarm.enabled ?? sharedJourney.alarm.enabled;
    const nextEnabled = !currentlyEnabled;
    if (nextEnabled) {
      // Unlock Web Audio right on the user's own tap
      void triggerAlarmChime().then((played) => {
        if (!played) setSoundBlocked(true);
        else setSoundBlocked(false);
      });
    }
    await updateAlarmConfig({
      enabled: nextEnabled,
      targetStopId: journeyStatus?.alarm.targetStopId ?? sharedJourney.alarm.targetStopId,
      targetStopName: journeyStatus?.alarm.targetStopName ?? sharedJourney.alarm.targetStopName,
      stopsBefore: journeyStatus?.alarm.stopsBefore ?? sharedJourney.alarm.stopsBefore ?? 2,
    });
  };

  const handleSetTripAlarmStop = async (stopId: string, stopName: string) => {
    void triggerAlarmChime();
    await updateAlarmConfig({
      enabled: true,
      targetStopId: stopId,
      targetStopName: stopName,
      stopsBefore: journeyStatus?.alarm.stopsBefore ?? sharedJourney?.alarm.stopsBefore ?? 2,
    });
  };

  const handleDismissDisruption = async (assessmentId: string) => {
    if (!sharedJourney) return;
    setActionPending(true);
    setActionError(null);
    try {
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/dismiss`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ assessmentId }),
      });
      if (!res.ok) {
        setActionError(copy.disruption.upstreamBusy);
        return;
      }
      setBackupOpen(false);
      setBackupError(null);
      setDisruptionWhyOpen(false);
      setDisruptionOriginalOpen(false);
      await refreshJourneyStatus();
    } catch {
      setActionError(copy.disruption.upstreamBusy);
    } finally {
      setActionPending(false);
    }
  };

  const handleCheckBackupBus = async () => {
    if (!sharedJourney) return;
    setBackupOpen(true);
    setBackupLoading(true);
    setBackupError(null);
    setActionError(null);
    setBackupData(null);
    setSkippedOpen(false);
    try {
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) {
        setBackupError(copy.disruption.upstreamBusy);
        return;
      }
      const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/backup`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (!res.ok) {
        setBackupError(copy.disruption.upstreamBusy);
        return;
      }
      const data = (await res.json()) as JourneyBackupResponse;
      setBackupData(data);
    } catch {
      setBackupError(copy.disruption.upstreamBusy);
    } finally {
      setBackupLoading(false);
    }
  };

  const handleAcceptBackupOption = async (
    option: NonNullable<JourneyBackupResponse['alternative']>['option']
  ) => {
    setSwitchingBackup(true);
    setActionError(null);
    try {
      const ok = await acceptAlternativeOption(option);
      if (ok) {
        setBackupOpen(false);
        setBackupError(null);
        setBackupData(null);
        setSkippedOpen(false);
        setDisruptionWhyOpen(false);
        setDisruptionOriginalOpen(false);
        setSecondaryWhyOpen(false);
        alarmChimeStageRef.current = null;
        await refreshJourneyStatus();
      } else {
        setActionError(copy.disruption.upstreamBusy);
      }
    } catch {
      setActionError(copy.disruption.upstreamBusy);
    } finally {
      setSwitchingBackup(false);
    }
  };

  const handleEndTrip = async (reason: 'COMPLETED' | 'CANCELLED') => {
    if (!sharedJourney) return;
    setActionPending(true);
    const destName =
      liveSnapshot?.activeLeg?.alightStopName ||
      sharedJourney.destination.name;
    try {
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (session?.token) {
        await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/end`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({ reason }),
        }).catch(() => null);
      }
      const routeNames = sharedJourney.itinerary.legs
        .filter((l) => l.mode === 'BUS' && l.routeShortName)
        .map((l) => l.routeShortName!)
        .join(' → ');
      saveToLocalHistory({
        id: sharedJourney.journeyId,
        originName: sharedJourney.origin.name,
        destinationName: sharedJourney.destination.name,
        routeSummary: routeNames || sharedJourney.itinerary.label || 'MTC',
        serviceDate: sharedJourney.serviceDate,
        leaveTime: sharedJourney.itinerary.leaveTime,
        arriveTime: sharedJourney.itinerary.arriveTime,
        state: reason,
        savedAtIso: new Date().toISOString(),
        reroutedCount: Math.max(0, (sharedJourney.version || 1) - 1),
      });
      setActiveCompanionSession(null);
      clearSharedJourney();
      setBackupOpen(false);
      setBackupData(null);
      if (reason === 'COMPLETED') {
        setArrivedSummaryStop(destName);
      }
    } finally {
      setActionPending(false);
    }
  };

  // Browse-without-plan search & bus polling
  useEffect(() => {
    if (showActiveTrip) return;
    const q = searchInput.trim();
    if (!q) {
      setStopSuggestions([]);
      setRouteSuggestions([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/buses/search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            routes?: CanonicalRoute[];
            stops?: CanonicalStop[];
          };
          setRouteSuggestions((data.routes || []).slice(0, 6));
          setStopSuggestions((data.stops || []).slice(0, 8));
        }
      } catch {
        // ignore abort
      } finally {
        setSearching(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchInput, showActiveTrip]);

  const fetchBrowseBuses = useCallback(async (silent = false) => {
    if (showActiveTrip) return;
    if (browseMode === 'stop' && !browseStopId && !browseStopQuery) return;
    if (browseMode === 'route' && !browseRouteQuery) return;

    if (!silent) setBusesLoading(true);
    setBusesError(null);
    try {
      const qs = new URLSearchParams();
      if (browseMode === 'stop') {
        if (browseStopId) qs.set('stopId', browseStopId);
        else if (browseStopQuery) qs.set('stop', browseStopQuery);
        if (browseRouteFilter) qs.set('routeFilter', browseRouteFilter);
      } else {
        qs.set('route', browseRouteQuery);
      }
      const res = await fetch(`/api/live/buses?${qs.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setBusesError(
          res.status === 429 || res.status >= 500
            ? copy.disruption.upstreamBusy
            : err.error || copy.buses.noMatches
        );
        return;
      }
      const data = (await res.json()) as LiveStopBusesResponse;
      setBusesData(data);
    } catch {
      setBusesError(copy.disruption.upstreamBusy);
    } finally {
      if (!silent) setBusesLoading(false);
    }
  }, [
    showActiveTrip,
    browseMode,
    browseStopId,
    browseStopQuery,
    browseRouteFilter,
    browseRouteQuery,
    copy.disruption.upstreamBusy,
    copy.buses.noMatches,
  ]);

  useEffect(() => {
    if (showActiveTrip) return;
    void fetchBrowseBuses(false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !selectedBus) {
        void fetchBrowseBuses(true);
      }
    }, 20_000);
    return () => window.clearInterval(id);
  }, [showActiveTrip, fetchBrowseBuses, selectedBus]);

  const browseStopFallbackId = browseStopId || busesData?.stop?.id || null;

  const fetchSelectedBrowseBus = useCallback(
    async (busItem: LiveStopBusItem, silent = false) => {
      if (!busItem.vehicleId) return;
      if (!silent) setBusLoading(true);
      setBusError(null);
      try {
        const qs = new URLSearchParams();
        if (browseStopFallbackId) {
          qs.set('stopId', browseStopFallbackId);
        }
        if (browseAlarmTargetId) {
          qs.set('destStopId', browseAlarmTargetId);
        }
        if (busItem.routeShortName) {
          qs.set('route', busItem.routeShortName);
        }
        const res = await fetch(
          `/api/buses/${encodeURIComponent(busItem.vehicleId)}/track?${qs.toString()}`
        );
        if (!res.ok) {
          setBusError(
            res.status === 429 || res.status >= 500
              ? copy.disruption.upstreamBusy
              : copy.tracking.noLiveDataTimetable
          );
          return;
        }
        const data = (await res.json()) as LiveBusTrackerResponse;
        setBusTracker(data);
      } catch {
        setBusError(copy.disruption.upstreamBusy);
      } finally {
        if (!silent) setBusLoading(false);
      }
    },
    [
      browseStopFallbackId,
      browseAlarmTargetId,
      copy.disruption.upstreamBusy,
      copy.tracking.noLiveDataTimetable,
    ]
  );

  useEffect(() => {
    if (showActiveTrip || !selectedBus?.vehicleId) return;
    void fetchSelectedBrowseBus(selectedBus, false);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchSelectedBrowseBus(selectedBus, true);
      }
    }, 20_000);
    return () => window.clearInterval(id);
  }, [showActiveTrip, selectedBus, fetchSelectedBrowseBus]);

  const selectBrowseStop = (stopId: string | null, stopName: string) => {
    setSelectedBus(null);
    setBusTracker(null);
    setBrowseMode('stop');
    setBrowseStopId(stopId);
    setBrowseStopQuery(stopName);
    setBrowseRouteFilter('');
    setSearchOpen(false);
    setSearchInput('');
    try {
      localStorage.setItem(LAST_STOP_STORAGE_KEY, JSON.stringify({ stopId, stopName }));
    } catch {
      // ignore
    }
  };

  const selectBrowseRoute = (routeShortName: string) => {
    setSelectedBus(null);
    setBusTracker(null);
    setSelectedRouteDirIdx(0);
    setBrowseMode('route');
    setBrowseRouteQuery(routeShortName);
    setBrowseRouteFilter('');
    setSearchOpen(false);
    setSearchInput('');
  };

  const handleBrowseNearMe = () => {
    if (!navigator.geolocation) {
      setGeoNotice(copy.buses.noMatches);
      return;
    }
    setLocatingBrowse(true);
    setGeoNotice(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(
            `/api/search/stops?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&feed=mtc&limit=1`
          );
          if (!res.ok) throw new Error('Nearby stop lookup failed');
          const data = await res.json();
          const nearest = data.stops?.[0] as CanonicalStop | undefined;
          if (nearest) {
            selectBrowseStop(nearest.id, nearest.stopName);
          } else {
            setGeoNotice(copy.buses.noMatches);
          }
        } catch {
          setGeoNotice(copy.disruption.upstreamBusy);
        } finally {
          setLocatingBrowse(false);
        }
      },
      () => {
        setLocatingBrowse(false);
      },
      { enableHighAccuracy: true, timeout: 9000 }
    );
  };

  // Active trip map vehicles & itinerary
  const trackMapVehicles: LiveVehicle[] = useMemo(() => {
    if (showActiveTrip && liveSnapshot?.tracking.vehicle) {
      const v = liveSnapshot.tracking.vehicle;
      return [
        {
          vehicleId: v.vehicleId,
          canonicalRouteId: liveSnapshot.activeLeg?.canonicalRouteId || null,
          sourceRouteId: liveSnapshot.activeLeg?.routeShortName || null,
          canonicalTripId: liveSnapshot.binding.tripId,
          sourceTripId: liveSnapshot.binding.tripId,
          lat: v.lat,
          lon: v.lon,
          bearing: v.bearing,
          speedMps: null,
          timestamp: Math.floor(Date.now() / 1000) - v.fixAgeSec,
          observedAtIso: liveSnapshot.freshness.fetchedAtIso,
          fixAgeSec: v.fixAgeSec,
          feedAgeSec: liveSnapshot.freshness.rtFeedAgeSec ?? v.fixAgeSec,
          currentStatus: 'IN_TRANSIT_TO',
          status: v.status,
          matchEvidence: liveSnapshot.binding.mode,
          capabilities: {
            ac: v.ac,
            electric: v.electric,
            lowFloor: v.lowFloor,
            service: v.serviceClass ?? undefined,
            working: v.workingRoute ?? undefined,
            operatorStatus: v.operatorStatus ?? undefined,
            nextStop:
              liveSnapshot.progress.currentStopName ||
              liveSnapshot.progress.nextStopName ||
              undefined,
          },
        },
      ];
    }
    if (showActiveTrip && !liveSnapshot?.tracking.vehicle) {
      if (watchedBusTracker && (!watchedBusId || watchedBusTracker.vehicle.vehicleId === watchedBusId)) {
        const v = watchedBusTracker.vehicle;
        return [
          {
            vehicleId: v.vehicleId,
            canonicalRouteId: v.canonicalRouteId,
            sourceRouteId: v.routeShortName,
            canonicalTripId: v.tripId,
            sourceTripId: v.tripId,
            lat: v.lat,
            lon: v.lon,
            bearing: v.bearing,
            speedMps: null,
            timestamp: Math.floor(Date.now() / 1000) - v.fixAgeSec,
            observedAtIso: watchedBusTracker.fetchedAtIso,
            fixAgeSec: v.fixAgeSec,
            feedAgeSec: v.fixAgeSec,
            currentStatus: 'IN_TRANSIT_TO',
            status: v.status,
            matchEvidence: 'PRE_BOARDING_WATCH',
            capabilities: {
              ac: v.ac,
              electric: v.electric,
              lowFloor: v.lowFloor,
              service: v.serviceClass ?? undefined,
              working: v.workingRoute ?? undefined,
              nextStop: v.currentStopName || v.nextStopName || undefined,
            },
          },
        ];
      }
      if (liveSnapshot?.boarding.candidates) {
        const liveCands = liveSnapshot.boarding.candidates.filter(
          (c) => c.vehicleId && c.lat != null && c.lon != null
        );
        if (liveCands.length > 0) {
          return liveCands.map((c) => ({
            vehicleId: c.vehicleId!,
            canonicalRouteId: liveSnapshot.activeLeg?.canonicalRouteId || null,
            sourceRouteId: c.routeShortName,
            canonicalTripId: c.tripId,
            sourceTripId: c.tripId,
            lat: c.lat!,
            lon: c.lon!,
            bearing: null,
            speedMps: null,
            timestamp: Math.floor(Date.now() / 1000) - (c.fixAgeSec ?? 0),
            observedAtIso: liveSnapshot.boarding.fetchedAtIso,
            fixAgeSec: c.fixAgeSec ?? 0,
            feedAgeSec: liveSnapshot.freshness.rtFeedAgeSec ?? (c.fixAgeSec ?? 0),
            currentStatus: 'IN_TRANSIT_TO',
            status: c.status,
            matchEvidence: c.source || 'CANDIDATE',
            capabilities: {
              ac: c.ac,
              electric: c.electric,
              lowFloor: c.lowFloor,
              service: c.serviceClass ?? undefined,
              working: c.workingRoute ?? undefined,
              nextStop: c.currentStopName || c.nextStopName || undefined,
            },
          }));
        }
      }
    }
    if (!showActiveTrip && busTracker) {
      const v = busTracker.vehicle;
      return [
        {
          vehicleId: v.vehicleId,
          canonicalRouteId: v.canonicalRouteId,
          sourceRouteId: v.routeShortName,
          canonicalTripId: v.tripId,
          sourceTripId: v.tripId,
          lat: v.lat,
          lon: v.lon,
          bearing: v.bearing,
          speedMps: null,
          timestamp: Math.floor(Date.now() / 1000) - v.fixAgeSec,
          observedAtIso: busTracker.fetchedAtIso,
          fixAgeSec: v.fixAgeSec,
          feedAgeSec: v.fixAgeSec,
          currentStatus: 'IN_TRANSIT_TO',
          status: v.status,
          matchEvidence: 'BUS_TRACKER',
          capabilities: {
            ac: v.ac,
            electric: v.electric,
            lowFloor: v.lowFloor,
            service: v.serviceClass ?? undefined,
            working: v.workingRoute ?? undefined,
            nextStop: v.currentStopName || v.nextStopName || undefined,
          },
        },
      ];
    }
    if (!showActiveTrip && busesData) {
      return busesData.buses
        .filter((b) => b.vehicleId && b.lat != null && b.lon != null)
        .map((b) => ({
          vehicleId: b.vehicleId!,
          canonicalRouteId: b.canonicalRouteId,
          sourceRouteId: b.routeShortName,
          canonicalTripId: b.tripId,
          sourceTripId: b.tripId,
          lat: b.lat!,
          lon: b.lon!,
          bearing: null,
          speedMps: null,
          timestamp: Math.floor(Date.now() / 1000) - (b.fixAgeSec ?? 0),
          observedAtIso: busesData.fetchedAtIso,
          fixAgeSec: b.fixAgeSec ?? 0,
          feedAgeSec: busesData.feedAgeSec ?? (b.fixAgeSec ?? 0),
          currentStatus: 'IN_TRANSIT_TO',
          status: b.status,
          matchEvidence: 'STOP_BUSES',
          capabilities: {
            ac: b.ac,
            electric: b.electric,
            lowFloor: b.lowFloor,
            service: b.serviceClass ?? undefined,
            nextStop: b.currentStopName || b.nextStopName || undefined,
          },
        }));
    }
    return [];
  }, [showActiveTrip, liveSnapshot, busTracker, busesData]);

  // =========================================================================
  // RENDER 1: Post-Arrival Screen (Section 4.5)
  // =========================================================================
  if (!hasActiveTrip && arrivedSummaryStop) {
    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="cw-card p-6 space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--ok)' }}>
            <Bus className="w-4 h-4" aria-hidden="true" />
            <span>{copy.track.arrivedHeading}</span>
          </div>
          <h1 className="font-display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
            {formatArrivedAt(arrivedSummaryStop, lang)}
          </h1>
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setArrivedSummaryStop(null);
                navigate('/');
              }}
              className="cw-btn-primary min-h-[44px]"
            >
              {copy.track.planAnotherTrip}
            </button>
            <button
              type="button"
              onClick={() => setArrivedSummaryStop(null)}
              className="cw-btn-secondary min-h-[44px]"
            >
              {copy.track.backToBuses}
            </button>
          </div>
        </div>

        {localHistory.length > 0 && (
          <section className="cw-card p-4 space-y-3" aria-label={copy.track.savedTripsHeading}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                {copy.track.savedTripsHeading}
              </h2>
              <button
                type="button"
                onClick={clearLocalHistory}
                className="text-xs font-medium min-h-[36px] px-2 rounded hover:underline"
                style={{ color: 'var(--muted)' }}
              >
                {copy.track.clearSavedTrips}
              </button>
            </div>
            <ul className="divide-y" style={{ borderColor: 'var(--divider)' }}>
              {localHistory.slice(0, 5).map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--ink)' }}>
                      {item.originName} → {item.destinationName}
                    </p>
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {item.routeSummary} · {formatClock12hIst(item.leaveTime)} → {formatClock12hIst(item.arriveTime)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteLocalHistoryItem(item.id)}
                    aria-label={copy.track.deleteTrip}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    style={{ color: 'var(--muted)' }}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER 2: Active Shared Journey — Track My Bus (/track or active /buses)
  // =========================================================================
  if (showActiveTrip && sharedJourney) {
    const leg =
      liveSnapshot?.activeLeg ||
      (() => {
        const l =
          sharedJourney.itinerary.legs[sharedJourney.activeLegIndex] ||
          sharedJourney.itinerary.legs.find((x) => x.mode === 'BUS') ||
          sharedJourney.itinerary.legs[0];
        if (!l) return null;
        return {
          index: 0,
          totalLegs: sharedJourney.itinerary.legs.length,
          busLegNumber: 1,
          totalBusLegs: sharedJourney.itinerary.legs.filter((x) => x.mode === 'BUS').length || 1,
          mode: l.mode,
          legId: l.legId,
          routeShortName: l.routeShortName || null,
          canonicalRouteId: l.canonicalRouteId || null,
          workingRoute: null,
          headsign: l.headsign || null,
          boardStopId: l.boardStopId || null,
          boardStopName: l.boardStopName || null,
          boardLat: l.boardLat ?? null,
          boardLon: l.boardLon ?? null,
          alightStopId: l.alightStopId || null,
          alightStopName: l.alightStopName || null,
          alightLat: l.alightLat ?? null,
          alightLon: l.alightLon ?? null,
          scheduledBoardAt: l.boardAt || null,
          scheduledArriveAt: l.arriveAt || null,
          walkMin: l.walkMin ?? null,
          walkMeters: l.walkMeters ?? null,
          intermediateStops: l.intermediateStops || [],
          shapeCoords: l.shapeCoords || [],
        };
      })();

    const stepState = liveSnapshot?.journey.stepState || 'PRE_BOARDING';
    const isPreBoarding =
      stepState === 'PRE_BOARDING' ||
      stepState === 'WAITING_AT_STOP' ||
      stepState === 'MISSED_BUS';

    const bindingMode = liveSnapshot?.binding.mode || 'UNBOUND';
    const boundVehicle = liveSnapshot?.tracking.vehicle || null;
    const isFreshMatchedNormal = Boolean(
      bindingMode === 'VEHICLE' &&
        liveSnapshot?.tracking.level === 'HIGH' &&
        boundVehicle &&
        boundVehicle.fixAgeSec <= liveSnapshot.config.fixFreshSec &&
        !journeyStatus?.deviationHint &&
        !liveSnapshot.binding.tripReassigned &&
        liveSnapshot.impacts.filter((im) => im.confidence !== 'LOW' && !im.dismissedAt).length === 0
    );

    const topCandidate = liveSnapshot?.boarding.candidates[0] || null;
    const targetStopName =
      journeyStatus?.alarm.targetStopName ||
      sharedJourney.alarm.targetStopName ||
      leg?.alightStopName ||
      sharedJourney.destination.name;
    const stopsBefore =
      journeyStatus?.alarm.stopsBefore ?? sharedJourney.alarm.stopsBefore ?? 2;

    const alarmStatus = journeyStatus?.alarm.status ?? (sharedJourney.alarm.enabled ? 'ON' : 'OFF');
    const alarmPauseReason = journeyStatus?.alarm.pauseReason ?? null;

    const orderedCandidates = (() => {
      const cands = liveSnapshot?.boarding.candidates || [];
      const activeId = watchedBusId || focusBusId;
      if (!activeId) return cands;
      return [...cands].sort((a, b) =>
        a.vehicleId === activeId ? -1 : b.vehicleId === activeId ? 1 : 0
      );
    })();

    const watchedCandidate =
      (watchedBusId
        ? orderedCandidates.find((c) => c.vehicleId === watchedBusId)
        : null) ||
      orderedCandidates[0] ||
      null;

    const watchedVehicleActive =
      isPreBoarding &&
      bindingMode === 'UNBOUND' &&
      watchedBusTracker &&
      (!watchedBusId || watchedBusTracker.vehicle.vehicleId === watchedBusId)
        ? watchedBusTracker
        : null;

    const heroLine = isPreBoarding
      ? formatBoardRouteAt(
          leg?.routeShortName,
          leg?.boardStopName,
          watchedVehicleActive?.vehicle.etaMinToUserStop ??
            watchedCandidate?.inMin ??
            topCandidate?.inMin,
          lang
        )
      : formatStopsToGoHero(
          liveSnapshot?.progress.remainingStops ?? null,
          liveSnapshot?.progress.nextStopName ?? null,
          targetStopName,
          lang
        );

    const arrivalLabelValue = watchedVehicleActive?.vehicle.etaClockToDestStop
      ? formatExpectedTime(watchedVehicleActive.vehicle.etaClockToDestStop, lang)
      : liveSnapshot?.progress.predictedArrivalAtAlight
        ? formatExpectedTime(liveSnapshot.progress.predictedArrivalAtAlight, lang)
        : formatTimetableTime(
            leg?.scheduledArriveAt || sharedJourney.itinerary.arriveTime,
            lang
          );

    // At most ONE active disruption impact on remaining legs
    const activeImpact =
      liveSnapshot?.impacts.find(
        (im) =>
          im.confidence !== 'LOW' &&
          !im.dismissedAt &&
          im.incidentLifecycleState !== 'CLEARED_INFERRED' &&
          im.incidentLifecycleState !== 'EXPIRED'
      ) || null;

    // Fallback disruption alert from route deviations, severe road congestion, or OSM construction
    const multiSignals = liveSnapshot?.multiSourceVerification?.matchedSignals || [];
    const deviationSignal = multiSignals.find((s) => s.kind === 'bus_gps_deviation');
    const severeSpeedSignal = multiSignals.find(
      (s) => s.kind === 'road_speed_anomaly' && s.severity === 'HIGH'
    );
    const osmConstructionSignal = multiSignals.find((s) => s.kind === 'osm_construction');

    const secondaryDisruption = !activeImpact
      ? journeyStatus?.deviationHint || deviationSignal
        ? {
            headline: copy.disruption.possibleRouteDeviation,
            tone: 'warn' as const,
            detail: deviationSignal?.place || null,
            description: deviationSignal?.description || null,
            sources: deviationSignal?.sourceLabels || [],
            sourceUrl: deviationSignal?.sourceUrl || null,
          }
        : journeyStatus?.speedHint?.severity === 'SEVERE' || severeSpeedSignal
          ? {
              headline: formatSlowerBusesNear(
                journeyStatus?.speedHint?.place || severeSpeedSignal?.place || '',
                lang
              ),
              tone: 'warn' as const,
              detail: severeSpeedSignal?.place || null,
              description: severeSpeedSignal?.description || null,
              sources: severeSpeedSignal?.sourceLabels || [],
              sourceUrl: severeSpeedSignal?.sourceUrl || null,
            }
          : osmConstructionSignal
            ? {
                headline: formatRoadWorkNear(osmConstructionSignal.place || '', lang),
                tone: 'warn' as const,
                detail: osmConstructionSignal.place || null,
                description: osmConstructionSignal.description || null,
                sources: osmConstructionSignal.sourceLabels || [],
                sourceUrl: osmConstructionSignal.sourceUrl || null,
              }
            : null
      : null;

    const showDegradedFeedBanner = Boolean(
      !isOffline &&
        liveSnapshot &&
        (liveSnapshot.freshness.incidentFeedStatus !== 'CURRENT' ||
          liveSnapshot.freshness.rtFeedStatus === 'UNAVAILABLE')
    );

    const followUpNotice = liveSnapshot?.consolidatedBanner?.hasFollowUpNotice
      ? copy.disruption.incidentNoLongerListed
      : null;

    const alarmAtStop =
      effectiveAlarmOn &&
      alarmStatus !== 'PAUSED' &&
      liveSnapshot?.tracking.positionMethod !== 'SCHEDULE_ONLY' &&
      (tripRemainingStops === 0 || tripGetReadyLevel === 'AT_STOP');
    const alarmNextStop =
      !alarmAtStop &&
      effectiveAlarmOn &&
      alarmStatus !== 'PAUSED' &&
      liveSnapshot?.tracking.positionMethod !== 'SCHEDULE_ONLY' &&
      (tripRemainingStops === 1 || tripGetReadyLevel === 'NEXT_STOP');
    const alarmApproaching =
      !alarmAtStop &&
      !alarmNextStop &&
      effectiveAlarmOn &&
      alarmStatus !== 'PAUSED' &&
      liveSnapshot?.tracking.positionMethod !== 'SCHEDULE_ONLY' &&
      ((tripRemainingStops !== null && tripRemainingStops <= stopsBefore) ||
        tripGetReadyLevel === 'APPROACHING');

    const remainingStopsList =
      liveSnapshot?.progress.remainingStopsList && liveSnapshot.progress.remainingStopsList.length > 0
        ? liveSnapshot.progress.remainingStopsList
        : (leg?.intermediateStops || []).map((s, idx, arr) => ({
            stopId: s.sourceStopId,
            stopName: s.stopName,
            stopSequence: s.stopSequence,
            predictedClock: null,
            etaMin: null,
            timingSource: 'TIMETABLE' as const,
            isAlightStop: idx === arr.length - 1 || s.sourceStopId === leg?.alightStopId,
          }));

    const activeTimelineItems: CompanionStopTimelineItem[] =
      watchedVehicleActive && watchedVehicleActive.stopsTimeline.length > 0
        ? watchedVehicleActive.stopsTimeline.map((st) => ({
            stopId: st.sourceStopId || st.stopId,
            stopName: st.stopName,
            stopLat: st.stopLat,
            stopLon: st.stopLon,
            stopSequence: st.stopSequence,
            status: st.status,
            etaMin: st.etaMin,
            predictedClock: st.clockTime,
            timingSource: st.timingSource || 'EXPECTED',
            isBoardStop: st.isUserStop,
            isAlightStop: st.isDestinationStop,
          }))
        : liveSnapshot?.progress.stopsTimeline && liveSnapshot.progress.stopsTimeline.length > 0
          ? liveSnapshot.progress.stopsTimeline
          : remainingStopsList.map((s, idx) => ({
              stopId: s.stopId,
              stopName: s.stopName,
              stopSequence: s.stopSequence,
              status: idx === 0 && !isPreBoarding ? ('CURRENT' as const) : ('UPCOMING' as const),
              etaMin: s.etaMin ?? null,
              predictedClock: s.predictedClock,
              timingSource: s.timingSource || 'TIMETABLE',
              isBoardStop: idx === 0,
              isAlightStop: s.isAlightStop,
            }));

    const passedTimelineCount = activeTimelineItems.filter((s) => s.status === 'PASSED').length;
    const visibleTimelineItems =
      passedTimelineCount > 2 && !showPassedStops
        ? activeTimelineItems.filter((s) => s.status !== 'PASSED')
        : activeTimelineItems;

    const displayedBusId =
      (!isPreBoarding && boundVehicle?.vehicleId) ||
      watchedVehicleActive?.vehicle.vehicleId ||
      null;

    const hasNextTransferBus = Boolean(
      liveSnapshot && liveSnapshot.activeLeg && liveSnapshot.activeLeg.busLegNumber < liveSnapshot.activeLeg.totalBusLegs
    );

    return (
      <div className="space-y-4">
        {/* Top Tracker Identity Bar: clearly distinguishes Track My Bus from Browse Buses */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              style={{ color: 'var(--blue)' }}
              className="text-xs font-semibold uppercase tracking-wide shrink-0"
            >
              {copy.track.trackerTitle}
            </span>
            <span className="text-xs truncate" style={{ color: 'var(--muted)' }}>
              · {sharedJourney.origin.name} → {sharedJourney.destination.name}
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/buses?browse=1')}
            className="cw-btn-secondary min-h-[38px] px-3 text-xs inline-flex items-center gap-1.5 shrink-0"
          >
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copy.track.browseAllBusesBtn}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Primary Track Column */}
          <div className="lg:col-span-6 space-y-3">
            {/* Busy / Upstream retry bar */}
            {(journeyStatusError || actionError) && !isOffline && (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--warn-bg)',
                  borderColor: 'var(--warn-border)',
                  color: 'var(--warn)',
                }}
                className="p-3 rounded-lg border flex items-center justify-between gap-3 text-sm"
              >
                <span>{actionError || copy.disruption.upstreamBusy}</span>
                <button
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    void refreshJourneyStatus();
                  }}
                  className="cw-btn-secondary min-h-[38px] px-3 text-xs shrink-0"
                >
                  {copy.disruption.retry}
                </button>
              </div>
            )}

            {/* Degraded / partial feed honesty notice */}
            {showDegradedFeedBanner && (
              <div
                style={{
                  backgroundColor: 'var(--warn-bg)',
                  borderColor: 'var(--warn-border)',
                  color: 'var(--warn)',
                }}
                className="px-3.5 py-2.5 rounded-lg border text-xs leading-relaxed"
              >
                {copy.track.degradedFeedBanner}
              </div>
            )}

            {/* Clear 3-step Pre-Boarding Guide so users immediately know what to do */}
            {isPreBoarding && (
              <ol
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                className="rounded-xl border px-3.5 py-2.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs"
              >
                {copy.track.preBoardingGuide.map((stepText, idx) => (
                  <li key={idx} className="flex items-start gap-2" style={{ color: 'var(--ink)' }}>
                    <span
                      style={{ backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }}
                      className="w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 tabular-nums"
                    >
                      {idx + 1}
                    </span>
                    <span className="leading-snug">{stepText}</span>
                  </li>
                ))}
              </ol>
            )}

            {/* Main Track Hero Card */}
            <section className="cw-card p-4 sm:p-5 space-y-4" aria-label={copy.track.activeTripLabel}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  {leg?.routeShortName && (
                    <span className="cw-route-badge">{leg.routeShortName}</span>
                  )}
                  {!isPreBoarding && boundVehicle ? (
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold tabular-nums truncate" style={{ color: 'var(--ink)' }}>
                        {copy.track.busIdLabel} {boundVehicle.vehicleId}
                      </p>
                      {(liveSnapshot?.progress.currentStopName || boundVehicle.serviceClass) && (
                        <p className="text-xs truncate" style={{ color: 'var(--muted)' }}>
                          {liveSnapshot?.progress.currentStopName
                            ? `${copy.track.currentlyNearLabel} ${liveSnapshot.progress.currentStopName}`
                            : boundVehicle.serviceClass}
                        </p>
                      )}
                    </div>
                  ) : isPreBoarding && watchedVehicleActive ? (
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold tabular-nums truncate" style={{ color: 'var(--ink)' }}>
                        {copy.track.watchingBusPrefix} · {copy.track.busIdLabel} {watchedVehicleActive.vehicle.vehicleId}
                      </p>
                      <p className="text-xs truncate" style={{ color: 'var(--blue)' }}>
                        {watchedVehicleActive.vehicle.currentStopName
                          ? `${copy.track.currentlyNearLabel} ${watchedVehicleActive.vehicle.currentStopName}`
                          : copy.track.preBoardingTimelineNote}
                        {watchedVehicleActive.vehicle.stopsAwayFromUserStop != null
                          ? ` · ${watchedVehicleActive.vehicle.stopsAwayFromUserStop} ${copy.track.stopsAwayLabel}`
                          : ''}
                      </p>
                    </div>
                  ) : (
                    <span className="text-xs font-medium truncate" style={{ color: 'var(--muted)' }}>
                      {leg?.boardStopName || sharedJourney.origin.name} → {targetStopName}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {isPreBoarding && watchedVehicleActive && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleBoardVehicle(
                          watchedVehicleActive.vehicle.vehicleId,
                          watchedVehicleActive.vehicle.tripId,
                          'VEHICLE'
                        )
                      }
                      disabled={actionPending}
                      className="cw-btn-primary min-h-[38px] px-3 text-xs"
                    >
                      {copy.track.imOnThisBus}
                    </button>
                  )}
                  {!isPreBoarding && orderedCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowCandidatePicker((p) => !p)}
                      className="cw-btn-secondary min-h-[38px] px-2.5 text-xs"
                    >
                      {copy.track.changeBusBtn}
                    </button>
                  )}
                  {liveSnapshot?.journey.isReplay && (
                    <span
                      style={{ backgroundColor: 'var(--warn-bg)', color: 'var(--warn)', borderColor: 'var(--warn-border)' }}
                      className="text-xs font-semibold px-2 py-0.5 rounded border"
                    >
                      {copy.track.replayBadge}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void refreshJourneyStatus()}
                    aria-label={copy.disruption.retry}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border hover:bg-slate-50 dark:hover:bg-slate-800"
                    style={{ borderColor: 'var(--divider)', color: 'var(--muted)' }}
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* 1-sentence hero */}
              <h1 className="font-display text-xl sm:text-2xl font-bold leading-snug" style={{ color: 'var(--ink)' }}>
                {heroLine}
              </h1>

              {/* 3 key facts */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                <div
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                  className="p-2.5 rounded-lg border"
                >
                  <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                    {copy.track.arrivalLabel}
                  </p>
                  <p className="text-sm font-semibold tabular-nums mt-0.5" style={{ color: 'var(--ink)' }}>
                    {arrivalLabelValue}
                  </p>
                </div>

                {isPreBoarding ? (
                  <>
                    <div
                      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                      className="p-2.5 rounded-lg border"
                    >
                      <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                        {copy.track.boardAtLabel}
                      </p>
                      <p className="text-sm font-semibold truncate mt-0.5" style={{ color: 'var(--ink)' }}>
                        {leg?.boardStopName || sharedJourney.origin.name}
                      </p>
                    </div>
                    <div
                      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                      className="p-2.5 rounded-lg border"
                    >
                      <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                        {copy.track.getOffAtLabel}
                      </p>
                      <p className="text-sm font-semibold truncate mt-0.5" style={{ color: 'var(--ink)' }}>
                        {targetStopName}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                      className="p-2.5 rounded-lg border"
                    >
                      <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                        {copy.track.stopsToGoLabel}
                      </p>
                      <p className="text-sm font-semibold tabular-nums mt-0.5" style={{ color: 'var(--ink)' }}>
                        {liveSnapshot?.progress.remainingStops != null
                          ? liveSnapshot.progress.remainingStops
                          : '—'}
                      </p>
                    </div>
                    <div
                      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                      className="p-2.5 rounded-lg border"
                    >
                      <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                        {copy.track.nextStopLabel}
                      </p>
                      <p className="text-sm font-semibold truncate mt-0.5" style={{ color: 'var(--ink)' }}>
                        {liveSnapshot?.progress.nextStopName || targetStopName}
                      </p>
                    </div>
                  </>
                )}
              </div>

              {/* Honest live age / calm status line */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {isFreshMatchedNormal && (
                  <span
                    style={{ backgroundColor: 'var(--ok-bg)', color: 'var(--ok)', borderColor: 'var(--ok-border)' }}
                    className="px-2.5 py-1 rounded-md border font-semibold"
                  >
                    {copy.tracking.movingNormally}
                  </span>
                )}
                {liveSnapshot?.freshness.rtFeedStatus === 'UNAVAILABLE' ? (
                  <span style={{ color: 'var(--muted)' }}>{copy.tracking.noLiveDataTimetable}</span>
                ) : boundVehicle ? (
                  <span style={{ color: 'var(--muted)' }}>
                    {formatLiveAge(
                      boundVehicle.fixAgeSec,
                      lang,
                      liveSnapshot?.config.fixFreshSec ?? 180
                    )}
                  </span>
                ) : bindingMode === 'ROUTE_ONLY' ? (
                  <span style={{ color: 'var(--muted)' }}>
                    {formatRouteLevelBusLabel(leg?.routeShortName, lang)}
                  </span>
                ) : null}

                {boundVehicle?.tripKind === 'new' && (
                  <span style={{ color: 'var(--muted)' }}>{copy.tracking.unmatchedBusOnRoute}</span>
                )}
                {liveSnapshot?.progress.derived && (
                  <span style={{ color: 'var(--muted)' }}>{copy.track.approximateStopsNote}</span>
                )}
              </div>

              {/* Trip-lost fallback banner (Amendment 5) */}
              {liveSnapshot?.binding.tripReassigned && (
                <div
                  style={{
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-border)',
                    color: 'var(--warn)',
                  }}
                  className="p-3 rounded-lg border text-sm"
                >
                  {copy.tracking.lostTrackFallback}
                </div>
              )}

              {/* At-most-ONE disruption banner for active remaining legs */}
              {activeImpact && (
                <div
                  style={{
                    backgroundColor: 'var(--danger-bg)',
                    borderColor: 'var(--danger-border)',
                    color: 'var(--danger)',
                  }}
                  className="p-3.5 rounded-xl border space-y-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="text-sm font-semibold leading-snug">
                      {formatDetourNear(
                        activeImpact.incidentPlace,
                        activeImpact.confidence === 'HIGH' ? 'HIGH' : 'MEDIUM',
                        lang
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCheckBackupBus()}
                      disabled={backupLoading || actionPending}
                      className="cw-btn-primary min-h-[42px] text-sm"
                    >
                      {copy.disruption.seeAnotherBus}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDismissDisruption(activeImpact.id)}
                      disabled={actionPending}
                      className="cw-btn-secondary min-h-[42px] text-sm"
                    >
                      {copy.disruption.keepMyBus}
                    </button>
                  </div>

                  {/* Collapsed-by-default evidence & original notice */}
                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs">
                    <button
                      type="button"
                      aria-expanded={disruptionWhyOpen}
                      onClick={() => setDisruptionWhyOpen((p) => !p)}
                      className="underline font-medium min-h-[34px] inline-flex items-center gap-1"
                    >
                      <span>{copy.disruption.whySeeingThis}</span>
                    </button>
                    {activeImpact.incidentText && (
                      <button
                        type="button"
                        aria-expanded={disruptionOriginalOpen}
                        onClick={() => setDisruptionOriginalOpen((p) => !p)}
                        className="underline font-medium min-h-[34px] inline-flex items-center gap-1"
                      >
                        <span>{copy.disruption.readOriginalNotice}</span>
                      </button>
                    )}
                  </div>

                  {disruptionWhyOpen && (
                    <p
                      style={{ color: 'var(--ink)', backgroundColor: 'var(--surface)', borderColor: 'var(--divider)' }}
                      className="text-xs leading-relaxed p-2.5 rounded-lg border"
                    >
                      {activeImpact.summary}
                    </p>
                  )}

                  {disruptionOriginalOpen && activeImpact.incidentText && (
                    <div
                      style={{ color: 'var(--ink)', backgroundColor: 'var(--surface)', borderColor: 'var(--divider)' }}
                      className="text-xs leading-relaxed p-2.5 rounded-lg border space-y-1"
                    >
                      <p>{activeImpact.incidentText}</p>
                      {activeImpact.incidentSourceUrl && (
                        <a
                          href={activeImpact.incidentSourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--blue)' }}
                          className="underline font-medium inline-block"
                        >
                          {copy.disruption.readOriginalNotice}
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Unified secondary congestion / route deviation / road work alert with 1-tap reroute */}
              {secondaryDisruption && (
                <div
                  style={{
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-border)',
                    color: 'var(--warn)',
                  }}
                  className="p-3.5 rounded-xl border space-y-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold leading-snug">
                        {secondaryDisruption.headline}
                      </p>
                      {secondaryDisruption.detail && (
                        <p className="text-xs opacity-90">{secondaryDisruption.detail}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCheckBackupBus()}
                      disabled={backupLoading || actionPending}
                      className="cw-btn-primary min-h-[42px] text-sm"
                    >
                      {copy.disruption.seeAnotherBus}
                    </button>
                    {(secondaryDisruption.description || secondaryDisruption.sources.length > 0) && (
                      <button
                        type="button"
                        aria-expanded={secondaryWhyOpen}
                        onClick={() => setSecondaryWhyOpen((prev) => !prev)}
                        className="underline font-medium text-xs min-h-[34px] px-1"
                      >
                        {copy.disruption.whySeeingThis}
                      </button>
                    )}
                  </div>
                  {secondaryWhyOpen && (
                    <div
                      style={{
                        color: 'var(--ink)',
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--divider)',
                      }}
                      className="text-xs leading-relaxed p-2.5 rounded-lg border space-y-1"
                    >
                      {secondaryDisruption.description && <p>{secondaryDisruption.description}</p>}
                      {secondaryDisruption.sources.length > 0 && (
                        <p style={{ color: 'var(--muted)' }}>
                          {secondaryDisruption.sources.join(' · ')}
                        </p>
                      )}
                      {secondaryDisruption.sourceUrl && (
                        <a
                          href={secondaryDisruption.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--blue)' }}
                          className="underline font-medium inline-block"
                        >
                          {copy.disruption.readOriginalNotice}
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Cleared/no-longer-listed honest follow-up notice */}
              {!activeImpact && followUpNotice && (
                <div
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)', color: 'var(--ink-2)' }}
                  className="p-3 rounded-lg border text-xs"
                >
                  {followUpNotice}
                </div>
              )}

              {/* Skipped-stop warning (Section 9) */}
              {journeyStatus?.skippedStop.skipped && (
                <div
                  style={{
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-border)',
                    color: 'var(--warn)',
                  }}
                  className="p-3.5 rounded-xl border space-y-2"
                >
                  <p className="text-sm font-semibold">
                    {formatSkippedStopWarning(
                      journeyStatus.skippedStop.stopName || targetStopName,
                      lang
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCheckBackupBus()}
                    className="cw-btn-secondary min-h-[40px] text-xs"
                  >
                    {copy.disruption.seeAnotherBus}
                  </button>
                </div>
              )}

              {/* Backup Bus Result Panel (Section 8) */}
              {backupOpen && (
                <div
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--blue)' }}
                  className="p-3.5 rounded-xl border space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                        {copy.track.backupOptionHeading}
                      </h2>
                      {backupData?.isReplay && (
                        <span
                          style={{
                            backgroundColor: 'var(--warn-bg)',
                            color: 'var(--warn)',
                            borderColor: 'var(--warn-border)',
                          }}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded border"
                        >
                          {copy.track.replayBadge}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBackupOpen(false);
                        setBackupError(null);
                      }}
                      aria-label={copy.more.close}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg"
                      style={{ color: 'var(--muted)' }}
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {backupLoading ? (
                    <p className="text-sm" style={{ color: 'var(--muted)' }}>
                      {copy.track.checkingBackup}
                    </p>
                  ) : backupError ? (
                    <div className="flex items-center justify-between gap-3 text-sm" style={{ color: 'var(--warn)' }}>
                      <span>{backupError}</span>
                      <button
                        type="button"
                        onClick={() => void handleCheckBackupBus()}
                        className="cw-btn-secondary min-h-[38px] px-3 text-xs shrink-0"
                      >
                        {copy.disruption.retry}
                      </button>
                    </div>
                  ) : (() => {
                    const verifiedList =
                      backupData?.alternatives && backupData.alternatives.length > 0
                        ? backupData.alternatives
                        : backupData?.alternative
                          ? [backupData.alternative]
                          : [];
                    const uncertainList = backupData?.uncertainAlternatives || [];
                    const rejectedList = backupData?.rejectedReasons || [];

                    const renderCandidateCard = (
                      alt: NonNullable<JourneyBackupResponse['alternative']>,
                      idx: number,
                      isUncertain: boolean
                    ) => {
                      const busLegs = alt.option.legs.filter((l) => l.mode === 'BUS' || l.mode === 'METRO');
                      const firstBus = busLegs[0] || alt.option.legs[0];
                      const lastBus = busLegs[busLegs.length - 1] || firstBus;
                      const routesText = busLegs.map((l) => l.routeShortName).filter(Boolean).join(' → ');
                      const deltaMin = alt.deltaMinutesVsOriginal;
                      const deltaLabel =
                        Number.isFinite(deltaMin) && deltaMin !== 0
                          ? deltaMin < 0
                            ? `${Math.abs(Math.round(deltaMin))} ${copy.track.savedMinutesSuffix}`
                            : `${Math.round(deltaMin)} ${copy.track.laterMinutesSuffix}`
                          : null;
                      return (
                        <div
                          key={`${alt.option.journeyId}-${idx}`}
                          style={{
                            backgroundColor: 'var(--surface)',
                            borderColor: isUncertain ? 'var(--warn-border)' : 'var(--divider)',
                          }}
                          className="rounded-lg border p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="cw-route-badge">{routesText || alt.option.label || 'MTC'}</span>
                              <span
                                className="text-xs font-medium"
                                style={{ color: isUncertain ? 'var(--warn)' : 'var(--ok)' }}
                              >
                                {isUncertain
                                  ? alt.verificationLabel
                                  : copy.disruption.checkedAgainstDetours}
                              </span>
                            </div>
                            <div className="text-right tabular-nums">
                              <span className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                                {formatTimetableTime(alt.option.arriveTime, lang)}
                              </span>
                              {deltaLabel && (
                                <p
                                  className="text-[11px] font-medium"
                                  style={{ color: deltaMin < 0 ? 'var(--ok)' : 'var(--muted)' }}
                                >
                                  {deltaLabel}
                                </p>
                              )}
                            </div>
                          </div>
                          <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                            {copy.track.boardAtLabel}:{' '}
                            <strong style={{ color: 'var(--ink)' }}>
                              {firstBus?.boardStopName || alt.replanOriginName}
                            </strong>{' '}
                            · {copy.track.getOffAtLabel}:{' '}
                            <strong style={{ color: 'var(--ink)' }}>
                              {lastBus?.alightStopName || sharedJourney.destination.name}
                            </strong>
                          </p>
                          {alt.verification?.reasons?.length > 0 && (
                            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                              {alt.verification.reasons.slice(0, 2).join(' · ')}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleAcceptBackupOption(alt.option)}
                            disabled={switchingBackup}
                            className={`${
                              idx === 0 && !isUncertain ? 'cw-btn-primary' : 'cw-btn-secondary'
                            } w-full min-h-[44px] text-sm`}
                          >
                            {switchingBackup ? copy.track.switchingBus : copy.track.switchToThisBus}
                          </button>
                        </div>
                      );
                    };

                    return (
                      <div className="space-y-2.5">
                        {verifiedList.length > 0 ? (
                          <div className="space-y-2">
                            {renderCandidateCard(verifiedList[0], 0, false)}
                            {verifiedList.length > 1 && (
                              <div className="space-y-2 pt-1">
                                <p className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                                  {copy.track.moreBackupOptions} ({verifiedList.length - 1})
                                </p>
                                {verifiedList.slice(1, 3).map((alt, i) => renderCandidateCard(alt, i + 1, false))}
                              </div>
                            )}
                          </div>
                        ) : uncertainList.length > 0 ? (
                          <div className="space-y-2">
                            <p
                              style={{
                                backgroundColor: 'var(--warn-bg)',
                                borderColor: 'var(--warn-border)',
                                color: 'var(--warn)',
                              }}
                              className="text-xs p-2.5 rounded-lg border leading-relaxed"
                            >
                              {copy.track.unverifiedBackupWarning}
                            </p>
                            {uncertainList.slice(0, 2).map((alt, i) => renderCandidateCard(alt, i, true))}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <p className="text-sm" style={{ color: 'var(--muted)' }}>
                              {backupData?.keptOriginalReason || copy.disruption.noAlternativeFound}
                            </p>
                          </div>
                        )}

                        {rejectedList.length > 0 && (
                          <div className="pt-1 border-t" style={{ borderColor: 'var(--divider)' }}>
                            <button
                              type="button"
                              aria-expanded={skippedOpen}
                              onClick={() => setSkippedOpen((prev) => !prev)}
                              className="text-xs font-medium underline min-h-[34px] inline-flex items-center gap-1"
                              style={{ color: 'var(--muted)' }}
                            >
                              <span>
                                {copy.track.skippedAlternativesToggle} ({rejectedList.length})
                              </span>
                            </button>
                            {skippedOpen && (
                              <ul className="mt-1.5 space-y-1 text-xs">
                                {rejectedList.map((rej, idx) => (
                                  <li
                                    key={`${rej.routeSummary}-${idx}`}
                                    style={{
                                      backgroundColor: 'var(--surface)',
                                      borderColor: 'var(--divider)',
                                    }}
                                    className="p-2 rounded border flex flex-col gap-0.5"
                                  >
                                    <span className="font-semibold" style={{ color: 'var(--ink)' }}>
                                      {rej.routeSummary}
                                    </span>
                                    <span style={{ color: 'var(--muted)' }}>{rej.reason}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Moderate speed hint when not already shown in unified disruption card */}
              {!secondaryDisruption && journeyStatus?.speedHint && (
                <p className="text-xs leading-relaxed" style={{ color: 'var(--warn)' }}>
                  {formatSlowerBusesNear(journeyStatus.speedHint.place, lang)}
                </p>
              )}
              {!activeImpact && journeyStatus?.longRunningDiversionNote && (
                <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {copy.track.longRunningDiversionNote} ({journeyStatus.longRunningDiversionNote})
                </p>
              )}
              {liveSnapshot?.progress.transferRisk?.atRisk && (
                <div
                  style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)', color: 'var(--warn)' }}
                  className="p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2"
                >
                  <span>{copy.track.connectionTightNote}</span>
                  {hasNextTransferBus && (
                    <button
                      type="button"
                      onClick={() => void handleManualAction('NEXT_LEG')}
                      className="cw-btn-secondary min-h-[34px] px-2.5 text-xs shrink-0"
                    >
                      {copy.track.nextLegBtn}
                    </button>
                  )}
                </div>
              )}

              {/* Primary / Secondary Passenger Actions */}
              <div className="flex flex-wrap gap-2 pt-1">
                {!isPreBoarding && hasNextTransferBus ? (
                  <button
                    type="button"
                    onClick={() => void handleManualAction('NEXT_LEG')}
                    disabled={actionPending}
                    className="cw-btn-primary min-h-[44px] text-sm"
                  >
                    {copy.track.nextLegBtn}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleEndTrip('COMPLETED')}
                    disabled={actionPending}
                    className="cw-btn-primary min-h-[44px] text-sm"
                  >
                    {copy.track.arrivedBtn}
                  </button>
                )}

                {isPreBoarding && bindingMode === 'UNBOUND' && (
                  <button
                    type="button"
                    onClick={() => void handleBoardVehicle(null, null, 'ROUTE_ONLY')}
                    disabled={actionPending}
                    className="cw-btn-secondary min-h-[44px] text-sm"
                  >
                    {copy.track.switchToRouteLevel}
                  </button>
                )}

                {stepState === 'WAITING_AT_STOP' && (
                  <button
                    type="button"
                    onClick={() => void handleManualAction('MISSED_BUS')}
                    disabled={actionPending}
                    className="cw-btn-secondary min-h-[44px] text-sm"
                  >
                    {copy.track.missedBusBtn}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleEndTrip('CANCELLED')}
                  disabled={actionPending}
                  className="cw-btn-secondary min-h-[44px] text-sm"
                >
                  {copy.track.endTripBtn}
                </button>
              </div>
            </section>

            {/* Incoming / Candidate buses list with Bus ID, current stop, stops away & ETA */}
            {(isPreBoarding || showCandidatePicker) && (
              <section className="cw-card p-4 space-y-2.5" aria-label={copy.track.upcomingBusesHeading}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                    {copy.track.upcomingBusesHeading}
                  </h2>
                  {orderedCandidates.length > 1 && (
                    <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      {copy.planner.selectYourBusHint}
                    </span>
                  )}
                </div>
                {orderedCandidates.length > 0 ? (
                  <div className="space-y-2">
                    {orderedCandidates.slice(0, 5).map((cand, idx) => {
                      const isWatching = Boolean(cand.vehicleId && cand.vehicleId === watchedBusId);
                      const isFocused = Boolean(focusBusId && cand.vehicleId === focusBusId);
                      const isCurrentBound = Boolean(
                        boundVehicle?.vehicleId && cand.vehicleId === boundVehicle.vehicleId
                      );
                      const featText = [
                        cand.ac ? 'AC' : null,
                        cand.electric ? (isTa ? 'மின்சாரம்' : 'Electric') : null,
                        cand.lowFloor ? (isTa ? 'தாழ்தளம்' : 'Low-floor') : null,
                        cand.ladiesOnly ? (isTa ? 'மகளிர்' : 'Ladies') : null,
                        cand.serviceClass && !/ordinary/i.test(cand.serviceClass)
                          ? cand.serviceClass
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <div
                          key={cand.vehicleId || `${cand.routeShortName}-${idx}`}
                          style={{
                            backgroundColor: 'var(--surface-2)',
                            borderColor: isWatching || isFocused || isCurrentBound ? 'var(--blue)' : 'var(--divider)',
                          }}
                          className="p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="cw-route-badge">{cand.routeShortName}</span>
                              {cand.vehicleId && (
                                <span
                                  className="font-mono text-xs font-semibold tabular-nums"
                                  style={{ color: 'var(--ink)' }}
                                >
                                  {copy.track.busIdLabel} {cand.vehicleId}
                                </span>
                              )}
                              <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--blue)' }}>
                                {cand.inMin !== null
                                  ? `${formatDurationMin(cand.inMin, lang)}`
                                  : formatTimetableTime(cand.predictedBoardClock, lang)}
                              </span>
                              <span className="text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
                                {cand.vehicleId
                                  ? formatExpectedTime(cand.predictedBoardClock, lang)
                                  : formatTimetableTime(cand.predictedBoardClock, lang)}
                              </span>
                            </div>
                            <p className="text-xs truncate" style={{ color: 'var(--muted)' }}>
                              {cand.currentStopName
                                ? `${copy.track.currentlyNearLabel} ${cand.currentStopName}`
                                : cand.headsign || cand.routeShortName}
                              {cand.stopsAway != null
                                ? ` · ${cand.stopsAway} ${copy.track.stopsAwayLabel}`
                                : ''}
                              {cand.fixAgeSec != null
                                ? ` · ${formatLiveAge(cand.fixAgeSec, lang)}`
                                : ''}
                            </p>
                            {featText && (
                              <p className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                                {featText}
                              </p>
                            )}
                          </div>
                          {cand.vehicleId && (
                            <div className="flex items-center gap-2 shrink-0">
                              {isPreBoarding && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWatchedBusId(cand.vehicleId);
                                    setShowAllStops(true);
                                    setShowPassedStops(false);
                                  }}
                                  className="cw-btn-secondary min-h-[40px] px-3 text-xs shrink-0"
                                >
                                  {isWatching ? copy.track.watchingThisBus : copy.track.watchThisBusBtn}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowCandidatePicker(false);
                                  void handleBoardVehicle(cand.vehicleId, cand.tripId, 'VEHICLE');
                                }}
                                disabled={actionPending}
                                className="cw-btn-primary min-h-[40px] px-3 text-xs shrink-0"
                              >
                                {copy.track.imOnThisBus}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                    {copy.track.noUpcomingBuses}
                  </p>
                )}
              </section>
            )}

            {/* Get-Off Alarm Card (Phase 4) */}
            <section className="cw-card p-4 space-y-3" aria-label="Get-off alarm">
              {(alarmAtStop || alarmNextStop || alarmApproaching) && (
                <div
                  style={{
                    backgroundColor: alarmAtStop ? 'var(--ok-bg)' : 'var(--warn-bg)',
                    borderColor: alarmAtStop ? 'var(--ok-border)' : 'var(--warn-border)',
                    color: alarmAtStop ? 'var(--ok)' : 'var(--warn)',
                  }}
                  className="p-3 rounded-lg border flex items-center gap-2.5 text-sm font-semibold"
                >
                  <Volume2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {alarmAtStop
                      ? copy.track.alarmAtStopHeading
                      : alarmNextStop
                        ? copy.track.alarmNextStopHeading
                        : copy.track.alarmTriggeredHeading}
                  </span>
                </div>
              )}

              {soundBlocked && (
                <div
                  style={{
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-border)',
                    color: 'var(--warn)',
                  }}
                  className="p-2.5 rounded-lg border text-xs"
                >
                  {copy.alarm.soundBlockedFallback}
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug" style={{ color: 'var(--ink)' }}>
                    {formatAlarmSwitchLabel(targetStopName, stopsBefore, lang)}
                  </p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                    {copy.alarm.keepOpenNote}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={effectiveAlarmOn}
                  onClick={() => void handleToggleTripAlarm()}
                  style={{
                    backgroundColor: effectiveAlarmOn ? 'var(--blue)' : 'var(--surface-2)',
                    borderColor: effectiveAlarmOn ? 'var(--blue)' : 'var(--border)',
                    color: effectiveAlarmOn ? 'var(--on-blue)' : 'var(--ink)',
                  }}
                  className="min-h-[44px] px-3.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  {effectiveAlarmOn ? (
                    <Bell className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <BellOff className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{effectiveAlarmOn ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              {/* Visible honest alarm state chip */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  style={{
                    backgroundColor:
                      alarmStatus === 'ON'
                        ? 'var(--ok-bg)'
                        : alarmStatus === 'OFF'
                          ? 'var(--surface-2)'
                          : 'var(--warn-bg)',
                    borderColor:
                      alarmStatus === 'ON'
                        ? 'var(--ok-border)'
                        : alarmStatus === 'OFF'
                          ? 'var(--divider)'
                          : 'var(--warn-border)',
                    color:
                      alarmStatus === 'ON'
                        ? 'var(--ok)'
                        : alarmStatus === 'OFF'
                          ? 'var(--muted)'
                          : 'var(--warn)',
                  }}
                  className="px-2.5 py-1 rounded-md border text-xs font-medium"
                >
                  {alarmStatus === 'ON'
                    ? copy.alarm.onKeepOpen
                    : alarmStatus === 'STALE_WARN'
                      ? formatAlarmStaleWarning(
                          journeyStatus?.alarm.fixAgeSec ??
                            journeyStatus?.alarm.staleWarnSec ??
                            360,
                          lang
                        )
                      : alarmStatus === 'PAUSED'
                        ? alarmPauseReason === 'FEED_UNAVAILABLE'
                          ? copy.alarm.pausedFeedUnavailable
                          : alarmPauseReason === 'TRACKING_LOST'
                            ? copy.alarm.pausedLostTrack
                            : alarmPauseReason === 'MANUAL_MODE'
                              ? copy.alarm.pausedManualMode
                              : formatAlarmPausedNotSeen(
                                  journeyStatus?.alarm.lostMin ?? 15,
                                  lang
                                )
                        : copy.alarm.off}
                </span>

                {alarmStatus === 'PAUSED' && (
                  <>
                    <button
                      type="button"
                      onClick={handleUseMyLocationForTrip}
                      disabled={locatingGps}
                      className="cw-btn-secondary min-h-[38px] px-2.5 text-xs inline-flex items-center gap-1"
                    >
                      <LocateFixed className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{copy.alarm.useMyLocation}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPickStop((p) => !p);
                        setShowAllStops(true);
                      }}
                      className="cw-btn-secondary min-h-[38px] px-2.5 text-xs"
                    >
                      {copy.alarm.pickMyStop}
                    </button>
                  </>
                )}
              </div>
            </section>

            {/* Secondary Toggles: All stops + Map (on mobile) + What to look for / Details */}
            <section className="cw-card p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAllStops((prev) => !prev)}
                  className="cw-btn-secondary min-h-[42px] px-3 text-xs inline-flex items-center gap-1.5"
                >
                  {showAllStops ? (
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{showAllStops ? copy.track.hideStops : copy.track.allStops}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowMobileMap((prev) => !prev)}
                  className="lg:hidden cw-btn-secondary min-h-[42px] px-3 text-xs inline-flex items-center gap-1.5"
                >
                  <MapIcon className="w-4 h-4" aria-hidden="true" />
                  <span>{showMobileMap ? copy.track.hideMap : copy.track.showMap}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowDetails((prev) => !prev)}
                  className="cw-btn-secondary min-h-[42px] px-3 text-xs inline-flex items-center gap-1.5"
                >
                  <Info className="w-4 h-4" aria-hidden="true" />
                  <span>{copy.track.whatToLookFor}</span>
                </button>
              </div>

              {showAllStops && (
                <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--divider)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                      {copy.track.timelineHeading}
                      {displayedBusId ? ` · ${copy.track.busIdLabel} ${displayedBusId}` : ''}
                    </h2>
                    {passedTimelineCount > 2 && (
                      <button
                        type="button"
                        onClick={() => setShowPassedStops((p) => !p)}
                        className="text-xs font-medium underline min-h-[32px] px-1"
                        style={{ color: 'var(--blue)' }}
                      >
                        {showPassedStops
                          ? copy.track.hideStops
                          : `${passedTimelineCount} ${copy.track.passedStopsToggle}`}
                      </button>
                    )}
                  </div>
                  {isPreBoarding && watchedBusLoading && !watchedVehicleActive && (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {copy.buses.searching}
                    </p>
                  )}
                  {showPickStop && (
                    <p className="text-xs font-medium" style={{ color: 'var(--blue)' }}>
                      {copy.alarm.pickMyStop}
                    </p>
                  )}
                  <ol className="space-y-0 max-h-[420px] overflow-y-auto pr-1">
                    {visibleTimelineItems.map((st, idx) => {
                      const isTarget =
                        st.stopId === journeyStatus?.alarm.targetStopId || st.isAlightStop;
                      const isCurrent = st.status === 'CURRENT';
                      const isPassed = st.status === 'PASSED';
                      const isLast = idx === visibleTimelineItems.length - 1;
                      return (
                        <li
                          key={`${st.stopId}-${st.stopSequence ?? idx}-${st.stopName}`}
                          className="relative flex items-stretch gap-3"
                        >
                          {/* Chalo-style Vertical Line + Bus / Stop Node */}
                          <div className="w-6 flex flex-col items-center shrink-0">
                            <span
                              className="w-0.5 flex-1 min-h-[10px]"
                              style={{
                                backgroundColor: idx === 0 ? 'transparent' : isPassed ? 'var(--divider)' : 'var(--blue)',
                                opacity: isPassed ? 0.5 : 0.45,
                              }}
                            />
                            {isCurrent ? (
                              <span
                                style={{
                                  backgroundColor: 'var(--blue)',
                                  color: 'var(--on-blue)',
                                  boxShadow: '0 0 0 4px var(--surface)',
                                }}
                                className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 z-10"
                                title={copy.track.liveBusHereLabel}
                              >
                                <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                              </span>
                            ) : (
                              <span
                                style={{
                                  backgroundColor: isTarget
                                    ? 'var(--blue)'
                                    : st.isBoardStop
                                      ? 'var(--ok)'
                                      : 'var(--surface)',
                                  borderColor: isPassed
                                    ? 'var(--muted)'
                                    : isTarget
                                      ? 'var(--blue)'
                                      : st.isBoardStop
                                        ? 'var(--ok)'
                                        : 'var(--blue)',
                                  opacity: isPassed ? 0.55 : 1,
                                }}
                                className="w-3 h-3 rounded-full border-2 shrink-0 z-10"
                              />
                            )}
                            <span
                              className="w-0.5 flex-1 min-h-[10px]"
                              style={{
                                backgroundColor: isLast ? 'transparent' : isPassed ? 'var(--divider)' : 'var(--blue)',
                                opacity: isPassed ? 0.5 : 0.45,
                              }}
                            />
                          </div>

                          {/* Stop Info + Expected/Timetable Clock & Alarm */}
                          <div
                            className="flex-1 min-w-0 py-2 flex items-center justify-between gap-2 border-b last:border-b-0"
                            style={{ borderColor: 'var(--divider)', opacity: isPassed ? 0.6 : 1 }}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p
                                className={`text-sm truncate ${isCurrent || isTarget ? 'font-semibold' : 'font-medium'}`}
                                style={{ color: isCurrent ? 'var(--blue)' : 'var(--ink)' }}
                              >
                                {st.stopName}
                              </p>
                              {isCurrent && (
                                <p className="text-[11px] font-semibold" style={{ color: 'var(--blue)' }}>
                                  {displayedBusId
                                    ? `${copy.track.busIdLabel} ${displayedBusId} · ${copy.track.liveBusHereLabel}`
                                    : copy.track.liveBusHereLabel}
                                </p>
                              )}
                              {!isCurrent && st.isBoardStop && (
                                <p className="text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
                                  {copy.track.boardHereLabel}
                                </p>
                              )}
                              {isTarget && (
                                <p className="text-[11px] font-semibold" style={{ color: 'var(--blue)' }}>
                                  {copy.track.getOffHereLabel}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right tabular-nums">
                                {st.etaMin != null && !isPassed && (
                                  <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                                    {formatDurationMin(st.etaMin, lang)}
                                  </p>
                                )}
                                {st.predictedClock && (
                                  <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                    {formatClock12hIst(st.predictedClock)}
                                    {st.timingSource === 'TIMETABLE' && !isPassed
                                      ? ` · ${copy.tracking.timetableLabel}`
                                      : ''}
                                  </p>
                                )}
                              </div>
                              {showPickStop ? (
                                <button
                                  type="button"
                                  onClick={() => void handleManualAction('PICK_STOP', st.stopId, st.stopName)}
                                  className="cw-btn-secondary min-h-[36px] px-2.5 text-xs"
                                >
                                  {copy.track.imAtStop}
                                </button>
                              ) : !isTarget && !isPassed && st.stopId ? (
                                <button
                                  type="button"
                                  onClick={() => void handleSetTripAlarmStop(st.stopId, st.stopName)}
                                  aria-label={`${formatAlarmSwitchLabel(st.stopName, stopsBefore, lang)}`}
                                  className="cw-btn-secondary min-h-[36px] min-w-[36px] px-2 text-xs inline-flex items-center justify-center"
                                >
                                  <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}

              {showDetails && (
                <div
                  style={{ borderColor: 'var(--divider)', color: 'var(--muted)' }}
                  className="pt-2.5 border-t space-y-1.5 text-xs leading-relaxed"
                >
                  {(leg?.workingRoute || boundVehicle?.workingRoute) && (
                    <p>
                      {copy.track.shownOnBusLabel}:{' '}
                      <strong style={{ color: 'var(--ink)' }}>
                        {boundVehicle?.workingRoute || leg?.workingRoute}
                      </strong>
                    </p>
                  )}
                  {boundVehicle?.serviceClass && (
                    <p>
                      {copy.track.serviceTypeLabel}:{' '}
                      <strong style={{ color: 'var(--ink)' }}>{boundVehicle.serviceClass}</strong>
                    </p>
                  )}
                  {liveSnapshot?.reliability &&
                    liveSnapshot.reliability.sufficientData &&
                    liveSnapshot.reliability.avgDelaySec != null && (
                      <p>
                        {formatReliabilityUsuallyLate(
                          Math.round(liveSnapshot.reliability.avgDelaySec / 60),
                          liveSnapshot.reliability.sampleCount,
                          lang
                        )}
                      </p>
                    )}
                  {journeyStatus?.ghostNote && <p>{copy.track.ghostBusNote}</p>}
                  {!activeImpact && (
                    <p>{copy.disruption.noReportedDetour}</p>
                  )}
                  {liveSnapshot?.multiSourceVerification?.checkedSources &&
                    liveSnapshot.multiSourceVerification.checkedSources.length > 0 && (
                      <div className="pt-1.5 border-t space-y-1" style={{ borderColor: 'var(--divider)' }}>
                        <p className="font-semibold" style={{ color: 'var(--ink)' }}>
                          {copy.disruption.checkedSourcesLabel}
                        </p>
                        <ul className="space-y-0.5">
                          {liveSnapshot.multiSourceVerification.checkedSources.map((cs) => (
                            <li key={cs.id} className="flex items-center justify-between gap-2">
                              <span className="truncate">{cs.name}</span>
                              <span className="shrink-0 font-mono text-[11px]">{cs.status}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              )}
            </section>
          </div>

          {/* Map Column: visible on desktop always; toggleable on mobile */}
          <div className={`lg:col-span-6 ${showMobileMap ? 'block' : 'hidden lg:block'}`}>
            <div className="cw-card overflow-hidden">
              <TransitMap
                origin={sharedJourney.origin}
                destination={sharedJourney.destination}
                journey={sharedJourney.itinerary}
                vehicles={trackMapVehicles}
                incidentGeometries={trackIncidents}
                showRealtime={true}
                showAlerts={true}
                onSelectVehicle={(veh) => {
                  if (!veh.vehicleId || !isPreBoarding) return;
                  void handleBoardVehicle(veh.vehicleId, veh.sourceTripId || null, 'VEHICLE');
                }}
                heightClass="h-[360px] lg:h-[calc(100vh-148px)]"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // RENDER 3: Browse Buses Without a Plan (Section 4.6)
  // =========================================================================
  const routeDirections = busesData?.mode === 'route' ? busesData.directions || [] : [];
  const activeRouteDirection = routeDirections[selectedRouteDirIdx] || routeDirections[0] || null;
  const browseTrackerPassedCount = busTracker
    ? busTracker.stopsTimeline.filter((s) => s.status === 'PASSED').length
    : 0;
  const visibleBrowseTimeline = busTracker
    ? browseTrackerPassedCount > 2 && !showPassedStops
      ? busTracker.stopsTimeline.filter((s) => s.status !== 'PASSED')
      : busTracker.stopsTimeline
    : [];

  return (
    <div className="space-y-4">
      {/* Return banner if user came from Active Trip via "Browse all buses" */}
      {hasActiveTrip && sharedJourney && (
        <div
          style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--blue)' }}
          className="px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="font-medium truncate" style={{ color: 'var(--ink)' }}>
            {copy.track.activeTripLabel}: {sharedJourney.origin.name} → {sharedJourney.destination.name}
          </span>
          <button
            type="button"
            onClick={() => navigate('/track')}
            className="cw-btn-primary min-h-[36px] px-3 text-xs shrink-0"
          >
            {copy.bell.viewTrip}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          {/* Unified Search + SQLite Hub Chips on Focus */}
          <section className="cw-card p-4 space-y-3" ref={searchContainerRef}>
            <div className="relative flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--muted)' }}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchInput}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder={copy.buses.searchPlaceholder}
                  aria-label={copy.buses.searchLabel}
                  className="cw-input pl-9 pr-9 min-h-[44px]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label={copy.buses.clearFilter}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
                    style={{ color: 'var(--muted)' }}
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleBrowseNearMe}
                disabled={locatingBrowse}
                className="cw-btn-secondary min-h-[44px] px-3 text-xs shrink-0 inline-flex items-center gap-1.5"
              >
                <LocateFixed className="w-4 h-4" aria-hidden="true" />
                <span>{locatingBrowse ? copy.buses.findingLocation : copy.buses.nearMe}</span>
              </button>
            </div>

            {geoNotice && (
              <p className="text-xs" style={{ color: 'var(--warn)' }}>
                {geoNotice}
              </p>
            )}

            {/* Suggestions or SQLite max-4 hub chips on focus */}
            {searchOpen && (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                className="p-3 rounded-xl border space-y-3"
              >
                {searchInput.trim() ? (
                  searching ? (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {copy.buses.searching}
                    </p>
                  ) : routeSuggestions.length === 0 && stopSuggestions.length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--muted)' }}>
                      {copy.buses.noMatches}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {routeSuggestions.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                            {copy.buses.busNumbersHeading}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {routeSuggestions.map((r) => (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => selectBrowseRoute(r.routeShortName)}
                                className="cw-btn-secondary min-h-[38px] px-3 text-xs font-semibold"
                              >
                                {r.routeShortName}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {stopSuggestions.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                            {copy.buses.busStopsHeading}
                          </p>
                          {stopSuggestions.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => selectBrowseStop(st.id, st.stopName)}
                              className="w-full min-h-[42px] px-2.5 rounded-lg text-left text-sm flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800"
                              style={{ color: 'var(--ink)' }}
                            >
                              <span className="truncate">{st.stopName}</span>
                              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  suggestedHubs.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                        {copy.planner.popularStops}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {suggestedHubs.map((hub) => (
                          <button
                            key={hub.id}
                            type="button"
                            onClick={() => selectBrowseStop(hub.stopId, hub.name)}
                            className="cw-btn-secondary min-h-[38px] px-3 text-xs"
                          >
                            {hub.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </section>

          {/* Selected Bus Track View (in Browse Mode) */}
          {selectedBus ? (
            <section className="cw-card p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBus(null);
                    setBusTracker(null);
                    setBrowseAlarmEnabled(false);
                    setBrowseAlarmTargetId(null);
                    setBrowseAlarmTargetName(null);
                  }}
                  className="cw-btn-secondary min-h-[40px] px-3 text-xs inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>{copy.track.backToBuses}</span>
                </button>
                <div className="flex items-center gap-2">
                  {selectedBus.vehicleId && (
                    <span className="font-mono text-xs font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>
                      {copy.buses.busIdLabel} {selectedBus.vehicleId}
                    </span>
                  )}
                  <span className="cw-route-badge">{selectedBus.routeShortName}</span>
                </div>
              </div>

              {busError ? (
                <div
                  style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)', color: 'var(--warn)' }}
                  className="p-3 rounded-lg border text-sm flex items-center justify-between gap-2"
                >
                  <span>{busError}</span>
                  <button
                    type="button"
                    onClick={() => void fetchSelectedBrowseBus(selectedBus)}
                    className="cw-btn-secondary min-h-[36px] px-3 text-xs"
                  >
                    {copy.disruption.retry}
                  </button>
                </div>
              ) : busLoading && !busTracker ? (
                <div className="space-y-2 animate-pulse">
                  <div className="h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-700" />
                  <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-700" />
                </div>
              ) : busTracker ? (
                <>
                  <div className="space-y-1">
                    <h1 className="font-display text-xl font-bold" style={{ color: 'var(--ink)' }}>
                      {busTracker.destStop
                        ? formatStopsToGoHero(
                            busTracker.vehicle.stopsAwayFromDestStop,
                            busTracker.vehicle.nextStopName,
                            busTracker.destStop.stopName,
                            lang
                          )
                        : busTracker.vehicle.towards}
                    </h1>
                    {busTracker.vehicle.currentStopName && (
                      <p className="text-xs font-medium" style={{ color: 'var(--blue)' }}>
                        {copy.buses.currentlyNearLabel}: {busTracker.vehicle.currentStopName}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }} className="p-2.5 rounded-lg border">
                      <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        {copy.track.nextStopLabel}
                      </p>
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--ink)' }}>
                        {busTracker.vehicle.nextStopName || busTracker.vehicle.currentStopName || '—'}
                      </p>
                    </div>
                    <div style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }} className="p-2.5 rounded-lg border">
                      <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        {copy.track.arrivalLabel}
                      </p>
                      <p className="text-sm font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>
                        {busTracker.vehicle.etaClockToDestStop
                          ? formatExpectedTime(busTracker.vehicle.etaClockToDestStop, lang)
                          : busTracker.vehicle.etaClockToUserStop
                            ? formatExpectedTime(busTracker.vehicle.etaClockToUserStop, lang)
                            : '—'}
                      </p>
                    </div>
                    <div style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }} className="p-2.5 rounded-lg border">
                      <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        {copy.track.stopsToGoLabel}
                      </p>
                      <p className="text-sm font-semibold tabular-nums" style={{ color: 'var(--ink)' }}>
                        {busTracker.vehicle.stopsAwayFromDestStop ?? busTracker.vehicle.stopsAwayFromUserStop ?? '—'}
                      </p>
                    </div>
                  </div>

                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    {formatLiveAge(busTracker.vehicle.fixAgeSec, lang)}
                  </p>

                  {/* Alarm in Browse Mode: tapping a stop in the timeline sets alarm target */}
                  <div
                    style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                    className="p-3 rounded-xl border space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                          {browseAlarmTargetName
                            ? formatAlarmSwitchLabel(browseAlarmTargetName, 2, lang)
                            : copy.track.tapStopForAlarmNote}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          {copy.alarm.keepOpenNote}
                        </p>
                      </div>
                      {browseAlarmTargetName && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={browseAlarmEnabled}
                          onClick={() => {
                            const next = !browseAlarmEnabled;
                            setBrowseAlarmEnabled(next);
                            if (next) void triggerAlarmChime();
                          }}
                          style={{
                            backgroundColor: browseAlarmEnabled ? 'var(--blue)' : 'var(--surface)',
                            color: browseAlarmEnabled ? 'var(--on-blue)' : 'var(--ink)',
                            borderColor: 'var(--divider)',
                          }}
                          className="min-h-[40px] px-3 rounded-lg border text-xs font-semibold shrink-0"
                        >
                          {browseAlarmEnabled ? 'ON' : 'OFF'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAllStops((p) => !p)}
                        className="cw-btn-secondary min-h-[40px] px-3 text-xs"
                      >
                        {showAllStops ? copy.track.hideStops : copy.track.allStops}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowMobileMap((p) => !p)}
                        className="lg:hidden cw-btn-secondary min-h-[40px] px-3 text-xs inline-flex items-center gap-1"
                      >
                        <MapIcon className="w-4 h-4" aria-hidden="true" />
                        <span>{showMobileMap ? copy.track.hideMap : copy.track.showMap}</span>
                      </button>
                    </div>
                    {showAllStops && browseTrackerPassedCount > 2 && (
                      <button
                        type="button"
                        onClick={() => setShowPassedStops((p) => !p)}
                        className="text-xs font-medium underline min-h-[32px] px-1"
                        style={{ color: 'var(--blue)' }}
                      >
                        {showPassedStops
                          ? copy.track.hideStops
                          : `${browseTrackerPassedCount} ${copy.track.passedStopsToggle}`}
                      </button>
                    )}
                  </div>

                  {showAllStops && (
                    <ol className="space-y-0 max-h-[420px] overflow-y-auto pt-2 border-t pr-1" style={{ borderColor: 'var(--divider)' }}>
                      {visibleBrowseTimeline.map((st, idx) => {
                        const isCurrent = st.status === 'CURRENT';
                        const isPassed = st.status === 'PASSED';
                        const isAlarmTarget = st.stopId === browseAlarmTargetId || st.isDestinationStop;
                        const isLast = idx === visibleBrowseTimeline.length - 1;
                        return (
                          <li key={`${st.stopId}-${st.stopSequence}`} className="relative flex items-stretch gap-3">
                            {/* Chalo-style Vertical Rail + Live Bus Node */}
                            <div className="w-6 flex flex-col items-center shrink-0">
                              <span
                                className="w-0.5 flex-1 min-h-[10px]"
                                style={{
                                  backgroundColor: idx === 0 ? 'transparent' : isPassed ? 'var(--divider)' : 'var(--blue)',
                                  opacity: isPassed ? 0.5 : 0.45,
                                }}
                              />
                              {isCurrent ? (
                                <span
                                  style={{
                                    backgroundColor: 'var(--blue)',
                                    color: 'var(--on-blue)',
                                    boxShadow: '0 0 0 4px var(--surface)',
                                  }}
                                  className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 z-10"
                                  title={copy.buses.busIsHere}
                                >
                                  <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                                </span>
                              ) : (
                                <span
                                  style={{
                                    backgroundColor: isAlarmTarget
                                      ? 'var(--blue)'
                                      : st.isUserStop
                                        ? 'var(--ok)'
                                        : 'var(--surface)',
                                    borderColor: isPassed
                                      ? 'var(--muted)'
                                      : isAlarmTarget
                                        ? 'var(--blue)'
                                        : st.isUserStop
                                          ? 'var(--ok)'
                                          : 'var(--blue)',
                                    opacity: isPassed ? 0.55 : 1,
                                  }}
                                  className="w-3 h-3 rounded-full border-2 shrink-0 z-10"
                                />
                              )}
                              <span
                                className="w-0.5 flex-1 min-h-[10px]"
                                style={{
                                  backgroundColor: isLast ? 'transparent' : isPassed ? 'var(--divider)' : 'var(--blue)',
                                  opacity: isPassed ? 0.5 : 0.45,
                                }}
                              />
                            </div>

                            <button
                              type="button"
                              disabled={isPassed}
                              onClick={() => {
                                setBrowseAlarmTargetId(st.stopId);
                                setBrowseAlarmTargetName(st.stopName);
                                setBrowseAlarmEnabled(true);
                                void triggerAlarmChime();
                              }}
                              className="flex-1 min-w-0 py-2 flex items-center justify-between gap-2 border-b last:border-b-0 text-left disabled:cursor-default"
                              style={{ borderColor: 'var(--divider)', opacity: isPassed ? 0.6 : 1 }}
                            >
                              <div className="min-w-0">
                                <p
                                  className={`text-sm truncate ${isCurrent || isAlarmTarget ? 'font-semibold' : 'font-medium'}`}
                                  style={{ color: isCurrent ? 'var(--blue)' : 'var(--ink)' }}
                                >
                                  {st.stopName}
                                </p>
                                <p
                                  className="text-[11px]"
                                  style={{ color: isAlarmTarget || isCurrent ? 'var(--blue)' : st.isUserStop ? 'var(--ok)' : 'var(--muted)' }}
                                >
                                  {isCurrent
                                    ? `${copy.buses.busIdLabel} ${busTracker.vehicle.vehicleId} · ${copy.buses.busIsHere}`
                                    : isAlarmTarget
                                      ? copy.buses.getOffHere
                                      : st.isUserStop
                                        ? copy.buses.yourStop
                                        : st.clockTime
                                          ? st.timingSource === 'TIMETABLE'
                                            ? formatTimetableTime(st.clockTime, lang)
                                            : formatExpectedTime(st.clockTime, lang)
                                          : ''}
                                </p>
                              </div>
                              {st.etaMin != null && !isPassed && (
                                <span className="text-xs font-semibold tabular-nums shrink-0" style={{ color: 'var(--ink)' }}>
                                  {formatDurationMin(st.etaMin, lang)}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </>
              ) : null}
            </section>
          ) : (
            /* Bus Results List or Empty Prompt */
            <section className="cw-card p-4 space-y-4">
              {busesLoading && !busesData ? (
                <div className="space-y-2.5 animate-pulse">
                  <div className="h-12 rounded-lg bg-slate-200 dark:bg-slate-700" />
                  <div className="h-12 rounded-lg bg-slate-200 dark:bg-slate-700" />
                </div>
              ) : busesError ? (
                <div className="space-y-2">
                  <p className="text-sm" style={{ color: 'var(--warn)' }}>
                    {busesError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchBrowseBuses()}
                    className="cw-btn-secondary min-h-[40px] text-xs"
                  >
                    {copy.buses.tryAgain}
                  </button>
                </div>
              ) : busesData && busesData.buses.length > 0 ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h1 className="text-sm font-semibold truncate" style={{ color: 'var(--ink)' }}>
                        {busesData.stop ? busesData.stop.stopName : busesData.routeQuery}
                      </h1>
                      {busesData.liveCount > 0 && (
                        <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          {busesData.liveCount} {copy.tracking.liveLabel.toLowerCase()}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMobileMap((p) => !p)}
                      className="lg:hidden cw-btn-secondary min-h-[38px] px-2.5 text-xs inline-flex items-center gap-1 shrink-0"
                    >
                      <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{showMobileMap ? copy.track.hideMap : copy.track.showMap}</span>
                    </button>
                  </div>

                  {/* Distinct incoming buses with Bus ID, current stop, stops away, live age */}
                  <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                    {busesData.buses.slice(0, 15).map((bus) => {
                      const features = [
                        bus.ac ? 'AC' : null,
                        bus.electric ? (isTa ? 'மின்சாரம்' : 'Electric') : null,
                        bus.lowFloor ? (isTa ? 'தாழ்தளம்' : 'Low-floor') : null,
                        bus.ladiesOnly ? (isTa ? 'மகளிர்' : 'Ladies') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ');
                      return (
                        <button
                          key={bus.id}
                          type="button"
                          onClick={() => {
                            if (bus.vehicleId) {
                              setSelectedBus(bus);
                              setShowAllStops(true);
                              setShowPassedStops(false);
                            }
                          }}
                          disabled={!bus.vehicleId}
                          className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-lg px-1.5 transition-colors disabled:opacity-75"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="cw-route-badge">{bus.routeShortName}</span>
                              {bus.vehicleId && (
                                <span
                                  className="font-mono text-xs font-semibold tabular-nums"
                                  style={{ color: 'var(--ink)' }}
                                >
                                  {copy.buses.busIdLabel} {bus.vehicleId}
                                </span>
                              )}
                              <span className="text-sm font-medium truncate" style={{ color: 'var(--ink)' }}>
                                {bus.towards}
                              </span>
                            </div>
                            <p className="text-xs truncate" style={{ color: 'var(--muted)' }}>
                              {bus.currentStopName
                                ? `${copy.buses.currentlyNearLabel} ${bus.currentStopName}`
                                : bus.nextStopName
                                  ? `${copy.buses.currentlyNearLabel} ${bus.nextStopName}`
                                  : ''}
                              {bus.stopsAway != null
                                ? ` · ${bus.stopsAway} ${copy.track.stopsAwayLabel}`
                                : ''}
                              {bus.fixAgeSec != null
                                ? ` · ${formatLiveAge(bus.fixAgeSec, lang)}`
                                : ''}
                            </p>
                            {features && (
                              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                {features}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="text-right tabular-nums">
                              <p className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                                {bus.inMin != null
                                  ? formatDurationMin(bus.inMin, lang)
                                  : bus.clockTime
                                    ? formatClock12hIst(bus.clockTime)
                                    : bus.isLive
                                      ? copy.buses.now
                                      : '—'}
                              </p>
                              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                {bus.clockTime && bus.inMin != null
                                  ? formatClock12hIst(bus.clockTime)
                                  : bus.isLive
                                    ? copy.tracking.expectedLabel
                                    : copy.tracking.timetableLabel}
                              </p>
                            </div>
                            {bus.vehicleId && (
                              <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Chalo-style Route Stops Timeline when viewing a Bus Number */}
                  {activeRouteDirection && activeRouteDirection.stops.length > 0 && (
                    <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--divider)' }}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <h2 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                          {copy.buses.routeDirectionStopsHeading}
                        </h2>
                        {routeDirections.length > 1 && (
                          <div className="flex flex-wrap gap-1.5">
                            {routeDirections.map((dir, dIdx) => (
                              <button
                                key={`${dir.directionId}-${dIdx}`}
                                type="button"
                                onClick={() => setSelectedRouteDirIdx(dIdx)}
                                style={
                                  selectedRouteDirIdx === dIdx
                                    ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)', borderColor: 'var(--blue)' }
                                    : { backgroundColor: 'var(--surface-2)', color: 'var(--ink)', borderColor: 'var(--divider)' }
                                }
                                className="min-h-[34px] px-2.5 rounded-lg border text-xs font-medium truncate max-w-[190px]"
                              >
                                {dir.headsign ||
                                  (dir.stops.length > 1
                                    ? `${dir.stops[0].stopName} → ${dir.stops[dir.stops.length - 1].stopName}`
                                    : `${dIdx + 1}`)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <ol className="space-y-0 max-h-[360px] overflow-y-auto pr-1">
                        {activeRouteDirection.stops.map((st, sIdx) => {
                          const normalizedName = st.stopName.trim().toLowerCase();
                          const busesHere = busesData.buses.filter(
                            (b) =>
                              b.vehicleId &&
                              b.currentStopName &&
                              b.currentStopName.trim().toLowerCase() === normalizedName
                          );
                          const hasBusHere = busesHere.length > 0;
                          const isLastStop = sIdx === activeRouteDirection.stops.length - 1;
                          return (
                            <li key={`${st.stopId}-${st.stopSequence}`} className="relative flex items-stretch gap-3">
                              <div className="w-6 flex flex-col items-center shrink-0">
                                <span
                                  className="w-0.5 flex-1 min-h-[8px]"
                                  style={{ backgroundColor: sIdx === 0 ? 'transparent' : 'var(--blue)', opacity: 0.4 }}
                                />
                                {hasBusHere ? (
                                  <span
                                    style={{ backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }}
                                    className="w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 z-10"
                                  >
                                    <Bus className="w-3 h-3" aria-hidden="true" />
                                  </span>
                                ) : (
                                  <span
                                    style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--blue)' }}
                                    className="w-2.5 h-2.5 rounded-full border-2 shrink-0 z-10"
                                  />
                                )}
                                <span
                                  className="w-0.5 flex-1 min-h-[8px]"
                                  style={{ backgroundColor: isLastStop ? 'transparent' : 'var(--blue)', opacity: 0.4 }}
                                />
                              </div>
                              <div
                                className="flex-1 min-w-0 py-1.5 border-b last:border-b-0 flex flex-wrap items-center justify-between gap-2"
                                style={{ borderColor: 'var(--divider)' }}
                              >
                                <span
                                  className={`text-xs truncate ${hasBusHere ? 'font-semibold' : ''}`}
                                  style={{ color: hasBusHere ? 'var(--blue)' : 'var(--ink)' }}
                                >
                                  {st.stopName}
                                </span>
                                {hasBusHere && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {busesHere.map((bh) => (
                                      <button
                                        key={bh.id}
                                        type="button"
                                        onClick={() => {
                                          setSelectedBus(bh);
                                          setShowAllStops(true);
                                          setShowPassedStops(false);
                                        }}
                                        className="font-mono text-[11px] font-semibold underline"
                                        style={{ color: 'var(--blue)' }}
                                      >
                                        {copy.buses.busIdLabel} {bh.vehicleId}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}
                </>
              ) : (
                /* Clear Empty State Onboarding Guide + SQLite Popular Stops */
                <div className="py-4 space-y-4">
                  <div className="text-center space-y-1.5">
                    <Bus className="w-8 h-8 mx-auto" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                    <h1 className="font-display text-lg font-semibold" style={{ color: 'var(--ink)' }}>
                      {copy.buses.emptyPromptTitle}
                    </h1>
                    <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--muted)' }}>
                      {copy.buses.emptyPromptBody}
                    </p>
                  </div>

                  <ol
                    style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                    className="rounded-xl border p-3.5 space-y-2 text-xs"
                  >
                    {copy.buses.guideSteps.map((stepText, idx) => (
                      <li key={idx} className="flex items-start gap-2.5" style={{ color: 'var(--ink)' }}>
                        <span
                          style={{ backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }}
                          className="w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 tabular-nums"
                        >
                          {idx + 1}
                        </span>
                        <span className="leading-snug pt-0.5">{stepText}</span>
                      </li>
                    ))}
                  </ol>

                  {suggestedHubs.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                        {copy.planner.popularStops}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {suggestedHubs.map((hub) => (
                          <button
                            key={hub.id}
                            type="button"
                            onClick={() => selectBrowseStop(hub.stopId, hub.name)}
                            className="cw-btn-secondary min-h-[40px] px-3 text-xs"
                          >
                            {hub.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Map Column */}
        <div className={`lg:col-span-6 ${showMobileMap ? 'block' : 'hidden lg:block'}`}>
          <div className="cw-card overflow-hidden">
            <TransitMap
              selectedStop={busesData?.stop || null}
              routeDirection={busTracker?.routeDirection || activeRouteDirection || null}
              vehicles={trackMapVehicles}
              showRealtime={true}
              showAlerts={false}
              onSelectVehicle={(veh) => {
                if (!veh.vehicleId || !busesData) return;
                const matched = busesData.buses.find((b) => b.vehicleId === veh.vehicleId);
                if (matched) {
                  setSelectedBus(matched);
                  setShowAllStops(true);
                  setShowPassedStops(false);
                }
              }}
              heightClass="h-[360px] lg:h-[calc(100vh-148px)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
