import { RefreshCw, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DataStatus, LiveVehicle } from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';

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
  const { vehicleFilters, setVehicleFilters, setSelectedRouteId } = useTransit();
  const [routeFilter, setRouteFilter] = useState('');
  const [includeUnmatched, setIncludeUnmatched] = useState(false);
  const [data, setData] = useState<LiveVehiclesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<LiveVehicle | null>(null);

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
          if (!r.ok) throw new Error('Failed to fetch live vehicle telemetry');
          return r.json();
        })
        .then((d: LiveVehiclesResponse) => setData(d))
        .catch((e) => setError(e instanceof Error ? e.message : 'Network error'))
        .finally(() => setLoading(false));
    },
    [routeFilter, vehicleFilters, includeUnmatched]
  );

  useEffect(() => {
    loadVehicles(false);
    const t = setInterval(() => loadVehicles(false), 15000);
    return () => clearInterval(t);
  }, [loadVehicles]);

  return (
    <div className="space-y-4">
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4" aria-labelledby="live-heading">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1
              id="live-heading"
              style={{ color: 'var(--ink)' }}
              className="text-[28px] leading-[1.2] font-semibold tracking-tight"
            >
              Live MTC Vehicle Telemetry
            </h1>
            {data ? (
              <StatusBadge
                status={data.feedStatus}
                ageSec={data.feedAgeSec}
                source="Reclaim GTFS-RT"
              />
            ) : null}
          </div>
          <p style={{ color: 'var(--muted)' }} className="text-sm">
            {data?.statusMessage || 'Loading Reclaim MTC GTFS-Realtime protobuf & vehicle metadata...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label htmlFor={routeFilterId} className="sr-only">
              Filter by route number
            </label>
            <input
              id={routeFilterId}
              type="text"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              placeholder="Filter route (e.g. 21G)"
              className="cw-input min-h-[44px] px-3 text-[13px] font-mono w-44"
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
            AC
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
            Electric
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
            Low-Floor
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
            <span>Include unmatched ({data?.unmatchedCount ?? 0})</span>
          </label>
          <button
            type="button"
            onClick={() => loadVehicles(true)}
            disabled={loading}
            className="cw-btn-primary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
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
          className="border rounded-[10px] p-4 flex items-center justify-between gap-3 text-sm"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadVehicles(true)}
            className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 cw-card p-4 text-sm">
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              Total Vehicles in Feed
            </div>
            <div
              style={{ color: 'var(--ink)' }}
              className="text-xl font-mono font-bold tabular-nums"
            >
              {data.totalActiveInFeed}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              GTFS Matched Live
            </div>
            <div
              style={{ color: 'var(--live)' }}
              className="text-xl font-mono font-bold tabular-nums"
            >
              {data.matchedCount}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              Unmatched Vehicles
            </div>
            <div
              style={{ color: 'var(--unavail)' }}
              className="text-xl font-mono font-bold tabular-nums"
            >
              {data.unmatchedCount}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
              Filtered Shown
            </div>
            <div
              style={{ color: 'var(--blue)' }}
              className="text-xl font-mono font-bold tabular-nums"
            >
              {data.filteredCount} (max 200)
            </div>
          </div>
        </div>
      )}

      <TransitMap
        vehicles={data?.vehicles || []}
        showRealtime={true}
        heightClass="h-[440px]"
        onSelectVehicle={(v) => setSelectedVehicle(v)}
      />

      {selectedVehicle && (
        <section
          aria-label="Selected vehicle telemetry details"
          className="cw-card p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold font-mono">
                  Vehicle {selectedVehicle.vehicleId} · Route{' '}
                  {selectedVehicle.sourceRouteId || 'Unknown'}
                </h2>
                <StatusBadge
                  status={selectedVehicle.status}
                  ageSec={selectedVehicle.fixAgeSec}
                />
              </div>
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {selectedVehicle.matchEvidence}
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
                  className="cw-btn-primary min-h-[40px] px-3.5 text-[13px]"
                >
                  Open Route
                </button>
              )}
              <button
                type="button"
                aria-label="Close vehicle details"
                onClick={() => setSelectedVehicle(null)}
                className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                Close
              </button>
            </div>
          </div>

          <div
            style={{ borderColor: 'var(--divider)' }}
            className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t text-[13px] font-mono tabular-nums"
          >
            <div>
              <span style={{ color: 'var(--muted)' }} className="block">
                Coordinates
              </span>
              <span style={{ color: 'var(--ink)' }}>
                {selectedVehicle.lat.toFixed(5)}, {selectedVehicle.lon.toFixed(5)}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--muted)' }} className="block">
                Status / Speed
              </span>
              <span style={{ color: 'var(--ink)' }}>
                {selectedVehicle.currentStatus}
                {selectedVehicle.speedMps != null
                  ? ` · ${Math.round(selectedVehicle.speedMps * 3.6)} km/h`
                  : ''}
              </span>
            </div>
            <div>
              <span style={{ color: 'var(--muted)' }} className="block">
                Observed At
              </span>
              <span style={{ color: 'var(--ink)' }}>{selectedVehicle.observedAtIso}</span>
            </div>
            <div>
              <span style={{ color: 'var(--muted)' }} className="block">
                Operator / Depot
              </span>
              <span style={{ color: 'var(--ink)' }}>
                {selectedVehicle.capabilities.operator || 'MTC'}
                {selectedVehicle.capabilities.depot ? ` · ${selectedVehicle.capabilities.depot}` : ''}
              </span>
            </div>
          </div>
        </section>
      )}

      {data && data.vehicles.length === 0 ? (
        <div className="cw-card p-5 text-sm" style={{ color: 'var(--muted)' }}>
          No vehicles matched the active route or fleet capability filters right now.
        </div>
      ) : null}

      {data && data.vehicles.length > 0 && (
        <section className="cw-card overflow-hidden" aria-label="Vehicle telemetry table">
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
                  <th className="py-2.5 px-3.5 font-semibold">Vehicle ID</th>
                  <th className="py-2.5 px-3.5 font-semibold">Route</th>
                  <th className="py-2.5 px-3.5 font-semibold">Capabilities</th>
                  <th className="py-2.5 px-3.5 font-semibold">Fix Age</th>
                  <th className="py-2.5 px-3.5 font-semibold">Status & Match Evidence</th>
                </tr>
              </thead>
              <tbody style={{ borderColor: 'var(--divider)' }} className="divide-y">
                {data.vehicles.slice(0, 100).map((v) => {
                  const active = selectedVehicle?.vehicleId === v.vehicleId;
                  return (
                    <tr
                      key={v.vehicleId}
                      onClick={() => setSelectedVehicle(v)}
                      style={{
                        borderColor: 'var(--divider)',
                        backgroundColor: active ? 'var(--info-bg)' : 'var(--surface)',
                      }}
                      className="cursor-pointer transition-colors"
                    >
                      <td
                        style={{ color: 'var(--ink)' }}
                        className="py-2.5 px-3.5 font-mono font-semibold"
                      >
                        {v.vehicleId}
                      </td>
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
                            className="min-h-[36px] hover:underline"
                          >
                            {v.sourceRouteId || v.canonicalRouteId}
                          </button>
                        ) : (
                          <span style={{ color: 'var(--ink)' }}>{v.sourceRouteId || '--'}</span>
                        )}
                      </td>
                      <td style={{ color: 'var(--muted)' }} className="py-2.5 px-3.5 text-[13px]">
                        {[
                          v.capabilities.service,
                          v.capabilities.ac ? 'AC' : null,
                          v.capabilities.electric ? 'Electric' : null,
                          v.capabilities.lowFloor ? 'Low-Floor' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Standard'}
                      </td>
                      <td
                        style={{ color: 'var(--ink)' }}
                        className="py-2.5 px-3.5 font-mono text-[13px] tabular-nums"
                      >
                        {v.fixAgeSec}s
                      </td>
                      <td className="py-2.5 px-3.5">
                        <StatusBadge status={v.status} detail={v.matchEvidence} />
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
