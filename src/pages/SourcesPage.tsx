import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  explainFeedStatus,
  explainFriendlySourceName,
  formatChennaiDateTime,
} from '../../shared/explanations.ts';
import type {
  CoverageMatrixResponse,
  DataSourceRecord,
  DataStatus,
  FeedVersionRecord,
} from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

function mapSourceStatus(status: DataSourceRecord['status']): DataStatus {
  if (status === 'HEALTHY' || status === 'VERIFIED') return 'LIVE';
  if (status === 'DEGRADED') return 'STALE';
  return 'UNAVAILABLE';
}

export function SourcesPage() {
  const { lang } = useTransit();
  const t = COPY[lang].sources;
  const c = COPY[lang].common;

  const [sources, setSources] = useState<DataSourceRecord[]>([]);
  const [feeds, setFeeds] = useState<FeedVersionRecord[]>([]);
  const [coverage, setCoverage] = useState<CoverageMatrixResponse | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [techOpen, setTechOpen] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      fetch('/api/data-sources/status').then(async (r) => {
        if (!r.ok) throw new Error('Could not load source status right now.');
        return r.json() as Promise<{
          sources: DataSourceRecord[];
          feeds: FeedVersionRecord[];
          checkedAt: string;
        }>;
      }),
      fetch('/api/coverage')
        .then((r) => (r.ok ? (r.json() as Promise<CoverageMatrixResponse>) : null))
        .catch(() => null),
    ])
      .then(([d, cov]) => {
        setSources(d.sources || []);
        setFeeds(d.feeds || []);
        setCheckedAt(d.checkedAt || '');
        if (cov) setCoverage(cov);
      })
      .catch(() =>
        setError(
          lang === 'ta'
            ? 'தரவு மூலங்களின் நிலையை இப்போது ஏற்ற முடியவில்லை.'
            : 'Could not load information source status right now. Please try again.'
        )
      )
      .finally(() => setLoading(false));
  }, [lang]);

  useEffect(() => {
    load();
  }, [load]);

  async function refreshFeeds() {
    setRefreshing(true);
    setError(null);
    try {
      await fetch('/api/feeds/refresh', { method: 'POST' });
      load();
    } catch {
      setError(
        lang === 'ta'
          ? 'அட்டவணைத் தரவைப் புதுப்பிக்க முடியவில்லை.'
          : 'Could not refresh schedules right now.'
      );
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4" aria-labelledby="sources-heading">
        <div className="space-y-1">
          <h1
            id="sources-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[26px] leading-[1.2] font-semibold tracking-tight"
          >
            {t.title}
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm leading-relaxed">
            {t.subtitle}
          </p>
          {checkedAt ? (
            <p style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
              {c.updated}: {formatChennaiDateTime(checkedAt, lang)}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={refreshFeeds}
          disabled={refreshing}
          className="cw-btn-secondary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{refreshing ? c.loading : c.refresh}</span>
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
          className="border rounded-xl p-4 flex items-center justify-between gap-3 text-sm"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={load}
            className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            {c.retry}
          </button>
        </div>
      )}

      {/* Plain-Language What We Can & Cannot Verify Card */}
      <section className="cw-card p-4 sm:p-5 space-y-4" aria-label={t.plainSummaryTitle}>
        <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
          {t.plainSummaryTitle}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            style={{
              backgroundColor: 'var(--live-bg)',
              borderColor: 'var(--live-border)',
            }}
            className="border rounded-xl p-4 space-y-2"
          >
            <div style={{ color: 'var(--live)' }} className="flex items-center gap-2 text-sm font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.canSeeTitle}</span>
            </div>
            <ul style={{ color: 'var(--ink)' }} className="list-disc pl-5 text-[13px] space-y-1.5 leading-relaxed">
              {t.canSeePoints.map((pt, i) => (
                <li key={i}>{pt}</li>
              ))}
            </ul>
          </div>

          <div
            style={{
              backgroundColor: 'var(--warn-bg)',
              borderColor: 'var(--warn-border)',
            }}
            className="border rounded-xl p-4 space-y-2"
          >
            <div style={{ color: 'var(--warn)' }} className="flex items-center gap-2 text-sm font-semibold">
              <HelpCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.cannotSeeTitle}</span>
            </div>
            <ul style={{ color: 'var(--ink)' }} className="list-disc pl-5 text-[13px] space-y-1.5 leading-relaxed">
              {t.cannotSeePoints.map((pt, i) => (
                <li key={i}>{pt}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Live Source Status Summary (Plain Language) */}
      <section className="cw-card p-4 sm:p-5 space-y-3.5" aria-label={t.liveChecksHeading}>
        <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
          {t.liveChecksHeading}
        </h2>

        {coverage ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[13px]">
            <div className="cw-surface-subtle p-3.5 space-y-1">
              <div style={{ color: 'var(--muted)' }}>
                {lang === 'ta' ? 'சென்னை பேருந்து & மெட்ரோ அட்டவணை' : 'Chennai Bus & Metro Schedules'}
              </div>
              <div style={{ color: 'var(--ink)' }} className="font-semibold text-base tabular-nums">
                {coverage.networkSummary.mtcRoutesCount} {lang === 'ta' ? 'பேருந்து வழித்தடங்கள்' : 'bus routes'}
              </div>
              <div style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                {coverage.networkSummary.mtcStopsCount} {lang === 'ta' ? 'நிறுத்தங்கள்' : 'stops'}
                {coverage.networkSummary.cmrlRoutesCount
                  ? ` · ${coverage.networkSummary.cmrlRoutesCount} ${lang === 'ta' ? 'மெட்ரோ பாதைகள்' : 'Metro lines'}`
                  : ''}
              </div>
            </div>

            <div className="cw-surface-subtle p-3.5 space-y-1">
              <div style={{ color: 'var(--muted)' }}>
                {explainFriendlySourceName('bus gps', lang)}
              </div>
              <div style={{ color: 'var(--ink)' }} className="font-semibold text-base tabular-nums">
                {coverage.networkSummary.gtfsRtVehiclesCount}{' '}
                {lang === 'ta' ? 'நேரலை பேருந்துகள்' : 'buses reporting'}
              </div>
              <div style={{ color: 'var(--muted)' }} className="text-[12px]">
                {explainFeedStatus(coverage.networkSummary.gtfsRtStatus, lang).shortLabel}
              </div>
            </div>

            <div className="cw-surface-subtle p-3.5 space-y-1">
              <div style={{ color: 'var(--muted)' }}>
                {explainFriendlySourceName('road speed', lang)}
              </div>
              <div style={{ color: 'var(--ink)' }} className="font-semibold text-base tabular-nums">
                {coverage.networkSummary.reclaimSpeedSegmentsCount}{' '}
                {lang === 'ta' ? 'சாலைப் பகுதிகள்' : 'road sections'}
              </div>
              <div style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                {coverage.networkSummary.reclaimSpeedAnomaliesCount}{' '}
                {lang === 'ta' ? 'மெதுவான பகுதிகள்' : 'slower than usual'}
              </div>
            </div>

            <div className="cw-surface-subtle p-3.5 space-y-1">
              <div style={{ color: 'var(--muted)' }}>
                {explainFriendlySourceName('osm overpass', lang)}
              </div>
              <div style={{ color: 'var(--ink)' }} className="font-semibold text-base">
                {explainFeedStatus(coverage.networkSummary.osmOverpassStatus, lang).shortLabel}
              </div>
              <div style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                {coverage.networkSummary.osmConstructionWaysCount}{' '}
                {lang === 'ta' ? 'கட்டுமானப் பகுதிகள்' : 'mapped roadworks'}
              </div>
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-2.5 animate-pulse">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 rounded-lg" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            ))}
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {sources.map((s) => (
              <div
                key={s.id}
                style={{ borderColor: 'var(--divider)' }}
                className="py-3 flex flex-wrap items-start justify-between gap-2 text-[13px]"
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div style={{ color: 'var(--ink)' }} className="font-semibold">
                    {s.name}
                  </div>
                  <p style={{ color: 'var(--muted)' }} className="text-[12px] leading-snug">
                    {s.coverageNotes}
                  </p>
                  {s.lastSuccessAt ? (
                    <div style={{ color: 'var(--muted)' }} className="text-[12px] tabular-nums">
                      {c.updated}: {formatChennaiDateTime(s.lastSuccessAt, lang)}
                    </div>
                  ) : null}
                </div>
                <StatusBadge status={mapSourceStatus(s.status)} />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Expandable Technical Details (Corridor Audit, Optional API Keys, GTFS SHA-256, Raw Endpoints) */}
      <section className="cw-card p-4 sm:p-5 space-y-4" aria-label={t.technicalFeedsToggle}>
        <button
          type="button"
          aria-expanded={techOpen}
          onClick={() => setTechOpen((p) => !p)}
          style={{ color: 'var(--blue)' }}
          className="w-full min-h-[44px] flex items-center justify-between gap-2 text-sm font-semibold text-left"
        >
          <span>{t.technicalFeedsToggle}</span>
          {techOpen ? (
            <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {techOpen && (
          <div className="space-y-5 pt-3 border-t" style={{ borderColor: 'var(--divider)' }}>
            {/* Chennai Corridor Coverage Audit */}
            {coverage && (
              <div className="space-y-3">
                <h3 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                  Chennai Corridor Coverage & Blind-Spot Audit
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {coverage.corridors.map((cor) => (
                    <article
                      key={cor.corridorName}
                      style={{ borderColor: 'var(--divider)', backgroundColor: 'var(--surface-subtle)' }}
                      className="border rounded-lg p-3.5 space-y-1.5 text-[13px]"
                    >
                      <div className="font-semibold" style={{ color: 'var(--ink)' }}>
                        {cor.corridorName}
                      </div>
                      <p style={{ color: 'var(--muted)' }} className="text-[12px]">
                        {cor.description}
                      </p>
                      <div style={{ color: 'var(--muted)' }} className="font-mono text-[11px] tabular-nums">
                        GTFS: {cor.staticRoutesPresent ? 'YES' : 'NO'} · Live GPS:{' '}
                        {cor.realtimeVehiclesPresent ? 'YES' : 'NO'} · Speed links: {cor.speedSegmentsCount} ·
                        Alerts: {cor.officialIncidentsCount} · Detours: {cor.inferredDeviationsCount}
                      </div>
                      <p style={{ color: 'var(--ink)' }} className="text-[12px] leading-snug">
                        {cor.verifiableCaseStudyNote}
                      </p>
                    </article>
                  ))}
                </div>

                <div
                  style={{
                    backgroundColor: 'var(--warn-bg)',
                    borderColor: 'var(--warn-border)',
                  }}
                  className="border rounded-lg p-3.5 space-y-1.5"
                >
                  <div style={{ color: 'var(--warn)' }} className="flex items-center gap-1.5 text-sm font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Detailed Data Limitations</span>
                  </div>
                  <ul style={{ color: 'var(--ink)' }} className="list-disc pl-5 text-[12px] space-y-1">
                    {coverage.knownBlindSpots.map((spot, idx) => (
                      <li key={idx}>{spot}</li>
                    ))}
                  </ul>
                </div>

                {/* Optional Server-Side API Keys */}
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                    <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Optional Server-Side Traffic APIs</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {coverage.missingCredentials.map((cred) => (
                      <div
                        key={cred.id}
                        style={{ borderColor: 'var(--divider)', backgroundColor: 'var(--surface-subtle)' }}
                        className="border rounded-lg p-3 space-y-1 text-[12px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong style={{ color: 'var(--ink)' }}>{cred.provider}</strong>
                          <span
                            style={{ color: cred.configured ? 'var(--live)' : 'var(--muted)' }}
                            className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold"
                          >
                            {cred.configured ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Configured
                              </>
                            ) : (
                              <>
                                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                Not configured
                              </>
                            )}
                          </span>
                        </div>
                        <p style={{ color: 'var(--muted)' }}>{cred.withoutItImpact}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Imported Static GTFS Feed Versions */}
            <div className="space-y-2">
              <h3 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                Static GTFS Dataset Versions
              </h3>
              <div className="overflow-x-auto border rounded-lg" style={{ borderColor: 'var(--divider)' }}>
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr
                      style={{
                        backgroundColor: 'var(--surface-subtle)',
                        borderColor: 'var(--divider)',
                        color: 'var(--muted)',
                      }}
                      className="border-b"
                    >
                      <th className="py-2 px-3 font-semibold">Feed</th>
                      <th className="py-2 px-3 font-semibold">Version</th>
                      <th className="py-2 px-3 font-semibold">Service Window</th>
                      <th className="py-2 px-3 font-semibold">Routes / Stops / Trips</th>
                      <th className="py-2 px-3 font-semibold">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody style={{ borderColor: 'var(--divider)' }} className="divide-y font-mono">
                    {feeds.map((f) => (
                      <tr key={f.id} style={{ borderColor: 'var(--divider)' }}>
                        <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3 font-bold">
                          {f.feedId}
                        </td>
                        <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3">
                          {f.feedVersion}
                        </td>
                        <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3 tabular-nums">
                          {f.serviceStart} → {f.serviceEnd}
                        </td>
                        <td style={{ color: 'var(--ink)' }} className="py-2.5 px-3 tabular-nums">
                          {f.routesCount} / {f.stopsCount} / {f.tripsCount}
                        </td>
                        <td style={{ color: 'var(--muted)' }} className="py-2.5 px-3">
                          {f.sha256.slice(0, 16)}...
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[13px]" style={{ borderColor: 'var(--divider)' }}>
              <span style={{ color: 'var(--muted)' }}>
                {lang === 'ta'
                  ? 'உருவாக்குநர்களுக்கான மூல API & தரவு ஆய்வாளர்:'
                  : 'For developers inspecting raw upstream endpoints:'}
              </span>
              <Link
                to="/inspector"
                style={{ color: 'var(--blue)' }}
                className="font-semibold hover:underline min-h-[44px] inline-flex items-center"
              >
                {COPY[lang].nav.inspector} →
              </Link>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
