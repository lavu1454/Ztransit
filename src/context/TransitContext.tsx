import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  CompanionSnapshot,
  JourneyOption,
  JourneyPlanResponse,
  JourneyStatusResponse,
  LocalJourneyHistoryItem,
  LocationCandidate,
  SharedJourneyRecord,
  SupportedLang,
} from '../../shared/types.ts';

function getTodayChennaiDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getNowChennaiTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}

export type ThemeMode = 'light' | 'dark';

export interface VehicleFilters {
  ac: boolean;
  electric: boolean;
  lowFloor: boolean;
}

export interface ActiveCompanionSession {
  journeyId: string;
  token: string;
  snapshot: CompanionSnapshot | null;
}

const HISTORY_STORAGE_KEY = 'ztransit-local-history-v1';
const OFFLINE_JOURNEY_KEY = 'ztransit-offline-itinerary-v1';
const SHARED_JOURNEY_KEY = 'ztransit-shared-journey-v1';
const RECENT_PLACES_KEY = 'ztransit-recent-places-v1';
const LANG_STORAGE_KEY = 'ztransit-lang';
const REPLAY_MODE_KEY = 'ztransit-replay-mode-v1';

interface TransitContextValue {
  lang: SupportedLang;
  setLang: (lang: SupportedLang) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  reduceMotion: boolean;
  toggleReduceMotion: () => void;
  isOffline: boolean;
  origin: LocationCandidate | null;
  setOrigin: (loc: LocationCandidate | null) => void;
  destination: LocationCandidate | null;
  setDestination: (loc: LocationCandidate | null) => void;
  serviceDate: string;
  setServiceDate: (d: string) => void;
  requestedTime: string;
  setRequestedTime: (t: string) => void;
  journeyPlan: JourneyPlanResponse | null;
  setJourneyPlan: (p: JourneyPlanResponse | null) => void;
  selectedJourney: JourneyOption | null;
  setSelectedJourney: (opt: JourneyOption | null) => void;
  selectedRouteId: string | null;
  setSelectedRouteId: (id: string | null) => void;
  selectedStopId: string | null;
  setSelectedStopId: (id: string | null) => void;
  selectedTripId: string | null;
  setSelectedTripId: (id: string | null) => void;
  showRealtimeOverlay: boolean;
  setShowRealtimeOverlay: (show: boolean) => void;
  vehicleFilters: VehicleFilters;
  setVehicleFilters: React.Dispatch<React.SetStateAction<VehicleFilters>>;
  clearJourneySelection: () => void;
  // Single shared Live Journey Companion store (Phase 1)
  activeCompanion: ActiveCompanionSession | null;
  setActiveCompanionSession: (session: ActiveCompanionSession | null) => void;
  updateActiveCompanionSnapshot: (snapshot: CompanionSnapshot) => void;
  offlineCachedSnapshot: CompanionSnapshot | null;
  localHistory: LocalJourneyHistoryItem[];
  saveToLocalHistory: (item: LocalJourneyHistoryItem) => void;
  deleteLocalHistoryItem: (id: string) => void;
  clearLocalHistory: () => void;
  // Unified Shared Journey Record (Section 5 single source of truth)
  sharedJourney: SharedJourneyRecord | null;
  activateSharedJourney: (record: SharedJourneyRecord, opts?: { preserveSession?: boolean }) => void;
  clearSharedJourney: () => void;
  journeyStatus: JourneyStatusResponse | null;
  journeyStatusError: string | null;
  refreshJourneyStatus: () => Promise<void>;
  ensureActiveCompanionSession: () => Promise<ActiveCompanionSession | null>;
  updateAlarmConfig: (params: {
    enabled: boolean;
    targetStopId?: string | null;
    targetStopName?: string | null;
    stopsBefore?: number | null;
  }) => Promise<void>;
  acceptAlternativeOption: (option: JourneyOption) => Promise<boolean>;
  replayMode: boolean;
  setReplayMode: (enabled: boolean) => void;
  // On-device recent places (shown quietly on focus, with delete)
  recentPlaces: LocationCandidate[];
  addRecentPlace: (loc: LocationCandidate) => void;
  removeRecentPlace: (id: string) => void;
  clearRecentPlaces: () => void;
}

const TransitContext = createContext<TransitContextValue | null>(null);

function getInitialLang(): SupportedLang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'ta' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('ztransit-theme');
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function getInitialReduceMotion(): boolean {
  try {
    const saved = localStorage.getItem('ztransit-reduce-motion');
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function loadLocalHistory(): LocalJourneyHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalJourneyHistoryItem[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function loadOfflineCachedSnapshot(): CompanionSnapshot | null {
  try {
    const raw = localStorage.getItem(OFFLINE_JOURNEY_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CompanionSnapshot;
  } catch {
    return null;
  }
}

function loadSharedJourney(): SharedJourneyRecord | null {
  try {
    const raw = localStorage.getItem(SHARED_JOURNEY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SharedJourneyRecord;
    if (!parsed || !parsed.journeyId || !parsed.itinerary || !Array.isArray(parsed.itinerary.legs)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function loadRecentPlaces(): LocationCandidate[] {
  try {
    const raw = localStorage.getItem(RECENT_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocationCandidate[]).slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function TransitProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<SupportedLang>(getInitialLang);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [reduceMotion, setReduceMotion] = useState<boolean>(getInitialReduceMotion);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [origin, setOriginState] = useState<LocationCandidate | null>(null);
  const [destination, setDestinationState] = useState<LocationCandidate | null>(null);
  const [serviceDate, setServiceDateState] = useState<string>(getTodayChennaiDate);
  const [requestedTime, setRequestedTimeState] = useState<string>(getNowChennaiTime);
  const [journeyPlan, setJourneyPlan] = useState<JourneyPlanResponse | null>(null);
  const [selectedJourney, setSelectedJourney] = useState<JourneyOption | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [showRealtimeOverlay, setShowRealtimeOverlay] = useState<boolean>(true);
  const [vehicleFilters, setVehicleFilters] = useState<VehicleFilters>({
    ac: false,
    electric: false,
    lowFloor: false,
  });

  // Active companion session kept strictly in React memory (never writes bearer tokens to localStorage)
  const [activeCompanion, setActiveCompanionState] = useState<ActiveCompanionSession | null>(null);
  const [offlineCachedSnapshot, setOfflineCachedSnapshot] = useState<CompanionSnapshot | null>(
    loadOfflineCachedSnapshot
  );
  const [localHistory, setLocalHistory] = useState<LocalJourneyHistoryItem[]>(loadLocalHistory);
  const [sharedJourney, setSharedJourneyState] = useState<SharedJourneyRecord | null>(loadSharedJourney);
  const [recentPlaces, setRecentPlaces] = useState<LocationCandidate[]>(loadRecentPlaces);
  const [journeyStatus, setJourneyStatus] = useState<JourneyStatusResponse | null>(null);
  const [journeyStatusError, setJourneyStatusError] = useState<string | null>(null);
  const [replayMode, setReplayModeState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(REPLAY_MODE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const restoringRef = useRef<Promise<ActiveCompanionSession | null> | null>(null);
  const activeCompanionRef = useRef<ActiveCompanionSession | null>(activeCompanion);
  activeCompanionRef.current = activeCompanion;
  const sharedJourneyRef = useRef<SharedJourneyRecord | null>(sharedJourney);
  sharedJourneyRef.current = sharedJourney;
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const setReplayMode = useCallback((enabled: boolean) => {
    setReplayModeState(enabled);
    try {
      if (enabled) localStorage.setItem(REPLAY_MODE_KEY, 'true');
      else localStorage.removeItem(REPLAY_MODE_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Restore selectedJourney from persisted sharedJourney on initial reload
  useEffect(() => {
    if (sharedJourney && sharedJourney.status === 'ACTIVE' && !selectedJourney) {
      setSelectedJourney(sharedJourney.itinerary);
      if (!origin) setOriginState(sharedJourney.origin);
      if (!destination) setDestinationState(sharedJourney.destination);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLang = useCallback((nextLang: SupportedLang) => {
    setLangState(nextLang);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, nextLang);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('ztransit-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    try {
      localStorage.setItem('ztransit-reduce-motion', String(reduceMotion));
    } catch {
      // ignore
    }
  }, [reduceMotion]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleReduceMotion = useCallback(() => {
    setReduceMotion((prev) => !prev);
  }, []);

  // Invalidate previous journey when origin/destination/date/time changes (§8)
  const setOrigin = useCallback((loc: LocationCandidate | null) => {
    setOriginState(loc);
    setJourneyPlan(null);
    setSelectedJourney(null);
  }, []);

  const setDestination = useCallback((loc: LocationCandidate | null) => {
    setDestinationState(loc);
    setJourneyPlan(null);
    setSelectedJourney(null);
  }, []);

  const setServiceDate = useCallback((d: string) => {
    setServiceDateState(d);
    setJourneyPlan(null);
    setSelectedJourney(null);
  }, []);

  const setRequestedTime = useCallback((t: string) => {
    setRequestedTimeState(t);
    setJourneyPlan(null);
    setSelectedJourney(null);
  }, []);

  const clearJourneySelection = useCallback(() => {
    setJourneyPlan(null);
    setSelectedJourney(null);
  }, []);

  const persistOfflineSnapshot = useCallback((snap: CompanionSnapshot | null) => {
    setOfflineCachedSnapshot(snap);
    try {
      if (!snap) {
        localStorage.removeItem(OFFLINE_JOURNEY_KEY);
      } else {
        // Store only non-sensitive timetable/itinerary snapshot (strip any passenger GPS coords)
        const sanitized: CompanionSnapshot = {
          ...snap,
          tracking: {
            ...snap.tracking,
            passengerLocation: null,
          },
        };
        localStorage.setItem(OFFLINE_JOURNEY_KEY, JSON.stringify(sanitized));
      }
    } catch {
      // ignore quota errors
    }
  }, []);

  const setActiveCompanionSession = useCallback(
    (session: ActiveCompanionSession | null) => {
      activeCompanionRef.current = session;
      setActiveCompanionState(session);
      if (session?.snapshot) {
        setSelectedJourney(session.snapshot.journey.itinerary);
        persistOfflineSnapshot(session.snapshot);
      } else if (!session) {
        persistOfflineSnapshot(null);
      }
    },
    [persistOfflineSnapshot]
  );

  const updateActiveCompanionSnapshot = useCallback(
    (snapshot: CompanionSnapshot) => {
      setActiveCompanionState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          journeyId: snapshot.journey.id,
          snapshot,
        };
      });
      setSelectedJourney((prev) => {
        const nextItin = snapshot.journey.itinerary;
        if (
          prev &&
          prev.journeyId === nextItin.journeyId &&
          prev.legs.length === nextItin.legs.length &&
          prev.leaveTime === nextItin.leaveTime &&
          prev.arriveTime === nextItin.arriveTime
        ) {
          return prev;
        }
        return nextItin;
      });
      persistOfflineSnapshot(snapshot);
    },
    [persistOfflineSnapshot]
  );

  const saveToLocalHistory = useCallback((item: LocalJourneyHistoryItem) => {
    setLocalHistory((prev) => {
      const next = [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 20);
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const deleteLocalHistoryItem = useCallback((id: string) => {
    setLocalHistory((prev) => {
      const next = prev.filter((x) => x.id !== id);
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearLocalHistory = useCallback(() => {
    setLocalHistory([]);
    try {
      localStorage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const lastSharedJourneyIdRef = useRef<string | null>(sharedJourney?.journeyId ?? null);

  const activateSharedJourney = useCallback(
    (record: SharedJourneyRecord, opts?: { preserveSession?: boolean }) => {
      const isDifferentJourney =
        lastSharedJourneyIdRef.current !== null &&
        lastSharedJourneyIdRef.current !== record.journeyId;
      lastSharedJourneyIdRef.current = record.journeyId;
      sharedJourneyRef.current = record;
      if (isDifferentJourney && !opts?.preserveSession) {
        restoringRef.current = null;
        activeCompanionRef.current = null;
        setActiveCompanionState(null);
        setJourneyStatus(null);
        setJourneyStatusError(null);
        persistOfflineSnapshot(null);
      }
      setSharedJourneyState(record);
      setSelectedJourney((prev) => {
        const nextItin = record.itinerary;
        if (
          prev &&
          prev.journeyId === nextItin.journeyId &&
          prev.legs.length === nextItin.legs.length &&
          prev.leaveTime === nextItin.leaveTime &&
          prev.arriveTime === nextItin.arriveTime
        ) {
          return prev;
        }
        return nextItin;
      });
      try {
        localStorage.setItem(SHARED_JOURNEY_KEY, JSON.stringify(record));
      } catch {
        // ignore
      }
    },
    [persistOfflineSnapshot]
  );

  const clearSharedJourney = useCallback(() => {
    lastSharedJourneyIdRef.current = null;
    sharedJourneyRef.current = null;
    restoringRef.current = null;
    setSharedJourneyState(null);
    setJourneyStatus(null);
    setJourneyStatusError(null);
    try {
      localStorage.removeItem(SHARED_JOURNEY_KEY);
    } catch {
      // ignore
    }
  }, []);

  const ensureActiveCompanionSession = useCallback(async (): Promise<ActiveCompanionSession | null> => {
    const curSession = activeCompanionRef.current;
    if (curSession?.token && curSession.journeyId) {
      return curSession;
    }
    const curShared = sharedJourneyRef.current;
    if (!curShared || curShared.status !== 'ACTIVE') {
      return null;
    }
    if (restoringRef.current) {
      return restoringRef.current;
    }

    const run = (async (): Promise<ActiveCompanionSession | null> => {
      try {
        const res = await fetch(`/api/journeys/${encodeURIComponent(curShared.journeyId)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sharedJourney: curShared }),
        });
        if (!res.ok) {
          if (res.status === 429 || res.status >= 500) {
            setJourneyStatusError('BUSY');
          }
          return null;
        }
        const data = (await res.json()) as {
          restored?: boolean;
          token?: string;
          journeyId?: string;
          status?: JourneyStatusResponse;
        };
        if (data.status) {
          const st = data.status.snapshot.journey.state;
          if (st === 'COMPLETED' || st === 'CANCELLED' || st === 'EXPIRED') {
            setActiveCompanionSession(null);
            clearSharedJourney();
            return null;
          }
          setJourneyStatus(data.status);
          setJourneyStatusError(null);
          const session: ActiveCompanionSession = {
            journeyId: data.journeyId || data.status.snapshot.journey.id,
            token: data.token || activeCompanionRef.current?.token || '',
            snapshot: data.status.snapshot,
          };
          if (session.token) {
            setActiveCompanionSession(session);
          }
          if (data.journeyId && data.journeyId !== curShared.journeyId) {
            activateSharedJourney(
              {
                ...curShared,
                journeyId: data.journeyId,
                isReplay: data.status.snapshot.journey.isReplay,
                updatedAt: new Date().toISOString(),
              },
              { preserveSession: true }
            );
          }
          return session;
        }
        return null;
      } catch {
        setJourneyStatusError('BUSY');
        return null;
      } finally {
        restoringRef.current = null;
      }
    })();

    restoringRef.current = run;
    return run;
  }, [setActiveCompanionSession, activateSharedJourney, clearSharedJourney]);

  const refreshJourneyStatus = useCallback(async () => {
    const curShared = sharedJourneyRef.current;
    if (isOffline || !curShared || curShared.status !== 'ACTIVE') return;
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const run = (async () => {
      let session = activeCompanionRef.current;
      if (!session?.token) {
        session = await ensureActiveCompanionSession();
        if (!session) return;
      }

      try {
        const headers: Record<string, string> = {};
        if (session.token) {
          headers.Authorization = `Bearer ${session.token}`;
        }
        const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/status`, {
          headers,
        });
        if (res.status === 404 || res.status === 401) {
          const restored = await ensureActiveCompanionSession();
          if (restored?.snapshot) {
            updateActiveCompanionSnapshot(restored.snapshot);
          }
          return;
        }
        if (res.status === 429 || res.status >= 500) {
          setJourneyStatusError('BUSY');
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as JourneyStatusResponse;
        const st = data.snapshot.journey.state;
        if (st === 'COMPLETED' || st === 'CANCELLED' || st === 'EXPIRED') {
          setActiveCompanionSession(null);
          clearSharedJourney();
          return;
        }
        setJourneyStatus(data);
        setJourneyStatusError(null);
        updateActiveCompanionSnapshot(data.snapshot);
        const latestShared = sharedJourneyRef.current;
        if (
          latestShared &&
          (data.alarm.targetStopId !== latestShared.alarm.targetStopId ||
            data.alarm.enabled !== latestShared.alarm.enabled)
        ) {
          activateSharedJourney({
            ...latestShared,
            alarm: {
              enabled: data.alarm.enabled,
              targetStopId: data.alarm.targetStopId,
              targetStopName: data.alarm.targetStopName,
              stopsBefore: data.alarm.stopsBefore,
            },
            watching: {
              enabled: true,
              lastCheckedAt: data.snapshot.freshness.fetchedAtIso,
            },
            updatedAt: new Date().toISOString(),
          });
        }
      } catch {
        setJourneyStatusError('BUSY');
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = run;
    return run;
  }, [
    isOffline,
    ensureActiveCompanionSession,
    updateActiveCompanionSnapshot,
    activateSharedJourney,
    setActiveCompanionSession,
    clearSharedJourney,
  ]);

  const updateAlarmConfig = useCallback(
    async (params: {
      enabled: boolean;
      targetStopId?: string | null;
      targetStopName?: string | null;
      stopsBefore?: number | null;
    }) => {
      if (!sharedJourney || sharedJourney.status !== 'ACTIVE') return;
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) return;
      try {
        const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/alarm`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify(params),
        });
        if (!res.ok) return;
        const data = (await res.json()) as JourneyStatusResponse;
        setJourneyStatus(data);
        updateActiveCompanionSnapshot(data.snapshot);
        activateSharedJourney({
          ...sharedJourney,
          alarm: {
            enabled: data.alarm.enabled,
            targetStopId: data.alarm.targetStopId,
            targetStopName: data.alarm.targetStopName,
            stopsBefore: data.alarm.stopsBefore,
          },
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // ignore transient error
      }
    },
    [
      sharedJourney,
      activeCompanion,
      ensureActiveCompanionSession,
      updateActiveCompanionSnapshot,
      activateSharedJourney,
    ]
  );

  const acceptAlternativeOption = useCallback(
    async (option: JourneyOption): Promise<boolean> => {
      if (!sharedJourney) return false;
      const session = (await ensureActiveCompanionSession()) || activeCompanion;
      if (!session?.token) return false;
      try {
        const res = await fetch(`/api/journeys/${encodeURIComponent(session.journeyId)}/accept`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({ option }),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as {
          token: string;
          previousJourneyId: string;
          snapshot: CompanionSnapshot;
          status?: JourneyStatusResponse | null;
        };
        const firstBusLegIndex = Math.max(
          0,
          option.legs.findIndex((l) => l.mode === 'BUS')
        );
        const firstBusLeg = option.legs[firstBusLegIndex] || option.legs[0] || null;
        setActiveCompanionSession({
          journeyId: data.snapshot.journey.id,
          token: data.token,
          snapshot: data.snapshot,
        });
        if (data.status) {
          setJourneyStatus(data.status);
        }
        activateSharedJourney(
          {
            journeyId: data.snapshot.journey.id,
            version: (sharedJourney.version || 1) + 1,
            status: 'ACTIVE',
            origin: sharedJourney.origin,
            destination: sharedJourney.destination,
            serviceDate: sharedJourney.serviceDate,
            requestedTime: option.leaveTime,
            itinerary: option,
            activeLegIndex: firstBusLegIndex,
            binding: { mode: 'UNBOUND', vehicleId: null, tripId: null },
            alarm: {
              enabled: data.status?.alarm.enabled ?? sharedJourney.alarm.enabled,
              targetStopId:
                firstBusLeg?.alightStopId || sharedJourney.destination.sourceStopId || null,
              targetStopName: firstBusLeg?.alightStopName || sharedJourney.destination.name,
              stopsBefore: sharedJourney.alarm.stopsBefore || 2,
            },
            watching: {
              enabled: true,
              lastCheckedAt: new Date().toISOString(),
            },
            isReplay: data.snapshot.journey.isReplay ?? sharedJourney.isReplay,
            acceptedAlternativeOf: data.previousJourneyId,
            updatedAt: new Date().toISOString(),
          },
          { preserveSession: true }
        );
        return true;
      } catch {
        return false;
      }
    },
    [
      sharedJourney,
      activeCompanion,
      ensureActiveCompanionSession,
      setActiveCompanionSession,
      activateSharedJourney,
    ]
  );

  const refreshJourneyStatusRef = useRef(refreshJourneyStatus);
  refreshJourneyStatusRef.current = refreshJourneyStatus;
  const updateActiveCompanionSnapshotRef = useRef(updateActiveCompanionSnapshot);
  updateActiveCompanionSnapshotRef.current = updateActiveCompanionSnapshot;

  // Background journey watching (SSE push stream + 20s polling fallback while app stays open on an ACTIVE trip)
  useEffect(() => {
    if (!sharedJourney || sharedJourney.status !== 'ACTIVE' || isOffline) return;
    void refreshJourneyStatusRef.current();

    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined' && activeCompanion?.token && activeCompanion.journeyId) {
      const streamUrl = `/api/journeys/${encodeURIComponent(
        activeCompanion.journeyId
      )}/stream?token=${encodeURIComponent(activeCompanion.token)}`;
      eventSource = new EventSource(streamUrl);
      let isInitialPush = true;
      eventSource.addEventListener('companion:snapshot', (evt) => {
        try {
          const snap = JSON.parse((evt as MessageEvent<string>).data) as CompanionSnapshot;
          updateActiveCompanionSnapshotRef.current(snap);
          if (isInitialPush) {
            isInitialPush = false;
          } else {
            void refreshJourneyStatusRef.current();
          }
        } catch {
          // ignore malformed event frames
        }
      });
    }

    const intervalMs = Math.max(10_000, (journeyStatus?.pollIntervalSec || 20) * 1000);
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void refreshJourneyStatusRef.current();
      }
    }, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshJourneyStatusRef.current();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (eventSource) {
        eventSource.close();
      }
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    sharedJourney?.journeyId,
    sharedJourney?.status,
    sharedJourney?.version,
    activeCompanion?.journeyId,
    activeCompanion?.token,
    isOffline,
    journeyStatus?.pollIntervalSec,
  ]);

  const addRecentPlace = useCallback((loc: LocationCandidate) => {
    if (!loc || !loc.name) return;
    setRecentPlaces((prev) => {
      const next = [loc, ...prev.filter((p) => p.id !== loc.id && p.name !== loc.name)].slice(0, 5);
      try {
        localStorage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const removeRecentPlace = useCallback((id: string) => {
    setRecentPlaces((prev) => {
      const next = prev.filter((p) => p.id !== id);
      try {
        localStorage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearRecentPlaces = useCallback(() => {
    setRecentPlaces([]);
    try {
      localStorage.removeItem(RECENT_PLACES_KEY);
    } catch {
      // ignore
    }
  }, []);

  return (
    <TransitContext.Provider
      value={{
        lang,
        setLang,
        theme,
        toggleTheme,
        reduceMotion,
        toggleReduceMotion,
        isOffline,
        origin,
        setOrigin,
        destination,
        setDestination,
        serviceDate,
        setServiceDate,
        requestedTime,
        setRequestedTime,
        journeyPlan,
        setJourneyPlan,
        selectedJourney,
        setSelectedJourney,
        selectedRouteId,
        setSelectedRouteId,
        selectedStopId,
        setSelectedStopId,
        selectedTripId,
        setSelectedTripId,
        showRealtimeOverlay,
        setShowRealtimeOverlay,
        vehicleFilters,
        setVehicleFilters,
        clearJourneySelection,
        activeCompanion,
        setActiveCompanionSession,
        updateActiveCompanionSnapshot,
        offlineCachedSnapshot,
        localHistory,
        saveToLocalHistory,
        deleteLocalHistoryItem,
        clearLocalHistory,
        sharedJourney,
        activateSharedJourney,
        clearSharedJourney,
        journeyStatus,
        journeyStatusError,
        refreshJourneyStatus,
        ensureActiveCompanionSession,
        updateAlarmConfig,
        acceptAlternativeOption,
        replayMode,
        setReplayMode,
        recentPlaces,
        addRecentPlace,
        removeRecentPlace,
        clearRecentPlaces,
      }}
    >
      {children}
    </TransitContext.Provider>
  );
}

export function useTransit() {
  const ctx = useContext(TransitContext);
  if (!ctx) {
    throw new Error('useTransit must be used within a TransitProvider');
  }
  return ctx;
}

