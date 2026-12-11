import { RefreshCw, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DataSourceRecord, DataStatus, FeedVersionRecord } from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';

function mapSourceStatus(status: DataSourceRecord['status']): DataStatus {
  if (status === 'HEALTHY' || status === 'VERIFIED') return 'LIVE';
  if (status === 'DEGRADED') return 'STALE';
  return 'UNAVAILABLE';
}

export function SourcesPage() {
  const [sources, setSources] = useState<DataSourceRecord[]>([]);
  const [feeds, setFeeds] = useState<FeedVersionRecord[]>([]);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/data-sources/status')
      .then(async (r) => {
        if (!r.ok) throw new Error('Failed to load source registry');
        return r.json();
      })
      .then((d: { sources: DataSourceRecord[]; feeds: FeedVersionRecord[]; checkedAt: string }) => {
        setSources(d.sources || []);
        setFeeds(d.feeds || []);
        setCheckedAt(d.checkedAt || '');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Network error'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function refreshFeeds() {
    setRefreshing(true);
    setError(null);
    try {
      await fetch('/api/feeds/refresh', { method: 'POST' });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to refresh GTFS feeds');
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="cw-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4" aria-labelledby="sources-heading">
        <div>
          <h1
            id="sources-heading"
            style={{ color: 'var(--ink)' }}
            className="text-[28px] leading-[1.2] font-semibold tracking-tight"
          >
            Data Sources, Feed Versions & Attribution
          </h1>
          <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
            Every transit fact in ZTransit is traced to verified static GTFS archives or live APIs.
            {checkedAt ? (
              <span className="font-mono tabular-nums"> Last checked: {checkedAt}</span>
            ) : null}
          </p>
        </div>
        <button
          type="button"
          onClick={refreshFeeds}
          disabled={refreshing}
          className="cw-btn-primary min-h-[44px] px-4 text-[13px] inline-flex items-center gap-2 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{refreshing ? 'Refreshing GTFS...' : 'Re-check Static GTFS'}</span>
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
            onClick={load}
            className="cw-btn-secondary min-h-[40px] px-3 text-[13px] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Active GTFS Feed Versions */}
      <section className="cw-card overflow-hidden" aria-label="Imported static GTFS feed versions">
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
            color: 'var(--ink)',
          }}
          className="px-4 py-3 border-b text-base font-semibold"
        >
          Imported Static GTFS Feed Versions
        </div>
        {loading ? (
          <div className="p-4 space-y-2 animate-pulse">
            <div className="h-8 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            <div className="h-8 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--surface-subtle)',
                    borderColor: 'var(--divider)',
                    color: 'var(--muted)',
                  }}
                  className="border-b text-[13px]"
                >
                  <th className="py-2.5 px-3.5 font-semibold">Feed</th>
                  <th className="py-2.5 px-3.5 font-semibold">Version</th>
                  <th className="py-2.5 px-3.5 font-semibold">Service Window</th>
                  <th className="py-2.5 px-3.5 font-semibold">Counts (R / S / T / ST)</th>
                  <th className="py-2.5 px-3.5 font-semibold">SHA-256</th>
                </tr>
              </thead>
              <tbody style={{ borderColor: 'var(--divider)' }} className="divide-y font-mono text-[13px]">
                {feeds.map((f) => (
                  <tr key={f.id} style={{ borderColor: 'var(--divider)' }}>
                    <td style={{ color: 'var(--ink)' }} className="py-3 px-3.5 font-bold">
                      {f.feedId}
                    </td>
                    <td style={{ color: 'var(--ink)' }} className="py-3 px-3.5">
                      {f.feedVersion}
                    </td>
                    <td style={{ color: 'var(--ink)' }} className="py-3 px-3.5 tabular-nums">
                      {f.serviceStart} → {f.serviceEnd}
                    </td>
                    <td style={{ color: 'var(--ink)' }} className="py-3 px-3.5 tabular-nums">
                      {f.routesCount} / {f.stopsCount} / {f.tripsCount} / {f.stopTimesCount}
                    </td>
                    <td style={{ color: 'var(--muted)' }} className="py-3 px-3.5">
                      {f.sha256.slice(0, 16)}...
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Data Source Registry */}
      <section className="cw-card overflow-hidden" aria-label="Verified data source registry">
        <div
          style={{
            backgroundColor: 'var(--surface-subtle)',
            borderColor: 'var(--divider)',
            color: 'var(--ink)',
          }}
          className="px-4 py-3 border-b text-base font-semibold"
        >
          Verified Source Registry ({sources.length})
        </div>
        {loading ? (
          <div className="p-4 space-y-3 animate-pulse">
            {[1, 2].map((n) => (
              <div key={n} className="h-24 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            ))}
          </div>
        ) : (
          <div style={{ borderColor: 'var(--divider)' }} className="divide-y">
            {sources.map((s) => (
              <article
                key={s.id}
                style={{ borderColor: 'var(--divider)' }}
                className="p-4 sm:p-5 space-y-1.5 text-[13px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 style={{ color: 'var(--ink)' }} className="font-semibold text-base">
                    {s.name}
                  </h2>
                  <StatusBadge status={mapSourceStatus(s.status)} detail={s.status} />
                </div>
                <div style={{ color: 'var(--ink)' }}>
                  Provider: <strong>{s.provider}</strong> · Type:{' '}
                  <span className="font-mono">{s.dataType}</span> · Status:{' '}
                  <span className="font-mono">{s.officialStatus}</span>
                </div>
                <div style={{ color: 'var(--muted)' }}>
                  Endpoint: <span className="font-mono">{s.verifiedEndpoint}</span>
                </div>
                <div style={{ color: 'var(--ink)' }}>Coverage & Caveats: {s.coverageNotes}</div>
                <div style={{ color: 'var(--muted)' }}>
                  Licence / Attribution: {s.licence} · {s.attribution}
                </div>
                <div style={{ color: 'var(--muted)' }}>
                  Rate Limit / Cache: {s.rateLimitPolicy}
                </div>
                {s.lastSuccessAt ? (
                  <div style={{ color: 'var(--live)' }} className="font-mono tabular-nums">
                    Last success: {s.lastSuccessAt}
                  </div>
                ) : null}
                {s.lastError ? (
                  <div style={{ color: 'var(--error)' }} className="font-mono">
                    Last error: {s.lastError}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
