import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import {
  describeRoadStretch,
  explainDataStatus,
  formatChennaiTime,
} from '../../shared/explanations.ts';
import type {
  BusDeviationEventRecord,
  CanonicalStop,
  JourneyOption,
  LiveVehicle,
  LocationCandidate,
  ParsedIncidentGeometry,
  RoadSpeedAnomalyRecord,
  RouteDirectionSummary,
  TransitAlert,
} from '../../shared/types.ts';
import { useTransit } from '../context/TransitContext.tsx';
import { COPY } from '../i18n.ts';

export interface MapIncidentOverlay {
  id: string;
  place: string;
  agency?: string;
  type: string;
  text: string;
  parsedGeometry: ParsedIncidentGeometry | null;
  isReplay?: boolean;
}

interface MapConfig {
  tileUrl: string;
  attribution: string;
  provider: string;
  center: [number, number];
  zoom: number;
}

interface TransitMapProps {
  origin?: LocationCandidate | null;
  destination?: LocationCandidate | null;
  journey?: JourneyOption | null;
  routeDirection?: RouteDirectionSummary | null;
  selectedStop?: CanonicalStop | null;
  vehicles?: LiveVehicle[];
  alerts?: TransitAlert[];
  incidentGeometries?: MapIncidentOverlay[];
  speedAnomalies?: RoadSpeedAnomalyRecord[];
  busDeviations?: BusDeviationEventRecord[];
  showRealtime?: boolean;
  showAlerts?: boolean;
  onSelectStopId?: (stopId: string) => void;
  onSelectVehicle?: (vehicle: LiveVehicle) => void;
  onMapClickCoord?: (lat: number, lon: number) => void;
  focusGeometry?: {
    lat?: number | null;
    lon?: number | null;
    lines?: Array<Array<[number, number]>>;
  } | null;
  heightClass?: string;
}

const ROUTE_PALETTE = ['#2457A7', '#087E8B', '#17324D', '#6D28D9'];

function prefersReducedMotion(contextSetting: boolean): boolean {
  if (contextSetting) return true;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return true;
  }
  return false;
}

export function TransitMap({
  origin,
  destination,
  journey,
  routeDirection,
  selectedStop,
  vehicles = [],
  alerts = [],
  incidentGeometries = [],
  speedAnomalies = [],
  busDeviations = [],
  showRealtime = true,
  showAlerts = true,
  onSelectStopId,
  onSelectVehicle,
  onMapClickCoord,
  focusGeometry = null,
  heightClass = 'h-[480px] lg:h-[calc(100vh-148px)]',
}: TransitMapProps) {
  const { lang, reduceMotion } = useTransit();
  const legendCopy = COPY[lang].mapLegend;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<{
    routes?: L.LayerGroup;
    stops?: L.LayerGroup;
    vehicles?: L.LayerGroup;
    alerts?: L.LayerGroup;
  }>({});

  const prevVehiclesRef = useRef<Map<string, { lat: number; lon: number; timestamp: number }>>(
    new Map()
  );
  const vehicleAnimRef = useRef<number | null>(null);
  const routeAnimRef = useRef<number | null>(null);
  const lastBoundsRef = useRef<L.LatLngBounds | null>(null);
  const lastRouteSignatureRef = useRef<string | null>(null);

  const [tileProvider, setTileProvider] = useState<string>('OpenStreetMap');

  const onSelectStopIdRef = useRef(onSelectStopId);
  onSelectStopIdRef.current = onSelectStopId;

  const onSelectVehicleRef = useRef(onSelectVehicle);
  onSelectVehicleRef.current = onSelectVehicle;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let active = true;
    const abortController = new AbortController();

    const map = L.map(containerRef.current, {
      center: [13.0827, 80.2707],
      zoom: 12,
      zoomControl: true,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
    });
    mapRef.current = map;

    layersRef.current = {
      routes: L.layerGroup().addTo(map),
      stops: L.layerGroup().addTo(map),
      vehicles: L.layerGroup().addTo(map),
      alerts: L.layerGroup().addTo(map),
    };

    fetch('/api/config/map', { signal: abortController.signal })
      .then((r) => r.json())
      .then((cfg: MapConfig) => {
        if (!active || !mapRef.current) return;
        setTileProvider(cfg.provider);
        L.tileLayer(cfg.tileUrl, {
          attribution: cfg.attribution,
          maxZoom: 19,
        }).addTo(mapRef.current);
      })
      .catch(() => {
        if (!active || !mapRef.current) return;
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(mapRef.current);
      });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      let prevHeight = containerRef.current.clientHeight;
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || !mapRef.current) return;
        const h = entry.contentRect.height;
        if (h > 0 && prevHeight === 0) {
          mapRef.current.invalidateSize(false);
          if (lastBoundsRef.current?.isValid()) {
            mapRef.current.fitBounds(lastBoundsRef.current, {
              padding: [36, 36],
              maxZoom: 15,
              animate: false,
            });
          }
        } else if (h > 0) {
          mapRef.current.invalidateSize(false);
        }
        prevHeight = h;
      });
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      active = false;
      abortController.abort();
      resizeObserver?.disconnect();
      if (routeAnimRef.current) cancelAnimationFrame(routeAnimRef.current);
      if (vehicleAnimRef.current) cancelAnimationFrame(vehicleAnimRef.current);
      map.stop();
      map.remove();
      mapRef.current = null;
      layersRef.current = {};
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const handler = (e: L.LeafletMouseEvent) => {
      if (onMapClickCoord) {
        onMapClickCoord(e.latlng.lat, e.latlng.lng);
      }
    };
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [onMapClickCoord]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusGeometry) return;
    const bounds = L.latLngBounds([]);
    if (Array.isArray(focusGeometry.lines)) {
      for (const line of focusGeometry.lines) {
        for (const pt of line) {
          if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
            bounds.extend([pt[0], pt[1]]);
          }
        }
      }
    }
    if (
      focusGeometry.lat != null &&
      focusGeometry.lon != null &&
      Number.isFinite(focusGeometry.lat) &&
      Number.isFinite(focusGeometry.lon)
    ) {
      bounds.extend([focusGeometry.lat, focusGeometry.lon]);
    }
    if (bounds.isValid()) {
      map.invalidateSize(false);
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15, animate: !prefersReducedMotion(reduceMotion) });
    }
  }, [focusGeometry, reduceMotion]);

  // Render Routes, Journey Legs, Stops, Origin/Destination, Stop Spotlight
  useEffect(() => {
    const map = mapRef.current;
    const routeLayer = layersRef.current.routes;
    const stopLayer = layersRef.current.stops;
    if (!map || !routeLayer || !stopLayer) return;

    const routeSignature = JSON.stringify({
      o: origin ? [origin.lat, origin.lon, origin.name] : null,
      d: destination ? [destination.lat, destination.lon, destination.name] : null,
      j: journey
        ? [
            journey.journeyId,
            journey.legs.length,
            journey.legs.map((l) => [l.mode, l.routeShortName, l.boardStopId, l.alightStopId, l.shapeCoords?.length || 0]),
          ]
        : null,
      rd: routeDirection
        ? [routeDirection.directionId, routeDirection.stops.length, routeDirection.shape.length]
        : null,
      s: selectedStop ? [selectedStop.id, selectedStop.stopLat, selectedStop.stopLon] : null,
      lang,
    });
    if (lastRouteSignatureRef.current === routeSignature) {
      return;
    }
    lastRouteSignatureRef.current = routeSignature;

    if (routeAnimRef.current) {
      cancelAnimationFrame(routeAnimRef.current);
      routeAnimRef.current = null;
    }

    routeLayer.clearLayers();
    stopLayer.clearLayers();

    const bounds = L.latLngBounds([]);
    const animatedPolylines: Array<{
      polyline: L.Polyline;
      fullCoords: Array<[number, number]>;
    }> = [];
    const instantStopAddCallbacks: Array<() => void> = [];

    const isTa = lang === 'ta';
    const startLabel = isTa ? 'புறப்படும் இடம்' : 'Start';
    const destLabel = isTa ? 'சேரும் இடம்' : 'Destination';
    const walkLabel = isTa ? 'நடைபயணம்' : 'Walk';
    const boardLabel = isTa ? 'ஏறும் நிறுத்தம்' : 'Get on';
    const alightLabel = isTa ? 'இறங்கும் நிறுத்தம்' : 'Get off';
    const busWord = isTa ? 'பேருந்து' : 'Bus';
    const metroWord = isTa ? 'மெட்ரோ' : 'Metro';

    if (origin) {
      const m = L.circleMarker([origin.lat, origin.lon], {
        radius: 8,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#166534',
        fillOpacity: 1,
      }).bindPopup(
        `<div style="font-size:13px"><strong>${escapeHtml(startLabel)}</strong><br/>${escapeHtml(origin.name)}</div>`
      );
      m.addTo(stopLayer);
      bounds.extend([origin.lat, origin.lon]);
    }

    if (destination) {
      const m = L.circleMarker([destination.lat, destination.lon], {
        radius: 8.5,
        color: '#17324D',
        weight: 2.5,
        fillColor: '#2457A7',
        fillOpacity: 1,
      }).bindPopup(
        `<div style="font-size:13px"><strong>${escapeHtml(destLabel)}</strong><br/>${escapeHtml(
          destination.name
        )}</div>`
      );
      m.addTo(stopLayer);
      bounds.extend([destination.lat, destination.lon]);
    }

    if (journey) {
      let colorIdx = 0;

      for (let legIdx = 0; legIdx < journey.legs.length; legIdx++) {
        const leg = journey.legs[legIdx];

        if (leg.mode === 'WALK') {
          const prevLeg = legIdx > 0 ? journey.legs[legIdx - 1] : null;
          const nextLeg = legIdx + 1 < journey.legs.length ? journey.legs[legIdx + 1] : null;
          const startCoord: [number, number] | null =
            prevLeg?.alightLat != null && prevLeg?.alightLon != null
              ? [prevLeg.alightLat, prevLeg.alightLon]
              : origin
                ? [origin.lat, origin.lon]
                : null;
          const endCoord: [number, number] | null =
            nextLeg?.boardLat != null && nextLeg?.boardLon != null
              ? [nextLeg.boardLat, nextLeg.boardLon]
              : destination
                ? [destination.lat, destination.lon]
                : null;

          if (startCoord && endCoord) {
            L.polyline([startCoord, endCoord], {
              color: '#526171',
              weight: 3,
              dashArray: '6 6',
              opacity: 0.78,
            })
              .bindPopup(
                `<div style="font-size:13px"><strong>${escapeHtml(walkLabel)}</strong> (${leg.walkMin ?? '?'} ${isTa ? 'நிமிடம்' : 'min'})</div>`
              )
              .addTo(routeLayer);
            bounds.extend(startCoord);
            bounds.extend(endCoord);
          }
          continue;
        }

        const isMetro = leg.mode === 'METRO';
        const color = isMetro ? '#087E8B' : ROUTE_PALETTE[colorIdx % ROUTE_PALETTE.length];
        colorIdx++;

        if (leg.shapeCoords && leg.shapeCoords.length > 1) {
          L.polyline(leg.shapeCoords, {
            color: '#FFFFFF',
            weight: isMetro ? 8 : 7,
            opacity: 0.65,
          }).addTo(routeLayer);

          const poly = L.polyline([], {
            color,
            weight: isMetro ? 5.5 : 4.5,
            opacity: 0.95,
          }).bindPopup(
            `<div style="font-size:13px"><strong>${escapeHtml(isMetro ? metroWord : busWord)} ${escapeHtml(
              leg.routeShortName || ''
            )}</strong><br/>${escapeHtml(leg.headsign || '')}</div>`
          );
          poly.addTo(routeLayer);
          animatedPolylines.push({ polyline: poly, fullCoords: leg.shapeCoords });
          for (const pt of leg.shapeCoords) bounds.extend(pt);
        } else if (
          leg.boardLat != null &&
          leg.boardLon != null &&
          leg.alightLat != null &&
          leg.alightLon != null
        ) {
          L.polyline(
            [
              [leg.boardLat, leg.boardLon],
              [leg.alightLat, leg.alightLon],
            ],
            { color, weight: 4, dashArray: '8 6', opacity: 0.85 }
          ).addTo(routeLayer);
        }

        if (leg.intermediateStops) {
          for (const st of leg.intermediateStops) {
            const marker = L.circleMarker([st.stopLat, st.stopLon], {
              radius: 4.5,
              color,
              weight: 1.8,
              fillColor: '#FFFFFF',
              fillOpacity: 1,
            }).bindPopup(
              `<div style="font-size:13px"><strong>${escapeHtml(st.stopName)}</strong></div>`
            );
            marker.on('click', () => onSelectStopIdRef.current?.(st.stopId));
            instantStopAddCallbacks.push(() => marker.addTo(stopLayer));
          }
        }

        if (leg.boardLat != null && leg.boardLon != null) {
          const bm = L.circleMarker([leg.boardLat, leg.boardLon], {
            radius: 7.5,
            color: '#FFFFFF',
            weight: 2.5,
            fillColor: '#2457A7',
            fillOpacity: 1,
          }).bindPopup(
            `<div style="font-size:13px"><strong>${escapeHtml(boardLabel)} · ${escapeHtml(
              leg.routeShortName || ''
            )}</strong><br/>${escapeHtml(leg.boardStopName || '')} (${escapeHtml(
              leg.boardAt || ''
            )})</div>`
          );
          if (leg.boardCanonicalStopId) {
            bm.on('click', () => onSelectStopIdRef.current?.(leg.boardCanonicalStopId!));
          }
          bm.addTo(stopLayer);
          bounds.extend([leg.boardLat, leg.boardLon]);
        }

        if (leg.alightLat != null && leg.alightLon != null) {
          const am = L.circleMarker([leg.alightLat, leg.alightLon], {
            radius: 7.5,
            color: '#FFFFFF',
            weight: 2.5,
            fillColor: '#087E8B',
            fillOpacity: 1,
          }).bindPopup(
            `<div style="font-size:13px"><strong>${escapeHtml(alightLabel)} · ${escapeHtml(
              leg.routeShortName || ''
            )}</strong><br/>${escapeHtml(leg.alightStopName || '')} (${escapeHtml(
              leg.arriveAt || ''
            )})</div>`
          );
          if (leg.alightCanonicalStopId) {
            am.on('click', () => onSelectStopIdRef.current?.(leg.alightCanonicalStopId!));
          }
          am.addTo(stopLayer);
          bounds.extend([leg.alightLat, leg.alightLon]);
        }
      }
    }

    if (routeDirection) {
      if (routeDirection.shape.length > 1) {
        L.polyline(routeDirection.shape, {
          color: '#FFFFFF',
          weight: 7,
          opacity: 0.65,
        }).addTo(routeLayer);

        const poly = L.polyline([], {
          color: '#2457A7',
          weight: 4.5,
          opacity: 0.95,
        })
          .bindPopup(
            `<div style="font-size:13px"><strong>${escapeHtml(routeDirection.headsign)}</strong></div>`
          )
          .addTo(routeLayer);
        animatedPolylines.push({ polyline: poly, fullCoords: routeDirection.shape });
        for (const pt of routeDirection.shape) bounds.extend(pt);
      }

      for (const st of routeDirection.stops) {
        const marker = L.circleMarker([st.stopLat, st.stopLon], {
          radius: 5,
          color: '#17324D',
          weight: 1.8,
          fillColor: '#FFFFFF',
          fillOpacity: 1,
        }).bindPopup(
          `<div style="font-size:13px"><strong>${escapeHtml(st.stopName)}</strong><br/>${
            isTa ? `நிறுத்தம் #${st.stopSequence} · +${st.minFromStart ?? 0} நிமிடம்` : `Stop #${st.stopSequence} · +${st.minFromStart ?? 0} min`
          }</div>`
        );
        marker.on('click', () => onSelectStopIdRef.current?.(st.stopId));
        instantStopAddCallbacks.push(() => marker.addTo(stopLayer));
        bounds.extend([st.stopLat, st.stopLon]);
      }
    }

    if (selectedStop) {
      L.circleMarker([selectedStop.stopLat, selectedStop.stopLon], {
        radius: 14,
        color: '#2457A7',
        weight: 2,
        opacity: 0.45,
        fillColor: '#2457A7',
        fillOpacity: 0.14,
      }).addTo(stopLayer);

      const m = L.circleMarker([selectedStop.stopLat, selectedStop.stopLon], {
        radius: 8,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#2457A7',
        fillOpacity: 1,
      }).bindPopup(
        `<div style="font-size:13px"><strong>${escapeHtml(selectedStop.stopName)}</strong></div>`
      );
      m.addTo(stopLayer);
      bounds.extend([selectedStop.stopLat, selectedStop.stopLon]);
    }

    lastBoundsRef.current = bounds.isValid() ? bounds : null;

    if (bounds.isValid() && containerRef.current && containerRef.current.clientHeight > 0) {
      map.invalidateSize(false);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15, animate: false });
    }

    const skipAnim = prefersReducedMotion(reduceMotion) || animatedPolylines.length === 0;
    if (skipAnim) {
      for (const item of animatedPolylines) {
        item.polyline.setLatLngs(item.fullCoords);
      }
      for (const addStop of instantStopAddCallbacks) addStop();
      return;
    }

    const DURATION_MS = 650;
    const start = performance.now();
    let stopsAddedCount = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / DURATION_MS);
      const eased = 1 - Math.pow(1 - progress, 3);

      for (const item of animatedPolylines) {
        const count = Math.max(2, Math.round(eased * item.fullCoords.length));
        item.polyline.setLatLngs(item.fullCoords.slice(0, count));
      }

      const targetStops = Math.floor(eased * instantStopAddCallbacks.length);
      while (stopsAddedCount < targetStops) {
        instantStopAddCallbacks[stopsAddedCount]();
        stopsAddedCount++;
      }

      if (progress < 1) {
        routeAnimRef.current = requestAnimationFrame(tick);
      } else {
        routeAnimRef.current = null;
      }
    };

    routeAnimRef.current = requestAnimationFrame(tick);

    return () => {
      if (routeAnimRef.current) {
        cancelAnimationFrame(routeAnimRef.current);
        routeAnimRef.current = null;
      }
    };
  }, [origin, destination, journey, routeDirection, selectedStop, reduceMotion, lang]);

  // Render Live Vehicles Layer with plain-language popups
  useEffect(() => {
    const vehicleLayer = layersRef.current.vehicles;
    if (!vehicleLayer) return;

    if (vehicleAnimRef.current) {
      cancelAnimationFrame(vehicleAnimRef.current);
      vehicleAnimRef.current = null;
    }

    vehicleLayer.clearLayers();
    if (!showRealtime) return;

    const skipMotion = prefersReducedMotion(reduceMotion);
    const prevSnapshot = prevVehiclesRef.current;
    const nextSnapshot = new Map<string, { lat: number; lon: number; timestamp: number }>();
    const toGlide: Array<{
      marker: L.Marker;
      fromLat: number;
      fromLon: number;
      toLat: number;
      toLon: number;
    }> = [];

    const isTa = lang === 'ta';

    const routeCounts = new Map<string, number>();
    for (const v of vehicles) {
      const k = (v.sourceRouteId || '').trim().toUpperCase();
      if (k) routeCounts.set(k, (routeCounts.get(k) || 0) + 1);
    }

    for (const v of vehicles) {
      nextSnapshot.set(v.vehicleId, { lat: v.lat, lon: v.lon, timestamp: v.timestamp });

      const fillColor =
        v.status === 'LIVE' ? '#166534' : v.status === 'STALE' ? '#8A4B00' : '#475467';
      const tags: string[] = [];
      if (v.capabilities.ac) tags.push(isTa ? 'ஏசி' : 'AC');
      if (v.capabilities.electric) tags.push(isTa ? 'மின்சாரம்' : 'Electric');
      if (v.capabilities.lowFloor) tags.push(isTa ? 'தாழ்தளம்' : 'Low-Floor');

      const routeKey = (v.sourceRouteId || '').trim().toUpperCase();
      const hasSameRouteSiblings = routeKey ? (routeCounts.get(routeKey) || 0) > 1 : false;
      const shortVeh = v.vehicleId.length > 6 ? v.vehicleId.slice(-5) : v.vehicleId;
      const rawBadge = hasSameRouteSiblings && v.sourceRouteId
        ? `${v.sourceRouteId} · ${shortVeh}`
        : v.sourceRouteId || v.vehicleId;
      const labelText = escapeHtml(rawBadge);
      const badgeWidth = Math.max(54, Math.min(118, rawBadge.length * 8 + 18));
      const friendlyStatus = explainDataStatus(v.status, lang, { ageSec: v.fixAgeSec }).label;
      const obsTime = formatChennaiTime(v.observedAtIso, lang);
      const nextStopHtml = v.capabilities?.nextStop
        ? `${escapeHtml(isTa ? 'அடுத்து / அருகில்' : 'Near / Next')}: ${escapeHtml(v.capabilities.nextStop)}<br/>`
        : '';
      const accessibleTitle = `${isTa ? 'பேருந்து' : 'Bus'} ${v.sourceRouteId || ''} (${v.vehicleId}), ${friendlyStatus}`;

      const icon = L.divIcon({
        className: 'ztransit-bus-marker',
        html: `<div style="background:${fillColor};color:#FFFFFF;font-family:JetBrains Mono,monospace;font-size:11px;font-weight:700;padding:3px 7px;border-radius:6px;border:2px solid #FFFFFF;white-space:nowrap;text-align:center;box-shadow:0 1px 4px rgba(15,23,42,0.35)">${labelText}</div>`,
        iconSize: [badgeWidth, 24],
        iconAnchor: [Math.round(badgeWidth / 2), 12],
      });

      const prev = prevSnapshot.get(v.vehicleId);
      const shouldGlide =
        !skipMotion &&
        v.status === 'LIVE' &&
        prev != null &&
        v.timestamp > prev.timestamp &&
        (Math.abs(prev.lat - v.lat) > 0.00001 || Math.abs(prev.lon - v.lon) > 0.00001);

      const initialLat = shouldGlide ? prev.lat : v.lat;
      const initialLon = shouldGlide ? prev.lon : v.lon;

      const marker = L.marker([initialLat, initialLon], {
        icon,
        title: accessibleTitle,
        alt: accessibleTitle,
      }).bindPopup(
        `<div style="font-size:13px;line-height:1.45">
          <strong>${escapeHtml(isTa ? 'பேருந்து' : 'Bus')} ${escapeHtml(
            v.sourceRouteId || v.vehicleId
          )} · ${escapeHtml(v.vehicleId)}</strong><br/>
          ${nextStopHtml}
          ${escapeHtml(friendlyStatus)}<br/>
          ${escapeHtml(isTa ? 'கடைசியாகப் பார்த்த நேரம்' : 'Last seen')}: ${escapeHtml(obsTime)}<br/>
          ${tags.length ? `${escapeHtml(isTa ? 'வசதிகள்' : 'Features')}: ${escapeHtml(tags.join(', '))}` : ''}
        </div>`
      );

      marker.on('click', () => {
        onSelectVehicleRef.current?.(v);
      });

      marker.addTo(vehicleLayer);

      if (shouldGlide && prev) {
        toGlide.push({
          marker,
          fromLat: prev.lat,
          fromLon: prev.lon,
          toLat: v.lat,
          toLon: v.lon,
        });
      }
    }

    prevVehiclesRef.current = nextSnapshot;

    if (toGlide.length > 0) {
      const GLIDE_MS = 800;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / GLIDE_MS);
        const eased = 1 - Math.pow(1 - t, 3);
        for (const item of toGlide) {
          const lat = item.fromLat + (item.toLat - item.fromLat) * eased;
          const lon = item.fromLon + (item.toLon - item.fromLon) * eased;
          item.marker.setLatLng([lat, lon]);
        }
        if (t < 1) {
          vehicleAnimRef.current = requestAnimationFrame(step);
        } else {
          vehicleAnimRef.current = null;
        }
      };
      vehicleAnimRef.current = requestAnimationFrame(step);
    }

    return () => {
      if (vehicleAnimRef.current) {
        cancelAnimationFrame(vehicleAnimRef.current);
        vehicleAnimRef.current = null;
      }
    };
  }, [vehicles, showRealtime, reduceMotion, lang]);

  // Render Alerts, Road Slowdowns & Bus Detours with Plain-Language Bilingual Popups
  useEffect(() => {
    const alertLayer = layersRef.current.alerts;
    if (!alertLayer) return;
    alertLayer.clearLayers();
    if (!showAlerts) return;

    const isTa = lang === 'ta';
    const plottedIds = new Set<string>();

    for (const inc of incidentGeometries) {
      if (!inc.parsedGeometry) continue;
      plottedIds.add(inc.id);
      const replayTag = inc.isReplay
        ? isTa
          ? ' · <strong>மாதிரி சோதனை (நேரலை அல்ல)</strong>'
          : ' · <strong>Sample replay (not live)</strong>'
        : '';
      const headerLabel = isTa ? 'அதிகாரப்பூர்வ போக்குவரத்து அறிவிப்பு' : 'Official traffic announcement';
      const popupHtml = `<div style="font-size:13px;max-width:260px;line-height:1.45">
        <strong>${escapeHtml(headerLabel)}${replayTag}</strong><br/>
        <em>${escapeHtml(inc.place)}</em><br/>
        ${escapeHtml(inc.text.slice(0, 220))}${inc.text.length > 220 ? '...' : ''}
      </div>`;

      for (const line of inc.parsedGeometry.lines) {
        if (line.length < 2) continue;
        L.polyline(line, {
          color: '#B42318',
          weight: 6,
          opacity: 0.85,
          dashArray: '8 5',
        })
          .bindPopup(popupHtml)
          .addTo(alertLayer);
      }

      for (const [lat, lon] of inc.parsedGeometry.points) {
        L.circleMarker([lat, lon], {
          radius: 9,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#B42318',
          fillOpacity: 0.92,
        })
          .bindPopup(popupHtml)
          .addTo(alertLayer);
      }
    }

    for (const a of alerts) {
      if (plottedIds.has(a.id)) continue;
      if (a.lat == null || a.lon == null) continue;
      const m = L.circleMarker([a.lat, a.lon], {
        radius: 9,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#B42318',
        fillOpacity: 0.9,
      }).bindPopup(
        `<div style="font-size:13px;max-width:260px;line-height:1.45">
          <strong>${escapeHtml(isTa ? 'அதிகாரப்பூர்வ அறிவிப்பு' : 'Official alert')} · ${escapeHtml(a.agency)}</strong><br/>
          <em>${escapeHtml(a.place)}</em><br/>
          ${escapeHtml(a.text.slice(0, 220))}${a.text.length > 220 ? '...' : ''}
        </div>`
      );
      m.addTo(alertLayer);
    }

    // Road speed slowdowns (using describeRoadStretch so "Unknown stop" never leaks)
    for (const spd of speedAnomalies) {
      if (!spd.coords || spd.coords.length < 2) continue;
      const color = spd.severity === 'SEVERE' ? '#C2410C' : '#D97706';
      const stretch = describeRoadStretch(spd.fromStopName, spd.toStopName, lang);
      const heading =
        spd.severity === 'SEVERE'
          ? isTa
            ? 'மிக மெதுவான போக்குவரத்து'
            : 'Heavy traffic slowdown'
          : isTa
            ? 'வழக்கத்தை விட மெதுவான போக்குவரத்து'
            : 'Slower traffic than usual';
      const note = isTa
        ? 'நேரலை பேருந்து வேகத்திலிருந்து கண்டறியப்பட்டது (அதிகாரப்பூர்வ அறிவிப்பு அல்ல).'
        : 'Detected from live bus speeds (not an official alert).';

      const popupHtml = `<div style="font-size:13px;max-width:260px;line-height:1.45">
        <strong>${escapeHtml(heading)}</strong><br/>
        <em>${escapeHtml(stretch.locationText)}</em><br/>
        ${escapeHtml(isTa ? 'இப்போது' : 'Now')}: <strong>${spd.speedNowKmph} km/h</strong> (${escapeHtml(
          isTa ? 'வழக்கம்' : 'usual'
        )} ${spd.speedTypicalKmph} km/h)<br/>
        <span style="color:#475467;font-size:12px">${escapeHtml(note)}</span>
      </div>`;
      L.polyline(spd.coords, {
        color,
        weight: spd.severity === 'SEVERE' ? 5 : 4,
        opacity: 0.85,
      })
        .bindPopup(popupHtml)
        .addTo(alertLayer);
    }

    // Inferred bus detours (clearly marked unconfirmed)
    for (const dev of busDeviations) {
      const heading = isTa
        ? `வழிமாற்றம் இருக்கலாம் · பேருந்து ${dev.routeShortName}`
        : `Possible bus detour · Bus ${dev.routeShortName}`;
      const body = isTa
        ? `நேரலை GPS-இன் படி இந்தப் பேருந்து வழக்கமான சாலையிலிருந்து சுமார் ${dev.offRouteMeters} மீ விலகிச் செல்கிறது.`
        : `Live GPS shows this bus traveling about ${dev.offRouteMeters} m away from its normal road.`;
      const caveat = isTa
        ? 'அதிகாரப்பூர்வ MTC அறிவிப்பு அல்ல.'
        : 'Not confirmed by an official MTC announcement.';

      const popupHtml = `<div style="font-size:13px;max-width:260px;line-height:1.45">
        <strong>${escapeHtml(heading)}</strong><br/>
        ${escapeHtml(body)}<br/>
        <em style="color:#475467;font-size:12px">${escapeHtml(caveat)}</em>
      </div>`;
      L.circleMarker([dev.lat, dev.lon], {
        radius: 8,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#B45309',
        fillOpacity: 0.92,
      })
        .bindPopup(popupHtml)
        .addTo(alertLayer);
    }
  }, [alerts, incidentGeometries, speedAnomalies, busDeviations, showAlerts, lang]);

  const hasAlertsLayer =
    showAlerts &&
    (alerts.length > 0 ||
      incidentGeometries.length > 0 ||
      speedAnomalies.length > 0 ||
      busDeviations.length > 0);
  const hasJourneyOrRoute = Boolean(journey || routeDirection);

  return (
    <div className="cw-card overflow-hidden">
      <div
        ref={containerRef}
        role="region"
        aria-label={lang === 'ta' ? 'சென்னை போக்குவரத்து வரைபடம்' : 'Chennai transit map'}
        className={`w-full ${heightClass}`}
      />

      {/* Explicit Scannable Map Legend (Shape + Color + Plain Text, never color alone) */}
      <div
        style={{
          backgroundColor: 'var(--surface-subtle)',
          borderColor: 'var(--divider)',
          color: 'var(--ink)',
        }}
        className="px-3.5 py-2.5 border-t flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]"
        aria-label={legendCopy.title}
      >
        <span style={{ color: 'var(--muted)' }} className="font-semibold">
          {legendCopy.title}:
        </span>

        {hasJourneyOrRoute ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-4 h-1 rounded-full"
                style={{ backgroundColor: '#2457A7' }}
              />
              <span>{legendCopy.busRoute}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-4 h-1 rounded-full"
                style={{ backgroundColor: '#087E8B' }}
              />
              <span>{legendCopy.metroRoute}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-4 border-t-2 border-dashed"
                style={{ borderColor: '#526171' }}
              />
              <span>{legendCopy.walkPath}</span>
            </span>
          </>
        ) : null}

        {showRealtime ? (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block w-3 h-3 rounded-sm border border-white"
              style={{ backgroundColor: '#166534' }}
            />
            <span>{legendCopy.liveBus}</span>
          </span>
        ) : null}

        {(hasAlertsLayer || showAlerts) ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-3 h-3 rounded-full border border-white"
                style={{ backgroundColor: '#B42318' }}
              />
              <span>{legendCopy.officialAlert}</span>
            </span>
            {speedAnomalies.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-4 h-1 rounded-full"
                  style={{ backgroundColor: '#D97706' }}
                />
                <span>{legendCopy.slowerTraffic}</span>
              </span>
            ) : null}
            {busDeviations.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-3 h-3 rounded-full border border-white"
                  style={{ backgroundColor: '#B45309' }}
                />
                <span>{legendCopy.possibleDetour}</span>
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      <div
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--divider)',
          color: 'var(--muted)',
        }}
        className="px-3.5 py-2 border-t flex flex-wrap items-center justify-between gap-2 text-[12px]"
      >
        <span>
          {lang === 'ta' ? 'வரைபடம்' : 'Map'}: {tileProvider} · © OpenStreetMap / CARTO
        </span>
        <span className="tabular-nums">
          {showRealtime
            ? lang === 'ta'
              ? `${vehicles.length} நேரலை பேருந்துகள் காட்டப்படுகின்றன`
              : `${vehicles.length} live bus${vehicles.length === 1 ? '' : 'es'} shown`
            : COPY[lang].planner.overlayHidden}
        </span>
      </div>
    </div>
  );
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
