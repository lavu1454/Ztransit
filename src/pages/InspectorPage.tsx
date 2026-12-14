import { Clock, GitCompareArrows, History, Info, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiInspectorEntry, RouteMappingReport } from '../../shared/types.ts';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

const FEATURE_OPTIONS = [
  { id: 'all', label: 'All Captured Calls' },
  { id: 'traffic_chennai_alerts', label: 'Chennai Traffic Alerts Poller' },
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
  const { lang, replayMode, setReplayMode } = useTransit();
  const t = COPY[lang].inspector;
  const filterSelectId = useId();
  const [feature, setFeature] = useState('all');
  const [logs, setLogs] = useState<ApiInspectorEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Route Mapping Coverage panel state (§4.4)
  const [mappingReport, setMappingReport] = useState<RouteMappingReport | null>(null);
  const [mappingLoading, setMappingLoading] = useState(false);
  const [syncingMapping, setSyncingMapping] = useState(false);
  const [showAllUnmapped, setShowAllUnmapped] = useState(false);
  const [replayEnabled, setReplayEnabled] = useState(false);
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayNote, setReplayNote] = useState<string | null>(null);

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

  const loadRouteMapping = useCallback(() => {
    setMappingLoading(true);
    fetch('/api/admin/route-mapping')
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as RouteMappingReport;
      })
      .then((report) => {
        if (report) setMappingReport(report);
      })
      .catch(() => null)
      .finally(() => setMappingLoading(false));
  }, []);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    loadRouteMapping();
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { replayEnabled?: boolean } | null) => {
        if (h && typeof h.replayEnabled === 'boolean') {
          setReplayEnabled(h.replayEnabled);
          if (!h.replayEnabled && replayMode) {
            setReplayMode(false);
          }
        }
      })
      .catch(() => null);
  }, [loadRouteMapping, replayMode, setReplayMode]);

  async function handleInjectReplayDemo() {
    setReplayBusy(true);
    setReplayNote(null);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      const res = await fetch('/api/dev/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city: 'chennai',
          freshness: { ok: true, source_updated: nowSec - 60, fetched: nowSec },
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [80.2812, 13.0628] },
              properties: {
                id: 'chennai_x:2131366029582557251',
                city: 'chennai',
                agency: 'Greater Chennai Traffic Police',
                type: 'diversion',
                kind: 'alerts',
                severity: 2,
                status: 'active',
                place: 'Victoria Hostel Road (Chepauk)',
                text: 'REPLAY sample from Chennai Traffic Police history: Traffic diversion near Victoria Hostel Road / Chepauk.',
                start: nowSec - 3600,
                end: nowSec + 10800,
                source_url: 'https://x.com/ChennaiTraffic/status/2131366029582557251',
                route_ids: ['21G'],
                stop_ids: [],
              },
            },
            {
              type: 'Feature',
              geometry: {
                type: 'GeometryCollection',
                geometries: [
                  { type: 'Point', coordinates: [80.233, 13.041] },
                  {
                    type: 'LineString',
                    coordinates: [
                      [80.2355, 13.0422],
                      [80.233, 13.041],
                      [80.2305, 13.0398],
                    ],
                  },
                ],
              },
              properties: {
                id: 'chennai_x:2129217272657109321',
                city: 'chennai',
                agency: 'Greater Chennai Traffic Police',
                type: 'road_closure',
                kind: 'alerts',
                severity: 3,
                status: 'active',
                place: 'Pinjala Subramanian Street (T. Nagar)',
                text: 'REPLAY sample from Chennai Traffic Police history: Road restriction & bus diversion at Pinjala Subramanian St.',
                start: nowSec - 7200,
                end: nowSec + 14400,
                source_url: 'https://x.com/ChennaiTraffic/status/2129217272657109321',
                route_ids: ['21G', '47D'],
                stop_ids: [],
              },
            },
          ],
        }),
      });
      if (!res.ok) throw new Error('Replay injection failed');
      setReplayMode(true);
      setReplayNote('REPLAY — not live: Sample historical incident replay loaded. Plan & Track now check replay detours.');
    } catch (e) {
      setReplayNote(e instanceof Error ? e.message : 'Replay injection error');
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleSimulateReplayCleared() {
    setReplayBusy(true);
    setReplayNote(null);
    const nowSec = Math.floor(Date.now() / 1000);
    try {
      for (let i = 0; i < 2; i++) {
        await fetch('/api/dev/replay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            city: 'chennai',
            clearMissedPolls: 2,
            freshness: { ok: true, source_updated: nowSec, fetched: nowSec },
            features: [],
          }),
        });
      }
      setReplayMode(true);
      setReplayNote('REPLAY — not live: Simulated alert clearance.');
    } catch (e) {
      setReplayNote(e instanceof Error ? e.message : 'Replay clearance error');
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleClearReplay() {
    setReplayBusy(true);
    setReplayNote(null);
    try {
      await fetch('/api/dev/replay?city=chennai', { method: 'DELETE' });
      setReplayMode(false);
      setReplayNote('Cleared sample replay fixtures. Returned to live data mode.');
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleSyncRouteMapping() {
    setSyncingMapping(true);
    try {
      const res = await fetch('/api/admin/route-mapping/sync', { method: 'POST' });
      if (res.ok) {
        const report = (await res.json()) as RouteMappingReport;
        setMappingReport(report);
      }
    } finally {
      setSyncingMapping(false);
    }
  }

  async function runLiveProbes() {
    setProbing(true);
    setError(null);
    try {
      await Promise.all([
        fetch('/api/realtime/vehicles?force=true&limit=5'),
        fetch('/api/alerts'),
        fetch('/api/incidents/feed-status'),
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
      loadRouteMapping();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live probe failed');
    } finally {
      setProbing(false);
    }
  }

  const activeEntry = logs.find((l) => l.id === selectedId) || logs[0] || null;

  return (
    <div className="space-y-4">
      <div
        role="note"
        style={{
          backgroundColor: 'var(--info-bg)',
          borderColor: 'var(--info-border)',
          color: 'var(--ink)',
        }}
        className="border rounded-xl px-4 py-3 text-[13px] flex flex-wrap items-center justify-between gap-2"
      >
        <span className="inline-flex items-center gap-2">
          <Info style={{ color: 'var(--info)' }} className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t.audienceNotice}</span>
        </span>
        <div className="flex items-center gap-3 font-medium">
          <Link to="/" style={{ color: 'var(--blue)' }} className="hover:underline">
            {COPY[lang].nav.planner}
          </Link>
          <Link to="/alerts" style={{ color: 'var(--blue)' }} className="hover:underline">
            {COPY[lang].nav.alerts}
          </Link>
        </div>
      </div>

      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4" aria-labelledby="inspector-heading">
        <div>
          <h1
            id="inspector-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[26px] leading-[1.2] font-semibold tracking-tight"
          >
            {t.title}
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
            {t.subtitle}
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

      {replayEnabled && (
        <section
          className="cw-card p-4 sm:p-5 space-y-2.5"
          aria-label="Developer replay controls"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <History style={{ color: 'var(--warn)' }} className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span style={{ color: 'var(--warn)' }} className="text-sm font-semibold">
              REPLAY — not live (Developer Historical Incident Replay)
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleInjectReplayDemo}
              className="cw-btn-secondary min-h-[42px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load Sample Replay</span>
            </button>
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleSimulateReplayCleared}
              className="cw-btn-secondary min-h-[42px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Simulate Alert Cleared</span>
            </button>
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleClearReplay}
              className="cw-btn-secondary min-h-[42px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Replay</span>
            </button>
          </div>
          {replayNote && (
            <p style={{ color: 'var(--ink)' }} className="text-xs font-medium" role="status">
              {replayNote}
            </p>
          )}
        </section>
      )}

      {/* Route Mapping Coverage Panel (§4.4) */}
      <section className="cw-card p-4 sm:p-5 space-y-3" aria-label="Provider route mapping coverage">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitCompareArrows style={{ color: 'var(--blue)' }} className="w-5 h-5 shrink-0" aria-hidden="true" />
            <div>
              <h2 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                Provider Route ID → GTFS Route Mapping Coverage
              </h2>
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                Only mapped routes may trigger HIGH-confidence disruption alerts; unmapped provider tokens never trigger HIGH alerts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSyncRouteMapping}
            disabled={syncingMapping || mappingLoading}
            className="cw-btn-secondary min-h-[40px] px-3.5 text-[13px] inline-flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingMapping ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{syncingMapping ? 'Syncing...' : 'Re-sync Mapping'}</span>
          </button>
        </div>

        {mappingLoading && !mappingReport ? (
          <div className="h-14 rounded animate-pulse" style={{ backgroundColor: 'var(--surface-subtle)' }} />
        ) : mappingReport ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[13px]">
              <div className="cw-surface-subtle p-3">
                <div style={{ color: 'var(--muted)' }}>Mapped Percentage</div>
                <div style={{ color: 'var(--live)' }} className="font-mono text-lg font-semibold tabular-nums mt-0.5">
                  {mappingReport.summary.mappedPct !== null
                    ? `${mappingReport.summary.mappedPct.toFixed(2)}%`
                    : '--'}
                </div>
              </div>
              <div className="cw-surface-subtle p-3">
                <div style={{ color: 'var(--muted)' }}>Mapped Tokens / Total</div>
                <div style={{ color: 'var(--ink)' }} className="font-mono text-lg font-semibold tabular-nums mt-0.5">
                  {mappingReport.summary.mappedTokensCount} / {mappingReport.summary.totalDistinctTokens}
                </div>
              </div>
              <div className="cw-surface-subtle p-3">
                <div style={{ color: 'var(--muted)' }}>GTFS Route Links</div>
                <div style={{ color: 'var(--ink)' }} className="font-mono text-lg font-semibold tabular-nums mt-0.5">
                  {mappingReport.summary.totalGtfsMappingsCount}
                </div>
              </div>
              <div className="cw-surface-subtle p-3">
                <div style={{ color: 'var(--muted)' }}>Unmapped Tokens</div>
                <div
                  style={{
                    color:
                      mappingReport.summary.unmappedTokensCount > 0 ? 'var(--warn)' : 'var(--live)',
                  }}
                  className="font-mono text-lg font-semibold tabular-nums mt-0.5"
                >
                  {mappingReport.summary.unmappedTokensCount}
                </div>
              </div>
            </div>

            {mappingReport.unmappedRoutes.length > 0 && (
              <div className="cw-surface-subtle p-3 space-y-2 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong style={{ color: 'var(--ink)' }}>
                    Unmapped Provider Route Tokens ({mappingReport.unmappedRoutes.length})
                  </strong>
                  {mappingReport.unmappedRoutes.length > 12 && (
                    <button
                      type="button"
                      onClick={() => setShowAllUnmapped((p) => !p)}
                      style={{ color: 'var(--blue)' }}
                      className="text-[12px] font-medium hover:underline"
                    >
                      {showAllUnmapped ? 'Show fewer' : 'Show all'}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 font-mono text-[12px]">
                  {(showAllUnmapped
                    ? mappingReport.unmappedRoutes
                    : mappingReport.unmappedRoutes.slice(0, 12)
                  ).map((u) => (
                    <span
                      key={u.providerRouteId}
                      style={{
                        backgroundColor: 'var(--warn-bg)',
                        color: 'var(--warn)',
                        borderColor: 'var(--warn-border)',
                      }}
                      className="px-2 py-0.5 rounded border tabular-nums"
                    >
                      {u.providerRouteId} ({u.count}x)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : null}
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
