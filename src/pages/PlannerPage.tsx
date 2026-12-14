import {
  AlertTriangle,
  ArrowLeftRight,
  Bus,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudRain,
  Footprints,
  List,
  Map as MapIcon,
  Navigation,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  SIMPLE_COPY,
  formatAccidentNear,
  formatClock12hIst,
  formatDetourNear,
  formatDurationMin,
  formatExpectedTime,
  formatLeaveInMin,
  formatLiveAge,
  formatRoadWorkNear,
  formatSlowerBusesNear,
  formatTransfersLabel,
} from '../../shared/simpleCopy.ts';
import type {
  CanonicalStop,
  JourneyOption,
  JourneyPlanResponse,
  LocationCandidate,
  PlaceSuggestResponse,
  SharedJourneyRecord,
  SuggestedPlace,
  SupportedLang,
  WeatherAdvisory,
} from '../../shared/types.ts';
import { LocationSearchInput } from '../components/LocationSearchInput.tsx';
import { type MapIncidentOverlay, TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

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

function parseHhmmToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function computeLeaveInMinutes(serviceDate: string, leaveTime: string): number | null {
  if (serviceDate !== getTodayChennaiDate()) return null;
  const leaveMin = parseHhmmToMinutes(leaveTime);
  const nowMin = parseHhmmToMinutes(getNowChennaiTime());
  if (leaveMin === null || nowMin === null) return null;
  const diff = leaveMin - nowMin;
  return diff >= -1 && diff <= 90 ? Math.max(0, diff) : null;
}

/**
 * Returns at most ONE quiet status line per option, shown ONLY when relevant
 * (never "road clear", never "safe", no stacked badges).
 */
function getOptionStatusLine(
  opt: JourneyOption,
  lang: SupportedLang
): { text: string; tone: 'warn' | 'info' } | null {
  const rv = opt.routeVerification;
  if (!rv || !Array.isArray(rv.matchedSignals) || rv.matchedSignals.length === 0) {
    if (rv?.verdict === 'Insufficient data to verify route conditions') {
      return {
        text: SIMPLE_COPY[lang].disruption.insufficientLiveCheck,
        tone: 'warn',
      };
    }
    return null;
  }

  const official = rv.matchedSignals.find(
    (s) => s.kind === 'official_incident' || s.kind === 'metro_alert'
  );
  if (official) {
    const rawText = `${official.title} ${official.description}`;
    if (/accident|crash|collision|breakdown/i.test(rawText)) {
      return {
        text: formatAccidentNear(official.place || '', lang),
        tone: 'warn',
      };
    }
    if (/construction|road\s*work|metro\s+work|flyover/i.test(rawText)) {
      return {
        text: formatRoadWorkNear(official.place || '', lang),
        tone: 'warn',
      };
    }
    return {
      text: formatDetourNear(
        official.place || official.title,
        official.severity === 'HIGH' ? 'HIGH' : 'MEDIUM',
        lang
      ),
      tone: 'warn',
    };
  }

  const deviation = rv.matchedSignals.find((s) => s.kind === 'bus_gps_deviation');
  if (deviation) {
    return {
      text: SIMPLE_COPY[lang].disruption.possibleRouteDeviation,
      tone: 'warn',
    };
  }

  const severeSlow = rv.matchedSignals.find(
    (s) => s.kind === 'road_speed_anomaly' && s.severity === 'HIGH'
  );
  if (severeSlow) {
    return {
      text: formatSlowerBusesNear(severeSlow.place || '', lang),
      tone: 'info',
    };
  }

  const osmWork = rv.matchedSignals.find((s) => s.kind === 'osm_construction');
  if (osmWork) {
    return {
      text: formatRoadWorkNear(osmWork.place || '', lang),
      tone: 'info',
    };
  }

  return null;
}

export function PlannerPage() {
  const navigate = useNavigate();
  const dateInputId = useId();
  const timeInputId = useId();

  const {
    lang,
    reduceMotion,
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
    sharedJourney,
    activateSharedJourney,
    replayMode,
    recentPlaces,
    addRecentPlace,
    removeRecentPlace,
    clearRecentPlaces,
  } = useTransit();

  const t = COPY[lang];
  const copy = SIMPLE_COPY[lang];
  const p = copy.planner;

  const [departureMode, setDepartureMode] = useState<'now' | 'leave_at'>(() =>
    serviceDate !== getTodayChennaiDate() ? 'leave_at' : 'now'
  );
  const [suggestedPlaces, setSuggestedPlaces] = useState<SuggestedPlace[]>([]);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);
  const [expandedStopsId, setExpandedStopsId] = useState<string | null>(null);
  const [expandedChecksId, setExpandedChecksId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<'planner' | 'map'>('planner');
  const [swapPulse, setSwapPulse] = useState(false);
  const [pendingSwitchOption, setPendingSwitchOption] = useState<JourneyOption | null>(null);
  const [pendingSwitchFocusBusId, setPendingSwitchFocusBusId] = useState<string | null>(null);

  const plannerIncidentOverlays = useMemo<MapIncidentOverlay[]>(() => {
    const signals = selectedJourney?.routeVerification?.matchedSignals || [];
    return signals
      .filter((s) => (s.coords && s.coords.length > 0) || (s.centroidLat != null && s.centroidLon != null))
      .map((s) => {
        const hasLine = Boolean(s.coords && s.coords.length >= 2);
        const pts: Array<[number, number]> =
          s.coords && s.coords.length === 1
            ? s.coords
            : s.centroidLat != null && s.centroidLon != null
              ? [[s.centroidLat, s.centroidLon]]
              : [];
        return {
          id: s.id,
          place: s.place || s.title,
          agency: s.sourceLabels.join(' · '),
          type: s.kind,
          text: `${s.title}${s.description ? ` — ${s.description}` : ''}`,
          isReplay: s.isReplay,
          parsedGeometry: {
            rawType: hasLine ? 'LineString' : 'Point',
            centroidLat: s.centroidLat,
            centroidLon: s.centroidLon,
            points: hasLine ? [] : pts,
            lines: hasLine ? [s.coords] : [],
          },
        };
      });
  }, [selectedJourney]);

  // Load SQLite-backed quick hub chips (max 4, shown strictly on focus) & conditional rain check
  useEffect(() => {
    fetch('/api/places/suggest?kind=quick&limit=4')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PlaceSuggestResponse | null) => {
        if (data?.places) setSuggestedPlaces(data.places.slice(0, 4));
      })
      .catch(() => null);

    fetch('/api/weather')
      .then((r) => (r.ok ? r.json() : null))
      .then((w: WeatherAdvisory | null) => {
        if (w) setWeather(w);
      })
      .catch(() => null);
  }, []);

  function handleDepartNowMode() {
    setDepartureMode('now');
    setServiceDate(getTodayChennaiDate());
    setRequestedTime(getNowChennaiTime());
  }

  function handleUseMyLocation(): Promise<LocationCandidate | null> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        setGeoNotice(t.planner.geoUnavailable);
        resolve(null);
        return;
      }
      setLocating(true);
      setGeoNotice(null);
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const res = await fetch(
              `/api/search/stops?feed=mtc&lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&limit=1`
            );
            const data = (await res.json()) as { stops?: CanonicalStop[] };
            const nearest = data.stops?.[0];
            if (nearest) {
              const loc: LocationCandidate = {
                id: nearest.id,
                feedId: nearest.feedId,
                sourceStopId: nearest.sourceStopId,
                name: nearest.stopName,
                lat: nearest.stopLat,
                lon: nearest.stopLon,
                kind: 'gtfs_stop',
                source: 'Nearest Bus Stop',
                confidence: 'exact',
              };
              setOrigin(loc);
              setGeoNotice(`${t.planner.geoSetNearest} ${nearest.stopName}`);
              resolve(loc);
            } else {
              setGeoNotice(t.planner.geoNoneFound);
              resolve(null);
            }
          } catch {
            setGeoNotice(t.planner.geoLookupFailed);
            resolve(null);
          } finally {
            setLocating(false);
          }
        },
        () => {
          setLocating(false);
          setGeoNotice(t.planner.geoDenied);
          resolve(null);
        },
        { timeout: 8000 }
      );
    });
  }

  async function handlePlan() {
    if (!destination) return;

    // Origin defaults to "Near me" — ask location ONLY on explicit Find Buses tap if origin is unset
    let resolvedOrigin = origin;
    if (!resolvedOrigin) {
      resolvedOrigin = await handleUseMyLocation();
      if (!resolvedOrigin) {
        setPlanError(p.pickOriginFirst);
        return;
      }
    }

    setPlanning(true);
    setPlanError(null);
    setPendingSwitchOption(null);

    const activeDate = departureMode === 'now' ? getTodayChennaiDate() : serviceDate;
    const activeTime = departureMode === 'now' ? getNowChennaiTime() : requestedTime;
    if (departureMode === 'now') {
      setServiceDate(activeDate);
      setRequestedTime(activeTime);
    }

    addRecentPlace(destination);
    addRecentPlace(resolvedOrigin);

    try {
      const res = await fetch('/api/journeys/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: resolvedOrigin,
          to: destination,
          date: activeDate,
          time: activeTime,
          isReplay: replayMode,
        }),
      });
      const data = (await res.json()) as JourneyPlanResponse & { error?: string };
      if (!res.ok) {
        if (res.status === 429 || res.status === 503) {
          setPlanError(copy.disruption.upstreamBusy);
        } else {
          setPlanError(
            data.error ||
              (lang === 'ta' ? 'பயண வழியைத் தேட முடியவில்லை.' : 'Could not find buses right now.')
          );
        }
        return;
      }
      setJourneyPlan(data);
      if (data.options && data.options.length > 0) {
        setSelectedJourney(data.options[0]);
      } else {
        setSelectedJourney(null);
      }
      if (data.rainAdvisory) setWeather(data.rainAdvisory);
    } catch {
      setPlanError(copy.disruption.upstreamBusy);
    } finally {
      setPlanning(false);
    }
  }

  function handleSwap() {
    const prevO = origin;
    const prevD = destination;
    setOrigin(prevD);
    setDestination(prevO);
    setSwapPulse(true);
    window.setTimeout(() => setSwapPulse(false), 200);
  }

  function commitTrackOption(opt: JourneyOption, focusBusId?: string | null) {
    const firstBusLegIndex = Math.max(
      0,
      opt.legs.findIndex((l) => l.mode === 'BUS')
    );
    const lastBusLeg = [...opt.legs].reverse().find((l) => l.mode === 'BUS') || opt.legs[firstBusLegIndex];

    const record: SharedJourneyRecord = {
      journeyId: opt.journeyId,
      version: 1,
      status: 'ACTIVE',
      origin: journeyPlan?.origin || origin!,
      destination: journeyPlan?.destination || destination!,
      serviceDate: journeyPlan?.serviceDate || serviceDate,
      requestedTime: journeyPlan?.requestedTime || requestedTime,
      itinerary: opt,
      activeLegIndex: firstBusLegIndex,
      binding: {
        mode: 'UNBOUND',
        vehicleId: null,
        tripId: null,
      },
      alarm: {
        enabled: false,
        targetStopId: lastBusLeg?.alightStopId || null,
        targetStopName: lastBusLeg?.alightStopName || (journeyPlan?.destination || destination)?.name || null,
        stopsBefore: 2,
      },
      watching: {
        enabled: true,
        lastCheckedAt: new Date().toISOString(),
      },
      isReplay: Boolean(journeyPlan?.isReplay || replayMode),
      updatedAt: new Date().toISOString(),
    };

    activateSharedJourney(record);
    setPendingSwitchOption(null);
    setPendingSwitchFocusBusId(null);
    const targetUrl = focusBusId
      ? `/track?focusBus=${encodeURIComponent(focusBusId)}`
      : '/track';
    navigate(targetUrl);
  }

  function handleTrackMyBus(opt: JourneyOption, explicitFocusBusId?: string | null) {
    const resolvedFocusBusId =
      explicitFocusBusId !== undefined
        ? explicitFocusBusId
        : opt.liveIncomingPreview?.[0]?.vehicleId ?? null;

    // Section 5.2: never silently overwrite an unrelated ACTIVE journey — ask first
    if (
      sharedJourney &&
      sharedJourney.status === 'ACTIVE' &&
      sharedJourney.journeyId !== opt.journeyId
    ) {
      setPendingSwitchOption(opt);
      setPendingSwitchFocusBusId(resolvedFocusBusId);
      return;
    }

    if (
      sharedJourney &&
      sharedJourney.status === 'ACTIVE' &&
      sharedJourney.journeyId === opt.journeyId
    ) {
      const targetUrl = resolvedFocusBusId
        ? `/track?focusBus=${encodeURIComponent(resolvedFocusBusId)}`
        : '/track';
      navigate(targetUrl);
      return;
    }

    commitTrackOption(opt, resolvedFocusBusId);
  }

  // Rank options by arrival time (Section 4.2)
  const rankedOptions = useMemo(() => {
    if (!journeyPlan?.options) return [];
    return [...journeyPlan.options].sort((a, b) => {
      const aMin = parseHhmmToMinutes(a.arriveTime) ?? 9999;
      const bMin = parseHhmmToMinutes(b.arriveTime) ?? 9999;
      return aMin - bMin || a.totalMin - b.totalMin;
    });
  }, [journeyPlan]);

  const showRainNotice = weather?.advisoryLevel === 'rain_alert';

  return (
    <div className="space-y-4">
      {/* Compact Mobile View Switcher (< lg only) */}
      <div className="lg:hidden cw-card p-1 grid grid-cols-2 gap-1" role="tablist" aria-label="View mode">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'planner'}
          onClick={() => setMobilePane('planner')}
          style={
            mobilePane === 'planner'
              ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }
              : { backgroundColor: 'transparent', color: 'var(--ink)' }
          }
          className="min-h-[44px] rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
        >
          <List className="w-4 h-4" aria-hidden="true" />
          <span>{p.listView}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'map'}
          onClick={() => setMobilePane('map')}
          style={
            mobilePane === 'map'
              ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }
              : { backgroundColor: 'transparent', color: 'var(--ink)' }
          }
          className="min-h-[44px] rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
        >
          <MapIcon className="w-4 h-4" aria-hidden="true" />
          <span>{p.mapView}</span>
        </button>
      </div>

      {/* Screen reader status announcements */}
      <div className="sr-only" aria-live="polite">
        {planning
          ? p.findingBuses
          : planError
            ? planError
            : rankedOptions.length > 0
              ? `${rankedOptions.length} ${p.optionsHeading}`
              : ''}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Destination-First Plan Form & Clean Ranked Options */}
        <div className={`lg:col-span-5 space-y-4 ${mobilePane === 'map' ? 'hidden lg:block' : 'block'}`}>
          <section className="cw-card p-4 sm:p-5 space-y-4" aria-labelledby="planner-heading">
            <h1
              id="planner-heading"
              style={{ color: 'var(--ink)' }}
              className="text-2xl leading-tight font-semibold tracking-tight"
            >
              {p.heading}
            </h1>

            <div className="space-y-3">
              {/* Destination FIRST */}
              <LocationSearchInput
                label={p.destinationLabel}
                placeholder={p.destinationPlaceholder}
                value={destination}
                onSelect={(loc) => {
                  setDestination(loc);
                  setPlanError(null);
                }}
                suggestedPlaces={suggestedPlaces}
                recentPlaces={recentPlaces}
                onRemoveRecent={removeRecentPlace}
                onClearRecent={clearRecentPlaces}
              />

              {/* Origin SECOND (defaults visually to Near me, location asked only when tapped) */}
              <LocationSearchInput
                label={p.originLabel}
                placeholder={p.originPlaceholder}
                value={origin}
                onSelect={(loc) => {
                  setOrigin(loc);
                  setGeoNotice(null);
                  setPlanError(null);
                }}
                onUseMyLocation={() => {
                  void handleUseMyLocation();
                }}
                locating={locating}
                locationActionLabel={p.originNearMeDefault}
                suggestedPlaces={suggestedPlaces}
                recentPlaces={recentPlaces}
                onRemoveRecent={removeRecentPlace}
                onClearRecent={clearRecentPlaces}
              />

              {geoNotice ? (
                <p style={{ color: 'var(--muted)' }} className="text-xs" role="status">
                  {geoNotice}
                </p>
              ) : null}

              {/* Compact Time Row + Swap */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div
                  className="inline-grid grid-cols-2 gap-1 p-1 rounded-lg border"
                  style={{
                    backgroundColor: 'var(--surface-subtle)',
                    borderColor: 'var(--divider)',
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={departureMode === 'now'}
                    onClick={handleDepartNowMode}
                    style={
                      departureMode === 'now'
                        ? {
                            backgroundColor: 'var(--surface)',
                            color: 'var(--blue)',
                            borderColor: 'var(--control-border)',
                          }
                        : { backgroundColor: 'transparent', color: 'var(--muted)', borderColor: 'transparent' }
                    }
                    className="min-h-[40px] px-3 rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{p.leaveNow}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={departureMode === 'leave_at'}
                    onClick={() => setDepartureMode('leave_at')}
                    style={
                      departureMode === 'leave_at'
                        ? {
                            backgroundColor: 'var(--surface)',
                            color: 'var(--blue)',
                            borderColor: 'var(--control-border)',
                          }
                        : { backgroundColor: 'transparent', color: 'var(--muted)', borderColor: 'transparent' }
                    }
                    className="min-h-[40px] px-3 rounded-md border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>{p.chooseTime}</span>
                  </button>
                </div>

                {(origin || destination) && (
                  <button
                    type="button"
                    onClick={handleSwap}
                    aria-label={p.swapLabel}
                    className="cw-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
                  >
                    <ArrowLeftRight
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        swapPulse && !reduceMotion ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span>{p.swapLabel}</span>
                  </button>
                )}
              </div>

              {departureMode === 'leave_at' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor={dateInputId}
                      style={{ color: 'var(--ink)' }}
                      className="block text-xs font-medium mb-1"
                    >
                      {p.dateLabel}
                    </label>
                    <input
                      id={dateInputId}
                      type="date"
                      value={serviceDate}
                      onChange={(e) => setServiceDate(e.target.value)}
                      className="cw-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={timeInputId}
                      style={{ color: 'var(--ink)' }}
                      className="block text-xs font-medium mb-1"
                    >
                      {p.timeLabel}
                    </label>
                    <input
                      id={timeInputId}
                      type="time"
                      value={requestedTime}
                      onChange={(e) => setRequestedTime(e.target.value)}
                      className="cw-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handlePlan()}
                disabled={!destination || planning || locating}
                className="cw-btn-primary w-full min-h-[48px] text-[15px] inline-flex items-center justify-center gap-2"
              >
                <Navigation className="w-4 h-4" aria-hidden="true" />
                <span>{planning ? p.findingBuses : p.findBuses}</span>
              </button>

              {planError ? (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--error-bg)',
                    borderColor: 'var(--error-border)',
                    color: 'var(--error)',
                  }}
                  className="p-3 border rounded-lg text-sm flex items-center justify-between gap-3"
                >
                  <span>{planError}</span>
                  <button
                    type="button"
                    onClick={() => void handlePlan()}
                    className="min-h-[44px] px-2.5 rounded-md font-medium underline inline-flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    {copy.disruption.retry}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          {/* Conditional Rain Alert ONLY — silent otherwise */}
          {showRainNotice && weather && (
            <div
              role="status"
              style={{
                backgroundColor: 'var(--warn-bg)',
                borderColor: 'var(--warn-border)',
                color: 'var(--warn)',
              }}
              className="px-3.5 py-2.5 rounded-lg border text-sm flex items-start gap-2.5"
            >
              <CloudRain className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-snug">
                <strong className="font-semibold">{p.rainNoticePrefix}</strong>{' '}
                {weather.advisoryText}
              </p>
            </div>
          )}

          {/* Switch Active Trip Confirmation Dialog (fixed centered overlay so it's visible at any scroll offset) */}
          {pendingSwitchOption && (
            <div
              className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4"
              onClick={() => {
                setPendingSwitchOption(null);
                setPendingSwitchFocusBusId(null);
              }}
            >
              <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="switch-trip-title"
                onClick={(e) => e.stopPropagation()}
                style={{
                  backgroundColor: 'var(--surface)',
                  borderColor: 'var(--blue)',
                }}
                className="w-full max-w-md p-5 rounded-xl border-2 shadow-xl space-y-4"
              >
                <div className="space-y-1.5">
                  <h2 id="switch-trip-title" style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                    {p.switchTripTitle}
                  </h2>
                  <p style={{ color: 'var(--muted)' }} className="text-sm leading-relaxed">
                    {p.switchTripBody}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => commitTrackOption(pendingSwitchOption, pendingSwitchFocusBusId)}
                    className="cw-btn-primary flex-1 min-h-[44px] px-4 text-sm"
                  >
                    {p.switchTripConfirm}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSwitchOption(null);
                      setPendingSwitchFocusBusId(null);
                    }}
                    className="cw-btn-secondary flex-1 min-h-[44px] px-4 text-sm"
                  >
                    {p.switchTripCancel}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Journey Options (Clean, Ranked by Arrival Time, No Stacked Badges) */}
          {planning ? (
            <div className="space-y-3" aria-label={p.findingBuses}>
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="cw-card p-4 space-y-2.5 animate-pulse">
                  <div className="flex justify-between">
                    <div className="h-5 w-28 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                    <div className="h-5 w-16 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                  </div>
                  <div className="h-4 w-48 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                  <div className="h-10 w-full rounded-lg" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                </div>
              ))}
            </div>
          ) : journeyPlan && rankedOptions.length === 0 ? (
            <div className="cw-card p-4 text-sm leading-relaxed" style={{ color: 'var(--ink)' }}>
              {p.noOptions}
            </div>
          ) : rankedOptions.length > 0 ? (
            <section className="space-y-3" aria-label={p.optionsHeading}>
              <div className="flex items-center justify-between gap-2 px-0.5">
                <h2 style={{ color: 'var(--muted)' }} className="text-xs font-semibold uppercase tracking-wide">
                  {p.optionsHeading} ({rankedOptions.length})
                </h2>
                {(journeyPlan?.isReplay || replayMode) && (
                  <span
                    style={{
                      backgroundColor: 'var(--warn-bg)',
                      color: 'var(--warn)',
                      borderColor: 'var(--warn-border)',
                    }}
                    className="text-xs font-semibold px-2 py-0.5 rounded border"
                  >
                    {copy.track.replayBadge}
                  </span>
                )}
              </div>

              {rankedOptions.map((opt) => {
                const isSelected = selectedJourney?.journeyId === opt.journeyId;
                const isStopsExpanded = expandedStopsId === opt.journeyId;
                const isChecksExpanded = expandedChecksId === opt.journeyId;
                const busLegs = opt.legs.filter((l) => l.mode === 'BUS' || l.mode === 'METRO');
                const firstBus = busLegs[0];
                const leaveInMin = computeLeaveInMinutes(
                  journeyPlan?.serviceDate || serviceDate,
                  opt.leaveTime
                );
                const leaveText = formatLeaveInMin(leaveInMin, opt.leaveTime, lang);
                const statusLine = getOptionStatusLine(opt, lang);

                return (
                  <article
                    key={opt.journeyId}
                    onClick={() => setSelectedJourney(opt)}
                    style={{
                      backgroundColor: 'var(--surface)',
                      borderColor: isSelected ? 'var(--blue)' : 'var(--divider)',
                      boxShadow: isSelected ? '0 0 0 1px var(--blue)' : 'var(--card-shadow)',
                    }}
                    className="border rounded-xl p-4 space-y-3 cursor-pointer transition-colors"
                  >
                    {/* Row 1: Bus number(s) + Duration */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        {busLegs.map((leg, idx) => (
                          <span key={leg.legId} className="inline-flex items-center gap-1.5">
                            <span
                              style={{
                                backgroundColor: 'var(--blue)',
                                color: 'var(--on-blue)',
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 text-sm font-semibold rounded-md tabular-nums"
                            >
                              <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{leg.routeShortName || 'MTC'}</span>
                            </span>
                            {idx < busLegs.length - 1 && (
                              <span aria-hidden="true" style={{ color: 'var(--muted)' }} className="text-xs">
                                →
                              </span>
                            )}
                          </span>
                        ))}
                      </div>

                      <span
                        style={{ color: 'var(--ink)' }}
                        className="text-base font-semibold tabular-nums shrink-0"
                      >
                        {formatDurationMin(opt.totalMin, lang)}
                      </span>
                    </div>

                    {/* Row 2: Leave in X min · Arrives 3:42 PM */}
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm tabular-nums">
                        <span style={{ color: 'var(--blue)' }} className="font-semibold">
                          {leaveText}
                        </span>
                        <span style={{ color: 'var(--ink)' }} className="font-medium">
                          {p.arrivesAt} {formatClock12hIst(opt.arriveTime)}
                        </span>
                      </div>

                      {/* Row 3: Boarding stop + Transfers / Walk in one short line */}
                      <p style={{ color: 'var(--muted)' }} className="text-xs leading-relaxed tabular-nums">
                        {firstBus?.boardStopName
                          ? `${p.boardAt} ${firstBus.boardStopName} · `
                          : ''}
                        {formatTransfersLabel(opt.changes, lang)}
                        {opt.walkMin > 0 ? ` · ${p.walkPrefix} ${formatDurationMin(opt.walkMin, lang)}` : ''}
                      </p>
                    </div>

                    {/* At most ONE quiet status line — shown ONLY when relevant */}
                    {statusLine && (
                      <div
                        style={{
                          color: statusLine.tone === 'warn' ? 'var(--warn)' : 'var(--info)',
                        }}
                        className="text-xs font-medium flex items-start gap-1.5"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{statusLine.text}</span>
                      </div>
                    )}

                    {/* Disambiguated incoming live buses on this option */}
                    {opt.liveIncomingPreview && opt.liveIncomingPreview.length > 0 && (
                      <div
                        style={{
                          backgroundColor: 'var(--surface-2)',
                          borderColor: 'var(--divider)',
                        }}
                        className="rounded-lg border p-2.5 space-y-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>
                            {p.liveIncomingHeading} ({opt.liveIncomingCount ?? opt.liveIncomingPreview.length})
                          </span>
                          {(opt.liveIncomingCount ?? opt.liveIncomingPreview.length) > 1 && (
                            <span style={{ color: 'var(--muted)' }}>{p.selectYourBusHint}</span>
                          )}
                        </div>
                        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
                          {opt.liveIncomingPreview.slice(0, 3).map((bus) => {
                            const features = [
                              bus.ac ? 'AC' : null,
                              bus.electric ? (lang === 'ta' ? 'மின்சாரம்' : 'Electric') : null,
                              bus.lowFloor ? (lang === 'ta' ? 'தாழ்தளம்' : 'Low-floor') : null,
                              bus.serviceClass && !/ordinary/i.test(bus.serviceClass)
                                ? bus.serviceClass
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                            return (
                              <button
                                key={`${bus.vehicleId}-${bus.tripId || ''}`}
                                type="button"
                                onClick={() => handleTrackMyBus(opt, bus.vehicleId)}
                                className="w-full py-2 min-h-[44px] flex items-center justify-between gap-2 text-left hover:opacity-85 transition-opacity"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span
                                      className="font-mono font-semibold tabular-nums"
                                      style={{ color: 'var(--ink)' }}
                                    >
                                      {copy.track.busIdLabel} {bus.vehicleId}
                                    </span>
                                    {features && (
                                      <span style={{ color: 'var(--muted)' }}>· {features}</span>
                                    )}
                                  </div>
                                  <p className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                                    {bus.currentStopName
                                      ? `${copy.track.currentlyNearLabel} ${bus.currentStopName}`
                                      : bus.towards || bus.routeShortName}
                                    {bus.stopsAway != null
                                      ? ` · ${bus.stopsAway} ${copy.track.stopsAwayLabel}`
                                      : ''}
                                    {bus.fixAgeSec != null
                                      ? ` · ${formatLiveAge(bus.fixAgeSec, lang)}`
                                      : ''}
                                  </p>
                                </div>
                                <div className="text-right shrink-0 tabular-nums">
                                  <p className="text-xs font-semibold" style={{ color: 'var(--blue)' }}>
                                    {bus.inMin != null
                                      ? formatDurationMin(bus.inMin, lang)
                                      : bus.predictedClock
                                        ? formatClock12hIst(bus.predictedClock)
                                        : '—'}
                                  </p>
                                  {bus.predictedClock && (
                                    <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                                      {formatExpectedTime(bus.predictedClock, lang)}
                                    </p>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Expandable stops preview (on demand) */}
                    {isStopsExpanded && (
                      <div
                        style={{
                          backgroundColor: 'var(--surface-subtle)',
                          borderColor: 'var(--divider)',
                        }}
                        className="rounded-lg border p-3 space-y-2 text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {opt.legs.map((leg) => (
                          <div key={leg.legId} className="space-y-1">
                            {leg.mode === 'WALK' ? (
                              <div style={{ color: 'var(--muted)' }} className="inline-flex items-center gap-1.5">
                                <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {p.walkPrefix} {formatDurationMin(leg.walkMin ?? 0, lang)}
                                </span>
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <div className="flex justify-between gap-2 font-semibold" style={{ color: 'var(--ink)' }}>
                                  <span>
                                    {leg.routeShortName} · {leg.boardStopName}
                                  </span>
                                  <span className="tabular-nums" style={{ color: 'var(--muted)' }}>
                                    {formatClock12hIst(leg.boardAt)}
                                  </span>
                                </div>
                                {leg.intermediateStops && leg.intermediateStops.length > 0 && (
                                  <p style={{ color: 'var(--muted)' }} className="pl-2 leading-relaxed">
                                    {leg.intermediateStops.map((s) => s.stopName).join(' → ')}
                                  </p>
                                )}
                                <div className="flex justify-between gap-2 font-medium" style={{ color: 'var(--ink)' }}>
                                  <span>→ {leg.alightStopName}</span>
                                  <span className="tabular-nums" style={{ color: 'var(--muted)' }}>
                                    {formatClock12hIst(leg.arriveAt)}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Expandable multi-source condition checks (on demand) */}
                    {isChecksExpanded && opt.routeVerification && (
                      <div
                        style={{
                          backgroundColor: 'var(--surface-subtle)',
                          borderColor: 'var(--divider)',
                        }}
                        className="rounded-lg border p-3 space-y-2 text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <p className="font-semibold" style={{ color: 'var(--ink)' }}>
                          {opt.routeVerification.summary}
                        </p>
                        {opt.routeVerification.checkedSources.length > 0 && (
                          <div className="space-y-1">
                            <p className="font-medium" style={{ color: 'var(--muted)' }}>
                              {copy.disruption.checkedSourcesLabel}
                            </p>
                            <ul className="space-y-0.5">
                              {opt.routeVerification.checkedSources.map((cs) => (
                                <li
                                  key={cs.id}
                                  className="flex items-center justify-between gap-2"
                                  style={{ color: 'var(--ink)' }}
                                >
                                  <span className="truncate">{cs.name}</span>
                                  <span className="shrink-0 font-mono text-[11px]" style={{ color: 'var(--muted)' }}>
                                    {cs.status}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {opt.routeVerification.unavailableSources.length > 0 && (
                          <p style={{ color: 'var(--warn)' }}>
                            {copy.disruption.unavailableSourcesLabel}:{' '}
                            {opt.routeVerification.unavailableSources.join(', ')}
                          </p>
                        )}
                        {opt.routeVerification.matchedSignals.length > 0 && (
                          <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: 'var(--divider)' }}>
                            {opt.routeVerification.matchedSignals.map((sig) => (
                              <div key={sig.id} className="space-y-0.5">
                                <p className="font-medium" style={{ color: 'var(--ink)' }}>
                                  {sig.title} ({sig.confidenceLabel})
                                </p>
                                <p style={{ color: 'var(--muted)' }}>
                                  {sig.sourceLabels.join(' · ')}
                                  {sig.description ? ` — ${sig.description}` : ''}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                        {opt.routeVerification.caveats.length > 0 && (
                          <p className="leading-relaxed" style={{ color: 'var(--muted)' }}>
                            {opt.routeVerification.caveats[0]}
                          </p>
                        )}
                      </div>
                    )}

                    {/* One Primary Action: Track my bus + quiet All stops / Checks toggles */}
                    <div
                      className="flex items-center gap-2 pt-0.5 flex-wrap sm:flex-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleTrackMyBus(opt)}
                        className="cw-btn-primary flex-1 min-h-[44px] px-4 text-sm inline-flex items-center justify-center gap-1.5"
                      >
                        <Navigation className="w-4 h-4" aria-hidden="true" />
                        <span>{p.trackMyBus}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedStopsId((prev) => (prev === opt.journeyId ? null : opt.journeyId))
                        }
                        aria-expanded={isStopsExpanded}
                        className="cw-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1 shrink-0"
                      >
                        <span>{isStopsExpanded ? p.hideStops : p.viewStops}</span>
                        {isStopsExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                      {opt.routeVerification && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedChecksId((prev) => (prev === opt.journeyId ? null : opt.journeyId))
                          }
                          aria-expanded={isChecksExpanded}
                          className="cw-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1 shrink-0"
                        >
                          <span>{copy.disruption.verificationDetails}</span>
                          {isChecksExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}

              {/* Quiet contextual link to live city road, traffic, construction & detour updates */}
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)' }}
                className="px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs"
              >
                <span style={{ color: 'var(--muted)' }}>{p.cityRoadUpdatesBanner}</span>
                <button
                  type="button"
                  onClick={() => navigate('/alerts')}
                  style={{ color: 'var(--blue)' }}
                  className="font-semibold underline shrink-0 min-h-[34px]"
                >
                  {p.viewRoadUpdates}
                </button>
              </div>
            </section>
          ) : null}
        </div>

        {/* Right Map Column (always visible on desktop; toggleable on mobile) */}
        <div
          className={`lg:col-span-7 lg:sticky lg:top-[70px] ${
            mobilePane === 'planner' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="cw-card overflow-hidden">
            <TransitMap
              journey={selectedJourney}
              origin={origin}
              destination={destination}
              vehicles={[]}
              alerts={[]}
              incidentGeometries={plannerIncidentOverlays}
              showRealtime={false}
              showAlerts={plannerIncidentOverlays.length > 0}
              heightClass="h-[460px] lg:h-[calc(100vh-148px)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
