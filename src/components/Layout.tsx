import { Moon, PauseCircle, Sparkles, Sun, WifiOff } from 'lucide-react';
import React from 'react';
import { NavLink } from 'react-router-dom';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';
import { IntroJourneyOverlay } from './IntroJourneyOverlay.tsx';

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    lang,
    setLang,
    theme,
    toggleTheme,
    reduceMotion,
    toggleReduceMotion,
    isOffline,
  } = useTransit();
  const t = COPY[lang];

  const navItems = [
    { to: '/', label: t.nav.planner },
    { to: '/routes', label: t.nav.routes },
    { to: '/stops', label: t.nav.stops },
    { to: '/live', label: t.nav.live },
    { to: '/alerts', label: t.nav.alerts },
    { to: '/inspector', label: t.nav.inspector },
    { to: '/sources', label: t.nav.sources },
  ];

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
        {t.common.skipToContent}
      </a>

      <IntroJourneyOverlay />

      <header
        style={{
          backgroundColor: 'var(--navy)',
          color: 'var(--on-navy)',
          borderColor: 'var(--divider)',
        }}
        className="sticky top-0 z-30 border-b"
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-4 lg:px-6 min-h-[58px] flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-4 py-1.5 lg:py-0">
          <div className="flex items-center gap-3 shrink-0">
            <NavLink
              to="/"
              className="min-h-[44px] inline-flex items-center gap-2.5 rounded-lg px-1.5 focus-visible:outline-white"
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
          </div>

          <nav
            aria-label="Primary navigation"
            className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-1 sm:gap-2 overflow-x-auto pb-0.5 lg:pb-0"
          >
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `relative min-h-[44px] px-2.5 sm:px-3 inline-flex items-center text-sm whitespace-nowrap shrink-0 rounded-t-md transition-colors ${
                    isActive
                      ? 'font-semibold text-white'
                      : 'font-medium text-[#CBD5E1] hover:text-white hover:bg-white/10'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span>{item.label}</span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: '#56CBD7' }}
                        className="absolute left-1.5 right-1.5 bottom-0 h-[3px] rounded-t-sm"
                      />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="order-2 lg:order-3 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleReduceMotion}
              aria-pressed={reduceMotion}
              aria-label={reduceMotion ? t.common.motionReduced : t.common.motionEnabled}
              title={reduceMotion ? t.common.motionReduced : t.common.motionEnabled}
              className="min-h-[44px] min-w-[44px] px-2.5 text-[13px] font-medium text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {reduceMotion ? (
                <PauseCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden xl:inline">
                {reduceMotion ? t.common.motionReduced : t.common.motionEnabled}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'dark'}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-h-[44px] min-w-[44px] px-2.5 text-[13px] font-medium text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {theme === 'dark' ? t.common.lightTheme : t.common.darkTheme}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'ta' : 'en')}
              aria-label={lang === 'en' ? 'Switch language to Tamil' : 'Switch language to English'}
              className="min-h-[44px] min-w-[44px] px-3 text-[13px] font-medium text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-lg inline-flex items-center justify-center whitespace-nowrap transition-colors"
            >
              {lang === 'en' ? 'தமிழ்' : 'English'}
            </button>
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
            <span>{t.common.offlineBanner}</span>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-4 lg:px-6 py-5 focus:outline-none"
      >
        {children}
      </main>

      <footer
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--divider)',
          color: 'var(--muted)',
        }}
        className="border-t py-3 px-4 lg:px-6 text-[13px]"
      >
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>ZTransit Chennai · Verified MTC & CMRL GTFS schedules · Asia/Kolkata (IST)</span>
          <span>Live data: Reclaim Transit API · Weather: Open-Meteo · Map: OSM / CARTO</span>
        </div>
      </footer>
    </div>
  );
}
