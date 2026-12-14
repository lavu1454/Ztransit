import { ChevronDown, ChevronUp, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatChennaiTime } from '../../shared/explanations.ts';
import type { DataStatus, LiveVehicle } from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

interface LiveVehiclesResponse {
  feedStatus: DataStatus;
  feedAgeSec: number | null;
  fetchedAtIso: string;
  statusMessage: string;
  totalActiveInFeed: number;
  matchedCount: number;
  unmatchedCount: number;
  filteredCount: number;
  vehicles: LiveVehicle[];
}

export function LivePage() {
  const navigate = useNavigate();
  const routeFilterId = useId();
  const { lang, vehicleFilters, setVehicleFilters, setSelectedRouteId } = useTransit();
  const t = COPY[lang].live;
  const c = COPY[lang].common;

  const [routeFilter, setRouteFilter] = useState('');
  const [includeUnmatched, setIncludeUnmatched] = useState(false);
  const [data, setData] = useState<LiveVehiclesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<LiveVehicle | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);

  const loadVehicles = useCallback(
    (force = false) => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (routeFilter.trim()) params.set('route_id', routeFilter.trim());
      if (vehicleFilters.ac) params.set('ac', 'true');
      if (vehicleFilters.electric) params.set('electric', 'true');
      if (vehicleFilters.lowFloor) params.set('low_floor', 'true');
      if (includeUnmatched) params.set('include_unmatched', 'true');
      if (force) params.set('force', 'true');
      params.set('limit', '200');

      fetch(`/api/realtime/vehicles?${params.toString()}`)
        .then(async (r) => {
          if (!r.ok) {
            throw new Error(
              lang === 'ta'
                ? 'நேரலை பேருந்துத் தகவலை இப்போது பெற முடியவில்லை.'
                : 'Could not load live bus locations right now.'
            );
          }
          return r.json();
        })
        .then((d: LiveVehiclesResponse) => setData(d))
        .catch(() =>
          setError(
            lang === 'ta'
              ? 'நேரலை பேருந்துத் தகவலை இப்போது பெற முடியவில்லை. மீண்டும் முயல்க.'
              : 'Could not reach live bus tracking right now. Please try again.'
          )
        )
        .finally(() => setLoading(false));
    },
    [routeFilter, vehicleFilters, includeUnmatched, lang]
  );

  useEffect(() => {
    loadVehicles(false);
    const timer = setInterval(() => loadVehicles(false), 15000);
    return () => clearInterval(timer);
  }, [loadVehicles]);

  function formatFeatures(v: LiveVehicle): string {
    const list: string[] = [];
    if (v.capabilities.ac) list.push(c.acOnly);
    if (v.capabilities.electric) list.push(c.electricOnly);
    if (v.capabilities.lowFloor) list.push(c.lowFloorOnly);
    if (list.length === 0) return lang === 'ta' ? 'சாதாரண பேருந்து' : 'Standard bus';
    return list.join(' · ');
  }

  return (
    <div className="space-y-4">
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4" aria-labelledby="live-heading">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1
              id="live-heading"
              style={{ color: 'var(--ink)' }}
              className="text-[26px] leading-[1.2] font-semibold tracking-tight"
            >
              {t.title}
            </h1>
            {data ? <StatusBadge status={data.feedStatus} ageSec={data.feedAgeSec} /> : null}
          </div>
          <p style={{ color: 'var(--muted)' }} className="text-sm leading-relaxed">
            {t.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label htmlFor={routeFilterId} className="sr-only">
              {t.filterPlaceholder}
            </label>
            <input
              id={routeFilterId}
              type="text"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              placeholder={t.filterPlaceholder}
              className="cw-input min-h-[44px] px-3 text-[14px] w-56"
            />
          </div>
          <button
            type="button"
            aria-pressed={vehicleFilters.ac}
            onClick={() => setVehicleFilters((p) => ({ ...p, ac: !p.ac }))}
            style={
              vehicleFilters.ac
                ? { backgroundColor: 'var(--blue)', color: 'var(--on-blue)', borderColor: 'var(--blue)' }
                : { backgroundColor: 'var(--surface-subtle)', color: 'var(--ink)', borderColor: 'var(--control-border)' }
            }
            className="min-h-[44px] px-3 text-[13px] font-medium rounded-lg border transition-colors"
          >
            {c.acOnly}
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
            className="min-h-[44px] px-3 text-[13px] font-medium rounded-lg border transition-colors"
          >
            {c.electricOnly}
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
            className="min-h-[44px] px-3 text-[13px] font-medium rounded-lg border transition-colors"
          >
            {c.lowFloorOnly}
          </button>
          <label
            style={{ color: 'var(--ink)' }}
            className="min-h-[44px] inline-flex items-center gap-2 text-[13px] px-2 cursor-pointer"
          >
            <input
              type="checkbox"
              checked={includeUnmatched}
              onChange={(e) => setIncludeUnmatched(e.target.checked)}
              className="w-4 h-4 rounded"
            />
            <span>
              {lang === 'ta'
                ? `வழித்தடம் இல்லாதவை (${data?.unmatchedCount ?? 0})`
                : `Include unlinked buses (${data?.unmatchedCount ?? 0})`}
            </span>
          </label>
          <button
            type="button"
            onClick={() => loadVehicles(true)}
            disabled={loading}
            className="cw-btn-primary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{c.refresh}</span>
          </button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--error-bg)',
            borderColor: 'var(--error-border)',
            color: 'var(--error)',
          }}
          className="border rounded-xl p-4 flex items-center justify-between gap-3 text-sm"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadVehicles(true)}
            className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            {c.retry}
          </button>
        </div>
      )}

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 cw-card p-4 text-sm">
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              {lang === 'ta' ? 'இப்போது கண்காணிக்கப்படும் பேருந்துகள்' : 'Buses sharing live GPS'}
            </div>
            <div style={{ color: 'var(--ink)' }} className="text-xl font-mono font-bold tabular-nums">
              {data.totalActiveInFeed}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              {lang === 'ta' ? 'வழித்தடத்துடன் இணைந்தவை' : 'Matched to scheduled routes'}
            </div>
            <div style={{ color: 'var(--live)' }} className="text-xl font-mono font-bold tabular-nums">
              {data.matchedCount}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              {lang === 'ta' ? 'வரைபடத்தில் காட்டப்படுபவை' : 'Showing on map'}
            </div>
            <div style={{ color: 'var(--blue)' }} className="text-xl font-mono font-bold tabular-nums">
              {data.filteredCount} {t.showingCount}
            </div>
          </div>
        </div>
      )}

      <TransitMap
        vehicles={data?.vehicles || []}
        showRealtime={true}
        heightClass="h-[440px]"
        onSelectVehicle={(v) => {
          setSelectedVehicle(v);
          setShowTechDetails(false);
        }}
      />

      {selectedVehicle && (
        <section
          aria-label={t.busHeading}
          className="cw-card p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                  {t.busHeading} {selectedVehicle.sourceRouteId || selectedVehicle.vehicleId}
                </h2>
                <StatusBadge status={selectedVehicle.status} ageSec={selectedVehicle.fixAgeSec} />
              </div>
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {t.lastUpdatedLabel}: {formatChennaiTime(selectedVehicle.observedAtIso, lang)} ·{' '}
                {formatFeatures(selectedVehicle)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedVehicle.canonicalRouteId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRouteId(selectedVehicle.canonicalRouteId);
                    navigate('/routes');
                  }}
                  className="cw-btn-primary min-h-[44px] px-3.5 text-[13px]"
                >
                  {lang === 'ta' ? 'வழித்தடத்தைப் பார்க்க' : 'View route stops'}
                </button>
              )}
              <button
                type="button"
                aria-label={c.close}
                onClick={() => setSelectedVehicle(null)}
                className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                {c.close}
              </button>
            </div>
          </div>

          <button
            type="button"
            aria-expanded={showTechDetails}
            onClick={() => setShowTechDetails((p) => !p)}
            style={{ color: 'var(--blue)' }}
            className="min-h-[40px] text-[13px] font-medium inline-flex items-center gap-1 hover:underline"
          >
            <span>{t.technicalDetailsToggle}</span>
            {showTechDetails ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {showTechDetails && (
            <div
              style={{ borderColor: 'var(--divider)', backgroundColor: 'var(--surface-subtle)' }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg border text-[12px] font-mono tabular-nums"
            >
              <div>
                <span style={{ color: 'var(--muted)' }} className="block">
                  Vehicle ID / Depot
                </span>
                <span style={{ color: 'var(--ink)' }}>
                  {selectedVehicle.vehicleId}
                  {selectedVehicle.capabilities.depot ? ` · ${selectedVehicle.capabilities.depot}` : ''}
                </span>
              </div>
              <div>
                <span style={{ color: 'var(--muted)' }} className="block">
                  GPS Coordinates
                </span>
                <span style={{ color: 'var(--ink)' }}>
                  {selectedVehicle.lat.toFixed(5)}, {selectedVehicle.lon.toFixed(5)}
                </span>
              </div>
              <div>
                <span style={{ color: 'var(--muted)' }} className="block">
                  Match Evidence
                </span>
                <span style={{ color: 'var(--ink)' }}>{selectedVehicle.matchEvidence}</span>
              </div>
            </div>
          )}
        </section>
      )}

      {data && data.vehicles.length === 0 ? (
        <div className="cw-card p-5 text-sm" style={{ color: 'var(--muted)' }}>
          {t.emptyFiltered}
        </div>
      ) : null}

      {data && data.vehicles.length > 0 && (
        <section className="cw-card overflow-hidden" aria-label={t.title}>
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead
                style={{
                  backgroundColor: 'var(--surface-subtle)',
                  borderColor: 'var(--divider)',
                  color: 'var(--muted)',
                }}
                className="sticky top-0 border-b text-[13px]"
              >
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">{t.routeLabel}</th>
                  <th className="py-2.5 px-3.5 font-semibold">{t.busHeading}</th>
                  <th className="py-2.5 px-3.5 font-semibold">{t.featuresLabel}</th>
                  <th className="py-2.5 px-3.5 font-semibold">{t.lastUpdatedLabel}</th>
                  <th className="py-2.5 px-3.5 font-semibold">{t.statusLabel}</th>
                </tr>
              </thead>
              <tbody style={{ borderColor: 'var(--divider)' }} className="divide-y">
                {data.vehicles.slice(0, 100).map((v) => {
                  const active = selectedVehicle?.vehicleId === v.vehicleId;
                  return (
                    <tr
                      key={v.vehicleId}
                      onClick={() => {
                        setSelectedVehicle(v);
                        setShowTechDetails(false);
                      }}
                      style={{
                        borderColor: 'var(--divider)',
                        backgroundColor: active ? 'var(--info-bg)' : 'var(--surface)',
                      }}
                      className="cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3.5 font-mono font-bold">
                        {v.canonicalRouteId ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRouteId(v.canonicalRouteId);
                              navigate('/routes');
                            }}
                            style={{ color: 'var(--blue)' }}
                            className="min-h-[40px] hover:underline"
                          >
                            {v.sourceRouteId || v.canonicalRouteId}
                          </button>
                        ) : (
                          <span style={{ color: 'var(--ink)' }}>{v.sourceRouteId || '--'}</span>
                        )}
                      </td>
                      <td style={{ color: 'var(--muted)' }} className="py-2.5 px-3.5 font-mono text-[13px]">
                        {v.vehicleId}
                      </td>
                      <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3.5 text-[13px]">
                        {formatFeatures(v)}
                      </td>
                      <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3.5 text-[13px] tabular-nums">
                        {formatChennaiTime(v.observedAtIso, lang)}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <StatusBadge status={v.status} ageSec={v.fixAgeSec} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
