import {
  ChevronDown,
  ChevronUp,
  CloudRain,
  Map as MapIcon,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  describeRoadStretch,
  formatChennaiDateTime,
} from '../../shared/explanations.ts';
import {
  SIMPLE_COPY,
  formatRoadWorkNear,
  formatSlowerBusesNear,
} from '../../shared/simpleCopy.ts';
import type {
  BusDeviationEventRecord,
  OverpassConstructionRecord,
  RoadSpeedAnomalyRecord,
  StoredIncidentRecord,
  TransitAlert,
  WeatherAdvisory,
} from '../../shared/types.ts';
import { type MapIncidentOverlay, TransitMap } from '../components/TransitMap.tsx';
import { useTransit } from '../context/TransitContext.tsx';

type UpdateFilter = 'all' | 'detours' | 'traffic' | 'slow_roads';

interface CityUpdateCard {
  id: string;
  category: 'detours' | 'traffic' | 'slow_roads';
  tagLabel: string;
  headline: string;
  where: string;
  busesLine: string | null;
  untilLine: string | null;
  whyText: string;
  originalText: string | null;
  isReplay: boolean;
  focusGeometry: {
    lat?: number | null;
    lon?: number | null;
    lines?: Array<Array<[number, number]>>;
  } | null;
}

function cleanSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function AlertsPage() {
  const { lang } = useTransit();
  const copy = SIMPLE_COPY[lang];
  const aCopy = copy.alerts;

  const [filter, setFilter] = useState<UpdateFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<TransitAlert[]>([]);
  const [storedIncidents, setStoredIncidents] = useState<StoredIncidentRecord[]>([]);
  const [speedAnomalies, setSpeedAnomalies] = useState<RoadSpeedAnomalyRecord[]>([]);
  const [constructionWays, setConstructionWays] = useState<OverpassConstructionRecord[]>([]);
  const [busDeviations, setBusDeviations] = useState<BusDeviationEventRecord[]>([]);
  const [weather, setWeather] = useState<WeatherAdvisory | null>(null);

  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [focusGeometry, setFocusGeometry] = useState<CityUpdateCard['focusGeometry']>(null);
  const [expandedWhy, setExpandedWhy] = useState<Record<string, boolean>>({});
  const [expandedOriginal, setExpandedOriginal] = useState<Record<string, boolean>>({});
  const [showMobileMap, setShowMobileMap] = useState(false);

  const loadUpdates = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      fetch('/api/alerts')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/api/incidents?include_cleared=false&include_replay=true&limit=100')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/api/traffic/speeds?limit=60')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/api/weather')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/api/construction?limit=60')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/api/deviations?limit=30')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([alertsRes, incRes, spdRes, weatherRes, constructionRes, devRes]) => {
        if (!alertsRes && !incRes && !spdRes && !constructionRes) {
          setError(copy.disruption.upstreamBusy);
          return;
        }
        if (alertsRes?.alerts) setAlerts(alertsRes.alerts as TransitAlert[]);
        if (incRes?.incidents) setStoredIncidents(incRes.incidents as StoredIncidentRecord[]);
        if (spdRes?.anomalies) setSpeedAnomalies(spdRes.anomalies as RoadSpeedAnomalyRecord[]);
        if (weatherRes) setWeather(weatherRes as WeatherAdvisory);
        if (constructionRes?.ways) setConstructionWays(constructionRes.ways as OverpassConstructionRecord[]);
        if (devRes?.deviations) setBusDeviations(devRes.deviations as BusDeviationEventRecord[]);
      })
      .catch(() => {
        setError(copy.disruption.upstreamBusy);
      })
      .finally(() => setLoading(false));
  }, [copy.disruption.upstreamBusy]);

  useEffect(() => {
    loadUpdates();
  }, [loadUpdates]);

  const cards: CityUpdateCard[] = useMemo(() => {
    const list: CityUpdateCard[] = [];
    const seenIds = new Set<string>();

    // 1. Official diversion / accident / road-work incidents
    for (const inc of storedIncidents) {
      if (inc.lifecycleState === 'CLEARED_INFERRED' || inc.lifecycleState === 'EXPIRED') {
        continue;
      }
      seenIds.add(inc.id);
      const rawText = `${inc.type} ${inc.text}`;
      const isAccident = /accident|crash|collision|breakdown|pileup/i.test(rawText);
      const isRoadWork = /construction|road\s*work|repair|digging|excavation|pothole|resurfacing/i.test(rawText);
      const isDetour =
        !isAccident &&
        !isRoadWork &&
        (/diversion|detour/i.test(rawText) || inc.normalizedRoutes.length > 0);
      const routeNames = Array.from(
        new Set([...inc.normalizedRoutes, ...inc.routeIds].filter(Boolean))
      );
      const cleanedText = cleanSingleLine(inc.text);
      const shortSummary =
        cleanedText.length > 110 ? `${cleanedText.slice(0, 107)}...` : cleanedText;

      const lines = inc.parsedGeometry?.lines || [];
      const pt = inc.parsedGeometry?.points?.[0] || null;
      const geom =
        lines.length > 0 || pt || inc.parsedGeometry?.centroidLat != null
          ? {
              lat: pt?.[0] ?? inc.parsedGeometry?.centroidLat ?? null,
              lon: pt?.[1] ?? inc.parsedGeometry?.centroidLon ?? null,
              lines,
            }
          : null;

      list.push({
        id: inc.id,
        category: isDetour ? 'detours' : 'traffic',
        tagLabel: isAccident
          ? aCopy.accidentTag
          : isRoadWork
            ? aCopy.roadWorkTag
            : isDetour
              ? aCopy.detourTag
              : aCopy.trafficTag,
        headline: inc.place || shortSummary,
        where: shortSummary,
        busesLine:
          routeNames.length > 0 ? `${aCopy.busesPrefix}: ${routeNames.slice(0, 6).join(', ')}` : null,
        untilLine: inc.endTs
          ? `${aCopy.untilPrefix} ${formatChennaiDateTime(new Date(inc.endTs * 1000).toISOString(), lang)}`
          : aCopy.noEndTime,
        whyText: isAccident
          ? aCopy.whyAccidentBody
          : isRoadWork
            ? aCopy.whyRoadWorkBody
            : isDetour
              ? aCopy.whyDetourBody
              : aCopy.whyTrafficBody,
        originalText: inc.text || null,
        isReplay: inc.isReplay,
        focusGeometry: geom,
      });
    }

    // 2. Non-duplicate alerts (e.g., CMRL Metro service notices)
    for (const al of alerts) {
      if (seenIds.has(al.id)) continue;
      const isMetro = al.agency === 'CMRL';
      const rawText = `${al.alertType} ${al.text}`;
      const isAccident = /accident|crash|collision|breakdown|pileup/i.test(rawText);
      const isRoadWork = /construction|road\s*work|repair|digging|excavation|pothole/i.test(rawText);
      const isDetour = !isAccident && !isRoadWork && /diversion|detour/i.test(rawText);
      const clean = cleanSingleLine(al.text);
      const geom =
        al.lat != null && al.lon != null
          ? { lat: al.lat, lon: al.lon, lines: [] }
          : null;

      list.push({
        id: al.id,
        category: isDetour ? 'detours' : 'traffic',
        tagLabel: isMetro
          ? aCopy.metroTag
          : isAccident
            ? aCopy.accidentTag
            : isRoadWork
              ? aCopy.roadWorkTag
              : isDetour
                ? aCopy.detourTag
                : aCopy.trafficTag,
        headline: al.place || clean.slice(0, 90),
        where: clean.length > 110 ? `${clean.slice(0, 107)}...` : clean,
        busesLine:
          al.routeIds && al.routeIds.length > 0
            ? `${aCopy.busesPrefix}: ${al.routeIds.slice(0, 6).join(', ')}`
            : null,
        untilLine: al.endIso
          ? `${aCopy.untilPrefix} ${formatChennaiDateTime(al.endIso, lang)}`
          : aCopy.noEndTime,
        whyText: isAccident
          ? aCopy.whyAccidentBody
          : isRoadWork
            ? aCopy.whyRoadWorkBody
            : isDetour
              ? aCopy.whyDetourBody
              : aCopy.whyTrafficBody,
        originalText: al.text || null,
        isReplay: false,
        focusGeometry: geom,
      });
    }

    // 3. Active bus route deviations detected on live buses
    for (const dev of busDeviations.filter((d) => d.status === 'ACTIVE').slice(0, 10)) {
      list.push({
        id: `dev:${dev.id}`,
        category: 'detours',
        tagLabel: aCopy.detourTag,
        headline: `${copy.disruption.possibleRouteDeviation} · ${dev.routeShortName}`,
        where: dev.evidenceSummary,
        busesLine: `${aCopy.busesPrefix}: ${dev.routeShortName}`,
        untilLine: formatChennaiDateTime(dev.lastObservedAt, lang),
        whyText: aCopy.whyDetourBody,
        originalText: dev.evidenceSummary,
        isReplay: false,
        focusGeometry: {
          lat: dev.lat,
          lon: dev.lon,
          lines: [],
        },
      });
    }

    // 4. OpenStreetMap road construction zones
    for (const way of constructionWays.slice(0, 20)) {
      const roadTitle = way.name?.trim() || formatRoadWorkNear('', lang);
      list.push({
        id: `osm:${way.id}`,
        category: 'traffic',
        tagLabel: aCopy.roadWorkTag,
        headline: roadTitle,
        where: way.note?.trim() || formatRoadWorkNear(way.name || '', lang),
        busesLine: null,
        untilLine: aCopy.noEndTime,
        whyText: aCopy.whyRoadWorkBody,
        originalText: way.note || null,
        isReplay: false,
        focusGeometry: {
          lat: way.centroidLat,
          lon: way.centroidLon,
          lines: way.coords.length > 1 ? [way.coords] : [],
        },
      });
    }

    // 5. Slow bus corridors from observed MTC speeds
    for (const spd of speedAnomalies.slice(0, 12)) {
      const stretch = describeRoadStretch(spd.fromStopName, spd.toStopName, lang);
      list.push({
        id: `spd:${spd.segmentId}`,
        category: 'slow_roads',
        tagLabel: aCopy.slowRoadTag,
        headline: formatSlowerBusesNear(stretch.hasUnknownStop ? '' : stretch.locationText, lang),
        where: `${Math.round(spd.speedNowKmph)} km/h vs ${Math.round(spd.speedTypicalKmph)} km/h`,
        busesLine: null,
        untilLine: formatChennaiDateTime(spd.observedAtIso, lang),
        whyText: aCopy.whySlowRoadBody,
        originalText: null,
        isReplay: false,
        focusGeometry:
          spd.coords.length > 0
            ? {
                lat: spd.coords[0][0],
                lon: spd.coords[0][1],
                lines: [spd.coords],
              }
            : null,
      });
    }

    return list;
  }, [storedIncidents, alerts, busDeviations, constructionWays, speedAnomalies, aCopy, copy.disruption.possibleRouteDeviation, lang]);

  const filteredCards = useMemo(() => {
    if (filter === 'all') return cards;
    return cards.filter((c) => c.category === filter);
  }, [cards, filter]);

  const mapIncidentOverlays: MapIncidentOverlay[] = useMemo(() => {
    const incOverlays: MapIncidentOverlay[] = storedIncidents
      .filter((i) => i.lifecycleState !== 'CLEARED_INFERRED' && i.lifecycleState !== 'EXPIRED')
      .map((i) => ({
        id: i.id,
        place: i.place,
        agency: i.agency,
        type: i.type,
        text: i.text,
        parsedGeometry: i.parsedGeometry,
        isReplay: i.isReplay,
      }));
    const constructionOverlays: MapIncidentOverlay[] = constructionWays.slice(0, 20).map((w) => ({
      id: `osm:${w.id}`,
      place: w.name || aCopy.roadWorkTag,
      agency: 'OpenStreetMap',
      type: aCopy.roadWorkTag,
      text: w.note || formatRoadWorkNear(w.name || '', lang),
      parsedGeometry: {
        rawType: w.coords.length > 1 ? 'LineString' : 'Point',
        centroidLat: w.centroidLat,
        centroidLon: w.centroidLon,
        points: w.coords.length > 1 ? [] : [[w.centroidLat, w.centroidLon]],
        lines: w.coords.length > 1 ? [w.coords] : [],
      },
      isReplay: false,
    }));
    return [...incOverlays, ...constructionOverlays];
  }, [storedIncidents, constructionWays, aCopy.roadWorkTag, lang]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          {/* Header & Filter Chips */}
          <section className="cw-card p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight" style={{ color: 'var(--ink)' }}>
                  {aCopy.title}
                </h1>
                <p className="text-sm mt-1" style={{ color: 'var(--muted)' }}>
                  {aCopy.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={loadUpdates}
                aria-label={copy.disruption.retry}
                className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-lg border hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                style={{ borderColor: 'var(--divider)', color: 'var(--muted)' }}
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              </button>
            </div>

            {weather?.advisoryLevel === 'rain_alert' && (
              <div
                style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)', color: 'var(--ink)' }}
                className="p-2.5 rounded-lg border text-xs flex items-center gap-2"
              >
                <CloudRain className="w-4 h-4 shrink-0" style={{ color: 'var(--blue)' }} aria-hidden="true" />
                <span>
                  {aCopy.weatherSummaryPrefix} {weather.advisoryText}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={aCopy.title}>
                {(
                  [
                    ['all', aCopy.filterAll],
                    ['detours', aCopy.filterDetours],
                    ['traffic', aCopy.filterTraffic],
                    ['slow_roads', aCopy.filterSlowRoads],
                  ] as const
                ).map(([key, label]) => {
                  const active = filter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      aria-pressed={active}
                      style={{
                        backgroundColor: active ? 'var(--blue)' : 'var(--surface-2)',
                        color: active ? 'var(--on-blue)' : 'var(--ink)',
                        borderColor: active ? 'var(--blue)' : 'var(--divider)',
                      }}
                      className="min-h-[38px] px-3 rounded-lg border text-xs font-semibold transition-colors"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowMobileMap((p) => !p)}
                className="lg:hidden cw-btn-secondary min-h-[38px] px-2.5 text-xs inline-flex items-center gap-1"
              >
                <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{showMobileMap ? copy.track.hideMap : copy.track.showMap}</span>
              </button>
            </div>

            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              {aCopy.tapCardMapHint}
            </p>
          </section>

          {error && (
            <div
              style={{ backgroundColor: 'var(--warn-bg)', borderColor: 'var(--warn-border)', color: 'var(--warn)' }}
              className="p-3.5 rounded-xl border flex items-center justify-between gap-3 text-sm"
            >
              <span>{error}</span>
              <button type="button" onClick={loadUpdates} className="cw-btn-secondary min-h-[38px] px-3 text-xs">
                {copy.disruption.retry}
              </button>
            </div>
          )}

          {loading && filteredCards.length === 0 ? (
            <div className="space-y-3 animate-pulse">
              <div className="cw-card h-24" />
              <div className="cw-card h-24" />
            </div>
          ) : filteredCards.length === 0 ? (
            <div className="cw-card p-6 text-center space-y-1.5">
              <h2 className="text-base font-semibold" style={{ color: 'var(--ink)' }}>
                {aCopy.emptyTitle}
              </h2>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                {aCopy.emptyBody}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredCards.map((card) => {
                const isSelected = selectedCardId === card.id;
                const whyOpen = Boolean(expandedWhy[card.id]);
                const origOpen = Boolean(expandedOriginal[card.id]);
                return (
                  <article
                    key={card.id}
                    style={{
                      borderColor: isSelected ? 'var(--blue)' : 'var(--divider)',
                    }}
                    className="cw-card p-4 space-y-2 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCardId(card.id);
                        setFocusGeometry(card.focusGeometry);
                        setShowMobileMap(true);
                      }}
                      className="w-full text-left space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span
                          style={{
                            backgroundColor:
                              card.category === 'slow_roads' ? 'var(--warn-bg)' : 'var(--surface-2)',
                            borderColor:
                              card.category === 'slow_roads' ? 'var(--warn-border)' : 'var(--divider)',
                            color: card.category === 'slow_roads' ? 'var(--warn)' : 'var(--ink)',
                          }}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded border"
                        >
                          {card.tagLabel}
                        </span>
                        {card.isReplay && (
                          <span
                            style={{ backgroundColor: 'var(--warn-bg)', color: 'var(--warn)', borderColor: 'var(--warn-border)' }}
                            className="text-[11px] font-semibold px-2 py-0.5 rounded border"
                          >
                            {copy.track.replayBadge}
                          </span>
                        )}
                      </div>

                      {/* Two clean lines: what/where + which buses / until when */}
                      <h2 className="text-sm font-semibold leading-snug" style={{ color: 'var(--ink)' }}>
                        {card.headline}
                      </h2>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--muted)' }}>
                        {[card.busesLine, card.untilLine].filter(Boolean).join(' · ') || card.where}
                      </p>
                    </button>

                    {/* Collapsed Why / Original Notice toggles */}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedWhy((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                        }
                        style={{ color: 'var(--blue)' }}
                        className="text-xs font-medium inline-flex items-center gap-1 min-h-[34px] hover:underline"
                      >
                        <span>{copy.disruption.whySeeingThis}</span>
                        {whyOpen ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>

                      {card.originalText && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOriginal((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                          }
                          style={{ color: 'var(--muted)' }}
                          className="text-xs font-medium inline-flex items-center gap-1 min-h-[34px] hover:underline"
                        >
                          <span>{copy.disruption.readOriginalNotice}</span>
                          {origOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>

                    {whyOpen && (
                      <p
                        style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)', color: 'var(--muted)' }}
                        className="p-2.5 rounded-lg border text-xs leading-relaxed"
                      >
                        {card.whyText}
                      </p>
                    )}

                    {origOpen && card.originalText && (
                      <p
                        style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--divider)', color: 'var(--ink-2)' }}
                        className="p-2.5 rounded-lg border text-xs leading-relaxed break-words"
                      >
                        {card.originalText}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Map Column (LineString / GeometryCollection focusable) */}
        <div className={`lg:col-span-6 ${showMobileMap ? 'block' : 'hidden lg:block'}`}>
          <div className="cw-card overflow-hidden">
            <TransitMap
              alerts={alerts}
              incidentGeometries={mapIncidentOverlays}
              speedAnomalies={speedAnomalies}
              busDeviations={busDeviations}
              focusGeometry={focusGeometry}
              showRealtime={false}
              showAlerts={true}
              heightClass="h-[380px] lg:h-[calc(100vh-148px)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
