import { LocateFixed, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CanonicalStop, StopDeparturesResponse } from '../../shared/types.ts';
import { ArrivalCountdown } from '../components/ArrivalCountdown.tsx';
import { StatusBadge } from '../components/DataStatusLabel.tsx';
import { TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';

export function StopsPage() {
  const navigate = useNavigate();
  const stopSearchId = useId();
  const stopDateId = useId();
  const stopTimeId = useId();

  const {
    selectedStopId,
    setSelectedStopId,
    setSelectedRouteId,
    serviceDate,
    setServiceDate,
    requestedTime,
    setRequestedTime,
  } = useTransit();

  const [query, setQuery] = useState('');
  const [stops, setStops] = useState<CanonicalStop[]>([]);
  const [loadingStops, setLoadingStops] = useState(false);
  const [board, setBoard] = useState<StopDeparturesResponse | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const selectedStopIdRef = useRef(selectedStopId);
  selectedStopIdRef.current = selectedStopId;

  useEffect(() => {
    const controller = new AbortController();
    setLoadingStops(true);
    fetch(`/api/search/stops?q=${encodeURIComponent(query)}&limit=30`, {
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data: { stops: CanonicalStop[] }) => {
        setStops(data.stops || []);
        if (!selectedStopIdRef.current && data.stops?.length) {
          setSelectedStopId(data.stops[0].id);
        }
      })
      .catch(() => null)
      .finally(() => {
        if (!controller.signal.aborted) setLoadingStops(false);
      });
    return () => controller.abort();
  }, [query, setSelectedStopId]);

  const fetchBoard = useCallback(
    (signal?: AbortSignal) => {
      if (!selectedStopId) return;
      setLoadingBoard(true);
      setBoardError(null);
      fetch(
        `/api/stops/${encodeURIComponent(selectedStopId)}/departures?date=${encodeURIComponent(
          serviceDate
        )}&time=${encodeURIComponent(requestedTime)}&window_min=120`,
        { signal }
      )
        .then(async (r) => {
          if (!r.ok) {
            const err = (await r.json().catch(() => ({}))) as { error?: string };
            throw new Error(err.error || 'Failed to load stop departures');
          }
          return r.json();
        })
        .then((data: StopDeparturesResponse) => setBoard(data))
        .catch((e) => {
          if (!signal?.aborted) {
            setBoard(null);
            setBoardError(e instanceof Error ? e.message : 'Failed to load departures');
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoadingBoard(false);
        });
    },
    [selectedStopId, serviceDate, requestedTime]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchBoard(controller.signal);
    return () => controller.abort();
  }, [fetchBoard]);

  function handleNearMe() {
    if (!navigator.geolocation) {
      setGeoMessage('Browser geolocation unavailable.');
      return;
    }
    setGeoMessage('Locating nearest Chennai stops...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoMessage(
          `Showing stops nearest ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`
        );
        fetch(
          `/api/search/stops?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&limit=15`
        )
          .then((r) => r.json())
          .then((data: { stops: CanonicalStop[] }) => {
            setStops(data.stops || []);
            if (data.stops?.length) {
              setSelectedStopId(data.stops[0].id);
            }
          })
          .catch(() => setGeoMessage('Failed to load nearby stops.'));
      },
      () => {
        setGeoMessage('Location permission denied or unavailable.');
      },
      { timeout: 8000 }
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <section className="lg:col-span-4 cw-card p-4 sm:p-5 space-y-3.5" aria-labelledby="stops-heading">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1
              id="stops-heading"
              style={{ color: 'var(--ink)' }}
              className="text-[28px] leading-[1.2] font-semibold tracking-tight"
            >
              Stops & Departures
            </h1>
            <p style={{ color: 'var(--muted)' }} className="text-sm mt-1">
              Date-aware GTFS + live TripUpdates
            </p>
          </div>
          <button
            type="button"
            onClick={handleNearMe}
            className="cw-btn-secondary min-h-[44px] px-3.5 text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LocateFixed className="w-4 h-4" aria-hidden="true" />
            <span>Near Me</span>
          </button>
        </div>

        {geoMessage ? (
          <p role="status" style={{ color: 'var(--muted)' }} className="text-[13px]">
            {geoMessage}
          </p>
        ) : null}

        <div>
          <label
            htmlFor={stopSearchId}
            style={{ color: 'var(--ink)' }}
            className="block text-[13px] font-medium mb-1"
          >
            Search stop name or ID
          </label>
          <input
            id={stopSearchId}
            type="text"
            value={query}
            onChange={(e) => {
              setGeoMessage(null);
              setQuery(e.target.value);
            }}
            placeholder="e.g. Pondy Bazaar, Central..."
            className="cw-input w-full min-h-[44px] px-3.5 text-[15px]"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor={stopDateId}
              style={{ color: 'var(--ink)' }}
              className="block text-[13px] font-medium mb-1"
            >
              Service date
            </label>
            <input
              id={stopDateId}
              type="date"
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
              className="cw-input w-full min-h-[44px] px-2.5 text-[13px] font-mono tabular-nums"
            />
          </div>
          <div>
            <label
              htmlFor={stopTimeId}
              style={{ color: 'var(--ink)' }}
              className="block text-[13px] font-medium mb-1"
            >
              Window start
            </label>
            <input
              id={stopTimeId}
              type="time"
              value={requestedTime}
              onChange={(e) => setRequestedTime(e.target.value)}
              className="cw-input w-full min-h-[44px] px-2.5 text-[13px] font-mono tabular-nums"
            />
          </div>
        </div>

        <div
          style={{ borderColor: 'var(--divider)' }}
          className="border rounded-lg divide-y max-h-[500px] overflow-y-auto"
        >
          {loadingStops ? (
            <div className="p-4 space-y-2.5 animate-pulse">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
              ))}
            </div>
          ) : stops.length === 0 ? (
            <div style={{ color: 'var(--muted)' }} className="p-4 text-sm">
              No stops matched "{query}".
            </div>
          ) : (
            stops.map((s) => {
              const selected = selectedStopId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => setSelectedStopId(s.id)}
                  style={{
                    backgroundColor: selected ? 'var(--info-bg)' : 'var(--surface)',
                    borderColor: 'var(--divider)',
                  }}
                  className="w-full min-h-[52px] text-left px-3.5 py-2.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ color: selected ? 'var(--info)' : 'var(--ink)' }}
                      className="text-[15px] font-semibold truncate"
                    >
                      {s.stopName}
                    </span>
                    <span
                      style={{ color: 'var(--muted)' }}
                      className="text-[13px] font-mono shrink-0"
                    >
                      {s.sourceStopId}
                    </span>
                  </div>
                  <div
                    style={{ color: 'var(--muted)' }}
                    className="text-[13px] font-mono tabular-nums mt-0.5"
                  >
                    {s.feedId.toUpperCase()} · {s.stopLat.toFixed(4)}, {s.stopLon.toFixed(4)}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      <div className="lg:col-span-8 space-y-4">
        {loadingBoard ? (
          <div className="cw-card p-6 space-y-3 animate-pulse">
            <div className="h-6 w-52 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            <div className="h-4 w-72 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
            <div className="h-44 rounded" style={{ backgroundColor: 'var(--surface-subtle)' }} />
          </div>
        ) : boardError ? (
          <div
            role="alert"
            style={{
              backgroundColor: 'var(--error-bg)',
              borderColor: 'var(--error-border)',
              color: 'var(--error)',
            }}
            className="border rounded-[10px] p-5 flex items-center justify-between gap-3"
          >
            <span className="text-sm font-medium">{boardError}</span>
            <button
              type="button"
              onClick={() => fetchBoard()}
              className="cw-btn-secondary min-h-[44px] px-4 text-sm inline-flex items-center gap-2 shrink-0"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : !board ? (
          <div className="cw-card p-6 text-sm" style={{ color: 'var(--muted)' }}>
            Select a stop to inspect scheduled and predicted departures.
          </div>
        ) : (
          <>
            <section className="cw-card p-4 sm:p-5 space-y-2.5" aria-label="Selected stop header">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 style={{ color: 'var(--ink)' }} className="text-2xl font-semibold">
                    {board.stop.stopName}
                  </h2>
                  <p style={{ color: 'var(--muted)' }} className="text-[13px] font-mono mt-1 tabular-nums">
                    {board.stop.id} · {board.serviceDate} ({board.timezone}) · Feed{' '}
                    {board.feedVersion}
                  </p>
                </div>
                <StatusBadge
                  status={board.realtimeFeedStatus}
                  ageSec={board.realtimeFeedAgeSec}
                  source={board.source}
                />
              </div>

              <p style={{ color: 'var(--ink)' }} className="text-sm">
                {board.calendarNote}
              </p>
              <p style={{ color: 'var(--muted)' }} className="text-[13px]">
                {board.realtimeMessage}
              </p>
            </section>

            <TransitMap selectedStop={board.stop} heightClass="h-[280px]" />

            <section className="cw-card overflow-hidden" aria-label="Stop departures board">
              <div
                style={{
                  backgroundColor: 'var(--surface-subtle)',
                  borderColor: 'var(--divider)',
                }}
                className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2"
              >
                <h3 style={{ color: 'var(--ink)' }} className="text-base font-semibold">
                  Departures ({board.departures.length} in 120 min window)
                </h3>
                <span style={{ color: 'var(--muted)' }} className="text-[13px]">
                  Times in IST (Asia/Kolkata)
                </span>
              </div>

              {board.departures.length === 0 ? (
                <div style={{ color: 'var(--muted)' }} className="p-5 text-sm">
                  No departures scheduled in this 120-minute window for {board.serviceDate}.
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
                        <th className="py-2.5 px-3.5 font-semibold">Route</th>
                        <th className="py-2.5 px-3.5 font-semibold">Destination / Headsign</th>
                        <th className="py-2.5 px-3.5 font-semibold">Departure / Countdown</th>
                        <th className="py-2.5 px-3.5 font-semibold">Status & Evidence</th>
                      </tr>
                    </thead>
                    <tbody style={{ borderColor: 'var(--divider)' }} className="divide-y">
                      {board.departures.map((dep) => (
                        <tr
                          key={`${dep.tripId}-${dep.scheduledSeconds}`}
                          style={{ borderColor: 'var(--divider)' }}
                        >
                          <td className="py-3 px-3.5 font-mono font-bold align-top">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedRouteId(dep.routeId);
                                navigate('/routes');
                              }}
                              style={{ color: 'var(--blue)' }}
                              className="min-h-[36px] hover:underline text-left tabular-nums"
                            >
                              {dep.routeShortName}
                            </button>
                            {dep.serviceTier ? (
                              <div
                                style={{ color: 'var(--muted)' }}
                                className="text-[13px] font-normal"
                              >
                                {dep.serviceTier}
                              </div>
                            ) : null}
                          </td>
                          <td className="py-3 px-3.5 align-top max-w-xs">
                            <div style={{ color: 'var(--ink)' }} className="font-medium">
                              {dep.headsign}
                            </div>
                            {dep.vehicleId ? (
                              <div
                                style={{ color: 'var(--muted)' }}
                                className="text-[13px] font-mono mt-0.5 tabular-nums"
                              >
                                Bus {dep.vehicleId}
                                {dep.vehicleCapabilities?.ac ? ' · AC' : ''}
                                {dep.vehicleCapabilities?.electric ? ' · EV' : ''}
                                {dep.vehicleCapabilities?.lowFloor ? ' · Low-Floor' : ''}
                              </div>
                            ) : null}
                          </td>
                          <td className="py-3 px-3.5 align-top">
                            <ArrivalCountdown
                              scheduledDeparture={dep.scheduledDeparture}
                              predictedDeparture={dep.predictedDeparture}
                              serviceDate={board.serviceDate}
                              status={dep.status}
                              delaySec={dep.delaySec}
                            />
                          </td>
                          <td className="py-3 px-3.5 align-top space-y-1.5">
                            <StatusBadge status={dep.status} delaySec={dep.delaySec} />
                            <div style={{ color: 'var(--muted)' }} className="text-[13px]">
                              {dep.matchEvidence}
                            </div>
                            {dep.isGhostBus && dep.ghostBusEvidence ? (
                              <div
                                style={{
                                  backgroundColor: 'var(--warn-bg)',
                                  borderColor: 'var(--warn-border)',
                                  color: 'var(--warn)',
                                }}
                                className="text-[13px] border rounded-md px-2.5 py-1"
                              >
                                Ghost-bus watch: {dep.ghostBusEvidence}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
