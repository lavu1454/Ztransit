import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  History,
  RotateCcw,
  Trash2,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  IncidentFeedFreshnessStatus,
  IncidentLifecycleState,
  StoredIncidentRecord,
  TrafficSpeedSummary,
  TransitAlert,
  WeatherAdvisory,
} from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { type MapIncidentOverlay, TransitMap } from '../components/TransitMap.tsx';

function getIncidentFeedBadge(status: IncidentFeedFreshnessStatus | null): {
  label: string;
  bg: string;
  fg: string;
  border: string;
  Icon: typeof Activity;
} {
  if (!status || status.feedStatus === 'UNAVAILABLE') {
    return {
      label: 'UNAVAILABLE',
      bg: 'var(--error-bg)',
      fg: 'var(--error)',
      border: 'var(--error-border)',
      Icon: WifiOff,
    };
  }
  if (status.feedStatus === 'STALE') {
    return {
      label: 'STALE (LAST GOOD COPY)',
      bg: 'var(--warn-bg)',
      fg: 'var(--warn)',
      border: 'var(--warn-border)',
      Icon: AlertTriangle,
    };
  }
  return {
    label: 'CURRENT',
    bg: 'var(--live-bg)',
    fg: 'var(--live)',
    border: 'var(--live-border)',
    Icon: Activity,
  };
}

function getLifecycleBadge(state: IncidentLifecycleState): {
  label: string;
  bg: string;
  fg: string;
  border: string;
} {
  switch (state) {
    case 'NEW':
      return {
        label: 'NEW',
        bg: 'var(--info-bg)',
        fg: 'var(--info)',
        border: 'var(--info-border)',
      };
    case 'ACTIVE':
      return {
        label: 'ACTIVE',
        bg: 'var(--error-bg)',
        fg: 'var(--error)',
        border: 'var(--error-border)',
      };
    case 'NOT_RETURNED':
      return {
        label: 'NOT RETURNED (UNKNOWN)',
        bg: 'var(--warn-bg)',
        fg: 'var(--warn)',
        border: 'var(--warn-border)',
      };
    case 'CLEARED_INFERRED':
    case 'EXPIRED':
      return {
        label: state === 'CLEARED_INFERRED' ? 'NO LONGER LISTED ACTIVE' : 'EXPIRED',
        bg: 'var(--unavail-bg)',
        fg: 'var(--unavail)',
        border: 'var(--unavail-border)',
      };
  }
}

function formatAgeAgo(unixSec: number | null): string {
  if (!unixSec) return 'unknown';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  const hrs = Math.floor(diff / 3600);
  const mins = Math.round((diff % 3600) / 60);
  return `${hrs}h ${mins}m ago`;
}

function formatIsoTime(iso: string | null): string {
  if (!iso) return 'Not yet recorded';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AlertsPage() {
  const [alerts, setAlerts] = useState<TransitAlert[]>([]);
  const [statusMessage, setStatusMessage] = useState('Loading verified feeds...');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [speeds, setSpeeds] = useState<TrafficSpeedSummary | null>(null);
  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);

  // Phase 5: Incident Poller Freshness (5 indicators), Stored Incidents & Gated Replay
  const [feedStatus, setFeedStatus] = useState<IncidentFeedFreshnessStatus | null>(null);
  const [storedIncidents, setStoredIncidents] = useState<StoredIncidentRecord[]>([]);
  const [replayEnabled, setReplayEnabled] = useState(false);
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayNote, setReplayNote] = useState<string | null>(null);
  const [showCleared, setShowCleared] = useState(true);

  const loadData = useCallback(() => {
    setLoading(true);
    setError(null);

    Promise.all([
      fetch('/api/alerts').then(async (r) => {
        if (!r.ok) throw new Error('Failed to load alerts feed');
        return r.json() as Promise<{
          alerts: TransitAlert[];
          statusMessage: string;
          speeds: TrafficSpeedSummary;
        }>;
      }),
      fetch('/api/weather')
        .then((r) => (r.ok ? (r.json() as Promise<WeatherAdvisory>) : null))
        .catch(() => null),
      fetch('/api/incidents/feed-status')
        .then((r) => (r.ok ? (r.json() as Promise<IncidentFeedFreshnessStatus>) : null))
        .catch(() => null),
      fetch('/api/incidents?include_cleared=true&include_replay=true&limit=100')
        .then((r) =>
          r.ok
            ? (r.json() as Promise<{ incidents: StoredIncidentRecord[] }>)
            : null
        )
        .catch(() => null),
      fetch('/api/health')
        .then((r) => (r.ok ? (r.json() as Promise<{ replayEnabled?: boolean }>) : null))
        .catch(() => null),
    ])
      .then(([alertsData, weatherData, incidentStatusData, storedData, healthData]) => {
        setAlerts(alertsData.alerts || []);
        setStatusMessage(alertsData.statusMessage || '');
        setSpeeds(alertsData.speeds || null);
        if (weatherData) setWeather(weatherData);
        if (incidentStatusData) setFeedStatus(incidentStatusData);
        if (storedData?.incidents) setStoredIncidents(storedData.incidents);
        if (healthData && typeof healthData.replayEnabled === 'boolean') {
          setReplayEnabled(healthData.replayEnabled);
        }
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Failed to load alerts');
        setStatusMessage('Alerts feed temporarily unavailable');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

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
      setReplayNote('Injected REPLAY — not live Chennai historical disruption fixtures (21G / 47D).');
      loadData();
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
      setReplayNote(
        'Simulated 2 qualifying fresh REPLAY polls without incidents -> moved to CLEARED_INFERRED.'
      );
      loadData();
    } catch (e) {
      setReplayNote(e instanceof Error ? e.message : 'Replay clearance simulation error');
    } finally {
      setReplayBusy(false);
    }
  }

  async function handleClearReplay() {
    setReplayBusy(true);
    setReplayNote(null);
    try {
      await fetch('/api/dev/replay?city=chennai', { method: 'DELETE' });
      setReplayNote('Cleared REPLAY — not live fixtures.');
      loadData();
    } finally {
      setReplayBusy(false);
    }
  }

  const maxSpeed = speeds?.medianKmphByHour.length
    ? Math.max(...speeds.medianKmphByHour, 40)
    : 40;

  const feedBadge = getIncidentFeedBadge(feedStatus);
  const FeedBadgeIcon = feedBadge.Icon;

  const visibleStoredIncidents = storedIncidents.filter((inc) =>
    showCleared ? true : inc.lifecycleState !== 'CLEARED_INFERRED' && inc.lifecycleState !== 'EXPIRED'
  );

  const mapIncidentGeometries: MapIncidentOverlay[] = storedIncidents
    .filter((inc) => inc.lifecycleState !== 'CLEARED_INFERRED' && inc.lifecycleState !== 'EXPIRED')
    .map((inc) => ({
      id: inc.providerIncidentId,
      place: inc.place,
      agency: inc.agency,
      type: inc.type,
      text: inc.text,
      parsedGeometry: inc.parsedGeometry,
      isReplay: inc.isReplay,
    }));

  return (
    <div className="space-y-5">
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3" aria-labelledby="alerts-heading">
        <div>
          <h1
            id="alerts-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[28px] leading-[1.2] font-semibold tracking-tight"
          >
            Chennai Alerts, Road Speeds & Weather
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
            {statusMessage}
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="cw-btn-secondary min-h-[44px] px-4 text-sm inline-flex items-center gap-2 shrink-0"
        >
          <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Feeds</span>
        </button>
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
            onClick={loadData}
            className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* 5-Indicator Traffic Incident Feed Freshness Panel (§4.2) */}
      {feedStatus && (
        <section className="cw-card p-4 sm:p-5 space-y-3" aria-label="Traffic incident feed freshness indicators">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                Chennai Traffic Poller Status & 5-Indicator Freshness
              </h2>
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {feedStatus.statusLabel}
                {feedStatus.sourceUpdatedTs
                  ? ` · Source last changed ${formatAgeAgo(feedStatus.sourceUpdatedTs)}`
                  : ''}
              </p>
            </div>
            <span
              role="status"
              style={{
                backgroundColor: feedBadge.bg,
                color: feedBadge.fg,
                borderColor: feedBadge.border,
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[13px] font-mono font-semibold"
            >
              <FeedBadgeIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{feedBadge.label}</span>
            </span>
          </div>

          <div
            style={{ borderColor: 'var(--divider)' }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2.5 border-t text-[13px]"
          >
            <div className="cw-surface-subtle p-2.5">
              <div style={{ color: 'var(--muted)' }}>1. freshness.ok</div>
              <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold mt-0.5">
                {feedStatus.providerOk === null ? 'unknown' : String(feedStatus.providerOk)}
              </div>
            </div>
            <div className="cw-surface-subtle p-2.5">
              <div style={{ color: 'var(--muted)' }}>2. source_updated</div>
              <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold mt-0.5 tabular-nums">
                {formatIsoTime(feedStatus.sourceUpdatedIso)}
              </div>
            </div>
            <div className="cw-surface-subtle p-2.5">
              <div style={{ color: 'var(--muted)' }}>3. provider fetched</div>
              <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold mt-0.5 tabular-nums">
                {formatIsoTime(feedStatus.providerFetchedIso)}
              </div>
            </div>
            <div className="cw-surface-subtle p-2.5">
              <div style={{ color: 'var(--muted)' }}>4. last_successful_poll</div>
              <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold mt-0.5 tabular-nums">
                {formatIsoTime(feedStatus.lastSuccessfulPollIso)}
              </div>
            </div>
            <div className="cw-surface-subtle p-2.5">
              <div style={{ color: 'var(--muted)' }}>5. Tracked counts</div>
              <div style={{ color: 'var(--ink)' }} className="font-mono font-semibold mt-0.5 tabular-nums">
                {feedStatus.activeIncidentsCount} active · {feedStatus.notReturnedCount} unconfirmed
              </div>
            </div>
          </div>

          {feedStatus.sourceSilenceNotice ? (
            <p style={{ color: 'var(--muted)' }} className="text-[13px]">
              {feedStatus.sourceSilenceNotice}
            </p>
          ) : null}

          <p style={{ color: 'var(--muted)' }} className="text-[12px]">
            {feedStatus.attribution}
          </p>
        </section>
      )}

      {/* Gated REPLAY — not live Demo Controls (visible only when ENABLE_REPLAY=true) */}
      {replayEnabled && (
        <section
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
          }}
          className="border rounded-[10px] p-4 space-y-2.5"
          aria-label="Replay demonstration controls"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History style={{ color: 'var(--warn)' }} className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2 style={{ color: 'var(--warn)' }} className="text-sm font-semibold">
                REPLAY — not live (Historical Chennai Disruption Demo Controls)
              </h2>
            </div>
            <span
              style={{ color: 'var(--warn)', borderColor: 'var(--warn-border)' }}
              className="px-2 py-0.5 border rounded font-mono text-[12px] font-semibold"
            >
              ENABLE_REPLAY=true
            </span>
          </div>
          <p style={{ color: 'var(--ink)' }} className="text-[13px]">
            Uses real historical Chennai Traffic Police features (Victoria Hostel Rd / Pinjala Subramanian St) isolated under provider{' '}
            <code className="font-mono">reclaim_traffic_replay</code>. Never mixed with live Chennai alerts.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleInjectReplayDemo}
              className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Seed Chennai Historical Replay (21G / 47D)</span>
            </button>
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleSimulateReplayCleared}
              className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Simulate 2 Fresh Empty Polls (CLEARED_INFERRED)</span>
            </button>
            <button
              type="button"
              disabled={replayBusy}
              onClick={handleClearReplay}
              className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Replay Fixtures</span>
            </button>
          </div>
          {replayNote ? (
            <p style={{ color: 'var(--ink)' }} className="text-[13px] font-medium" role="status">
              {replayNote}
            </p>
          ) : null}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-4">
          {/* Lifecycle-Tracked Stored Incidents */}
          <section className="cw-card p-4 sm:p-5 space-y-3.5" aria-label="Tracked incident lifecycle store">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                Tracked Incident Lifecycle ({visibleStoredIncidents.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowCleared((p) => !p)}
                className="cw-btn-secondary min-h-[36px] px-3 text-[12px]"
              >
                {showCleared ? 'Hide Cleared/Expired' : 'Show Cleared/Expired'}
              </button>
            </div>

            {loading ? (
              <div className="space-y-2.5 animate-pulse">
                <div className="h-20 rounded-lg" style={{ backgroundColor: 'var(--surface-subtle)' }} />
              </div>
            ) : visibleStoredIncidents.length === 0 ? (
              <p style={{ color: 'var(--muted)' }} className="text-sm">
                No tracked incidents stored in the Chennai lifecycle store right now.
              </p>
            ) : (
              <div className="space-y-3">
                {visibleStoredIncidents.map((inc) => {
                  const lcBadge = getLifecycleBadge(inc.lifecycleState);
                  return (
                    <article
                      key={inc.id}
                      style={{
                        borderColor: inc.isReplay ? 'var(--warn-border)' : 'var(--divider)',
                        backgroundColor: 'var(--surface-subtle)',
                      }}
                      className="border rounded-lg p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <TriangleAlert
                            style={{ color: inc.isReplay ? 'var(--warn)' : 'var(--error)' }}
                            className="w-4 h-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span style={{ color: 'var(--ink)' }} className="font-semibold text-sm truncate">
                            {inc.place || inc.type}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {inc.isReplay ? (
                            <span
                              style={{
                                backgroundColor: 'var(--warn-bg)',
                                color: 'var(--warn)',
                                borderColor: 'var(--warn-border)',
                              }}
                              className="px-2 py-0.5 border rounded text-[11px] font-mono font-semibold"
                            >
                              REPLAY — not live
                            </span>
                          ) : null}
                          <span
                            style={{
                              backgroundColor: lcBadge.bg,
                              color: lcBadge.fg,
                              borderColor: lcBadge.border,
                            }}
                            className="px-2 py-0.5 border rounded text-[11px] font-mono font-semibold"
                          >
                            {lcBadge.label}
                          </span>
                        </div>
                      </div>

                      <p style={{ color: 'var(--ink)' }} className="text-sm whitespace-pre-line">
                        {inc.text}
                      </p>

                      <div
                        style={{ color: 'var(--muted)' }}
                        className="text-[12px] flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums"
                      >
                        <span>Type: {inc.type}</span>
                        <span>First seen (ours): {formatIsoTime(inc.firstSeenAt)}</span>
                        <span>Last seen: {formatIsoTime(inc.lastSeenAt)}</span>
                        {inc.normalizedRoutes.length > 0 ? (
                          <span>Routes: {inc.normalizedRoutes.join(', ')}</span>
                        ) : null}
                        {inc.parsedGeometry ? (
                          <span>Geometry: {inc.parsedGeometry.rawType}</span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span style={{ color: 'var(--muted)' }}>
                          {inc.lifecycleLabel} · Agency: {inc.agency}
                        </span>
                        {inc.sourceUrl ? (
                          <a
                            href={inc.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'var(--blue)' }}
                            className="inline-flex items-center gap-1 font-medium hover:underline"
                          >
                            <span>Source post</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="cw-card p-4 sm:p-5 space-y-3.5" aria-label="Active alerts list">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                Live Traffic & CMRL Service Alerts ({alerts.length})
              </h2>
              <StatusBadge status={alerts.length > 0 ? 'LIVE' : 'SCHEDULED'} />
            </div>

            {loading ? (
              <div className="space-y-3 animate-pulse">
                {[1, 2].map((n) => (
                  <div key={n} className="h-20 rounded-lg" style={{ backgroundColor: 'var(--surface-subtle)' }} />
                ))}
              </div>
            ) : alerts.length === 0 ? (
              <p style={{ color: 'var(--muted)' }} className="text-sm">
                No active traffic or transit disruption alerts reported by verified feeds right now.
              </p>
            ) : (
              <div className="space-y-3">
                {alerts.map((a) => {
                  const expanded = expandedAlertId === a.id;
                  const isLong = a.text.length > 160;
                  return (
                    <article
                      key={a.id}
                      style={{
                        borderColor: 'var(--error-border)',
                        backgroundColor: 'var(--surface-subtle)',
                      }}
                      className="border rounded-lg p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <TriangleAlert
                            style={{ color: 'var(--error)' }}
                            className="w-4 h-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span style={{ color: 'var(--ink)' }} className="font-semibold text-sm">
                            {a.place}
                          </span>
                        </div>
                        <span
                          style={{
                            color: 'var(--error)',
                            backgroundColor: 'var(--error-bg)',
                            borderColor: 'var(--error-border)',
                          }}
                          className="px-2 py-0.5 border rounded text-[13px] font-mono font-semibold"
                        >
                          {a.alertType}
                        </span>
                      </div>

                      <p style={{ color: 'var(--ink)' }} className="text-sm whitespace-pre-line">
                        {expanded || !isLong ? a.text : `${a.text.slice(0, 160)}...`}
                      </p>

                      {isLong && (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setExpandedAlertId(expanded ? null : a.id)}
                          style={{ color: 'var(--blue)' }}
                          className="min-h-[36px] text-[13px] font-medium inline-flex items-center gap-1 hover:underline"
                        >
                          <span>{expanded ? 'Show less' : 'Read full alert'}</span>
                          {expanded ? (
                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}

                      <div
                        style={{ color: 'var(--muted)' }}
                        className="text-[13px] flex flex-wrap items-center gap-x-3 gap-y-1"
                      >
                        <span>Agency: {a.agency}</span>
                        {a.routeIds.length > 0 ? (
                          <span className="font-mono tabular-nums">
                            Routes: {a.routeIds.slice(0, 12).join(', ')}
                            {a.routeIds.length > 12 ? ` (+${a.routeIds.length - 12})` : ''}
                          </span>
                        ) : null}
                        {a.sourceUrl ? (
                          <a
                            href={a.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: 'var(--blue)' }}
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            <span>Source</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {weather && (
            <section className="cw-card p-4 sm:p-5 space-y-2.5" aria-label="Open-Meteo weather advisory">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                  Open-Meteo Rain Advisory
                </h2>
                <StatusBadge status={weather.status} source={weather.source} />
              </div>
              <p style={{ color: 'var(--ink)' }} className="text-sm">
                {weather.advisoryText}
              </p>
              <div
                style={{ color: 'var(--ink)', borderColor: 'var(--divider)' }}
                className="grid grid-cols-3 gap-3 pt-2 border-t text-[13px] font-mono tabular-nums"
              >
                <div>Temp: {weather.temperatureC ?? '--'}°C</div>
                <div>Rain now: {weather.rainMm ?? 0} mm</div>
                <div>4h Max Prob: {weather.nextHoursMaxPrecipProb ?? '--'}%</div>
              </div>
            </section>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <TransitMap
            alerts={alerts}
            incidentGeometries={mapIncidentGeometries}
            showRealtime={false}
            showAlerts={true}
            heightClass="h-[360px]"
          />

          {speeds && (
            <section className="cw-card p-4 sm:p-5 space-y-3.5" aria-label="Hourly fleet speeds">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                    MTC Bus Fleet Speeds by Hour (IST)
                  </h2>
                  <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                    {speeds.source}
                  </p>
                </div>
                <StatusBadge
                  status={speeds.status}
                  detail={
                    speeds.medianKmphNow !== null ? `Now: ${speeds.medianKmphNow} km/h` : null
                  }
                />
              </div>

              {speeds.medianKmphByHour.length === 24 ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-12 gap-1.5 items-end h-32 pt-2">
                    {speeds.medianKmphByHour.map((spd, hr) => (
                      <div key={hr} className="flex flex-col items-center gap-1 h-full justify-end">
                        <div
                          title={`${String(hr).padStart(2, '0')}:00 — ${spd} km/h`}
                          style={{
                            height: `${Math.max(10, Math.round((spd / maxSpeed) * 100))}%`,
                            backgroundColor: 'var(--blue)',
                          }}
                          className="w-full rounded-t-sm"
                        />
                        {hr % 4 === 0 ? (
                          <span
                            style={{ color: 'var(--muted)' }}
                            className="text-[13px] font-mono tabular-nums"
                          >
                            {hr}h
                          </span>
                        ) : (
                          <span className="text-[13px] text-transparent select-none" aria-hidden="true">
                            .
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p style={{ color: 'var(--muted)' }} className="text-sm">
                  Hourly speed distribution unavailable.
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
