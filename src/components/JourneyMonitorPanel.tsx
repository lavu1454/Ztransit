import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Footprints,
  PauseCircle,
  PlayCircle,
  Radio,
  RotateCcw,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  AlternativeVerificationResponse,
  ImpactAssessmentRecord,
  IncidentFeedFreshnessStatus,
  JourneyOption,
  LocationCandidate,
  MonitoredJourneySnapshot,
  MonitoredJourneyState,
  SupportedLang,
  VerifiedAlternativeOption,
} from '../../shared/types.ts';
import { COPY } from '../i18n.ts';

const MONITOR_STORAGE_KEY = 'ztransit_monitor_session_v1';

interface SavedMonitorSession {
  token: string;
  journeyId: string;
  isReplay: boolean;
}

interface MonitorPanelProps {
  origin: LocationCandidate | null;
  destination: LocationCandidate | null;
  selectedJourney: JourneyOption | null;
  serviceDate: string;
  lang: SupportedLang;
  onAcceptedAlternative: (newOption: JourneyOption) => void;
  onMonitorAlertsChange?: (impacts: ImpactAssessmentRecord[], isMonitoring: boolean) => void;
}

function getJourneyStateBadge(state: MonitoredJourneyState): {
  label: string;
  bg: string;
  fg: string;
  border: string;
  Icon: typeof Clock;
} {
  switch (state) {
    case 'ACTIVE':
      return {
        label: 'ACTIVE MONITORING',
        bg: 'var(--live-bg)',
        fg: 'var(--live)',
        border: 'var(--live-border)',
        Icon: Radio,
      };
    case 'PLANNED':
      return {
        label: 'PLANNED (DORMANT)',
        bg: 'var(--info-bg)',
        fg: 'var(--info)',
        border: 'var(--info-border)',
        Icon: Clock,
      };
    case 'PAUSED':
      return {
        label: 'MONITORING PAUSED',
        bg: 'var(--warn-bg)',
        fg: 'var(--warn)',
        border: 'var(--warn-border)',
        Icon: PauseCircle,
      };
    case 'COMPLETED':
      return {
        label: 'COMPLETED',
        bg: 'var(--unavail-bg)',
        fg: 'var(--unavail)',
        border: 'var(--unavail-border)',
        Icon: CheckCircle2,
      };
    case 'CANCELLED':
    case 'EXPIRED':
      return {
        label: state,
        bg: 'var(--unavail-bg)',
        fg: 'var(--unavail)',
        border: 'var(--unavail-border)',
        Icon: XCircle,
      };
  }
}

function getFeedFreshnessBadge(feedStatus: IncidentFeedFreshnessStatus): {
  label: string;
  bg: string;
  fg: string;
  border: string;
  Icon: typeof Activity;
} {
  if (feedStatus.feedStatus === 'CURRENT') {
    return {
      label: 'FEED CURRENT',
      bg: 'var(--live-bg)',
      fg: 'var(--live)',
      border: 'var(--live-border)',
      Icon: Activity,
    };
  }
  if (feedStatus.feedStatus === 'STALE') {
    return {
      label: 'FEED STALE (LAST GOOD COPY)',
      bg: 'var(--warn-bg)',
      fg: 'var(--warn)',
      border: 'var(--warn-border)',
      Icon: AlertTriangle,
    };
  }
  return {
    label: 'FEED UNAVAILABLE',
    bg: 'var(--error-bg)',
    fg: 'var(--error)',
    border: 'var(--error-border)',
    Icon: WifiOff,
  };
}

function formatLocalTime(iso: string | null | undefined): string {
  if (!iso) return 'not yet recorded';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function JourneyMonitorPanel({
  origin,
  destination,
  selectedJourney,
  serviceDate,
  lang,
  onAcceptedAlternative,
  onMonitorAlertsChange,
}: MonitorPanelProps) {
  const t = COPY[lang].monitor;
  const consentCheckboxId = useId();

  const [session, setSession] = useState<SavedMonitorSession | null>(() => {
    try {
      const raw = localStorage.getItem(MONITOR_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SavedMonitorSession>;
      if (parsed.token && parsed.journeyId) {
        return {
          token: parsed.token,
          journeyId: parsed.journeyId,
          isReplay: Boolean(parsed.isReplay),
        };
      }
      return null;
    } catch {
      return null;
    }
  });

  const [snapshot, setSnapshot] = useState<MonitoredJourneySnapshot | null>(null);
  const [attribution, setAttribution] = useState<string>(
    'Traffic alerts via Reclaim City (reclaimchennai.city) sourced from Greater Chennai Traffic Police (@ChennaiTraffic) and MTC (@MtcChennai)'
  );
  const [consentChecked, setConsentChecked] = useState(false);
  const [replayEnabled, setReplayEnabled] = useState(false);
  const [loadingMonitor, setLoadingMonitor] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [streamConnected, setStreamConnected] = useState(false);
  const [offline, setOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  // Alternatives panel state
  const [altsOpen, setAltsOpen] = useState(false);
  const [altsLoading, setAltsLoading] = useState(false);
  const [altsError, setAltsError] = useState<string | null>(null);
  const [altsData, setAltsData] = useState<AlternativeVerificationResponse | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const onMonitorAlertsChangeRef = useRef(onMonitorAlertsChange);
  onMonitorAlertsChangeRef.current = onMonitorAlertsChange;

  const persistSession = useCallback((next: SavedMonitorSession | null) => {
    setSession(next);
    try {
      if (next) {
        localStorage.setItem(MONITOR_STORAGE_KEY, JSON.stringify(next));
      } else {
        localStorage.removeItem(MONITOR_STORAGE_KEY);
      }
    } catch {
      // ignore storage failure
    }
  }, []);

  // Track browser online/offline
  useEffect(() => {
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Check if gated replay demo is enabled
  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { replayEnabled?: boolean } | null) => {
        if (d && typeof d.replayEnabled === 'boolean') {
          setReplayEnabled(d.replayEnabled);
        }
      })
      .catch(() => null);
  }, []);

  // Fetch impacts for active token
  const refreshImpacts = useCallback(
    async (token: string) => {
      setLoadingMonitor(true);
      try {
        const res = await fetch(`/api/monitor/${encodeURIComponent(token)}/impacts`);
        if (res.status === 404) {
          persistSession(null);
          setSnapshot(null);
          onMonitorAlertsChangeRef.current?.([], false);
          setMonitorError('Previous monitored journey session expired or was removed.');
          return;
        }
        if (!res.ok) {
          throw new Error(`Unable to refresh monitoring (${res.status})`);
        }
        const data = (await res.json()) as MonitoredJourneySnapshot & { attribution?: string };
        setSnapshot(data);
        if (data.attribution) setAttribution(data.attribution);
        setMonitorError(null);
        onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
      } catch (err) {
        setMonitorError(
          err instanceof Error ? err.message : 'Unable to reach monitoring service right now.'
        );
      } finally {
        setLoadingMonitor(false);
      }
    },
    [persistSession]
  );

  // Initial load + SSE connection with reconnect + 60s fallback polling when SSE is closed
  useEffect(() => {
    if (!session?.token) {
      setSnapshot(null);
      setStreamConnected(false);
      onMonitorAlertsChangeRef.current?.([], false);
      return;
    }

    const token = session.token;
    refreshImpacts(token);

    let fallbackTimer: number | null = null;
    let closed = false;

    const connectSse = () => {
      if (closed || typeof EventSource === 'undefined') return;
      const es = new EventSource(`/api/monitor/${encodeURIComponent(token)}/stream`);
      sseRef.current = es;

      const handleEvt = (ev: MessageEvent) => {
        try {
          const parsed = JSON.parse(ev.data) as { data?: MonitoredJourneySnapshot };
          if (parsed?.data?.journey) {
            setSnapshot(parsed.data);
            setMonitorError(null);
            onMonitorAlertsChangeRef.current?.(parsed.data.impacts || [], true);
          }
        } catch {
          // fallback re-fetch on malformed frame
          refreshImpacts(token);
        }
      };

      es.addEventListener('connected', (ev) => {
        setStreamConnected(true);
        handleEvt(ev as MessageEvent);
      });
      es.addEventListener('journey:updated', (ev) => handleEvt(ev as MessageEvent));
      es.addEventListener('impact:updated', (ev) => handleEvt(ev as MessageEvent));
      es.addEventListener('incident:lifecycle', (ev) => handleEvt(ev as MessageEvent));

      es.onerror = () => {
        setStreamConnected(false);
        es.close();
        sseRef.current = null;
        // Re-fetch /impacts to recover any missed events during disconnect
        if (!closed) {
          refreshImpacts(token);
        }
      };
    };

    connectSse();

    fallbackTimer = window.setInterval(() => {
      if (!closed && (!sseRef.current || sseRef.current.readyState === EventSource.CLOSED)) {
        refreshImpacts(token);
        connectSse();
      }
    }, 60_000);

    return () => {
      closed = true;
      if (sseRef.current) {
        sseRef.current.close();
        sseRef.current = null;
      }
      if (fallbackTimer !== null) {
        clearInterval(fallbackTimer);
      }
      setStreamConnected(false);
    };
  }, [session?.token, refreshImpacts]);

  async function handleStartMonitoring(isReplay: boolean) {
    if (!selectedJourney || !origin || !destination || !consentChecked) return;
    setActionBusy(true);
    setMonitorError(null);
    setAltsOpen(false);
    setAltsData(null);

    try {
      const res = await fetch('/api/monitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consentAccepted: true,
          origin,
          destination,
          option: selectedJourney,
          serviceDate,
          isReplay,
        }),
      });
      const data = (await res.json()) as (MonitoredJourneySnapshot & {
        token?: string;
        attribution?: string;
        error?: string;
      });
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Could not start journey monitoring');
      }
      setSnapshot(data);
      if (data.attribution) setAttribution(data.attribution);
      persistSession({
        token: data.token,
        journeyId: data.journey.id,
        isReplay: data.journey.isReplay,
      });
      onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Failed to start monitoring');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleControl(action: 'pause' | 'resume' | 'cancel' | 'dismiss' | 'boarded', legIndex?: number) {
    if (!session?.token) return;
    setActionBusy(true);
    setMonitorError(null);
    try {
      const res = await fetch(`/api/monitor/${encodeURIComponent(session.token)}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: action === 'boarded' ? JSON.stringify({ legIndex }) : JSON.stringify({}),
      });
      const data = (await res.json()) as MonitoredJourneySnapshot & { error?: string };
      if (!res.ok) throw new Error(data.error || `Action ${action} failed`);
      setSnapshot(data);
      onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Monitoring action failed');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDeleteJourney() {
    if (!session?.token) return;
    setActionBusy(true);
    setMonitorError(null);
    try {
      await fetch(`/api/monitor/${encodeURIComponent(session.token)}`, {
        method: 'DELETE',
      });
    } finally {
      persistSession(null);
      setSnapshot(null);
      setAltsOpen(false);
      setAltsData(null);
      setActionBusy(false);
      onMonitorAlertsChangeRef.current?.([], false);
    }
  }

  async function handleFetchAlternatives() {
    if (!session?.token) return;
    setAltsOpen(true);
    setAltsLoading(true);
    setAltsError(null);
    try {
      const res = await fetch(`/api/monitor/${encodeURIComponent(session.token)}/alternatives`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as AlternativeVerificationResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not evaluate alternative journeys');
      }
      setAltsData(data);
    } catch (err) {
      setAltsError(err instanceof Error ? err.message : 'Alternative lookup failed');
    } finally {
      setAltsLoading(false);
    }
  }

  async function handleAcceptAlternative(alt: VerifiedAlternativeOption) {
    if (!session?.token) return;
    setActionBusy(true);
    setMonitorError(null);
    try {
      const res = await fetch(`/api/monitor/${encodeURIComponent(session.token)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ option: alt.option }),
      });
      const data = (await res.json()) as MonitoredJourneySnapshot & {
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Failed to switch to accepted alternative');
      }
      persistSession({
        token: data.token,
        journeyId: data.journey.id,
        isReplay: data.journey.isReplay,
      });
      setSnapshot(data);
      setAltsOpen(false);
      setAltsData(null);
      onAcceptedAlternative(alt.option);
      onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Accept failed');
    } finally {
      setActionBusy(false);
    }
  }

  if (!selectedJourney && !snapshot) {
    return null;
  }

  // Case 1: Not yet monitoring -> Show explicit consent & start action
  if (!snapshot || !session) {
    if (!selectedJourney) return null;
    return (
      <section
        style={{
          backgroundColor: 'var(--surface-subtle)',
          borderColor: 'var(--divider)',
        }}
        className="border rounded-lg p-3.5 space-y-3"
        aria-label="Journey disruption monitoring opt-in"
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert style={{ color: 'var(--blue)' }} className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h3 style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
              {t.consentTitle}
            </h3>
            <p style={{ color: 'var(--muted)' }} className="text-[13px] leading-snug">
              {t.consentExplain}
            </p>
          </div>
        </div>

        <label
          htmlFor={consentCheckboxId}
          style={{ color: 'var(--ink)' }}
          className="flex items-start gap-2.5 text-[13px] cursor-pointer select-none"
        >
          <input
            id={consentCheckboxId}
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="w-4 h-4 mt-0.5 rounded shrink-0"
          />
          <span>I agree to store this itinerary temporarily in this browser and server session for disruption monitoring.</span>
        </label>

        {monitorError ? (
          <p role="alert" style={{ color: 'var(--error)' }} className="text-[13px]">
            {monitorError}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!consentChecked || actionBusy}
            onClick={() => handleStartMonitoring(false)}
            className="cw-btn-primary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2"
          >
            <Radio className="w-4 h-4" aria-hidden="true" />
            <span>{actionBusy ? 'Starting...' : t.startMonitoring}</span>
          </button>

          {replayEnabled ? (
            <button
              type="button"
              disabled={!consentChecked || actionBusy}
              onClick={() => handleStartMonitoring(true)}
              className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-2"
            >
              <Clock className="w-4 h-4" aria-hidden="true" />
              <span>{t.startReplayDemo}</span>
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  // Case 2: Active/Saved monitored journey snapshot
  const j = snapshot.journey;
  const stateBadge = getJourneyStateBadge(j.state);
  const StateIcon = stateBadge.Icon;
  const feedBadge = getFeedFreshnessBadge(snapshot.feedStatus);
  const FeedIcon = feedBadge.Icon;
  const banner = snapshot.consolidatedBanner;
  const passengerImpacts = snapshot.impacts.filter((i) => i.confidence !== 'LOW');
  const busLegs = j.itinerary.legs
    .map((leg, idx) => ({ leg, idx }))
    .filter(({ leg }) => leg.mode === 'BUS');

  return (
    <section
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: banner ? 'var(--error-border)' : 'var(--divider)',
      }}
      className="border rounded-lg p-3.5 space-y-3"
      aria-label="Monitored journey status"
    >
      {/* Header status strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            style={{
              backgroundColor: stateBadge.bg,
              color: stateBadge.fg,
              borderColor: stateBadge.border,
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[12px] font-mono font-semibold"
          >
            <StateIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {stateBadge.label} · v{j.version}
            </span>
          </span>

          <span
            style={{
              backgroundColor: feedBadge.bg,
              color: feedBadge.fg,
              borderColor: feedBadge.border,
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[12px] font-mono font-semibold"
          >
            <FeedIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{feedBadge.label}</span>
          </span>

          {j.isReplay ? (
            <span
              style={{
                backgroundColor: 'var(--warn-bg)',
                color: 'var(--warn)',
                borderColor: 'var(--warn-border)',
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[12px] font-mono font-semibold"
            >
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t.replayLabel}</span>
            </span>
          ) : null}
        </div>

        <span style={{ color: 'var(--muted)' }} className="text-[12px] font-mono tabular-nums">
          {offline ? 'Offline' : streamConnected ? 'Live stream connected' : '60s polling backup'}
        </span>
      </div>

      {/* Offline / Stale / Future Dormant / Silence notices */}
      {offline ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
            color: 'var(--warn)',
          }}
          className="border rounded-lg p-2.5 text-[13px] flex items-center gap-2"
        >
          <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>You are offline — showing last received disruption check until connection returns.</span>
        </div>
      ) : null}

      {j.state === 'PLANNED' ? (
        <div
          style={{
            backgroundColor: 'var(--info-bg)',
            borderColor: 'var(--info-border)',
            color: 'var(--info)',
          }}
          className="border rounded-lg p-3 text-[13px]"
        >
          Scheduled for {j.serviceDate} ({j.itinerary.leaveTime} → {j.itinerary.arriveTime}). Monitoring is dormant until 45 minutes before departure; no current disruption alerts are raised early.
        </div>
      ) : null}

      {snapshot.feedStatus.sourceSilenceNotice && j.state === 'ACTIVE' && !banner ? (
        <p style={{ color: 'var(--muted)' }} className="text-[13px]">
          {snapshot.feedStatus.sourceSilenceNotice}
        </p>
      ) : null}

      {monitorError ? (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--error-bg)',
            borderColor: 'var(--error-border)',
            color: 'var(--error)',
          }}
          className="border rounded-lg p-2.5 text-[13px] flex items-center justify-between gap-2"
        >
          <span>{monitorError}</span>
          <button
            type="button"
            onClick={() => refreshImpacts(session.token)}
            className="underline font-medium shrink-0"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Consolidated Disruption Banner (§4.10 plain language) */}
      {banner ? (
        <div
          role="alert"
          style={{
            backgroundColor: banner.impactLabel.includes('usable') ? 'var(--info-bg)' : 'var(--error-bg)',
            borderColor: banner.impactLabel.includes('usable') ? 'var(--info-border)' : 'var(--error-border)',
          }}
          className="border rounded-lg p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <TriangleAlert
                style={{
                  color: banner.impactLabel.includes('usable') ? 'var(--info)' : 'var(--error)',
                }}
                className="w-5 h-5 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <div
                  style={{
                    color: banner.impactLabel.includes('usable') ? 'var(--info)' : 'var(--error)',
                  }}
                  className="text-sm font-semibold"
                >
                  {banner.title}
                </div>
                <div style={{ color: 'var(--ink)' }} className="text-[13px]">
                  {banner.subtitle}
                </div>
              </div>
            </div>
            {banner.replayLabel ? (
              <span
                style={{
                  backgroundColor: 'var(--warn-bg)',
                  color: 'var(--warn)',
                  borderColor: 'var(--warn-border)',
                }}
                className="px-2 py-0.5 rounded border text-[12px] font-mono font-semibold shrink-0"
              >
                {banner.replayLabel}
              </span>
            ) : null}
          </div>

          <div
            style={{ color: 'var(--ink)' }}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium tabular-nums"
          >
            <span>Impact: {banner.impactLabel}</span>
            <span>·</span>
            <span>{banner.delayLabel || t.delayUnknown}</span>
            <span>·</span>
            <span style={{ color: 'var(--muted)' }}>
              Source updated {formatLocalTime(banner.incidentUpdatedIso)}
            </span>
          </div>

          {banner.followUpMessage ? (
            <p style={{ color: 'var(--warn)' }} className="text-[13px] font-medium">
              {banner.followUpMessage}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2 pt-1">
            {!banner.impactLabel.includes('usable') ? (
              <button
                type="button"
                disabled={actionBusy || altsLoading}
                onClick={handleFetchAlternatives}
                className="cw-btn-primary min-h-[40px] px-3.5 text-[13px] inline-flex items-center gap-1.5"
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
                <span>{altsLoading ? 'Checking...' : t.viewAlternatives}</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => {
                setAltsOpen(false);
              }}
              className="cw-btn-secondary min-h-[40px] px-3 text-[13px]"
            >
              {t.keepOriginal}
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleControl('dismiss')}
              className="cw-btn-secondary min-h-[40px] px-3 text-[13px]"
            >
              {t.dismiss}
            </button>
          </div>
        </div>
      ) : j.state === 'ACTIVE' ? (
        <div
          style={{
            backgroundColor: 'var(--live-bg)',
            borderColor: 'var(--live-border)',
            color: 'var(--live)',
          }}
          className="border rounded-lg p-3 text-[13px] flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>No reported incidents currently match your remaining bus legs.</span>
          </span>
          <button
            type="button"
            disabled={altsLoading}
            onClick={handleFetchAlternatives}
            style={{ color: 'var(--blue)' }}
            className="text-[13px] font-medium hover:underline shrink-0"
          >
            Check alternatives
          </button>
        </div>
      ) : null}

      {/* Original vs Verified Alternatives Comparison Drawer (§4.8 + §4.10) */}
      {altsOpen ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3.5 space-y-3"
          aria-label="Alternative journey comparison"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                Alternative Options vs Original ({j.itinerary.leaveTime} → {j.itinerary.arriveTime})
              </h4>
              {altsData ? (
                <p style={{ color: 'var(--muted)' }} className="text-[12px]">
                  {altsData.replanOrigin.note}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setAltsOpen(false)}
              className="cw-btn-secondary min-h-[36px] px-2.5 text-[12px]"
            >
              Close
            </button>
          </div>

          {altsLoading ? (
            <div className="space-y-2 animate-pulse">
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {t.checkingAlternatives}
              </p>
              <div className="h-16 rounded-md" style={{ backgroundColor: 'var(--surface)' }} />
              <div className="h-16 rounded-md" style={{ backgroundColor: 'var(--surface)' }} />
            </div>
          ) : altsError ? (
            <div
              role="alert"
              style={{
                backgroundColor: 'var(--error-bg)',
                borderColor: 'var(--error-border)',
                color: 'var(--error)',
              }}
              className="border rounded-md p-3 text-[13px] flex items-center justify-between gap-2"
            >
              <span>{altsError}</span>
              <button
                type="button"
                onClick={handleFetchAlternatives}
                className="cw-btn-secondary min-h-[36px] px-2.5 text-[12px] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : altsData ? (
            <div className="space-y-3">
              {altsData.alternatives.length === 0 ? (
                <div
                  style={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="border rounded-md p-3 space-y-1.5 text-[13px]"
                >
                  <p style={{ color: 'var(--ink)' }} className="font-medium">
                    {altsData.keptOriginalReason || 'No cleaner verified alternative found; keeping original journey.'}
                  </p>
                  <p style={{ color: 'var(--muted)' }} className="font-mono text-[12px] tabular-nums">
                    Checked {altsData.candidatesChecked} candidate(s) across {altsData.plannerCallsUsed} query(ies) · {altsData.rejectedCount} rejected due to incident overlap.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {altsData.alternatives.map((alt, idx) => (
                    <AlternativeCard
                      key={`alt-${alt.option.journeyId}-${idx}`}
                      alt={alt}
                      actionBusy={actionBusy}
                      acceptLabel={t.acceptAlternative}
                      keepLabel={t.keepOriginal}
                      onAccept={() => handleAcceptAlternative(alt)}
                      onKeepOriginal={() => setAltsOpen(false)}
                    />
                  ))}
                </div>
              )}

              {altsData.uncertainAlternatives.length > 0 ? (
                <div className="space-y-2 pt-1">
                  <div style={{ color: 'var(--warn)' }} className="text-[12px] font-semibold">
                    Unverified / Feed-Stale Options (verify at stop before boarding)
                  </div>
                  {altsData.uncertainAlternatives.map((alt, idx) => (
                    <AlternativeCard
                      key={`unc-${alt.option.journeyId}-${idx}`}
                      alt={alt}
                      actionBusy={actionBusy}
                      acceptLabel={t.acceptAlternative}
                      keepLabel={t.keepOriginal}
                      onAccept={() => handleAcceptAlternative(alt)}
                      onKeepOriginal={() => setAltsOpen(false)}
                    />
                  ))}
                </div>
              ) : null}

              {altsData.rejectedReasons.length > 0 ? (
                <details className="text-[12px]">
                  <summary style={{ color: 'var(--muted)' }} className="cursor-pointer font-medium">
                    Why {altsData.rejectedReasons.length} candidate route(s) were rejected
                  </summary>
                  <ul className="mt-1.5 space-y-1 pl-4 list-disc" style={{ color: 'var(--muted)' }}>
                    {altsData.rejectedReasons.slice(0, 6).map((rej, i) => (
                      <li key={i}>
                        <strong>{rej.routeSummary}:</strong> {rej.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Boarded / Pause / Resume / Delete controls */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {busLegs.map(({ leg, idx }) => {
          const alreadyPassed =
            j.boardedLegIndex !== null && idx <= j.boardedLegIndex;
          return (
            <button
              key={`board-${leg.legId}`}
              type="button"
              disabled={actionBusy || alreadyPassed || j.state !== 'ACTIVE'}
              onClick={() => handleControl('boarded', idx)}
              className="cw-btn-secondary min-h-[38px] px-3 text-[12px] inline-flex items-center gap-1.5"
            >
              <Bus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {alreadyPassed
                  ? `Boarded ${leg.routeShortName}`
                  : `${t.boardedLeg} ${leg.routeShortName}`}
              </span>
            </button>
          );
        })}

        {j.state === 'PAUSED' ? (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => handleControl('resume')}
            className="cw-btn-secondary min-h-[38px] px-3 text-[12px] inline-flex items-center gap-1.5"
          >
            <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.resumeMonitoring}</span>
          </button>
        ) : j.state === 'ACTIVE' || j.state === 'PLANNED' ? (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => handleControl('pause')}
            className="cw-btn-secondary min-h-[38px] px-3 text-[12px] inline-flex items-center gap-1.5"
          >
            <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t.pauseMonitoring}</span>
          </button>
        ) : null}

        <button
          type="button"
          disabled={actionBusy}
          onClick={handleDeleteJourney}
          style={{ color: 'var(--error)' }}
          className="cw-btn-secondary min-h-[38px] px-3 text-[12px] inline-flex items-center gap-1.5"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t.deleteJourney}</span>
        </button>

        <button
          type="button"
          onClick={() => setDetailsOpen((p) => !p)}
          style={{ color: 'var(--blue)' }}
          className="min-h-[38px] px-2 text-[12px] font-medium inline-flex items-center gap-1 ml-auto hover:underline"
        >
          <span>{t.detailsToggle}</span>
          {detailsOpen ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Expandable 5-Indicator Freshness & Evidence Drawer (§4.2 + §4.10) */}
      {detailsOpen ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3 space-y-2.5 text-[12px]"
        >
          <div style={{ color: 'var(--ink)' }} className="font-semibold">
            Feed Freshness Indicators & Attribution
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono tabular-nums" style={{ color: 'var(--muted)' }}>
            <div>1. freshness.ok: {snapshot.feedStatus.providerOk === null ? 'unknown' : String(snapshot.feedStatus.providerOk)}</div>
            <div>2. source_updated: {snapshot.feedStatus.sourceUpdatedIso || 'n/a'}</div>
            <div>3. provider fetched: {snapshot.feedStatus.providerFetchedIso || 'n/a'}</div>
            <div>4. last_successful_poll: {snapshot.feedStatus.lastSuccessfulPollIso || 'n/a'}</div>
            <div>5. first_seen_at (incident): {passengerImpacts[0]?.incidentFirstSeenAt || 'n/a'}</div>
            <div>Expires at: {j.expiresAt}</div>
          </div>

          {passengerImpacts.length > 0 ? (
            <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div style={{ color: 'var(--ink)' }} className="font-semibold">
                Matched Incident Evidence ({passengerImpacts.length})
              </div>
              {passengerImpacts.map((imp) => (
                <div
                  key={imp.id}
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--divider)' }}
                  className="border rounded p-2 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong style={{ color: 'var(--ink)' }}>
                      {imp.incidentPlace} ({imp.confidence})
                    </strong>
                    <span style={{ color: 'var(--muted)' }}>{imp.incidentLifecycleLabel}</span>
                  </div>
                  <p style={{ color: 'var(--ink)' }}>{imp.summary}</p>
                  <p style={{ color: 'var(--muted)' }} className="font-mono">
                    {imp.evidence.positionNote} · Geometry dist:{' '}
                    {imp.evidence.minDistanceMeters !== null
                      ? `${imp.evidence.minDistanceMeters} m`
                      : 'n/a'}{' '}
                    · Route match: {imp.evidence.routeMatched ? 'yes' : 'no'}
                  </p>
                  {imp.incidentSourceUrl ? (
                    <a
                      href={imp.incidentSourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: 'var(--blue)' }}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      <span>Original source post</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          <p style={{ color: 'var(--muted)' }}>
            {attribution}
            {loadingMonitor ? ' · Refreshing...' : ''}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function AlternativeCard({
  alt,
  actionBusy,
  acceptLabel,
  keepLabel,
  onAccept,
  onKeepOriginal,
}: {
  alt: VerifiedAlternativeOption;
  actionBusy: boolean;
  acceptLabel: string;
  keepLabel: string;
  onAccept: () => void;
  onKeepOriginal: () => void;
}) {
  const opt = alt.option;
  const deltaText =
    alt.deltaMinutesVsOriginal === 0
      ? 'Same arrival time'
      : alt.deltaMinutesVsOriginal > 0
        ? `+${alt.deltaMinutesVsOriginal} min vs original`
        : `${alt.deltaMinutesVsOriginal} min earlier`;

  return (
    <div
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: 'var(--divider)',
      }}
      className="border rounded-md p-3 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div style={{ color: 'var(--ink)' }} className="font-mono text-sm font-semibold tabular-nums">
          {opt.leaveTime} → {opt.arriveTime} ({opt.totalMin} min)
        </div>
        <span
          style={{
            color: alt.deltaMinutesVsOriginal <= 0 ? 'var(--live)' : 'var(--warn)',
          }}
          className="font-mono text-[13px] font-semibold tabular-nums"
        >
          {deltaText}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {opt.legs.map((leg, i) => (
          <span key={`${leg.legId}-${i}`} className="inline-flex items-center gap-1 text-[12px] font-mono">
            {leg.mode === 'WALK' ? (
              <span style={{ color: 'var(--muted)' }} className="inline-flex items-center gap-1">
                <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                {leg.walkMin ?? 0}m
              </span>
            ) : (
              <span
                style={{ backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }}
                className="px-2 py-0.5 rounded font-semibold inline-flex items-center gap-1"
              >
                <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                {leg.routeShortName}
              </span>
            )}
            {i < opt.legs.length - 1 ? <span style={{ color: 'var(--muted)' }}>→</span> : null}
          </span>
        ))}
      </div>

      <div style={{ color: 'var(--muted)' }} className="text-[12px] flex flex-wrap gap-x-2.5 gap-y-1 tabular-nums">
        <span>Origin: {alt.replanOriginName}</span>
        <span>·</span>
        <span>{opt.changes} transfer(s)</span>
        <span>·</span>
        <span>Walk {opt.walkMin} min</span>
        {alt.isLaterDeparture ? (
          <>
            <span>·</span>
            <span style={{ color: 'var(--warn)' }} className="font-semibold">
              Later departure option
            </span>
          </>
        ) : null}
      </div>

      <div
        style={{
          color:
            alt.verificationStatus === 'NO_REPORTED_INCIDENT_FOUND' ? 'var(--live)' : 'var(--warn)',
        }}
        className="text-[12px] font-medium flex items-center gap-1.5"
      >
        {alt.verificationStatus === 'NO_REPORTED_INCIDENT_FOUND' ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{alt.verificationLabel}</span>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          disabled={actionBusy}
          onClick={onAccept}
          className="cw-btn-primary min-h-[38px] px-3 text-[13px]"
        >
          {acceptLabel}
        </button>
        <button
          type="button"
          disabled={actionBusy}
          onClick={onKeepOriginal}
          className="cw-btn-secondary min-h-[38px] px-3 text-[13px]"
        >
          {keepLabel}
        </button>
      </div>
    </div>
  );
}
