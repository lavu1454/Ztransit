import {
  AlertTriangle,
  Bell,
  Bus,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Code2,
  Compass,
  Info,
  Languages,
  MapPin,
  Moon,
  MoreVertical,
  PauseCircle,
  Route as RouteIcon,
  Sparkles,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  SIMPLE_COPY,
  formatAccidentNear,
  formatDetourNear,
  formatRoadWorkNear,
  formatSlowerBusesNear,
} from '../../shared/simpleCopy.ts';
import { useTransit } from '../context/TransitContext.tsx';

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    lang,
    setLang,
    theme,
    toggleTheme,
    reduceMotion,
    toggleReduceMotion,
    isOffline,
    activeCompanion,
    journeyStatus,
    selectedJourney,
    sharedJourney,
  } = useTransit();
  const location = useLocation();
  const navigate = useNavigate();

  const copy = SIMPLE_COPY[lang];
  const [openDrawer, setOpenDrawer] = useState<'bell' | 'more' | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [cityAlertCount, setCityAlertCount] = useState<number | null>(null);

  const headerControlsRef = useRef<HTMLDivElement | null>(null);

  // Close drawers on route navigation
  useEffect(() => {
    setOpenDrawer(null);
  }, [location.pathname]);

  // Close drawers on Escape key or outside click
  useEffect(() => {
    if (!openDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDrawer(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (headerControlsRef.current && !headerControlsRef.current.contains(e.target as Node)) {
        setOpenDrawer(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [openDrawer]);

  const liveSnapshot = journeyStatus?.snapshot || activeCompanion?.snapshot || null;

  const hasLiveTrip = Boolean(
    sharedJourney?.status === 'ACTIVE' ||
      (liveSnapshot &&
        liveSnapshot.journey.state !== 'COMPLETED' &&
        liveSnapshot.journey.state !== 'CANCELLED' &&
        liveSnapshot.journey.state !== 'EXPIRED')
  );

  // Fetch live city-wide disruption count when Bell drawer opens
  useEffect(() => {
    if (openDrawer !== 'bell') return;
    let cancelled = false;
    fetch('/api/disruptions')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const count =
          typeof data.count === 'number'
            ? data.count
            : Array.isArray(data.signals)
              ? data.signals.length
              : null;
        if (count !== null) {
          setCityAlertCount(count);
        }
      })
      .catch(() => {
        // Ignore transient fetch errors
      });
    return () => {
      cancelled = true;
    };
  }, [openDrawer]);

  // Journey-relevant alerts ONLY for the Bell dot/count (never city-wide noise)
  const journeyBellAlerts = useMemo(() => {
    const items: Array<{ id: string; headline: string; detail?: string }> = [];
    const seen = new Set<string>();
    const pushItem = (item: { id: string; headline: string; detail?: string }) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      items.push(item);
    };

    const activeImpacts =
      liveSnapshot?.impacts?.filter(
        (im) =>
          im.confidence !== 'LOW' &&
          !im.dismissedAt &&
          im.incidentLifecycleState !== 'CLEARED_INFERRED' &&
          im.incidentLifecycleState !== 'EXPIRED'
      ) || [];
    for (const im of activeImpacts) {
      const text = `${im.incidentType} ${im.incidentText}`;
      const headline = /accident|crash|collision|breakdown|pileup/i.test(text)
        ? formatAccidentNear(im.incidentPlace, lang)
        : /construction|road\s*work|repair|digging|excavation|pothole/i.test(text)
          ? formatRoadWorkNear(im.incidentPlace, lang)
          : formatDetourNear(
              im.incidentPlace,
              im.confidence === 'HIGH' ? 'HIGH' : 'MEDIUM',
              lang
            );
      pushItem({
        id: im.id,
        headline,
        detail: im.affectedRouteShortName
          ? `${copy.alerts.busesPrefix}: ${im.affectedRouteShortName}`
          : undefined,
      });
    }

    const matchedSignals =
      liveSnapshot?.multiSourceVerification?.matchedSignals ??
      selectedJourney?.routeVerification?.matchedSignals ??
      [];

    if (journeyStatus?.deviationHint) {
      pushItem({
        id: `dev:${journeyStatus.deviationHint.routeShortName}`,
        headline: copy.disruption.possibleRouteDeviation,
        detail: `${copy.alerts.busesPrefix}: ${journeyStatus.deviationHint.routeShortName}`,
      });
    } else {
      const devSig = matchedSignals.find((s) => s.kind === 'bus_gps_deviation');
      if (devSig) {
        pushItem({
          id: devSig.id,
          headline: copy.disruption.possibleRouteDeviation,
          detail: devSig.place || devSig.title,
        });
      }
    }

    if (journeyStatus?.speedHint) {
      pushItem({
        id: `spd:${journeyStatus.speedHint.place}`,
        headline: formatSlowerBusesNear(journeyStatus.speedHint.place, lang),
      });
    } else {
      const slowSig = matchedSignals.find(
        (s) => s.kind === 'road_speed_anomaly' && s.severity === 'HIGH'
      );
      if (slowSig) {
        pushItem({
          id: slowSig.id,
          headline: formatSlowerBusesNear(slowSig.place, lang),
        });
      }
    }

    const roadWorkSig = matchedSignals.find((s) => s.kind === 'osm_construction');
    if (roadWorkSig) {
      pushItem({
        id: roadWorkSig.id,
        headline: formatRoadWorkNear(roadWorkSig.place || roadWorkSig.title, lang),
      });
    }

    if (items.length === 0 && selectedJourney?.routeVerification) {
      const rv = selectedJourney.routeVerification;
      const officialOrHigh = rv.matchedSignals.filter(
        (s) =>
          s.kind === 'official_incident' ||
          s.kind === 'metro_alert' ||
          s.confidenceTier === 'CONFIRMED' ||
          s.confidenceTier === 'REPORTED'
      );
      for (const sig of officialOrHigh.slice(0, 3)) {
        const text = `${sig.title} ${sig.description}`;
        const headline = /accident|crash|collision|breakdown|pileup/i.test(text)
          ? formatAccidentNear(sig.place || sig.title, lang)
          : /construction|road\s*work|repair|digging|excavation|pothole/i.test(text)
            ? formatRoadWorkNear(sig.place || sig.title, lang)
            : formatDetourNear(
                sig.place || sig.title,
                sig.severity === 'HIGH' ? 'HIGH' : 'MEDIUM',
                lang
              );
        pushItem({
          id: sig.id,
          headline,
          detail: sig.title && sig.title !== sig.place ? sig.title : undefined,
        });
      }
    }

    return items;
  }, [liveSnapshot, journeyStatus, selectedJourney, lang, copy.alerts.busesPrefix, copy.disruption.possibleRouteDeviation]);

  const isPlanActive = location.pathname === '/';
  const isBusesActive =
    location.pathname.startsWith('/buses') ||
    location.pathname.startsWith('/track') ||
    location.pathname.startsWith('/companion');

  return (
    <div
      style={{ backgroundColor: 'var(--bg)', color: 'var(--ink)' }}
      className="min-h-screen flex flex-col"
    >
      <a
        href="#main-content"
        style={{
          backgroundColor: 'var(--blue)',
          color: 'var(--on-blue)',
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-lg focus:font-medium focus:text-sm focus:shadow-md"
      >
        {copy.nav.skipToContent}
      </a>

      {/* Compact Top Header (2 main tabs on desktop + Bell & More on all viewports) */}
      <header
        style={{
          backgroundColor: 'var(--navy)',
          color: 'var(--on-navy)',
          borderColor: 'var(--divider)',
        }}
        className="sticky top-0 z-30 border-b"
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-4 lg:px-6 h-[54px] flex items-center justify-between gap-3">
          {/* Left: Brand + Desktop 2-Tab Navigation */}
          <div className="flex items-center gap-6 min-w-0">
            <NavLink
              to="/"
              className="min-h-[44px] inline-flex items-center gap-2.5 rounded-lg px-1 focus-visible:outline-white shrink-0"
            >
              <span
                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.12)' }}
                aria-hidden="true"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                  <path
                    d="M4 17C8 17 10 8 15 8C17.5 8 19 10 20 10"
                    stroke="#56CBD7"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                  />
                  <circle cx="4.5" cy="17" r="2" fill="#FFFFFF" />
                  <circle cx="19.5" cy="10" r="2.2" fill="#93C5FD" />
                </svg>
              </span>
              <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap">
                ZTransit
              </span>
            </NavLink>

            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex items-center gap-1"
            >
              <NavLink
                to="/"
                end
                className={`relative min-h-[44px] px-3.5 inline-flex items-center gap-2 text-sm whitespace-nowrap rounded-md transition-colors ${
                  isPlanActive
                    ? 'font-semibold text-white'
                    : 'font-medium text-[#CBD5E1] hover:text-white hover:bg-white/10'
                }`}
              >
                <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{copy.nav.plan}</span>
                {isPlanActive && (
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: '#56CBD7' }}
                    className="absolute left-2 right-2 bottom-0 h-[3px] rounded-t-sm"
                  />
                )}
              </NavLink>

              <NavLink
                to="/buses"
                className={`relative min-h-[44px] px-3.5 inline-flex items-center gap-2 text-sm whitespace-nowrap rounded-md transition-colors ${
                  isBusesActive
                    ? 'font-semibold text-white'
                    : 'font-medium text-[#CBD5E1] hover:text-white hover:bg-white/10'
                }`}
              >
                <Bus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{copy.nav.buses}</span>
                {hasLiveTrip && (
                  <span
                    aria-label={copy.nav.activeTripDot}
                    style={{ backgroundColor: '#56CBD7' }}
                    className="w-2 h-2 rounded-full inline-block"
                  />
                )}
                {isBusesActive && (
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: '#56CBD7' }}
                    className="absolute left-2 right-2 bottom-0 h-[3px] rounded-t-sm"
                  />
                )}
              </NavLink>
            </nav>
          </div>

          {/* Right: Bell (journey-relevant alerts) + Header More icon */}
          <div ref={headerControlsRef} className="relative flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setOpenDrawer((prev) => (prev === 'bell' ? null : 'bell'))}
              aria-expanded={openDrawer === 'bell'}
              aria-haspopup="dialog"
              aria-label={
                journeyBellAlerts.length > 0
                  ? `${copy.nav.alertsBell} (${journeyBellAlerts.length})`
                  : copy.nav.alertsBell
              }
              className="relative min-h-[44px] min-w-[44px] px-2.5 text-sm font-medium text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              {journeyBellAlerts.length > 0 && (
                <span
                  style={{ backgroundColor: '#F7C266', color: '#0B1420' }}
                  className="text-[11px] font-bold tabular-nums min-w-[18px] h-[18px] px-1 rounded-full inline-flex items-center justify-center"
                >
                  {journeyBellAlerts.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setOpenDrawer((prev) => (prev === 'more' ? null : 'more'))}
              aria-expanded={openDrawer === 'more'}
              aria-haspopup="dialog"
              aria-label={copy.nav.more}
              className="min-h-[44px] min-w-[44px] px-2.5 text-sm font-medium text-white bg-white/10 hover:bg-white/20 border border-white/20 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <MoreVertical className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline text-[13px]">{copy.nav.more}</span>
            </button>

            {/* Bell Popover: Active Journey Alert first, then City Road Updates */}
            {openDrawer === 'bell' && (
              <div
                role="dialog"
                aria-label={copy.bell.title}
                style={{
                  backgroundColor: 'var(--surface)',
                  color: 'var(--ink)',
                  borderColor: 'var(--divider)',
                }}
                className="fixed sm:absolute right-3 sm:right-0 top-[60px] sm:top-[calc(100%+8px)] left-3 sm:left-auto sm:w-[360px] z-50 rounded-xl border shadow-xl overflow-hidden"
              >
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="px-4 py-3 border-b flex items-center justify-between gap-2"
                >
                  <h2 style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                    {copy.bell.title}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setOpenDrawer(null)}
                    aria-label={copy.bell.close}
                    style={{ color: 'var(--muted)' }}
                    className="min-h-[44px] min-w-[44px] -mr-2 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="p-4 space-y-3">
                  <div className="space-y-2">
                    <p
                      style={{ color: 'var(--muted)' }}
                      className="text-xs font-semibold uppercase tracking-wide"
                    >
                      {copy.bell.activeTripHeading}
                    </p>

                    {journeyBellAlerts.length > 0 ? (
                      <div className="space-y-2">
                        {journeyBellAlerts.map((item) => (
                          <div
                            key={item.id}
                            style={{
                              backgroundColor: 'var(--warn-bg)',
                              borderColor: 'var(--warn-border)',
                              color: 'var(--warn)',
                            }}
                            className="p-3 rounded-lg border text-sm flex items-start gap-2.5"
                          >
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-medium leading-snug">{item.headline}</p>
                              {item.detail && (
                                <p className="text-xs opacity-90 leading-snug">{item.detail}</p>
                              )}
                            </div>
                          </div>
                        ))}
                        {hasLiveTrip && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenDrawer(null);
                              navigate('/track');
                            }}
                            className="cw-btn-primary w-full min-h-[44px] text-sm"
                          >
                            {copy.bell.viewTrip}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p style={{ color: 'var(--muted)' }} className="text-sm leading-relaxed">
                        {hasLiveTrip || selectedJourney
                          ? copy.bell.noTripAlert
                          : copy.bell.noActiveTrip}
                      </p>
                    )}
                  </div>

                  <div
                    style={{ borderColor: 'var(--divider)' }}
                    className="pt-3 border-t"
                  >
                    <NavLink
                      to="/alerts"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--blue)' }}
                      className="min-h-[44px] px-2 -mx-2 rounded-lg text-sm font-semibold flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <span>{copy.bell.cityRoadUpdatesLink}</span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {cityAlertCount !== null && cityAlertCount > 0 && (
                          <span
                            style={{ color: 'var(--muted)' }}
                            className="text-xs font-semibold tabular-nums"
                          >
                            {cityAlertCount}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                      </span>
                    </NavLink>
                  </div>
                </div>
              </div>
            )}

            {/* Header More Drawer: Settings, Directory, About our data, For developers */}
            {openDrawer === 'more' && (
              <div
                role="dialog"
                aria-label={copy.more.title}
                style={{
                  backgroundColor: 'var(--surface)',
                  color: 'var(--ink)',
                  borderColor: 'var(--divider)',
                }}
                className="fixed sm:absolute right-3 sm:right-0 top-[60px] sm:top-[calc(100%+8px)] left-3 sm:left-auto sm:w-[370px] max-h-[calc(100vh-80px)] overflow-y-auto z-50 rounded-xl border shadow-xl"
              >
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="px-4 py-3 border-b flex items-center justify-between gap-2 sticky top-0 z-10"
                >
                  <h2 style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                    {copy.more.title}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setOpenDrawer(null)}
                    aria-label={copy.more.close}
                    style={{ color: 'var(--muted)' }}
                    className="min-h-[44px] min-w-[44px] -mr-2 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="p-4 space-y-4">
                  {/* 1. Settings */}
                  <section className="space-y-2">
                    <p
                      style={{ color: 'var(--muted)' }}
                      className="text-xs font-semibold uppercase tracking-wide"
                    >
                      {copy.more.settingsHeading}
                    </p>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setLang(lang === 'en' ? 'ta' : 'en')}
                        className="cw-btn-secondary w-full min-h-[44px] px-3 text-sm flex items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Languages className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                          <span>{copy.more.languageLabel}</span>
                        </span>
                        <span style={{ color: 'var(--blue)' }} className="font-semibold">
                          {copy.more.switchToOtherLang}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={toggleTheme}
                        aria-pressed={theme === 'dark'}
                        className="cw-btn-secondary w-full min-h-[44px] px-3 text-sm flex items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-2">
                          {theme === 'dark' ? (
                            <Sun className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                          ) : (
                            <Moon className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                          )}
                          <span>{copy.more.themeLabel}</span>
                        </span>
                        <span style={{ color: 'var(--muted)' }} className="font-medium">
                          {theme === 'dark' ? copy.more.darkTheme : copy.more.lightTheme}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={toggleReduceMotion}
                        aria-pressed={reduceMotion}
                        className="cw-btn-secondary w-full min-h-[44px] px-3 text-sm flex items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-2">
                          {reduceMotion ? (
                            <PauseCircle className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                          ) : (
                            <Sparkles className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                          )}
                          <span>{copy.more.motionLabel}</span>
                        </span>
                        <span style={{ color: 'var(--muted)' }} className="font-medium">
                          {reduceMotion ? copy.more.motionReduced : copy.more.motionOn}
                        </span>
                      </button>
                    </div>
                  </section>

                  {/* 2. Routes & Stops Directory */}
                  <section
                    style={{ borderColor: 'var(--divider)' }}
                    className="pt-3 border-t space-y-1"
                  >
                    <p
                      style={{ color: 'var(--muted)' }}
                      className="text-xs font-semibold uppercase tracking-wide mb-1.5"
                    >
                      {copy.more.directoryHeading}
                    </p>
                    <NavLink
                      to="/routes"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--ink)' }}
                      className="min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-medium flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <RouteIcon className="w-4 h-4" style={{ color: 'var(--teal-text)' }} aria-hidden="true" />
                        <span>{copy.more.routesDirectory}</span>
                      </span>
                      <ChevronRight className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                    </NavLink>
                    <NavLink
                      to="/stops"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--ink)' }}
                      className="min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-medium flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <MapPin className="w-4 h-4" style={{ color: 'var(--teal-text)' }} aria-hidden="true" />
                        <span>{copy.more.stopsDirectory}</span>
                      </span>
                      <ChevronRight className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                    </NavLink>
                  </section>

                  {/* 3. About our data (Truthful 24h privacy + honest limits) */}
                  <section
                    style={{ borderColor: 'var(--divider)' }}
                    className="pt-3 border-t space-y-2"
                  >
                    <button
                      type="button"
                      onClick={() => setAboutOpen((prev) => !prev)}
                      aria-expanded={aboutOpen}
                      style={{ color: 'var(--ink)' }}
                      className="w-full min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-semibold flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Info className="w-4 h-4" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                        <span>{copy.more.aboutDataTitle}</span>
                      </span>
                      {aboutOpen ? (
                        <ChevronUp className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                      )}
                    </button>

                    {aboutOpen && (
                      <div
                        style={{
                          backgroundColor: 'var(--surface-subtle)',
                          borderColor: 'var(--divider)',
                        }}
                        className="p-3 rounded-lg border space-y-2.5 text-xs leading-relaxed"
                      >
                        <div className="space-y-1">
                          <p style={{ color: 'var(--ink)' }} className="font-semibold">
                            {copy.more.privacyHeading}
                          </p>
                          <p style={{ color: 'var(--ink)' }}>{copy.more.privacyStatement}</p>
                        </div>

                        <div
                          style={{ borderColor: 'var(--divider)' }}
                          className="pt-2 border-t space-y-1"
                        >
                          <p style={{ color: 'var(--ink)' }} className="font-semibold">
                            {copy.more.limitsHeading}
                          </p>
                          <ul
                            style={{ color: 'var(--muted)' }}
                            className="list-disc pl-4 space-y-1"
                          >
                            {copy.more.honestLimits.map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        </div>

                        <NavLink
                          to="/sources"
                          onClick={() => setOpenDrawer(null)}
                          style={{ color: 'var(--blue)' }}
                          className="inline-flex items-center gap-1 font-semibold hover:underline pt-1"
                        >
                          <span>{copy.more.sourcesLink}</span>
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </NavLink>
                      </div>
                    )}
                  </section>

                  {/* 4. For developers */}
                  <section
                    style={{ borderColor: 'var(--divider)' }}
                    className="pt-3 border-t space-y-1"
                  >
                    <p
                      style={{ color: 'var(--muted)' }}
                      className="text-xs font-semibold uppercase tracking-wide mb-1.5"
                    >
                      {copy.more.developersHeading}
                    </p>
                    <NavLink
                      to="/inspector"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--ink)' }}
                      className="min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-medium flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Code2 className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                        <span>{copy.more.apiInspectorLink}</span>
                      </span>
                      <ChevronRight className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                    </NavLink>
                    <NavLink
                      to="/sources"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--ink)' }}
                      className="min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-medium flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Info className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                        <span>{copy.more.dataHealthLink}</span>
                      </span>
                      <ChevronRight className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                    </NavLink>
                    <NavLink
                      to="/live"
                      onClick={() => setOpenDrawer(null)}
                      style={{ color: 'var(--ink)' }}
                      className="min-h-[44px] px-2.5 -mx-2.5 rounded-lg text-sm font-medium flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Bus className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                        <span>{copy.more.fleetMapLink}</span>
                      </span>
                      <ChevronRight className="w-4 h-4" style={{ color: 'var(--muted)' }} aria-hidden="true" />
                    </NavLink>
                  </section>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          style={{
            backgroundColor: 'var(--warn-bg)',
            color: 'var(--warn)',
            borderColor: 'var(--warn-border)',
          }}
          className="border-b px-4 py-2.5 text-sm font-medium"
        >
          <div className="max-w-[1440px] mx-auto flex items-center gap-2.5">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{copy.offlineBanner}</span>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-5 focus:outline-none"
      >
        {children}
      </main>

      {/* Persistent Data-Credit Line on Every Screen */}
      <footer
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--divider)',
          color: 'var(--muted)',
        }}
        className="border-t pt-3 pb-[72px] lg:pb-3 px-4 lg:px-6 text-xs"
      >
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <p className="leading-relaxed">
            {copy.credit.prefix}{' '}
            <a
              href={copy.credit.reclaimUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--blue)' }}
              className="font-medium hover:underline"
            >
              {copy.credit.reclaimName}
            </a>{' '}
            {copy.credit.middle} {copy.credit.agencies} · {copy.credit.others}
          </p>
          <span className="tabular-nums">ZTransit · IST</span>
        </div>
      </footer>

      {/* Mobile Bottom 2-Tab Bar (< lg only, slim 56px height) */}
      <nav
        aria-label="Mobile navigation"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--divider)',
        }}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 border-t h-[56px] grid grid-cols-2"
      >
        <NavLink
          to="/"
          end
          style={{
            color: isPlanActive ? 'var(--blue)' : 'var(--muted)',
          }}
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-semibold relative"
        >
          {isPlanActive && (
            <span
              aria-hidden="true"
              style={{ backgroundColor: 'var(--blue)' }}
              className="absolute top-0 left-6 right-6 h-[2.5px] rounded-b-sm"
            />
          )}
          <Compass className="w-5 h-5" aria-hidden="true" />
          <span>{copy.nav.plan}</span>
        </NavLink>

        <NavLink
          to="/buses"
          style={{
            color: isBusesActive ? 'var(--blue)' : 'var(--muted)',
          }}
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-semibold relative"
        >
          {isBusesActive && (
            <span
              aria-hidden="true"
              style={{ backgroundColor: 'var(--blue)' }}
              className="absolute top-0 left-6 right-6 h-[2.5px] rounded-b-sm"
            />
          )}
          <span className="relative inline-flex items-center">
            <Bus className="w-5 h-5" aria-hidden="true" />
            {hasLiveTrip && (
              <span
                aria-label={copy.nav.activeTripDot}
                style={{ backgroundColor: 'var(--live)' }}
                className="w-2 h-2 rounded-full absolute -top-0.5 -right-2"
              />
            )}
          </span>
          <span>{copy.nav.buses}</span>
        </NavLink>
      </nav>
    </div>
  );
}
