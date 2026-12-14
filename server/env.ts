import dotenv from 'dotenv';

dotenv.config({ override: true });

export function getReclaimApiBase(): string {
  const val = (process.env.RECLAIM_API_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai')) {
    return 'https://api.reclaim.city';
  }
  return val;
}

export function getReclaimMapsBase(): string {
  const val = (process.env.RECLAIM_MAPS_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai')) {
    return 'https://maps.reclaim.city';
  }
  return val;
}

export function getReclaimMetroBase(): string {
  const val = (process.env.RECLAIM_METRO_RT_BASE || '').trim().replace(/\/+$/, '');
  if (!val || val.includes('reclaim.ai') || val === 'https://api.reclaim.city') {
    return 'https://metro.reclaim.city';
  }
  return val;
}

export function getZTransitUserAgent(): string {
  const explicit = (process.env.ZTRANSIT_USER_AGENT || '').trim();
  if (explicit) return explicit;
  const nom = (process.env.NOMINATIM_USER_AGENT || '').trim();
  if (nom) return nom;
  return 'ZTransit-Chennai-Assistant/1.0 (+https://github.com/lavu1454/Ztransit)';
}

export function getIncidentPollSec(): number {
  const raw = Number(process.env.INCIDENT_POLL_SEC || 60);
  return Number.isFinite(raw) && raw > 0 ? raw : 60;
}

export function getFeedMaxPollAgeSec(): number {
  const raw = Number(process.env.FEED_MAX_POLL_AGE_SEC || 300);
  return Number.isFinite(raw) && raw >= 30 ? raw : 300;
}

export function getClearMissedPolls(): number {
  const raw = Number(process.env.CLEAR_MISSED_POLLS || 2);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 2;
}

export function getSourceSilenceWindowSec(): number {
  const raw = Number(process.env.SOURCE_SILENCE_WINDOW_SEC || 86400);
  return Number.isFinite(raw) && raw >= 60 ? raw : 86400;
}

export function isReplayEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return process.env.ENABLE_REPLAY === 'true';
  }
  return process.env.ENABLE_REPLAY !== 'false';
}

export function getMonitorLeadMin(): number {
  const raw = Number(process.env.MONITOR_LEAD_MIN || 45);
  return Number.isFinite(raw) && raw >= 0 ? raw : 45;
}

export function getMonitorTailMin(): number {
  const raw = Number(process.env.MONITOR_TAIL_MIN || 30);
  return Number.isFinite(raw) && raw >= 0 ? raw : 30;
}

export function getJourneyRetentionHours(): number {
  const raw = Number(process.env.JOURNEY_RETENTION_HOURS || 24);
  return Number.isFinite(raw) && raw >= 1 ? raw : 24;
}

export function getGeometryBufferMeters(): number {
  const raw = Number(process.env.GEOMETRY_BUFFER_M || 150);
  return Number.isFinite(raw) && raw >= 10 ? raw : 150;
}

export function getMaxReplanCalls(): number {
  const raw = Number(process.env.MAX_REPLAN_CALLS || 4);
  return Number.isFinite(raw) && raw >= 1 && raw <= 10 ? Math.floor(raw) : 4;
}

export function getSpeedsPollSec(): number {
  const raw = Number(process.env.SPEEDS_POLL_SEC || 60);
  return Number.isFinite(raw) && raw >= 30 ? raw : 60;
}

export function getOverpassUrl(): string {
  const val = (process.env.OVERPASS_URL || '').trim();
  return val || 'https://overpass-api.de/api/interpreter';
}

export function getOverpassPollSec(): number {
  const raw = Number(process.env.OVERPASS_POLL_SEC || 900);
  return Number.isFinite(raw) && raw >= 120 ? raw : 900;
}

export function getDeviationDistanceMeters(): number {
  const raw = Number(process.env.DEVIATION_DISTANCE_M || 280);
  return Number.isFinite(raw) && raw >= 50 ? raw : 280;
}

export function getDeviationTerminalExclusionMeters(): number {
  const raw = Number(process.env.DEVIATION_TERMINAL_EXCLUSION_M || 300);
  return Number.isFinite(raw) && raw >= 50 ? raw : 300;
}

export function getDeviationMinMovementMeters(): number {
  const raw = Number(process.env.DEVIATION_MIN_MOVEMENT_M || 35);
  return Number.isFinite(raw) && raw >= 5 ? raw : 35;
}

export function getTomTomApiKey(): string {
  return (process.env.TOMTOM_API_KEY || '').trim();
}

export function getHereApiKey(): string {
  return (process.env.HERE_API_KEY || '').trim();
}

export function getGoogleMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || '').trim();
}

export function getFixFreshSec(): number {
  const raw = Number(process.env.FIX_FRESH_SEC || 180);
  return Number.isFinite(raw) && raw >= 30 ? raw : 180;
}

export function getAlarmWarnStaleSec(): number {
  const raw = Number(process.env.ALARM_WARN_STALE_SEC || 360);
  return Number.isFinite(raw) && raw >= 60 ? raw : 360;
}

export function getAlarmLostMin(): number {
  const raw = Number(process.env.ALARM_LOST_MIN || 15);
  return Number.isFinite(raw) && raw >= 3 ? raw : 15;
}

export function getAlarmStopsBefore(): number {
  const raw = Number(process.env.ALARM_STOPS_BEFORE || 2);
  return Number.isFinite(raw) && raw >= 1 && raw <= 5 ? Math.floor(raw) : 2;
}

export function getSlowRatio(): number {
  const raw = Number(process.env.SLOW_RATIO || 0.55);
  return Number.isFinite(raw) && raw > 0.1 && raw < 1 ? raw : 0.55;
}

export function isDeviationHintEnabled(): boolean {
  return process.env.ENABLE_DEVIATION_HINT === 'true';
}

export function getDeviationMinFixes(): number {
  const raw = Number(process.env.DEVIATION_MIN_FIXES || 3);
  return Number.isFinite(raw) && raw >= 2 ? Math.floor(raw) : 3;
}

export function getPollStatusSec(): number {
  const raw = Number(process.env.POLL_STATUS_SEC || 20);
  return Number.isFinite(raw) && raw >= 10 ? raw : 20;
}



