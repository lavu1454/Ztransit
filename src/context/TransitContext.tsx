import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  JourneyOption,
  JourneyPlanResponse,
  LocationCandidate,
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
}

const TransitContext = createContext<TransitContextValue | null>(null);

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

export function TransitProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<SupportedLang>('en');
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
