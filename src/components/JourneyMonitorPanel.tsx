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
  TrainFront,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  type PassengerExplanation,
  explainAlternativeCandidate,
  explainAlternativeCode,
  explainFeedStatus,
  explainRouteVerification,
  formatChennaiDateTime,
  formatChennaiTime,
  getSafeExternalUrl,
} from '../../shared/explanations.ts';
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
import { PassengerExplanationCard } from './PassengerExplanationCard.tsx';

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

function getJourneyStateMeta(
  state: MonitoredJourneyState,
  lang: SupportedLang
): {
  label: string;
  fg: string;
  Icon: typeof Clock;
} {
  const m = COPY[lang].monitor;
  switch (state) {
    case 'ACTIVE':
      return { label: m.stateActive, fg: 'var(--live)', Icon: Radio };
    case 'PLANNED':
      return { label: m.statePlanned, fg: 'var(--info)', Icon: Clock };
    case 'PAUSED':
      return { label: m.statePaused, fg: 'var(--warn)', Icon: PauseCircle };
    case 'COMPLETED':
      return { label: m.stateCompleted, fg: 'var(--unavail)', Icon: CheckCircle2 };
    case 'CANCELLED':
    case 'EXPIRED':
      return { label: m.stateEnded, fg: 'var(--unavail)', Icon: XCircle };
  }
}

function getFeedMeta(
  feedStatus: IncidentFeedFreshnessStatus,
  lang: SupportedLang
): {
  label: string;
  fg: string;
  Icon: typeof Activity;
} {
  const explained = explainFeedStatus(feedStatus.feedStatus, lang);
  if (feedStatus.feedStatus === 'CURRENT') {
    return { label: explained.shortLabel, fg: 'var(--live)', Icon: Activity };
  }
  if (feedStatus.feedStatus === 'STALE') {
    return { label: explained.shortLabel, fg: 'var(--warn)', Icon: AlertTriangle };
  }
  return { label: explained.shortLabel, fg: 'var(--error)', Icon: WifiOff };
}

function buildPrimaryMonitorExplanation(
  snapshot: MonitoredJourneySnapshot,
  lang: SupportedLang
): PassengerExplanation {
  const j = snapshot.journey;
  const banner = snapshot.consolidatedBanner;
  const ms = snapshot.multiSourceVerification;
  const feedDegraded = !j.isReplay && snapshot.feedStatus.feedStatus !== 'CURRENT';

  // Priority 1: Consolidated official monitored incident impact banner
  if (banner) {
    const isUsable = banner.impactLabel.includes('usable');
    const updatedTime = formatChennaiTime(banner.incidentUpdatedIso, lang);
    const passengerImpacts = snapshot.impacts.filter((i) => i.confidence !== 'LOW');
    const firstImpact = passengerImpacts[0];

    const evidenceItems = [
      {
        label: lang === 'ta' ? 'பாதிப்பு நிலை' : 'Impact assessment',
        value: banner.impactLabel,
      },
      {
        label: lang === 'ta' ? 'கூடுதல் பயண நேரம்' : 'Extra travel time',
        value: banner.delayLabel || COPY[lang].monitor.delayUnknown,
      },
      {
        label: lang === 'ta' ? 'அறிவிப்பு புதுப்பிப்பு' : 'Source updated',
        value: updatedTime,
      },
    ];

    if (ms && ms.speedAnomalyCount > 0) {
      evidenceItems.push({
        label: lang === 'ta' ? 'மெதுவான சாலைப் பகுதிகள்' : 'Slower road sections',
        value:
          lang === 'ta'
            ? `${ms.speedAnomalyCount} பகுதியில் மெதுவான போக்குவரத்து`
            : `${ms.speedAnomalyCount} slower road section${ms.speedAnomalyCount === 1 ? '' : 's'}`,
      });
    }
    if (ms && ms.busDeviationCount > 0) {
      evidenceItems.push({
        label: lang === 'ta' ? 'பேருந்து வழிமாற்ற அறிகுறி' : 'Bus detour signals',
        value:
          lang === 'ta'
            ? `${ms.busDeviationCount} பேருந்து வழிமாற்றம் (நேரலை GPS)`
            : `${ms.busDeviationCount} off-route bus signal${ms.busDeviationCount === 1 ? '' : 's'}`,
      });
    }

    const technicalDetails: string[] = [];
    if (firstImpact) {
      technicalDetails.push(
        `Match: ${firstImpact.confidence} · ${firstImpact.evidence.positionNote} · Route match: ${firstImpact.evidence.routeMatched ? 'yes' : 'no'}`
      );
    }
    if (ms) {
      technicalDetails.push(
        ...ms.checkedSources.map((s) => `${s.name}: ${s.status}${s.note ? ` (${s.note})` : ''}`)
      );
    }

    return {
      severity: isUsable ? 'info' : 'high',
      confidenceTier: ms?.confidenceTier === 'CONFIRMED' ? 'CONFIRMED' : 'REPORTED',
      statusBadge: banner.replayLabel
        ? COPY[lang].monitor.replayLabel
        : isUsable
          ? lang === 'ta'
            ? 'வழி பயன்படுத்தலாம் (கவனம் தேவை)'
            : 'Route still usable (stay alert)'
          : lang === 'ta'
            ? 'உங்கள் வழியில் இடையூறு'
            : 'Disruption on your journey',
      title: banner.title,
      whatHappened: banner.subtitle,
      whereItHappened: firstImpact?.incidentPlace || (lang === 'ta' ? 'உங்கள் பயண வழித்தடத்தில்' : 'Along your monitored journey'),
      journeyImpact: banner.followUpMessage
        ? `${banner.impactLabel}. ${banner.followUpMessage}`
        : isUsable
          ? lang === 'ta'
            ? 'இந்த இடையூறு உங்கள் பயணத்தை நேராகத் தடுக்காமல் இருக்கலாம், ஆனால் சிறிய தாமதம் ஏற்படலாம்.'
            : 'Your planned bus route may still be usable, though minor delays are possible.'
          : lang === 'ta'
            ? 'உங்கள் பேருந்து தாமதமாகலாம் அல்லது மாற்று வழியில் செல்லலாம். மாற்று பயண வழிகளைப் பார்க்கவும்.'
            : 'Your bus may be delayed or diverted. We recommend checking alternative journeys.',
      evidenceItems,
      freshnessText:
        lang === 'ta' ? `${updatedTime} மணிக்குப் புதுப்பிக்கப்பட்டது` : `Updated at ${updatedTime}`,
      certaintyLabel:
        ms?.confidenceTier === 'CONFIRMED'
          ? lang === 'ta'
            ? 'உறுதிப்படுத்தப்பட்ட இடையூறு'
            : 'Confirmed by official report & live data'
          : lang === 'ta'
            ? 'அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பு'
            : 'Officially announced',
      certaintyText:
        lang === 'ta'
          ? 'போக்குவரத்து அதிகாரிகளின் அறிவிப்பின் அடிப்படையில் உங்கள் பயண வழித்தடத்துடன் பொருத்தப்பட்டது.'
          : 'Matched to your journey from an official traffic or transit announcement.',
      uncertaintyNote:
        lang === 'ta'
          ? 'சரியான கூடுதல் பயண நேரம் அறிவிக்கப்படவில்லை.'
          : 'Exact additional travel time was not published by authorities.',
      nextAction: isUsable ? null : COPY[lang].monitor.viewAlternatives,
      sourceUrl: getSafeExternalUrl(firstImpact?.incidentSourceUrl),
      technicalDetails,
    };
  }

  // Priority 2: Multi-source verification result (with honest degraded-feed override)
  if (ms) {
    const explained = explainRouteVerification(ms, lang);
    if (feedDegraded && explained.severity === 'clear') {
      const feedInfo = explainFeedStatus(snapshot.feedStatus.feedStatus, lang);
      return {
        ...explained,
        severity: 'unknown',
        confidenceTier: 'UNKNOWN',
        statusBadge: feedInfo.shortLabel,
        title:
          lang === 'ta'
            ? 'போக்குவரத்துத் தரவு முழுமையாகப் புதுப்பிக்கப்படவில்லை'
            : "We can't confirm your route is clear right now",
        whatHappened: feedInfo.explanation,
        journeyImpact:
          lang === 'ta'
            ? 'அதிகாரப்பூர்வ போக்குவரத்துத் தரவு தற்காலிகமாகப் புதுப்பிக்கப்படாததால் சாலை தெளிவாக உள்ளதா என்பதை உறுதிப்படுத்த முடியாது.'
            : "Because official traffic updates haven't refreshed recently, some disruptions could be missing.",
        nextAction: COPY[lang].monitor.checkAlternativesAction,
      };
    }
    return {
      ...explained,
      nextAction: explained.nextAction || COPY[lang].monitor.checkAlternativesAction,
    };
  }

  // Fallback when no multi-source snapshot was returned yet
  const feedInfo = explainFeedStatus(snapshot.feedStatus.feedStatus, lang);
  const pollTime = formatChennaiTime(snapshot.feedStatus.lastSuccessfulPollIso, lang);
  return {
    severity: feedDegraded ? 'unknown' : 'clear',
    confidenceTier: feedDegraded ? 'UNKNOWN' : 'REPORTED',
    statusBadge: feedDegraded
      ? feedInfo.shortLabel
      : lang === 'ta'
        ? 'இடையூறு இல்லை'
        : 'No issues found',
    title: feedDegraded
      ? lang === 'ta'
        ? 'தரவு புதுப்பிப்பு காத்திருக்கிறது'
        : 'Traffic feed is temporarily delayed'
      : lang === 'ta'
        ? 'சரிபார்க்கப்பட்ட மூலங்களில் இடையூறு இல்லை'
        : 'No disruptions found in checked sources',
    whatHappened: feedDegraded
      ? feedInfo.explanation
      : lang === 'ta'
        ? 'உங்கள் மீதமுள்ள பேருந்துப் பயணத்தில் எந்த இடையூறும் பதிவாகவில்லை.'
        : 'No reported disruptions affect your remaining bus legs right now.',
    whereItHappened: lang === 'ta' ? 'உங்கள் பயண வழித்தடம் முழுவதும்' : 'Along your monitored journey',
    journeyImpact: feedDegraded
      ? lang === 'ta'
        ? 'பயணத்திற்கு கூடுதல் நேரம் ஒதுக்கவும்.'
        : 'Allow extra travel time until live checks refresh.'
      : lang === 'ta'
        ? 'உங்கள் திட்டமிட்ட பயணத்தைத் தொடரலாம்.'
        : 'You can continue with your planned journey.',
    evidenceItems: [
      {
        label: lang === 'ta' ? 'கடைசி சரிபார்ப்பு' : 'Last checked',
        value: pollTime,
      },
    ],
    freshnessText: lang === 'ta' ? `${pollTime} மணிக்கு` : `Checked at ${pollTime}`,
    certaintyLabel: feedInfo.shortLabel,
    certaintyText: feedInfo.explanation,
    uncertaintyNote:
      lang === 'ta'
        ? 'அறிவிக்கப்படாத உள்ளூர் சாலைப் பணிகள் அல்லது திடீர் நெரிசல் இதில் இல்லாமல் இருக்கலாம்.'
        : 'Unreported local roadworks or sudden traffic jams may still occur.',
    nextAction: COPY[lang].monitor.checkAlternativesAction,
  };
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
  const c = COPY[lang].common;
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
  const [switchedNotice, setSwitchedNotice] = useState<string | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const autoFetchedKeyRef = useRef<string | null>(null);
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

  const refreshImpacts = useCallback(
    async (token: string) => {
      setLoadingMonitor(true);
      try {
        const res = await fetch(`/api/monitor/${encodeURIComponent(token)}/impacts`);
        if (res.status === 404) {
          persistSession(null);
          setSnapshot(null);
          onMonitorAlertsChangeRef.current?.([], false);
          setMonitorError(
            lang === 'ta'
              ? 'முந்தைய பயண கண்காணிப்பு அமர்வு காலாவதியானது அல்லது நீக்கப்பட்டது.'
              : 'Your previous monitored trip session expired or was cleared.'
          );
          return;
        }
        if (!res.ok) {
          throw new Error(
            lang === 'ta'
              ? 'கண்காணிப்புத் தகவலைப் புதுப்பிக்க முடியவில்லை.'
              : 'Could not refresh your journey status right now.'
          );
        }
        const data = (await res.json()) as MonitoredJourneySnapshot & { attribution?: string };
        setSnapshot(data);
        if (data.attribution) setAttribution(data.attribution);
        setMonitorError(null);
        onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
      } catch (err) {
        setMonitorError(
          err instanceof Error
            ? err.message
            : lang === 'ta'
              ? 'கண்காணிப்பு சேவையை இப்போது அணுக முடியவில்லை.'
              : 'Unable to reach the monitoring service right now.'
        );
      } finally {
        setLoadingMonitor(false);
      }
    },
    [persistSession, lang]
  );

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
      es.addEventListener('feed:status', (ev) => handleEvt(ev as MessageEvent));

      es.onerror = () => {
        setStreamConnected(false);
        es.close();
        sseRef.current = null;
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
      const data = (await res.json()) as MonitoredJourneySnapshot & {
        token?: string;
        attribution?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        throw new Error(
          data.error ||
            (lang === 'ta'
              ? 'பயண கண்காணிப்பைத் தொடங்க முடியவில்லை.'
              : 'Could not start watching this journey right now.')
        );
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
      setMonitorError(
        err instanceof Error
          ? err.message
          : lang === 'ta'
            ? 'கண்காணிப்பைத் தொடங்க முடியவில்லை.'
            : 'Could not start journey monitoring.'
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleControl(
    action: 'pause' | 'resume' | 'cancel' | 'dismiss' | 'boarded',
    legIndex?: number
  ) {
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
      if (!res.ok) throw new Error(data.error || 'Could not update monitoring state.');
      setSnapshot(data);
      onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Monitoring action failed.');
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

  const handleFetchAlternatives = useCallback(async () => {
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
        throw new Error(
          data.error ||
            (lang === 'ta'
              ? 'மாற்று வழிகளை இப்போது சரிபார்க்க முடியவில்லை.'
              : 'Could not check alternative journeys right now.')
        );
      }
      setAltsData(data);
    } catch (err) {
      setAltsError(
        err instanceof Error
          ? err.message
          : lang === 'ta'
            ? 'மாற்று வழி தேடல் தோல்வியடைந்தது.'
            : 'Could not load alternative journeys.'
      );
    } finally {
      setAltsLoading(false);
    }
  }, [session?.token, lang]);

  // Automatically check alternatives when a genuine disruption is detected on an ACTIVE journey
  useEffect(() => {
    if (!session?.token || !snapshot || snapshot.journey.state !== 'ACTIVE') return;
    const activeBannerDisrupted = Boolean(
      snapshot.consolidatedBanner && !snapshot.consolidatedBanner.impactLabel.includes('usable')
    );
    const msVerdict = snapshot.multiSourceVerification?.verdict;
    const multiSourceDisrupted =
      msVerdict === 'Confirmed disruption' ||
      msVerdict === 'Officially reported disruption' ||
      msVerdict === 'Likely operational diversion' ||
      msVerdict === 'Traffic congestion detected';

    if (!activeBannerDisrupted && !multiSourceDisrupted) return;

    const triggerKey = `${snapshot.journey.id}:${snapshot.activeAlertCount}:${msVerdict || ''}`;
    if (autoFetchedKeyRef.current === triggerKey) return;
    autoFetchedKeyRef.current = triggerKey;
    handleFetchAlternatives();
  }, [session?.token, snapshot, handleFetchAlternatives]);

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
        throw new Error(
          data.error ||
            (lang === 'ta'
              ? 'புதிய பயணத்திற்கு மாற்ற முடியவில்லை.'
              : 'Could not switch to the selected alternative journey.')
        );
      }
      autoFetchedKeyRef.current = null;
      persistSession({
        token: data.token,
        journeyId: data.journey.id,
        isReplay: data.journey.isReplay,
      });
      setSnapshot(data);
      setAltsOpen(false);
      setAltsData(null);
      setSwitchedNotice(
        `${t.switchedNoticeTemplate} (${alt.option.leaveTime} → ${alt.option.arriveTime})`
      );
      onAcceptedAlternative(alt.option);
      onMonitorAlertsChangeRef.current?.(data.impacts || [], true);
    } catch (err) {
      setMonitorError(err instanceof Error ? err.message : 'Could not switch journey.');
    } finally {
      setActionBusy(false);
    }
  }

  if (!selectedJourney && !snapshot) {
    return null;
  }

  // Case 1: Not yet monitoring -> Explicit, plain-language consent & opt-in
  if (!snapshot || !session) {
    if (!selectedJourney) return null;
    return (
      <section
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--divider)',
        }}
        className="border rounded-xl p-4 space-y-3"
        aria-label={t.consentTitle}
      >
        <div className="flex items-start gap-2.5">
          <ShieldAlert style={{ color: 'var(--blue)' }} className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h3 style={{ color: 'var(--ink)' }} className="text-[15px] font-semibold">
              {t.consentTitle}
            </h3>
            <p style={{ color: 'var(--muted)' }} className="text-[13px] leading-relaxed">
              {t.consentExplain}
            </p>
          </div>
        </div>

        <label
          htmlFor={consentCheckboxId}
          style={{ color: 'var(--ink)' }}
          className="flex items-start gap-2.5 text-[13px] cursor-pointer select-none min-h-[44px] py-1"
        >
          <input
            id={consentCheckboxId}
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="w-4 h-4 mt-0.5 rounded shrink-0"
          />
          <span className="leading-snug">{t.consentCheckbox}</span>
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
            className="cw-btn-primary min-h-[44px] px-4 text-sm inline-flex items-center gap-2"
          >
            <Radio className="w-4 h-4" aria-hidden="true" />
            <span>{actionBusy ? t.starting : t.startMonitoring}</span>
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

  // Case 2: Active / Saved monitored journey
  const j = snapshot.journey;
  const stateMeta = getJourneyStateMeta(j.state, lang);
  const StateIcon = stateMeta.Icon;
  const feedMeta = getFeedMeta(snapshot.feedStatus, lang);
  const FeedIcon = feedMeta.Icon;
  const banner = snapshot.consolidatedBanner;
  const passengerImpacts = snapshot.impacts.filter((i) => i.confidence !== 'LOW');
  const busLegs = j.itinerary.legs
    .map((leg, idx) => ({ leg, idx }))
    .filter(({ leg }) => leg.mode === 'BUS');

  const primaryExplanation =
    j.state === 'ACTIVE' || banner ? buildPrimaryMonitorExplanation(snapshot, lang) : null;

  return (
    <section
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: banner && !banner.impactLabel.includes('usable') ? 'var(--error-border)' : 'var(--divider)',
      }}
      className="border rounded-xl p-4 space-y-3.5"
      aria-label={t.stateActive}
    >
      {/* Clean unboxed top status strip (no pill clutter) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--divider)' }}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          <span
            role="status"
            style={{ color: stateMeta.fg }}
            className="inline-flex items-center gap-1.5 font-semibold"
          >
            <StateIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {stateMeta.label}
              {j.version > 1 ? ` · ${lang === 'ta' ? `திட்டம் ${j.version}` : `Plan ${j.version}`}` : ''}
            </span>
          </span>

          <span aria-hidden="true" style={{ color: 'var(--divider)' }}>
            ·
          </span>

          <span style={{ color: feedMeta.fg }} className="inline-flex items-center gap-1.5 font-medium">
            <FeedIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{feedMeta.label}</span>
          </span>

          {j.isReplay ? (
            <>
              <span aria-hidden="true" style={{ color: 'var(--divider)' }}>
                ·
              </span>
              <span style={{ color: 'var(--warn)' }} className="inline-flex items-center gap-1 font-semibold">
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t.replayLabel}</span>
              </span>
            </>
          ) : null}
        </div>

        <span style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
          {offline ? t.offlineShort : streamConnected ? t.liveConnected : t.pollingBackup}
        </span>
      </div>

      {/* Offline notice */}
      {offline ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
            color: 'var(--warn)',
          }}
          className="border rounded-lg p-3 text-[13px] flex items-start gap-2"
        >
          <WifiOff className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t.offlineNotice}</span>
        </div>
      ) : null}

      {/* Planned (future) journey notice */}
      {j.state === 'PLANNED' ? (
        <div
          style={{
            backgroundColor: 'var(--info-bg)',
            borderColor: 'var(--info-border)',
            color: 'var(--ink)',
          }}
          className="border rounded-lg p-3 text-[13px] space-y-1"
        >
          <div style={{ color: 'var(--info)' }} className="font-semibold">
            {j.serviceDate} ({j.itinerary.leaveTime} → {j.itinerary.arriveTime})
          </div>
          <p>{t.plannedNotice}</p>
        </div>
      ) : null}

      {monitorError ? (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--error-bg)',
            borderColor: 'var(--error-border)',
            color: 'var(--error)',
          }}
          className="border rounded-lg p-3 text-[13px] flex items-center justify-between gap-2"
        >
          <span>{monitorError}</span>
          <button
            type="button"
            onClick={() => refreshImpacts(session.token)}
            className="min-h-[44px] px-2 underline font-medium shrink-0"
          >
            {c.retry}
          </button>
        </div>
      ) : null}

      {switchedNotice ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--live-bg)',
            borderColor: 'var(--live-border)',
            color: 'var(--ink)',
          }}
          className="border rounded-lg p-3 text-[13px] flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-start gap-2">
            <CheckCircle2 style={{ color: 'var(--live)' }} className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{switchedNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setSwitchedNotice(null)}
            style={{ color: 'var(--blue)' }}
            className="min-h-[44px] px-2 underline text-[12px] font-medium shrink-0"
          >
            {t.dismiss}
          </button>
        </div>
      ) : null}

      {/* Single Prioritized Plain-Language Status / Disruption Card (eliminates duplicate banners) */}
      {primaryExplanation ? (
        <div className="space-y-2">
          <PassengerExplanationCard
            explanation={primaryExplanation}
            lang={lang}
            compact
            actionBusy={actionBusy || altsLoading}
            actionLabelOverride={altsLoading ? t.checkingShort : undefined}
            onAction={primaryExplanation.nextAction ? handleFetchAlternatives : undefined}
          />
          {banner ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setAltsOpen(false)}
                className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px]"
              >
                {t.keepOriginal}
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleControl('dismiss')}
                className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px]"
              >
                {t.dismiss}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Original vs Verified Alternatives Comparison Drawer */}
      {altsOpen ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-xl p-3.5 space-y-3"
          aria-label={t.alternativesTitle}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <h4 style={{ color: 'var(--ink)' }} className="text-sm font-semibold">
                {t.alternativesTitle}
              </h4>
              <p style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                {lang === 'ta' ? 'தற்போதைய பயணம்:' : 'Current trip:'} {j.itinerary.leaveTime} → {j.itinerary.arriveTime}
                {altsData?.replanOrigin?.note ? ` · ${altsData.replanOrigin.note}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAltsOpen(false)}
              className="cw-btn-secondary min-h-[44px] px-3 text-[13px]"
            >
              {c.close}
            </button>
          </div>

          {altsLoading ? (
            <div className="space-y-2 animate-pulse" aria-live="polite">
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {t.checkingAlternatives}
              </p>
              <div className="h-20 rounded-lg" style={{ backgroundColor: 'var(--surface)' }} />
              <div className="h-20 rounded-lg" style={{ backgroundColor: 'var(--surface)' }} />
            </div>
          ) : altsError ? (
            <div
              role="alert"
              style={{
                backgroundColor: 'var(--error-bg)',
                borderColor: 'var(--error-border)',
                color: 'var(--error)',
              }}
              className="border rounded-lg p-3 text-[13px] flex items-center justify-between gap-2"
            >
              <span>{altsError}</span>
              <button
                type="button"
                onClick={handleFetchAlternatives}
                className="cw-btn-secondary min-h-[44px] px-3 text-[12px] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                {c.retry}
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
                  className="border rounded-lg p-3.5 space-y-1.5 text-[13px]"
                >
                  <p style={{ color: 'var(--ink)' }} className="font-medium leading-relaxed">
                    {altsData.keptOriginalReason || t.noClearAltFallback}
                  </p>
                  <p style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                    {t.checkedCandidatesSummary}: {altsData.candidatesChecked}{' '}
                    {lang === 'ta' ? 'வழிகள் சரிபார்க்கப்பட்டன' : 'options checked'}
                    {altsData.rejectedCount > 0
                      ? lang === 'ta'
                        ? ` · ${altsData.rejectedCount} வழிகளில் இடையூறு இருந்தது`
                        : ` · ${altsData.rejectedCount} affected by disruptions`
                      : ''}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {altsData.alternatives.map((alt, idx) => (
                    <AlternativeCard
                      key={`alt-${alt.option.journeyId}-${idx}`}
                      alt={alt}
                      lang={lang}
                      actionBusy={actionBusy}
                      keepLabel={t.keepOriginal}
                      onAccept={() => handleAcceptAlternative(alt)}
                      onKeepOriginal={() => setAltsOpen(false)}
                    />
                  ))}
                </div>
              )}

              {altsData.uncertainAlternatives.length > 0 ? (
                <div className="space-y-2 pt-1">
                  <div style={{ color: 'var(--warn)' }} className="text-[13px] font-semibold">
                    {t.partiallyCheckedHeading}
                  </div>
                  {altsData.uncertainAlternatives.map((alt, idx) => (
                    <AlternativeCard
                      key={`unc-${alt.option.journeyId}-${idx}`}
                      alt={alt}
                      lang={lang}
                      actionBusy={actionBusy}
                      keepLabel={t.keepOriginal}
                      onAccept={() => handleAcceptAlternative(alt)}
                      onKeepOriginal={() => setAltsOpen(false)}
                    />
                  ))}
                </div>
              ) : null}

              {altsData.alternatives.length === 0 && (altsData.affectedAlternatives?.length || 0) > 0 ? (
                <div className="space-y-2 pt-1">
                  <div style={{ color: 'var(--error)' }} className="text-[13px] font-semibold">
                    {t.disruptedOptionsHeading}
                  </div>
                  {altsData.affectedAlternatives.slice(0, 4).map((alt, idx) => (
                    <AlternativeCard
                      key={`aff-${alt.option.journeyId}-${idx}`}
                      alt={alt}
                      lang={lang}
                      actionBusy={actionBusy}
                      keepLabel={t.keepOriginal}
                      onAccept={() => handleAcceptAlternative(alt)}
                      onKeepOriginal={() => setAltsOpen(false)}
                    />
                  ))}
                </div>
              ) : null}

              {altsData.rejectedReasons.length > 0 ? (
                <details className="text-[12px]">
                  <summary style={{ color: 'var(--blue)' }} className="cursor-pointer font-medium py-1">
                    {t.rejectedSummaryToggle} ({altsData.rejectedReasons.length})
                  </summary>
                  <ul className="mt-1.5 space-y-1 pl-4 list-disc" style={{ color: 'var(--muted)' }}>
                    {altsData.rejectedReasons.slice(0, 8).map((rej, i) => (
                      <li key={i}>
                        <strong style={{ color: 'var(--ink)' }}>{rej.routeSummary}</strong>:{' '}
                        {rej.verificationCode
                          ? `${explainAlternativeCode(rej.verificationCode, lang).badge} — `
                          : ''}
                        {rej.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Journey Action Controls (all >= 44px touch targets) */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {busLegs.map(({ leg, idx }) => {
          const alreadyPassed = j.boardedLegIndex !== null && idx <= j.boardedLegIndex;
          return (
            <button
              key={`board-${leg.legId}`}
              type="button"
              disabled={actionBusy || alreadyPassed || j.state !== 'ACTIVE'}
              onClick={() => handleControl('boarded', idx)}
              className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1.5"
            >
              <Bus className="w-4 h-4" aria-hidden="true" />
              <span>
                {alreadyPassed
                  ? `${t.boardedDone} ${leg.routeShortName}`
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
            className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <PlayCircle className="w-4 h-4" aria-hidden="true" />
            <span>{t.resumeMonitoring}</span>
          </button>
        ) : j.state === 'ACTIVE' || j.state === 'PLANNED' ? (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => handleControl('pause')}
            className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <PauseCircle className="w-4 h-4" aria-hidden="true" />
            <span>{t.pauseMonitoring}</span>
          </button>
        ) : null}

        <button
          type="button"
          disabled={actionBusy}
          onClick={handleDeleteJourney}
          style={{ color: 'var(--error)' }}
          className="cw-btn-secondary min-h-[44px] px-3 text-[13px] inline-flex items-center gap-1.5"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
          <span>{t.deleteJourney}</span>
        </button>

        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((p) => !p)}
          style={{ color: 'var(--blue)' }}
          className="min-h-[44px] px-2.5 text-[13px] font-medium inline-flex items-center gap-1 ml-auto hover:underline"
        >
          <span>{t.detailsToggle}</span>
          {detailsOpen ? (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Expandable Technical Freshness & Evidence Drawer (progressive disclosure) */}
      {detailsOpen ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3.5 space-y-2.5 text-[12px]"
        >
          <div style={{ color: 'var(--ink)' }} className="font-semibold">
            {t.technicalPanelTitle}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 tabular-nums" style={{ color: 'var(--muted)' }}>
            <div>
              {lang === 'ta' ? 'தரவு நிலை:' : 'Feed health:'}{' '}
              <strong style={{ color: 'var(--ink)' }}>
                {explainFeedStatus(snapshot.feedStatus.feedStatus, lang).shortLabel}
              </strong>{' '}
              (ok: {snapshot.feedStatus.providerOk === null ? 'unknown' : String(snapshot.feedStatus.providerOk)})
            </div>
            <div>
              {lang === 'ta' ? 'மூலப் புதுப்பிப்பு:' : 'Source updated:'}{' '}
              {formatChennaiDateTime(snapshot.feedStatus.sourceUpdatedIso, lang)}
            </div>
            <div>
              {lang === 'ta' ? 'வழங்குநர் பெற்ற நேரம்:' : 'Provider fetched:'}{' '}
              {formatChennaiDateTime(snapshot.feedStatus.providerFetchedIso, lang)}
            </div>
            <div>
              {lang === 'ta' ? 'கடைசி சரிபார்ப்பு:' : 'Last checked:'}{' '}
              {formatChennaiDateTime(snapshot.feedStatus.lastSuccessfulPollIso, lang)}
            </div>
            <div>
              {lang === 'ta' ? 'அறிவிப்பு முதல் பதிவு:' : 'Alert first seen:'}{' '}
              {formatChennaiDateTime(passengerImpacts[0]?.incidentFirstSeenAt, lang)}
            </div>
            <div>
              {lang === 'ta' ? 'அமர்வு முடிவு:' : 'Session auto-clears:'}{' '}
              {formatChennaiDateTime(j.expiresAt, lang)}
            </div>
          </div>

          {passengerImpacts.length > 0 ? (
            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div style={{ color: 'var(--ink)' }} className="font-semibold">
                {t.matchedOfficialHeading} ({passengerImpacts.length})
              </div>
              {passengerImpacts.map((imp) => {
                const safeHref = getSafeExternalUrl(imp.incidentSourceUrl);
                return (
                  <div
                    key={imp.id}
                    style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--divider)' }}
                    className="border rounded p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong style={{ color: 'var(--ink)' }}>{imp.incidentPlace}</strong>
                      <span style={{ color: 'var(--muted)' }}>{imp.incidentLifecycleLabel}</span>
                    </div>
                    <p style={{ color: 'var(--ink)' }}>{imp.summary}</p>
                    <p style={{ color: 'var(--muted)' }} className="font-mono text-[11px]">
                      {imp.evidence.positionNote} · Distance:{' '}
                      {imp.evidence.minDistanceMeters !== null
                        ? `${imp.evidence.minDistanceMeters} m`
                        : 'n/a'}{' '}
                      · Route match: {imp.evidence.routeMatched ? 'yes' : 'no'}
                    </p>
                    {safeHref ? (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--blue)' }}
                        className="inline-flex items-center gap-1 hover:underline font-medium"
                      >
                        <span>{t.openOriginalPost}</span>
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          <p style={{ color: 'var(--muted)' }} className="text-[11px] pt-1 border-t" >
            {attribution}
            {loadingMonitor ? ` · ${c.loading}` : ''}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function AlternativeCard({
  alt,
  lang,
  actionBusy,
  keepLabel,
  onAccept,
  onKeepOriginal,
}: {
  alt: VerifiedAlternativeOption;
  lang: SupportedLang;
  actionBusy: boolean;
  keepLabel: string;
  onAccept: () => void;
  onKeepOriginal: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const opt = alt.option;
  const ver = alt.verification;
  const code = alt.verificationCode || 'UNVERIFIED_INSUFFICIENT_COVERAGE';
  const explained = explainAlternativeCandidate(alt, lang);
  const isClear = code === 'VERIFIED_CLEAR_WITHIN_CHECKED_SOURCES';
  const isKnown = code === 'KNOWN_DISRUPTION';

  const statusColor = isClear
    ? 'var(--live)'
    : isKnown
      ? 'var(--error)'
      : 'var(--warn)';
  const borderColor = isClear
    ? 'var(--live-border)'
    : isKnown
      ? 'var(--error-border)'
      : 'var(--warn-border)';

  const transferText =
    opt.changes === 0
      ? COPY[lang].planner.directTrip
      : opt.changes === 1
        ? COPY[lang].planner.transferSingular
        : `${opt.changes} ${COPY[lang].planner.transferPlural}`;

  return (
    <article
      style={{
        backgroundColor: 'var(--surface)',
        borderColor,
      }}
      className="border rounded-xl p-3.5 space-y-2.5"
    >
      {/* Top Row: Plain-language status + departure/arrival + time comparison */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div style={{ color: statusColor }} className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
          {isClear ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{explained.statusBadge}</span>
        </div>
        <span
          style={{ color: alt.deltaMinutesVsOriginal <= 0 ? 'var(--live)' : 'var(--warn)' }}
          className="text-[13px] font-semibold tabular-nums"
        >
          {explained.journeyImpact}
        </span>
      </div>

      {/* Time & Route Sequence */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div style={{ color: 'var(--ink)' }} className="font-mono text-base font-semibold tabular-nums">
          {opt.leaveTime} → {opt.arriveTime}
        </div>
        <div style={{ color: 'var(--muted)' }} className="text-[13px] font-medium tabular-nums">
          {opt.totalMin} {lang === 'ta' ? 'நிமிடம்' : 'min'} · {transferText} · {COPY[lang].planner.walk} {opt.walkMin}{' '}
          {lang === 'ta' ? 'நிமிடம்' : 'min'}
        </div>
      </div>

      {/* Leg sequence */}
      <div className="flex flex-wrap items-center gap-1.5">
        {opt.legs.map((leg, i) => (
          <span key={`${leg.legId}-${i}`} className="inline-flex items-center gap-1 text-[12px] font-mono">
            {leg.mode === 'WALK' ? (
              <span
                style={{ color: 'var(--muted)', borderColor: 'var(--control-border)' }}
                className="inline-flex items-center gap-1 px-2 py-0.5 border border-dashed rounded-md"
              >
                <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                {leg.walkMin ?? 0}m
              </span>
            ) : leg.mode === 'METRO' ? (
              <span
                style={{ backgroundColor: 'var(--teal)', color: '#FFFFFF' }}
                className="px-2 py-0.5 rounded-md font-semibold inline-flex items-center gap-1"
              >
                <TrainFront className="w-3.5 h-3.5" aria-hidden="true" />
                {leg.routeShortName || COPY[lang].common.metroLabel}
              </span>
            ) : (
              <span
                style={{ backgroundColor: 'var(--blue)', color: 'var(--on-blue)' }}
                className="px-2 py-0.5 rounded-md font-semibold inline-flex items-center gap-1"
              >
                <Bus className="w-3.5 h-3.5" aria-hidden="true" />
                {leg.routeShortName}
              </span>
            )}
            {i < opt.legs.length - 1 ? <span style={{ color: 'var(--muted)' }}>→</span> : null}
          </span>
        ))}
      </div>

      {/* Plain-language explanation & honesty note */}
      <p style={{ color: 'var(--ink)' }} className="text-[13px] leading-snug">
        {explained.whatHappened}
      </p>

      {explained.uncertaintyNote ? (
        <p style={{ color: isClear ? 'var(--muted)' : 'var(--warn)' }} className="text-[12px] leading-snug">
          {explained.uncertaintyNote}
        </p>
      ) : null}

      {/* Actions + Expandable Details */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={actionBusy}
            onClick={onAccept}
            className={
              isClear
                ? 'cw-btn-primary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-1.5'
                : 'cw-btn-secondary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-1.5'
            }
          >
            <span>{explained.nextAction || COPY[lang].monitor.acceptAlternative}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={onKeepOriginal}
            className="cw-btn-secondary min-h-[44px] px-3 text-[13px]"
          >
            {keepLabel}
          </button>
        </div>

        {ver ? (
          <button
            type="button"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((p) => !p)}
            style={{ color: 'var(--blue)' }}
            className="min-h-[44px] px-2 text-[12px] font-medium inline-flex items-center gap-1 hover:underline"
          >
            <span>{showDetails ? COPY[lang].common.hideDetails : COPY[lang].common.viewDetails}</span>
            {showDetails ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      {showDetails && ver ? (
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
          }}
          className="border rounded-lg p-3 space-y-2 text-[12px]"
        >
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
            {explained.evidenceItems.map((item, idx) => (
              <div key={idx} className="flex flex-wrap gap-1">
                <dt style={{ color: 'var(--muted)' }}>{item.label}:</dt>
                <dd style={{ color: 'var(--ink)' }} className="font-medium tabular-nums">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>

          {ver.knownConflicts.length > 0 ? (
            <ul style={{ color: 'var(--error)' }} className="pl-4 list-disc space-y-0.5">
              {ver.knownConflicts.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          ) : null}

          {ver.unverifiedSegments.length > 0 ? (
            <ul style={{ color: 'var(--warn)' }} className="pl-4 list-disc space-y-0.5">
              {ver.unverifiedSegments.map((u, idx) => (
                <li key={idx}>{u}</li>
              ))}
            </ul>
          ) : null}

          {explained.technicalDetails && explained.technicalDetails.length > 0 ? (
            <div style={{ color: 'var(--muted)', borderColor: 'var(--divider)' }} className="pt-1.5 border-t font-mono text-[11px] space-y-0.5">
              {explained.technicalDetails.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
