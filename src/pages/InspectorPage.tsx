import { RefreshCw, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ApiInspectorEntry } from '../../shared/types.ts';

const FEATURE_OPTIONS = [
  { id: 'all', label: 'All Captured Calls' },
  { id: 'realtime_vehicle_positions', label: 'MTC VehiclePositions (.pb)' },
  { id: 'realtime_trip_updates', label: 'MTC TripUpdates (.pb)' },
  { id: 'realtime_vehicles_info', label: 'MTC Vehicles Info (JSON)' },
  { id: 'realtime_status', label: 'MTC RT Status' },
  { id: 'journey_plan', label: 'Reclaim Journey Plan' },
  { id: 'geocode_reclaim_stops', label: 'Reclaim Stops Lookup' },
  { id: 'alerts_chennai', label: 'Chennai Traffic & MTC Alerts' },
  { id: 'cmrl_service_alerts', label: 'CMRL Alerts (.pb)' },
  { id: 'traffic_speeds', label: 'MTC Road Speeds' },
  { id: 'weather_open_meteo', label: 'Open-Meteo Weather' },
  { id: 'geocode_nominatim', label: 'Nominatim Geocoder' },
];

export function InspectorPage() {
  const filterSelectId = useId();
  const [feature, setFeature] = useState('all');
  const [logs, setLogs] = useState<ApiInspectorEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const loadLogs = useCallback(() => {
    setLoadingLogs(true);
    setError(null);
    fetch(`/api/inspector/logs?feature=${encodeURIComponent(feature)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error('Failed to load inspector logs');
        return r.json();
      })
      .then((d: { logs: ApiInspectorEntry[] }) => {
        const list = d.logs || [];
        setLogs(list);
        const curId = selectedIdRef.current;
        if (list.length > 0 && (!curId || !list.some((x) => x.id === curId))) {
          setSelectedId(list[0].id);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load inspector logs'))
      .finally(() => setLoadingLogs(false));
  }, [feature]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  async function runLiveProbes() {
    setProbing(true);
    setError(null);
    try {
      await Promise.all([
        fetch('/api/realtime/vehicles?force=true&limit=5'),
        fetch('/api/alerts'),
        fetch('/api/weather'),
        fetch('/api/geocode?q=Marina%20Beach'),
        fetch('/api/geocode?q=T.%20Nagar'),
        fetch('/api/journeys/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: {
              id: 'mtc:S01027',
              name: 'Pondy Bazaar',
              lat: 13.042135,
              lon: 80.233978,
              kind: 'gtfs_stop',
              source: 'GTFS',
              confidence: 'exact',
            },
            to: {
              id: 'reclaim:Central',
              name: 'Central',
              lat: 13.0819,
              lon: 80.2753,
              kind: 'reclaim_place',
              source: 'Reclaim',
              confidence: 'high',
            },
          }),
        }),
      ]);
      loadLogs();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live probe failed');
    } finally {
      setProbing(false);
    }
  }

  const activeEntry = logs.find((l) => l.id === selectedId) || logs[0] || null;

  return (
    <div className="space-y-4">
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4" aria-labelledby="inspector-heading">
        <div>
          <h1
            id="inspector-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[28px] leading-[1.2] font-semibold tracking-tight"
          >
            Upstream API Inspector
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
            Live upstream requests, HTTP status, latency, cache/rate-limit headers, raw JSON or decoded GTFS-RT protobufs alongside processed ZTransit output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label htmlFor={filterSelectId} className="sr-only">
              Filter captured API calls
            </label>
            <select
              id={filterSelectId}
              value={feature}
              onChange={(e) => setFeature(e.target.value)}
              className="cw-input min-h-[44px] px-3 text-[13px]"
            >
              {FEATURE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={runLiveProbes}
            disabled={probing}
            className="cw-btn-primary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{probing ? 'Probing Upstream...' : 'Run Live Probe'}</span>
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
            onClick={loadLogs}
            className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {loadingLogs && logs.length === 0 ? (
        <div className="cw-card p-6 space-y-3 animate-pulse">
          <div className="h-5 w-48 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
          <div className="h-32 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
        </div>
      ) : logs.length === 0 ? (
        <div className="cw-card p-6 space-y-2">
          <p style={{ color: 'var(--ink)' }} className="text-sm font-medium">
            No upstream calls recorded for this filter yet.
          </p>
          <p style={{ color: 'var(--muted)' }} className="text-[13px]">
            Select &ldquo;Run Live Probe&rdquo; above or interact with Planner, Live Buses, or Alerts to capture live upstream responses.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div
            style={{ borderColor: 'var(--divider)' }}
            className="lg:col-span-4 cw-card divide-y max-h-[640px] overflow-y-auto"
          >
            {logs.map((entry) => {
              const active = activeEntry?.id === entry.id;
              const isOk = Boolean(entry.httpStatus && entry.httpStatus < 400);
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => setSelectedId(entry.id)}
                  style={{
                    backgroundColor: active ? 'var(--info-bg)' : 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="w-full min-h-[64px] text-left px-3.5 py-3 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span
                      style={{ color: active ? 'var(--info)' : 'var(--ink)' }}
                      className="font-mono font-semibold truncate"
                    >
                      {entry.feature}
                    </span>
                    <span
                      style={{ color: isOk ? 'var(--live)' : 'var(--error)' }}
                      className="font-mono font-bold tabular-nums shrink-0"
                    >
                      {entry.httpStatus ?? 'ERR'} · {entry.latencyMs}ms
                    </span>
                  </div>
                  <div
                    style={{ color: 'var(--muted)' }}
                    className="text-[13px] font-mono truncate mt-0.5"
                  >
                    {entry.upstreamUrl}
                  </div>
                  <div
                    style={{ color: 'var(--muted)' }}
                    className="text-[13px] font-mono tabular-nums mt-0.5"
                  >
                    {entry.timestamp}
                  </div>
                </button>
              );
            })}
          </div>

          {activeEntry && (
            <div className="lg:col-span-8 space-y-4">
              <div className="cw-card p-4 space-y-2.5 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span style={{ color: 'var(--ink)' }} className="font-mono font-bold text-sm break-all">
                    {activeEntry.method} {activeEntry.upstreamUrl}
                  </span>
                  <span style={{ color: 'var(--muted)' }} className="font-mono tabular-nums">
                    HTTP {activeEntry.httpStatus ?? 'ERR'} · {activeEntry.latencyMs} ms ·{' '}
                    {activeEntry.rawPayloadFormat}
                  </span>
                </div>
                <div
                  style={{ borderColor: 'var(--divider)' }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t font-mono"
                >
                  <div>
                    <span style={{ color: 'var(--muted)' }}>Content-Type: </span>
                    <span style={{ color: 'var(--ink)' }}>{activeEntry.contentType}</span>
                  </div>
                  <div>
                    <span style={{ color: 'var(--muted)' }}>Cache-Control: </span>
                    <span style={{ color: 'var(--ink)' }}>{activeEntry.cacheControl || 'none'}</span>
                  </div>
                </div>
                <div className="pt-1 font-mono">
                  <span style={{ color: 'var(--muted)' }}>Rate-Limit / Edge Headers: </span>
                  <span style={{ color: 'var(--ink)' }}>
                    {Object.keys(activeEntry.rateLimitHeaders).length > 0
                      ? JSON.stringify(activeEntry.rateLimitHeaders)
                      : 'none returned'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="cw-card overflow-hidden">
                  <div
                    style={{
                      backgroundColor: 'var(--surface-subtle)',
                      borderColor: 'var(--divider)',
                      color: 'var(--ink)',
                    }}
                    className="px-3.5 py-2.5 border-b text-[13px] font-semibold"
                  >
                    Raw Upstream ({activeEntry.rawPayloadFormat})
                  </div>
                  <pre
                    style={{ color: 'var(--ink)' }}
                    className="p-3.5 text-[13px] font-mono overflow-auto max-h-[420px] whitespace-pre-wrap break-all"
                  >
                    {activeEntry.rawPayloadPreview}
                  </pre>
                </div>

                <div className="cw-card overflow-hidden">
                  <div
                    style={{
                      backgroundColor: 'var(--surface-subtle)',
                      borderColor: 'var(--divider)',
                      color: 'var(--ink)',
                    }}
                    className="px-3.5 py-2.5 border-b text-[13px] font-semibold"
                  >
                    Processed ZTransit Output
                  </div>
                  <pre
                    style={{ color: 'var(--ink)' }}
                    className="p-3.5 text-[13px] font-mono overflow-auto max-h-[420px] whitespace-pre-wrap break-all"
                  >
                    {JSON.stringify(activeEntry.processedSummary, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
