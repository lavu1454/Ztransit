import {
  ArrowLeftRight,
  Bus,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudRain,
  Footprints,
  Gauge,
  List,
  Map as MapIcon,
  Navigation,
  RotateCcw,
  Route as RouteIcon,
  TrainFront,
  TriangleAlert,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useId, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  CanonicalStop,
  ImpactAssessmentRecord,
  JourneyLeg,
  JourneyPlanResponse,
  LiveVehicle,
  StoredIncidentRecord,
  TrafficSpeedSummary,
  TransitAlert,
  WeatherAdvisory,
} from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { JourneyMonitorPanel } from '../components/JourneyMonitorPanel.tsx';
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
    setSelectedRouteId,
    setSelectedStopId,
    showRealtimeOverlay,
    setShowRealtimeOverlay,
    vehicleFilters,
    setVehicleFilters,
  } = useTransit();

  const t = COPY[lang];
  const [departureMode, setDepartureMode] = useState<'now' | 'leave_at'>(() =>
    serviceDate !== getTodayChennaiDate() ? 'leave_at' : 'now'
  );
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [matchedVehicles, setMatchedVehicles] = useState<LiveVehicle[]>([]);
  const [rtStatusMessage, setRtStatusMessage] = useState<string>('');
  const [journeyAlerts, setJourneyAlerts] = useState<TransitAlert[]>([]);
  const [allAlerts, setAllAlerts] = useState<TransitAlert[]>([]);
  const [storedIncidents, setStoredIncidents] = useState<StoredIncidentRecord[]>([]);
  const [monitoredImpacts, setMonitoredImpacts] = useState<ImpactAssessmentRecord[]>([]);
  const [showAllMapAlerts, setShowAllMapAlerts] = useState(false);
  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);
  const [traffic, setTraffic] = useState<TrafficSpeedSummary | null>(null);
  const [followOpen, setFollowOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'planner' | 'map'>('planner');
  const [selectedMapVehicle, setSelectedMapVehicle] = useState<LiveVehicle | null>(null);
  const [swapPulse, setSwapPulse] = useState(false);

  // Load current Chennai weather & traffic speeds + active alerts + stored incident geometries on mount
  useEffect(() => {
    fetch('/api/weather')
      .then((r) => r.json())
      .then((w: WeatherAdvisory) => setWeather(w))
      .catch(() => null);

    fetch('/api/alerts')
      .then((r) => r.json())
      .then((data: { alerts: TransitAlert[]; speeds: TrafficSpeedSummary }) => {
        setAllAlerts(data.alerts || []);
        setTraffic(data.speeds || null);
      })
      .catch(() => null);

    fetch('/api/incidents?include_replay=true')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { incidents?: StoredIncidentRecord[] } | null) => {
        if (data?.incidents) setStoredIncidents(data.incidents);
      })
      .catch(() => null);
  }, []);

  // Load matched realtime vehicles & alerts whenever selectedJourney changes
  useEffect(() => {
    setSelectedMapVehicle(null);
    setFollowOpen(false);
    if (!selectedJourney) {
      setMatchedVehicles([]);
      setJourneyAlerts([]);
      setRtStatusMessage('');
      return;
    }

    let cancelled = false;
    const loadJourneyLive = async () => {
      try {
        const [rtRes, alertRes] = await Promise.all([
          fetch(`/api/journeys/${encodeURIComponent(selectedJourney.journeyId)}/realtime`),
          fetch(`/api/journeys/${encodeURIComponent(selectedJourney.journeyId)}/alerts`),
        ]);
        if (cancelled) return;
        if (rtRes.ok) {
          const rtData = (await rtRes.json()) as {
            vehicles: LiveVehicle[];
            statusMessage: string;
          };
          setMatchedVehicles(rtData.vehicles || []);
          setRtStatusMessage(rtData.statusMessage || '');
        }
        if (alertRes.ok) {
          const aData = (await alertRes.json()) as { relevantAlerts: TransitAlert[] };
          setJourneyAlerts(aData.relevantAlerts || []);
        }
      } catch {
        if (!cancelled) {
          setRtStatusMessage('Live bus feed temporarily unreachable');
        }
      }
    };

    loadJourneyLive();
    const timer = setInterval(loadJourneyLive, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedJourney]);

  function handleDepartNowMode() {
    setDepartureMode('now');
    setServiceDate(getTodayChennaiDate());
    setRequestedTime(getNowChennaiTime());
  }

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      setGeoNotice('Browser geolocation is unavailable.');
      return;
    }
    setLocating(true);
    setGeoNotice(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(
            `/api/search/stops?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&limit=1`
          );
          const data = (await res.json()) as { stops?: CanonicalStop[] };
          const nearest = data.stops?.[0];
          if (nearest) {
            setOrigin({
              id: nearest.id,
              feedId: nearest.feedId,
              sourceStopId: nearest.sourceStopId,
              name: nearest.stopName,
              lat: nearest.stopLat,
              lon: nearest.stopLon,
              kind: 'gtfs_stop',
              source: 'Nearest GTFS Stop',
              confidence: 'exact',
              subtitle: `${nearest.feedId.toUpperCase()} stop ${nearest.sourceStopId}`,
            });
            setGeoNotice(`Origin set to nearest stop: ${nearest.stopName}`);
          } else {
            setGeoNotice('No Chennai transit stops found near your coordinates.');
          }
        } catch {
          setGeoNotice('Failed to look up nearest Chennai stop.');
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setGeoNotice('Location permission denied or unavailable.');
      },
      { timeout: 8000 }
    );
  }

  async function handlePlan() {
    if (!origin || !destination) return;
    setPlanning(true);
    setPlanError(null);

    const activeDate = departureMode === 'now' ? getTodayChennaiDate() : serviceDate;
    const activeTime = departureMode === 'now' ? getNowChennaiTime() : requestedTime;
    if (departureMode === 'now') {
      setServiceDate(activeDate);
      setRequestedTime(activeTime);
    }

    try {
      const res = await fetch('/api/journeys/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: origin,
          to: destination,
          date: activeDate,
          time: activeTime,
        }),
      });
      const data = (await res.json()) as JourneyPlanResponse & { error?: string };
      if (!res.ok) {
        setPlanError(data.error || 'Failed to plan journey');
        return;
      }
      setJourneyPlan(data);
      if (data.options && data.options.length > 0) {
        setSelectedJourney(data.options[0]);
      } else {
        setSelectedJourney(null);
      }
      if (data.rainAdvisory) setWeather(data.rainAdvisory);
      if (data.trafficSummary) setTraffic(data.trafficSummary);
    } catch (e) {
      setPlanError(e instanceof Error ? e.message : 'Network error');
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
    window.setTimeout(() => setSwapPulse(false), 220);
  }

  const visibleVehicles = matchedVehicles.filter((v) => {
    if (vehicleFilters.ac && !v.capabilities.ac) return false;
    if (vehicleFilters.electric && !v.capabilities.electric) return false;
    if (vehicleFilters.lowFloor && !v.capabilities.lowFloor) return false;
    return true;
  });

  const liveVehicleCount = visibleVehicles.filter((v) => v.status === 'LIVE').length;
  const staleVehicleCount = visibleVehicles.filter((v) => v.status === 'STALE').length;

  const monitoredIncidentIds = new Set(
    monitoredImpacts.filter((m) => m.confidence !== 'LOW').map((m) => m.incidentId)
  );
  const relevantAlertIds = new Set(journeyAlerts.map((a) => a.id));

  const mapAlerts =
    selectedJourney && !showAllMapAlerts
      ? journeyAlerts
      : allAlerts;

  const mapIncidentGeometries: MapIncidentOverlay[] = (
    selectedJourney && !showAllMapAlerts
      ? storedIncidents.filter(
          (inc) =>
            monitoredIncidentIds.has(inc.id) || relevantAlertIds.has(inc.providerIncidentId)
        )
      : storedIncidents.filter((inc) => !inc.isReplay || monitoredIncidentIds.has(inc.id))
  ).map((inc) => ({
    id: inc.providerIncidentId,
    place: inc.place,
    agency: inc.agency,
    type: inc.type,
    text: inc.text,
    parsedGeometry: inc.parsedGeometry,
    isReplay: inc.isReplay,
  }));

  return (
    <div className="space-y-4">
      {/* Compact Mobile View Switcher (< lg only) */}
      <div className="lg:hidden cw-card p-1.5 grid grid-cols-2 gap-1.5" role="tablist" aria-label="View mode">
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
          <span>{t.planner.listView}</span>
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
          <span>{t.planner.mapView}</span>
        </button>
      </div>

      {/* Screen reader status announcements */}
      <div className="sr-only" aria-live="polite">
        {planning
          ? t.planner.planning
          : planError
            ? `Error: ${planError}`
            : journeyPlan
              ? `${journeyPlan.options.length} itineraries loaded for ${journeyPlan.serviceDate}`
              : ''}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Operational Column */}
        <div className={`lg:col-span-5 space-y-4 ${mobilePane === 'map' ? 'hidden lg:block' : 'block'}`}>
          <section className="cw-card p-4 sm:p-5 space-y-4" aria-labelledby="planner-heading">
            <div>
              <h1
                id="planner-heading"
                style={{ color: 'var(--ink)' }}
                className="text-[28px] leading-[1.2] font-semibold tracking-tight"
              >
                {t.planner.title}
              </h1>
              <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
                {t.planner.subtitle}
              </p>
            </div>

            <div className="space-y-3.5">
              <LocationSearchInput
                label={t.planner.originLabel}
                placeholder={t.planner.originPlaceholder}
                value={origin}
                onSelect={setOrigin}
                onUseMyLocation={handleUseMyLocation}
                locating={locating}
                locationActionLabel={t.planner.useMyLocation}
              />

              {geoNotice ? (
                <p style={{ color: 'var(--muted)' }} className="text-[13px]" role="status">
                  {geoNotice}
                </p>
              ) : null}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSwap}
                  aria-label="Swap origin and destination"
                  className="cw-btn-secondary min-h-[44px] px-3.5 text-sm inline-flex items-center gap-2"
                >
                  <ArrowLeftRight
                    className={`w-4 h-4 transition-transform duration-200 ${
                      swapPulse && !reduceMotion ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span>{t.planner.swap}</span>
                </button>
              </div>

              <LocationSearchInput
                label={t.planner.destinationLabel}
                placeholder={t.planner.destPlaceholder}
                value={destination}
                onSelect={setDestination}
              />

              {/* Depart now / Leave at toggle */}
              <div className="space-y-2.5 pt-1">
                <div
                  className="grid grid-cols-2 gap-2 p-1 rounded-lg border"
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
                    className="min-h-[40px] rounded-md border text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Clock className="w-4 h-4" aria-hidden="true" />
                    <span>{t.planner.departNow}</span>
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
                    className="min-h-[40px] rounded-md border text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Clock className="w-4 h-4" aria-hidden="true" />
                    <span>{t.planner.leaveAt}</span>
                  </button>
                </div>

                {departureMode === 'leave_at' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={dateInputId}
                        style={{ color: 'var(--ink)' }}
                        className="block text-[13px] font-medium mb-1"
                      >
                        {t.planner.dateLabel}
                      </label>
                      <input
                        id={dateInputId}
                        type="date"
                        value={serviceDate}
                        onChange={(e) => setServiceDate(e.target.value)}
                        className="cw-input w-full min-h-[44px] px-3 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={timeInputId}
                        style={{ color: 'var(--ink)' }}
                        className="block text-[13px] font-medium mb-1"
                      >
                        {t.planner.timeLabel}
                      </label>
                      <input
                        id={timeInputId}
                        type="time"
                        value={requestedTime}
                        onChange={(e) => setRequestedTime(e.target.value)}
                        className="cw-input w-full min-h-[44px] px-3 text-sm font-mono tabular-nums"
                      />
                    </div>
                  </div>
                ) : (
                  <p style={{ color: 'var(--muted)' }} className="text-[13px] font-mono tabular-nums">
                    Departing today ({serviceDate}) after {requestedTime} IST
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={handlePlan}
                disabled={!origin || !destination || planning}
                className="cw-btn-primary w-full min-h-[48px] text-[15px] inline-flex items-center justify-center gap-2"
              >
                <Navigation className="w-4 h-4" aria-hidden="true" />
                <span>{planning ? t.planner.planning : t.planner.planButton}</span>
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
                    onClick={handlePlan}
                    className="min-h-[36px] px-2.5 rounded-md font-medium underline inline-flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    {t.common.retry}
                  </button>
                </div>
              ) : null}
            </div>
          </section>

          {/* Live Chennai Weather & MTC Road Speed Context */}
          {(weather || traffic) && (
            <section className="cw-card p-4 space-y-3" aria-label="Chennai travel conditions">
              {weather && (
                <div className="flex items-start gap-3 text-sm">
                  <CloudRain
                    style={{
                      color:
                        weather.advisoryLevel === 'rain_alert'
                          ? 'var(--error)'
                          : weather.advisoryLevel === 'watch'
                            ? 'var(--warn)'
                            : 'var(--info)',
                    }}
                    className="w-5 h-5 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span style={{ color: 'var(--ink)' }} className="font-semibold">
                        Chennai Rain & Walk Advisory
                      </span>
                      <StatusBadge status={weather.status} />
                    </div>
                    <p style={{ color: 'var(--ink)' }} className="text-sm">
                      {weather.advisoryText}
                    </p>
                    <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                      {weather.source}
                    </p>
                  </div>
                </div>
              )}

              {traffic && (
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="pt-3 border-t flex items-start gap-3 text-sm"
                >
                  <Gauge style={{ color: 'var(--teal-text)' }} className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span style={{ color: 'var(--ink)' }} className="font-semibold">
                        MTC Fleet Median Road Speed
                      </span>
                      <StatusBadge status={traffic.status} />
                    </div>
                    <p style={{ color: 'var(--ink)' }} className="text-sm font-mono tabular-nums">
                      {traffic.medianKmphNow !== null
                        ? `${traffic.medianKmphNow} km/h (last ${traffic.nowWindowMin ?? 60} min)`
                        : 'Speed telemetry unavailable'}
                    </p>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Journey Disruption Monitor & Alternative Verification (§4.5–4.10) */}
          <JourneyMonitorPanel
            origin={origin}
            destination={destination}
            selectedJourney={selectedJourney}
            serviceDate={serviceDate}
            lang={lang}
            onMonitorAlertsChange={(impacts) => {
              setMonitoredImpacts(impacts);
              if (
                impacts.some((im) => !storedIncidents.some((inc) => inc.id === im.incidentId))
              ) {
                fetch('/api/incidents?include_replay=true')
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data: { incidents?: StoredIncidentRecord[] } | null) => {
                    if (data?.incidents) setStoredIncidents(data.incidents);
                  })
                  .catch(() => null);
              }
            }}
            onAcceptedAlternative={(newOption) => {
              setSelectedJourney(newOption);
              if (journeyPlan) {
                const exists = journeyPlan.options.some((o) => o.journeyId === newOption.journeyId);
                if (!exists) {
                  setJourneyPlan({
                    ...journeyPlan,
                    options: [newOption, ...journeyPlan.options],
                  });
                }
              }
            }}
          />

          {/* Journey Results */}
          {planning ? (
            <div className="space-y-3" aria-label="Loading itineraries">
              {[1, 2].map((idx) => (
                <div key={idx} className="cw-card p-4 space-y-2.5 animate-pulse">
                  <div className="flex justify-between">
                    <div className="h-5 w-32 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                    <div className="h-5 w-16 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                  </div>
                  <div className="h-4 w-48 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                </div>
              ))}
            </div>
          ) : !journeyPlan ? (
            <div className="cw-card p-4 text-sm" style={{ color: 'var(--muted)' }}>
              {t.planner.emptyState}
            </div>
          ) : journeyPlan.options.length === 0 ? (
            <div className="cw-card p-4 space-y-2.5">
              <StatusBadge status={journeyPlan.status} source={journeyPlan.source} />
              <p style={{ color: 'var(--ink)' }} className="text-sm">
                {journeyPlan.message || t.planner.noOptions}
              </p>
            </div>
          ) : (
            <section className="space-y-3" aria-label="Journey itineraries">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                <span style={{ color: 'var(--muted)' }} className="text-sm font-medium tabular-nums">
                  {journeyPlan.options.length} itineraries · {journeyPlan.timezone}
                </span>
                <StatusBadge status={journeyPlan.status} />
              </div>

              {journeyPlan.options.map((opt) => {
                const isSelected = selectedJourney?.journeyId === opt.journeyId;

                return (
                  <motion.div
                    key={opt.journeyId}
                    layout={!reduceMotion}
                    transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                    style={{
                      backgroundColor: 'var(--surface)',
                      borderColor: isSelected ? 'var(--blue)' : 'var(--divider)',
                      boxShadow: isSelected ? '0 0 0 1px var(--blue)' : 'var(--card-shadow)',
                    }}
                    className="border rounded-[10px] overflow-hidden"
                  >
                    <button
                      type="button"
                      aria-expanded={isSelected}
                      onClick={() => setSelectedJourney(opt)}
                      className="w-full text-left p-4 transition-colors focus-visible:outline-offset-[-2px]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div style={{ color: 'var(--ink)' }} className="font-mono text-lg font-semibold tabular-nums">
                          {opt.leaveTime} → {opt.arriveTime}
                        </div>
                        <div style={{ color: 'var(--blue)' }} className="font-mono text-lg font-semibold tabular-nums">
                          {opt.totalMin} min
                        </div>
                      </div>

                      {/* Distinct leg line-styles visualization */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {opt.legs.map((leg, idx) => (
                          <div key={leg.legId} className="inline-flex items-center gap-1.5">
                            {leg.mode === 'WALK' ? (
                              <span
                                style={{
                                  borderColor: 'var(--control-border)',
                                  color: 'var(--muted)',
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[13px] font-mono border border-dashed rounded-md tabular-nums"
                              >
                                <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                                {leg.walkMin ?? 0}m
                              </span>
                            ) : leg.mode === 'METRO' ? (
                              <span
                                style={{
                                  backgroundColor: 'var(--teal)',
                                  color: '#FFFFFF',
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[13px] font-mono font-semibold rounded-md tabular-nums"
                              >
                                <TrainFront className="w-3.5 h-3.5" aria-hidden="true" />
                                {leg.routeShortName || 'Metro'}
                              </span>
                            ) : (
                              <span
                                style={{
                                  backgroundColor: 'var(--blue)',
                                  color: 'var(--on-blue)',
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[13px] font-mono font-semibold rounded-md tabular-nums"
                              >
                                <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                                {leg.routeShortName}
                              </span>
                            )}
                            {idx < opt.legs.length - 1 ? (
                              <span
                                aria-hidden="true"
                                style={{ color: 'var(--muted)' }}
                                className="text-[13px] font-mono"
                              >
                                →
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>

                      <div
                        style={{ color: 'var(--muted)' }}
                        className="mt-2.5 text-[13px] flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums"
                      >
                        <span>{opt.changes} transfer(s)</span>
                        <span>·</span>
                        <span>Walk {opt.walkMin} min</span>
                        {opt.label ? (
                          <>
                            <span>·</span>
                            <span style={{ color: 'var(--live)' }} className="font-semibold">
                              {opt.label}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </button>

                    {/* Journey Card Transformation: detailed itinerary expansion */}
                    <AnimatePresence initial={false}>
                      {isSelected && (
                        <motion.div
                          key="selected-itinerary-panel"
                          initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                          style={{ borderColor: 'var(--divider)' }}
                          className="border-t px-4 pb-4 pt-3 space-y-3.5 overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <StatusBadge status={opt.status} source={journeyPlan.source} />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setFollowOpen((p) => !p)}
                                className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
                              >
                                <RouteIcon className="w-4 h-4" aria-hidden="true" />
                                <span>
                                  {followOpen ? t.planner.hideFollowJourney : t.planner.followJourney}
                                </span>
                                {followOpen ? (
                                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedJourney(null)}
                                className="cw-btn-secondary min-h-[40px] px-3 text-[13px]"
                              >
                                {t.planner.backToList}
                              </button>
                            </div>
                          </div>

                          {/* Itinerary legs */}
                          <div className="space-y-2.5">
                            {opt.legs.map((leg) => (
                              <LegDetailRow
                                key={leg.legId}
                                leg={leg}
                                lang={lang}
                                onOpenRoute={(routeId) => {
                                  setSelectedRouteId(routeId);
                                  navigate('/routes');
                                }}
                                onOpenStop={(stopId) => {
                                  setSelectedStopId(stopId);
                                  navigate('/stops');
                                }}
                              />
                            ))}
                          </div>

                          {/* Follow My Journey: Honest Stop Timeline */}
                          {followOpen && (
                            <div
                              style={{
                                backgroundColor: 'var(--surface-subtle)',
                                borderColor: 'var(--divider)',
                              }}
                              className="border rounded-lg p-3.5 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                                  Journey Stop Timeline
                                </span>
                                <StatusBadge
                                  status={liveVehicleCount > 0 ? 'LIVE' : 'SCHEDULED'}
                                  detail={
                                    liveVehicleCount > 0
                                      ? `${liveVehicleCount} matched bus live on route`
                                      : 'Scheduled guidance only'
                                  }
                                />
                              </div>

                              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                                {liveVehicleCount > 0
                                  ? 'Matched GPS vehicles are plotted on the map. Individual stop completion is not extrapolated without trip-progress telemetry.'
                                  : 'Only scheduled GTFS stop sequence is available for this trip; live stop-by-stop progress is not claimed.'}
                              </p>

                              <ol className="space-y-2">
                                {opt.legs
                                  .filter((l) => l.mode !== 'WALK')
                                  .map((leg) => (
                                    <li
                                      key={`tl-${leg.legId}`}
                                      style={{
                                        backgroundColor: 'var(--surface)',
                                        borderColor: 'var(--divider)',
                                      }}
                                      className="border rounded-lg p-3 space-y-2 text-[13px]"
                                    >
                                      <div className="flex items-center justify-between font-semibold">
                                        <span style={{ color: 'var(--blue)' }} className="font-mono">
                                          {leg.mode} {leg.routeShortName}
                                        </span>
                                        <span style={{ color: 'var(--muted)' }} className="font-mono tabular-nums">
                                          {leg.boardAt} → {leg.arriveAt}
                                        </span>
                                      </div>

                                      <div className="space-y-1 pl-2 border-l-2" style={{ borderColor: 'var(--blue)' }}>
                                        <div className="flex justify-between gap-2">
                                          <strong style={{ color: 'var(--ink)' }}>{leg.boardStopName}</strong>
                                          <span className="font-mono tabular-nums" style={{ color: 'var(--muted)' }}>
                                            Board {leg.boardAt}
                                          </span>
                                        </div>

                                        {leg.intermediateStops && leg.intermediateStops.length > 0 ? (
                                          <div style={{ color: 'var(--muted)' }} className="text-[13px] py-0.5">
                                            {leg.intermediateStops.map((s) => s.stopName).join(' → ')}
                                          </div>
                                        ) : null}

                                        <div className="flex justify-between gap-2">
                                          <strong style={{ color: 'var(--ink)' }}>{leg.alightStopName}</strong>
                                          <span className="font-mono tabular-nums" style={{ color: 'var(--muted)' }}>
                                            Alight {leg.arriveAt}
                                          </span>
                                        </div>
                                      </div>
                                    </li>
                                  ))}
                              </ol>
                            </div>
                          )}

                          {/* Journey-Matched Live Vehicles */}
                          <div
                            style={{ borderColor: 'var(--divider)' }}
                            className="pt-3 border-t space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                                {t.planner.matchedBuses}
                              </span>
                              <span
                                style={{ color: 'var(--muted)' }}
                                className="font-mono text-sm font-semibold tabular-nums"
                              >
                                {visibleVehicles.length}
                              </span>
                            </div>

                            {rtStatusMessage ? (
                              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                                {rtStatusMessage}
                              </p>
                            ) : null}

                            {visibleVehicles.slice(0, 5).map((v) => (
                              <div
                                key={v.vehicleId}
                                style={{ borderColor: 'var(--divider)' }}
                                className="py-2 border-b last:border-0 flex flex-wrap items-center justify-between gap-2 text-[13px]"
                              >
                                <span style={{ color: 'var(--ink)' }} className="font-mono font-medium">
                                  {v.sourceRouteId} ({v.vehicleId})
                                  {v.capabilities.ac ? ' · AC' : ''}
                                  {v.capabilities.electric ? ' · EV' : ''}
                                  {v.capabilities.lowFloor ? ' · Low-Floor' : ''}
                                </span>
                                <StatusBadge status={v.status} ageSec={v.fixAgeSec} />
                              </div>
                            ))}
                          </div>

                          {/* Journey-Relevant Alerts */}
                          {journeyAlerts.length > 0 && (
                            <div
                              style={{ borderColor: 'var(--divider)' }}
                              className="pt-3 border-t space-y-2"
                            >
                              <div
                                style={{ color: 'var(--error)' }}
                                className="flex items-center gap-2 text-sm font-semibold"
                              >
                                <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                                <span>
                                  {t.planner.journeyAlerts} ({journeyAlerts.length})
                                </span>
                              </div>
                              {journeyAlerts.map((a) => (
                                <div
                                  key={a.id}
                                  style={{
                                    backgroundColor: 'var(--error-bg)',
                                    borderColor: 'var(--error-border)',
                                    color: 'var(--ink)',
                                  }}
                                  className="text-[13px] border rounded-lg p-3"
                                >
                                  <div style={{ color: 'var(--error)' }} className="font-semibold">
                                    {a.place}
                                  </div>
                                  <p className="mt-1 whitespace-pre-line">{a.text}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </section>
          )}
        </div>

        {/* Right Persistent Map Column */}
        <div
          className={`lg:col-span-7 lg:sticky lg:top-20 space-y-3 ${
            mobilePane === 'planner' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="cw-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label
                style={{ color: 'var(--ink)' }}
                className="min-h-[44px] inline-flex items-center gap-2 cursor-pointer text-sm font-medium"
              >
                <input
                  type="checkbox"
                  checked={showRealtimeOverlay}
                  onChange={(e) => setShowRealtimeOverlay(e.target.checked)}
                  className="w-4 h-4 rounded"
                />
                <span>{t.common.showRealtime}</span>
              </label>

              {selectedJourney && (
                <StatusBadge
                  status={
                    !showRealtimeOverlay
                      ? 'UNAVAILABLE'
                      : liveVehicleCount > 0
                        ? 'LIVE'
                        : staleVehicleCount > 0
                          ? 'STALE'
                          : 'SCHEDULED'
                  }
                  detail={
                    !showRealtimeOverlay
                      ? 'Overlay hidden'
                      : liveVehicleCount > 0
                        ? `${liveVehicleCount} live matched`
                        : staleVehicleCount > 0
                          ? `${staleVehicleCount} stale`
                          : 'No live vehicles matched'
                  }
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={vehicleFilters.ac}
                onClick={() => setVehicleFilters((p) => ({ ...p, ac: !p.ac }))}
                style={
                  vehicleFilters.ac
                    ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)', borderColor: 'var(--blue)' }
                    : { backgroundColor: 'var(--surface-subtle)', color: 'var(--ink)', borderColor: 'var(--control-border)' }
                }
                className="min-h-[44px] px-3 rounded-lg border text-[13px] font-medium transition-colors"
              >
                {t.common.acOnly}
              </button>
              <button
                type="button"
                aria-pressed={vehicleFilters.electric}
                onClick={() => setVehicleFilters((p) => ({ ...p, electric: !p.electric }))}
                style={
                  vehicleFilters.electric
                    ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)', borderColor: 'var(--blue)' }
                    : { backgroundColor: 'var(--surface-subtle)', color: 'var(--ink)', borderColor: 'var(--control-border)' }
                }
                className="min-h-[44px] px-3 rounded-lg border text-[13px] font-medium transition-colors"
              >
                {t.common.electricOnly}
              </button>
              <button
                type="button"
                aria-pressed={vehicleFilters.lowFloor}
                onClick={() => setVehicleFilters((p) => ({ ...p, lowFloor: !p.lowFloor }))}
                style={
                  vehicleFilters.lowFloor
                    ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)', borderColor: 'var(--blue)' }
                    : { backgroundColor: 'var(--surface-subtle)', color: 'var(--ink)', borderColor: 'var(--control-border)' }
                }
                className="min-h-[44px] px-3 rounded-lg border text-[13px] font-medium transition-colors"
              >
                {t.common.lowFloorOnly}
              </button>

              {selectedJourney ? (
                <button
                  type="button"
                  aria-pressed={showAllMapAlerts}
                  onClick={() => setShowAllMapAlerts((p) => !p)}
                  style={
                    showAllMapAlerts
                      ? { backgroundColor: 'var(--error-bg)', color: 'var(--error)', borderColor: 'var(--error-border)' }
                      : { backgroundColor: 'var(--surface-subtle)', color: 'var(--ink)', borderColor: 'var(--control-border)' }
                  }
                  className="min-h-[44px] px-3 rounded-lg border text-[13px] font-medium transition-colors"
                >
                  {showAllMapAlerts ? t.monitor.mapAllAlerts : t.monitor.mapRelevantOnly}
                </button>
              ) : null}
            </div>
          </div>

          <TransitMap
            origin={origin}
            destination={destination}
            journey={selectedJourney}
            vehicles={visibleVehicles}
            alerts={mapAlerts}
            incidentGeometries={mapIncidentGeometries}
            showRealtime={showRealtimeOverlay}
            showAlerts={true}
            onSelectStopId={(stopId) => {
              setSelectedStopId(stopId);
              navigate('/stops');
            }}
            onSelectVehicle={(v) => setSelectedMapVehicle(v)}
          />

          {selectedMapVehicle && (
            <div className="cw-card p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <strong style={{ color: 'var(--ink)' }} className="font-mono">
                    Bus {selectedMapVehicle.vehicleId} · Route {selectedMapVehicle.sourceRouteId || 'Unknown'}
                  </strong>
                  <StatusBadge status={selectedMapVehicle.status} ageSec={selectedMapVehicle.fixAgeSec} />
                </div>
                <p style={{ color: 'var(--muted)' }} className="text-[13px] font-mono tabular-nums">
                  {selectedMapVehicle.currentStatus} · Observed {selectedMapVehicle.observedAtIso} · {selectedMapVehicle.matchEvidence}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMapVehicle(null)}
                className="cw-btn-secondary min-h-[40px] px-3 text-[13px]"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function LegDetailRow({
  leg,
  lang,
  onOpenRoute,
  onOpenStop,
}: {
  leg: JourneyLeg;
  lang: 'en' | 'ta';
  onOpenRoute: (routeId: string) => void;
  onOpenStop: (stopId: string) => void;
}) {
  const t = COPY[lang];

  if (leg.mode === 'WALK') {
    return (
      <div
        style={{
          borderColor: 'var(--control-border)',
          color: 'var(--muted)',
          backgroundColor: 'var(--surface)',
        }}
        className="border border-dashed rounded-lg px-3 py-2.5 text-[13px] font-mono tabular-nums flex items-center gap-2"
      >
        <Footprints className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>
          {t.planner.walk} {leg.walkMin} min ({leg.walkMeters ?? '?'} m) · {leg.role}
        </span>
      </div>
    );
  }

  const isMetro = leg.mode === 'METRO';

  return (
    <div className="cw-surface-subtle p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (leg.canonicalRouteId) onOpenRoute(leg.canonicalRouteId);
          }}
          style={{
            color: isMetro ? 'var(--teal-text)' : 'var(--blue)',
          }}
          className="min-h-[36px] font-mono font-bold hover:underline inline-flex items-center gap-1.5"
        >
          {isMetro ? (
            <TrainFront className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <Bus className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {isMetro ? 'Metro' : 'Bus'} {leg.routeShortName}
          </span>
        </button>
        <span style={{ color: 'var(--muted)' }} className="text-[13px] truncate">
          {leg.headsign}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (leg.boardCanonicalStopId) onOpenStop(leg.boardCanonicalStopId);
            }}
            style={{ color: 'var(--ink)' }}
            className="min-h-[36px] hover:underline text-left text-sm"
          >
            {t.planner.board}: <strong>{leg.boardStopName}</strong>
          </button>
          <span
            style={{ color: 'var(--ink)' }}
            className="font-mono text-sm font-semibold tabular-nums shrink-0"
          >
            {leg.boardAt}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (leg.alightCanonicalStopId) onOpenStop(leg.alightCanonicalStopId);
            }}
            style={{ color: 'var(--ink)' }}
            className="min-h-[36px] hover:underline text-left text-sm"
          >
            {t.planner.alight}: <strong>{leg.alightStopName}</strong>
          </button>
          <span
            style={{ color: 'var(--ink)' }}
            className="font-mono text-sm font-semibold tabular-nums shrink-0"
          >
            {leg.arriveAt}
          </span>
        </div>
      </div>

      <div style={{ color: 'var(--muted)' }} className="text-[13px] tabular-nums">
        {leg.stopsCount} {t.planner.stops}
        {leg.everyMin ? ` · ${t.planner.every} ~${leg.everyMin} min` : ''}
        {leg.otherRoutesSameStretch?.length
          ? ` · ${t.planner.alsoRuns}: ${leg.otherRoutesSameStretch.join(', ')}`
          : ''}
      </div>
    </div>
  );
}
