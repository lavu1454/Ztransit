import { ChevronDown, ChevronUp, RotateCcw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { TrafficSpeedSummary, TransitAlert, WeatherAdvisory } from '../../shared/types.ts';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { TransitMap } from '../components/TransitMap.tsx';

export function AlertsPage() {
  const [alerts, setAlerts] = useState<TransitAlert[]>([]);
  const [statusMessage, setStatusMessage] = useState('Loading verified feeds...');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [speeds, setSpeeds] = useState<TrafficSpeedSummary | null>(null);
  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);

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
    ])
      .then(([alertsData, weatherData]) => {
        setAlerts(alertsData.alerts || []);
        setStatusMessage(alertsData.statusMessage || '');
        setSpeeds(alertsData.speeds || null);
        if (weatherData) setWeather(weatherData);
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

  const maxSpeed = speeds?.medianKmphByHour.length
    ? Math.max(...speeds.medianKmphByHour, 40)
    : 40;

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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-4">
          <section className="cw-card p-4 sm:p-5 space-y-3.5" aria-label="Active alerts list">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 style={{ color: 'var(--ink)' }} className="text-lg font-semibold">
                Active Traffic & Service Alerts ({alerts.length})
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
                        className="text-[13px] flex flex-wrap gap-x-3 gap-y-1"
                      >
                        <span>Agency: {a.agency}</span>
                        {a.routeIds.length > 0 ? (
                          <span className="font-mono tabular-nums">
                            Routes: {a.routeIds.slice(0, 12).join(', ')}
                            {a.routeIds.length > 12 ? ` (+${a.routeIds.length - 12})` : ''}
                          </span>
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
          <TransitMap alerts={alerts} showRealtime={false} showAlerts={true} heightClass="h-[340px]" />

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
