import { RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  CanonicalRoute,
  LiveVehicle,
  RouteDetailResponse,
  RouteReliabilityStat,
} from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

export function RoutesPage() {
  const navigate = useNavigate();
  const routeSearchId = useId();
  const { lang, selectedRouteId, setSelectedRouteId, setSelectedStopId } = useTransit();
  const t = COPY[lang].routes;
  const c = COPY[lang].common;

  const [query, setQuery] = useState('');
  const [feedFilter, setFeedFilter] = useState<string>('');
  const [routes, setRoutes] = useState<CanonicalRoute[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<RouteDetailResponse | null>(null);
  const [dirIdx, setDirIdx] = useState(0);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [routeVehicles, setRouteVehicles] = useState<LiveVehicle[]>([]);
  const [reliability, setReliability] = useState<RouteReliabilityStat | null>(null);

  const selectedRouteIdRef = useRef(selectedRouteId);
  selectedRouteIdRef.current = selectedRouteId;

  const fetchRoutes = useCallback(
    (signal?: AbortSignal) => {
      setLoadingList(true);
      setListError(null);
      fetch(
        `/api/search/routes?q=${encodeURIComponent(query)}&feed=${encodeURIComponent(
          feedFilter
        )}&limit=30`,
        { signal }
      )
        .then(async (r) => {
          if (!r.ok) throw new Error('Could not load Chennai routes right now.');
          return r.json();
        })
        .then((data: { routes: CanonicalRoute[] }) => {
          setRoutes(data.routes || []);
          if (!selectedRouteIdRef.current && data.routes?.length) {
            setSelectedRouteId(data.routes[0].id);
          }
        })
        .catch(() => {
          if (!signal?.aborted) {
            setListError(
              lang === 'ta'
                ? 'வழித்தடப் பட்டியலை இப்போது ஏற்ற முடியவில்லை.'
                : 'Could not load Chennai routes right now. Please try again.'
            );
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoadingList(false);
        });
    },
    [query, feedFilter, setSelectedRouteId, lang]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchRoutes(controller.signal);
    return () => controller.abort();
  }, [fetchRoutes]);

  const fetchDetail = useCallback(() => {
    if (!selectedRouteId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    setLoadingDetail(true);
    setDetailError(null);
    setDirIdx(0);
    Promise.all([
      fetch(`/api/routes/${encodeURIComponent(selectedRouteId)}`).then((r) => {
        if (!r.ok) throw new Error('Route details unavailable');
        return r.json();
      }),
      fetch(`/api/routes/${encodeURIComponent(selectedRouteId)}/reliability`).then((r) =>
        r.ok ? r.json() : null
      ),
      fetch(`/api/realtime/vehicles?route_id=${encodeURIComponent(selectedRouteId)}`).then((r) =>
        r.ok ? r.json() : null
      ),
    ])
      .then(([d, rel, rt]) => {
        setDetail(d);
        setReliability(rel);
        setRouteVehicles(rt?.vehicles || []);
      })
      .catch(() => {
        setDetail(null);
        setDetailError(
          lang === 'ta'
            ? 'இந்த வழித்தட விவரங்களை இப்போது ஏற்ற முடியவில்லை.'
            : 'Could not load details for this route right now.'
        );
      })
      .finally(() => setLoadingDetail(false));
  }, [selectedRouteId, lang]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const activeDir = detail?.directions[dirIdx] || detail?.directions[0] || null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Route Search Sidebar */}
      <section className="lg:col-span-4 cw-card p-4 sm:p-5 space-y-3.5" aria-labelledby="routes-heading">
        <div>
          <h1
            id="routes-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[26px] leading-[1.2] font-semibold tracking-tight"
          >
            {t.title}
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm mt-1 leading-relaxed">
            {t.subtitle}
          </p>
        </div>

        <div>
          <label
            htmlFor={routeSearchId}
            style={{ color: 'var(--ink)' }}
            className="block text-[13px] font-medium mb-1"
          >
            {c.search}
          </label>
          <input
            id={routeSearchId}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="cw-input w-full min-h-[44px] px-3.5 text-[15px]"
          />
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={t.operatorLabel}>
          {[
            { id: '', label: lang === 'ta' ? 'அனைத்தும்' : 'All' },
            { id: 'mtc', label: lang === 'ta' ? 'MTC பேருந்து' : 'MTC Bus' },
            { id: 'chennai-metro', label: lang === 'ta' ? 'சென்னை மெட்ரோ' : 'Chennai Metro' },
          ].map((tab) => {
            const active = feedFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFeedFilter(tab.id)}
                style={
                  active
                    ? {
                        backgroundColor: 'var(--navy)',
                        color: 'var(--on-navy)',
                        borderColor: 'var(--navy)',
                      }
                    : {
                        backgroundColor: 'var(--surface-subtle)',
                        color: 'var(--ink)',
                        borderColor: 'var(--control-border)',
                      }
                }
                className="min-h-[44px] px-3.5 rounded-lg border text-[13px] font-medium transition-colors"
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          style={{ borderColor: 'var(--divider)' }}
          className="border rounded-lg divide-y max-h-[540px] overflow-y-auto"
        >
          {loadingList ? (
            <div className="p-4 space-y-2.5 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
              ))}
            </div>
          ) : listError ? (
            <div
              role="alert"
              style={{ color: 'var(--error)', backgroundColor: 'var(--error-bg)' }}
              className="p-4 text-sm space-y-2"
            >
              <p>{listError}</p>
              <button
                type="button"
                onClick={() => fetchRoutes()}
                className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                {c.retry}
              </button>
            </div>
          ) : routes.length === 0 ? (
            <div style={{ color: 'var(--muted)' }} className="p-4 text-sm">
              {t.emptyList}
            </div>
          ) : (
            routes.map((r) => {
              const selected = selectedRouteId === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => setSelectedRouteId(r.id)}
                  style={{
                    backgroundColor: selected ? 'var(--info-bg)' : 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="w-full min-h-[52px] text-left px-3.5 py-2.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ color: selected ? 'var(--info)' : 'var(--ink)' }}
                      className="font-mono text-[15px] font-semibold tabular-nums"
                    >
                      {r.routeShortName}
                    </span>
                    <span style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                      {r.feedId === 'mtc' ? c.busLabel : c.metroLabel} · {r.tripsCount ?? 0}{' '}
                      {lang === 'ta' ? 'பயணங்கள்' : 'trips/day'}
                    </span>
                  </div>
                  <div style={{ color: 'var(--muted)' }} className="text-[13px] truncate mt-0.5">
                    {r.routeLongName}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Route Detail & Map */}
      <div className="lg:col-span-8 space-y-4">
        {loadingDetail ? (
          <div className="cw-card p-6 space-y-3 animate-pulse">
            <div className="h-6 w-44 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            <div className="h-4 w-72 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            <div className="h-48 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
          </div>
        ) : detailError ? (
          <div
            role="alert"
            style={{
              backgroundColor: 'var(--error-bg)',
              borderColor: 'var(--error-border)',
              color: 'var(--error)',
            }}
            className="border rounded-xl p-5 flex items-center justify-between gap-3"
          >
            <span className="text-sm font-medium">{detailError}</span>
            <button
              type="button"
              onClick={fetchDetail}
              className="cw-btn-secondary min-h-[44px] px-4 text-sm inline-flex items-center gap-2 shrink-0"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              {c.retry}
            </button>
          </div>
        ) : !detail ? (
          <div className="cw-card p-6 text-sm" style={{ color: 'var(--muted)' }}>
            {t.selectPrompt}
          </div>
        ) : (
          <>
            <section className="cw-card p-4 sm:p-5 space-y-4" aria-label={detail.route.routeShortName}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2
                      style={{ color: 'var(--ink)' }}
                      className="text-2xl font-semibold font-mono tabular-nums"
                    >
                      {detail.route.routeShortName}
                    </h2>
                    <StatusBadge status={detail.status} />
                  </div>
                  <p style={{ color: 'var(--ink)' }} className="text-[15px]">
                    {detail.route.routeLongName}
                  </p>
                  <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                    {detail.route.agencyName}
                  </p>
                </div>

                {detail.directions.length > 1 && (
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Direction">
                    {detail.directions.map((d, idx) => {
                      const active = dirIdx === idx;
                      return (
                        <button
                          key={d.directionId}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDirIdx(idx)}
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--blue)',
                                  color: 'var(--on-blue)',
                                  borderColor: 'var(--blue)',
                                }
                              : {
                                  backgroundColor: 'var(--surface-subtle)',
                                  color: 'var(--ink)',
                                  borderColor: 'var(--control-border)',
                                }
                          }
                          className="min-h-[44px] px-3.5 text-[13px] font-medium rounded-lg border transition-colors"
                        >
                          {lang === 'ta' ? 'நோக்கி:' : 'Towards'} {d.headsign.slice(0, 26)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {activeDir && (
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t text-sm"
                >
                  <div>
                    <div style={{ color: 'var(--muted)' }} className="text-[13px]">
                      {lang === 'ta' ? 'நிறுத்தங்கள்' : 'Stops'}
                    </div>
                    <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold text-base tabular-nums">
                      {activeDir.stops.length}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--muted)' }} className="text-[13px]">
                      {lang === 'ta' ? 'தினசரி பயணங்கள்' : 'Daily trips'}
                    </div>
                    <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold text-base tabular-nums">
                      {activeDir.tripsCount}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--muted)' }} className="text-[13px]">
                      {lang === 'ta' ? 'முதல் / கடைசி' : 'First / Last'}
                    </div>
                    <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold text-base tabular-nums">
                      {activeDir.firstDeparture} – {activeDir.lastDeparture}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--muted)' }} className="text-[13px]">
                      {t.liveBusesHeading}
                    </div>
                    <div
                      style={{ color: routeVehicles.length > 0 ? 'var(--live)' : 'var(--muted)' }}
                      className="font-mono font-semibold text-base tabular-nums"
                    >
                      {routeVehicles.length}
                    </div>
                  </div>
                </div>
              )}

              {reliability && reliability.sufficientData && (
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="pt-3 border-t text-[13px]"
                >
                  <span style={{ color: 'var(--ink)' }} className="font-semibold">
                    {lang === 'ta' ? 'சமீபத்திய நேரத் தவறாமை: ' : 'Recent punctuality: '}
                  </span>
                  <span style={{ color: 'var(--ink)' }} className="tabular-nums">
                    {lang === 'ta'
                      ? `${reliability.onTimePct}% நேரத்திற்கு வந்தன (${reliability.sampleCount} பதிவுகள்)`
                      : `${reliability.onTimePct}% on time (based on ${reliability.sampleCount} recent trips)`}
                  </span>
                </div>
              )}
            </section>

            <TransitMap
              routeDirection={activeDir}
              vehicles={routeVehicles}
              showRealtime={true}
              heightClass="h-[380px]"
              onSelectStopId={(stopId) => {
                setSelectedStopId(stopId);
                navigate('/stops');
              }}
            />

            {activeDir && (
              <section className="cw-card overflow-hidden" aria-label={t.stopsHeading}>
                <div
                  style={{
                    backgroundColor: 'var(--surface-subtle)',
                    borderColor: 'var(--divider)',
                  }}
                  className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
                >
                  <h3 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                    {t.stopsHeading} ({activeDir.stops.length})
                  </h3>
                  <span style={{ color: 'var(--muted)' }} className="text-[13px]">
                    {lang === 'ta'
                      ? 'அடுத்த பேருந்துகளைப் பார்க்க நிறுத்தத்தைத் தட்டவும்'
                      : 'Tap any stop to see upcoming departures'}
                  </span>
                </div>
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="max-h-80 overflow-y-auto divide-y"
                >
                  {activeDir.stops.map((st) => (
                    <button
                      key={`${st.stopId}-${st.stopSequence}`}
                      type="button"
                      onClick={() => {
                        setSelectedStopId(st.stopId);
                        navigate('/stops');
                      }}
                      style={{ borderColor: 'var(--divider)' }}
                      className="w-full min-h-[48px] px-4 py-2.5 text-left hover:opacity-90 flex items-center justify-between gap-3 text-sm transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          style={{ color: 'var(--muted)' }}
                          className="font-mono text-[13px] w-8 tabular-nums shrink-0"
                        >
                          #{st.stopSequence}
                        </span>
                        <span style={{ color: 'var(--ink)' }} className="font-medium truncate">
                          {st.stopName}
                        </span>
                      </div>
                      <span
                        style={{ color: 'var(--blue)' }}
                        className="font-mono text-[13px] font-semibold tabular-nums shrink-0"
                      >
                        +{st.minFromStart ?? 0} {lang === 'ta' ? 'நிமி' : 'min'}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
