import './env.ts';
import AdmZip from 'adm-zip';
import { parse } from 'csv-parse/sync';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FeedVersionRecord } from '../shared/types.ts';
import { getDb } from './db.ts';
import { getReclaimMapsBase } from './env.ts';
import { fetchUpstream, updateDataSourceHealth } from './inspector.ts';

export interface GtfsTimeResult {
  raw: string;
  seconds: number;
  hhmm: string;
}

/**
 * Parses GTFS HH:MM:SS including extended service day hours >= 24:00:00 (e.g. 25:15:00).
 */
export function parseGtfsTime(value: string): GtfsTimeResult | null {
  const trimmed = (value || '').trim();
  const match = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59) return null;
  const totalSeconds = hours * 3600 + minutes * 60 + seconds;
  const displayH = String(hours % 24).padStart(2, '0');
  const displayM = String(minutes).padStart(2, '0');
  return {
    raw: trimmed,
    seconds: totalSeconds,
    hhmm: `${displayH}:${displayM}`,
  };
}

export function formatSecondsToGtfsTime(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatSecondsToClock(totalSeconds: number): string {
  const norm = ((totalSeconds % 86400) + 86400) % 86400;
  const h = Math.floor(norm / 3600);
  const m = Math.floor((norm % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Returns YYYYMMDD in Asia/Kolkata timezone (or specified Date/YYYY-MM-DD string).
 */
export function toServiceDateYmd(input?: string): string {
  if (input && /^\d{8}$/.test(input)) return input;
  if (input && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input.replace(/-/g, '');
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.ZTRANSIT_TIMEZONE || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}${m}${d}`;
}

export function getChennaiNowSeconds(): number {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.ZTRANSIT_TIMEZONE || 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value || '0');
  const m = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  const s = Number(parts.find((p) => p.type === 'second')?.value || '0');
  return h * 3600 + m * 60 + s;
}

export function getWeekdayColumnForYmd(ymd: string): keyof {
  monday: number;
  tuesday: number;
  wednesday: number;
  thursday: number;
  friday: number;
  saturday: number;
  sunday: number;
} {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(4, 6)) - 1;
  const d = Number(ymd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m, d));
  const day = dt.getUTCDay();
  const map = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
  return map[day];
}

export function getActiveServiceIdsForDate(feedId: string, ymd: string): Set<string> {
  const db = getDb();
  const col = getWeekdayColumnForYmd(ymd);
  const active = new Set<string>();

  const calRows = db
    .prepare(
      `SELECT source_service_id, ${col} as runs FROM service_calendars
       WHERE feed_id = ? AND start_date <= ? AND end_date >= ?`
    )
    .all(feedId, ymd, ymd) as Array<{ source_service_id: string; runs: number }>;

  for (const row of calRows) {
    if (row.runs === 1) {
      active.add(row.source_service_id);
    }
  }

  const exRows = db
    .prepare(
      `SELECT service_id, exception_type FROM calendar_exceptions
       WHERE feed_id = ? AND date = ?`
    )
    .all(feedId, ymd) as Array<{ service_id: string; exception_type: number }>;

  for (const ex of exRows) {
    if (ex.exception_type === 1) active.add(ex.service_id);
    if (ex.exception_type === 2) active.delete(ex.service_id);
  }

  return active;
}

function readZipCsv(zip: AdmZip, filename: string): Array<Record<string, string>> {
  const entry = zip.getEntry(filename);
  if (!entry) return [];
  const raw = entry.getData().toString('utf8');
  return parse(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Array<Record<string, string>>;
}

function splitCsvLineFast(line: string): string[] {
  if (!line.includes('"')) {
    return line.split(',');
  }
  const res: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      res.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  res.push(cur.trim());
  return res;
}

export interface IngestFeedSpec {
  feedId: string;
  sourceId: string;
  url: string;
  localPath: string;
}

export const CHENNAI_GTFS_FEEDS: IngestFeedSpec[] = [
  {
    feedId: 'mtc',
    sourceId: 'reclaim_gtfs_mtc',
    url: `${getReclaimMapsBase()}/gtfs/mtc.zip`,
    localPath: path.resolve(process.cwd(), 'data/gtfs/mtc.zip'),
  },
  {
    feedId: 'chennai-metro',
    sourceId: 'reclaim_gtfs_cmrl',
    url: `${getReclaimMapsBase()}/gtfs/chennai-metro.zip`,
    localPath: path.resolve(process.cwd(), 'data/gtfs/chennai-metro.zip'),
  },
];

async function ensureZipFile(spec: IngestFeedSpec): Promise<{ buffer: Buffer; sha256: string }> {
  const dir = path.dirname(spec.localPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (fs.existsSync(spec.localPath)) {
    const buf = fs.readFileSync(spec.localPath);
    if (buf.length > 1000) {
      const sha256 = createHash('sha256').update(buf).digest('hex');
      return { buffer: buf, sha256 };
    }
  }

  const res = await fetchUpstream<Buffer>(spec.url, {
    feature: `gtfs_download_${spec.feedId}`,
    sourceId: spec.sourceId,
    timeoutMs: 120000,
    retries: 2,
    responseType: 'buffer',
    decodePreview: (b) => ({
      format: 'text',
      preview: `GTFS ZIP archive (${(b as Buffer).length} bytes)`,
    }),
  });

  if (!res.ok || !res.data) {
    throw new Error(`Failed to download GTFS feed ${spec.feedId}: ${res.error}`);
  }

  fs.writeFileSync(spec.localPath, res.data);
  const sha256 = createHash('sha256').update(res.data).digest('hex');
  return { buffer: res.data, sha256 };
}

export async function ingestGtfsFeedIfNeeded(
  spec: IngestFeedSpec,
  forceRefresh = false
): Promise<FeedVersionRecord> {
  const db = getDb();

  if (forceRefresh && fs.existsSync(spec.localPath)) {
    const res = await fetchUpstream<Buffer>(spec.url, {
      feature: `gtfs_refresh_${spec.feedId}`,
      sourceId: spec.sourceId,
      timeoutMs: 120000,
      retries: 2,
      responseType: 'buffer',
    });
    if (res.ok && res.data) {
      fs.writeFileSync(spec.localPath, res.data);
    }
  }

  const { buffer, sha256 } = await ensureZipFile(spec);

  const existing = db
    .prepare(
      `SELECT * FROM feed_versions WHERE feed_id = ? AND sha256 = ? AND is_active = 1 ORDER BY id DESC LIMIT 1`
    )
    .get(spec.feedId, sha256) as Record<string, unknown> | undefined;

  if (existing && !forceRefresh) {
    updateDataSourceHealth(spec.sourceId, true, null, {
      feedVersion: String(existing.feed_version),
      serviceStart: String(existing.service_start),
      serviceEnd: String(existing.service_end),
      checksum: sha256,
    });
    return mapFeedVersionRow(existing);
  }

  const zip = new AdmZip(buffer);
  const requiredFiles = ['agency.txt', 'routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt'];
  for (const reqFile of requiredFiles) {
    if (!zip.getEntry(reqFile)) {
      throw new Error(`GTFS validation failed for ${spec.feedId}: missing ${reqFile}`);
    }
  }

  const agencies = readZipCsv(zip, 'agency.txt');
  const feedInfo = readZipCsv(zip, 'feed_info.txt');
  const calendars = readZipCsv(zip, 'calendar.txt');
  const calendarDates = readZipCsv(zip, 'calendar_dates.txt');
  const routes = readZipCsv(zip, 'routes.txt');
  const stops = readZipCsv(zip, 'stops.txt');
  const trips = readZipCsv(zip, 'trips.txt');

  const feedVersionStr =
    feedInfo[0]?.feed_version || `${spec.feedId}-${sha256.slice(0, 12)}`;
  const serviceStart =
    feedInfo[0]?.feed_start_date ||
    calendars[0]?.start_date ||
    '20260101';
  const serviceEnd =
    feedInfo[0]?.feed_end_date ||
    calendars[0]?.end_date ||
    '20271231';

  const validStopIds = new Set<string>();
  const validRouteIds = new Set<string>();
  const validTripIds = new Set<string>();

  const runImport = db.transaction(() => {
    // Clear existing rows for this feed atomically inside transaction
    db.prepare(`DELETE FROM stop_times WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM shape_points WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM trips WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM routes WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM stops WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM service_calendars WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM calendar_exceptions WHERE feed_id = ?`).run(spec.feedId);
    db.prepare(`DELETE FROM agencies WHERE feed_id = ?`).run(spec.feedId);

    const insAgency = db.prepare(`
      INSERT INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const a of agencies) {
      const srcId = a.agency_id || spec.feedId;
      insAgency.run(
        `${spec.feedId}:${srcId}`,
        spec.feedId,
        srcId,
        a.agency_name || srcId,
        a.agency_url || null,
        a.agency_timezone || 'Asia/Kolkata',
        a.agency_lang || 'en'
      );
    }
    const defaultAgencyId = `${spec.feedId}:${agencies[0]?.agency_id || spec.feedId}`;

    const insCal = db.prepare(`
      INSERT INTO service_calendars (
        id, feed_id, source_service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const c of calendars) {
      insCal.run(
        `${spec.feedId}:${c.service_id}`,
        spec.feedId,
        c.service_id,
        Number(c.monday || 0),
        Number(c.tuesday || 0),
        Number(c.wednesday || 0),
        Number(c.thursday || 0),
        Number(c.friday || 0),
        Number(c.saturday || 0),
        Number(c.sunday || 0),
        c.start_date,
        c.end_date
      );
    }

    const insEx = db.prepare(`
      INSERT OR REPLACE INTO calendar_exceptions (feed_id, service_id, date, exception_type)
      VALUES (?, ?, ?, ?)
    `);
    for (const cd of calendarDates) {
      insEx.run(spec.feedId, cd.service_id, cd.date, Number(cd.exception_type));
    }

    const insStop = db.prepare(`
      INSERT INTO stops (id, feed_id, source_stop_id, stop_code, stop_name, stop_lat, stop_lon, location_type, parent_station)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let stopsCount = 0;
    for (const s of stops) {
      const lat = Number(s.stop_lat);
      const lon = Number(s.stop_lon);
      if (!s.stop_id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const cid = `${spec.feedId}:${s.stop_id}`;
      validStopIds.add(cid);
      insStop.run(
        cid,
        spec.feedId,
        s.stop_id,
        s.stop_code || null,
        s.stop_name || s.stop_id,
        lat,
        lon,
        Number(s.location_type || 0),
        s.parent_station ? `${spec.feedId}:${s.parent_station}` : null
      );
      stopsCount++;
    }

    const insRoute = db.prepare(`
      INSERT INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    let routesCount = 0;
    for (const r of routes) {
      if (!r.route_id) continue;
      const cid = `${spec.feedId}:${r.route_id}`;
      const agencyFk = r.agency_id ? `${spec.feedId}:${r.agency_id}` : defaultAgencyId;
      validRouteIds.add(cid);
      insRoute.run(
        cid,
        spec.feedId,
        r.route_id,
        agencyFk,
        r.route_short_name || r.route_id,
        r.route_long_name || r.route_short_name || r.route_id,
        Number(r.route_type ?? 3)
      );
      routesCount++;
    }

    const insTrip = db.prepare(`
      INSERT INTO trips (id, feed_id, source_trip_id, route_id, service_id, direction_id, shape_id, trip_headsign, service_tier, wheelchair_accessible)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let tripsCount = 0;
    for (const t of trips) {
      if (!t.trip_id || !t.route_id) continue;
      const routeFk = `${spec.feedId}:${t.route_id}`;
      if (!validRouteIds.has(routeFk)) continue;
      const cid = `${spec.feedId}:${t.trip_id}`;
      validTripIds.add(cid);
      insTrip.run(
        cid,
        spec.feedId,
        t.trip_id,
        routeFk,
        t.service_id,
        Number(t.direction_id || 0),
        t.shape_id || null,
        t.trip_headsign || null,
        t.service_tier || null,
        Number(t.wheelchair_accessible || 0)
      );
      tripsCount++;
    }

    // Stream-parse stop_times.txt line-by-line for speed and memory efficiency
    const stopTimesEntry = zip.getEntry('stop_times.txt');
    let stopTimesCount = 0;
    if (stopTimesEntry) {
      const rawSt = stopTimesEntry.getData().toString('utf8');
      const lines = rawSt.split(/\r?\n/);
      const header = splitCsvLineFast((lines[0] || '').replace(/^\uFEFF/, ''));
      const idxTrip = header.indexOf('trip_id');
      const idxArr = header.indexOf('arrival_time');
      const idxDep = header.indexOf('departure_time');
      const idxStop = header.indexOf('stop_id');
      const idxSeq = header.indexOf('stop_sequence');

      const insSt = db.prepare(`
        INSERT OR IGNORE INTO stop_times (trip_id, feed_id, arrival_time, departure_time, arrival_seconds, departure_seconds, stop_id, stop_sequence)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = splitCsvLineFast(line);
        const srcTrip = cols[idxTrip];
        const srcStop = cols[idxStop];
        if (!srcTrip || !srcStop) continue;
        const tripFk = `${spec.feedId}:${srcTrip}`;
        const stopFk = `${spec.feedId}:${srcStop}`;
        if (!validTripIds.has(tripFk) || !validStopIds.has(stopFk)) continue;

        const arrParsed = parseGtfsTime(cols[idxArr] || cols[idxDep] || '');
        const depParsed = parseGtfsTime(cols[idxDep] || cols[idxArr] || '');
        if (!arrParsed || !depParsed) continue;

        const seq = Number(cols[idxSeq]);
        if (!Number.isFinite(seq)) continue;

        insSt.run(
          tripFk,
          spec.feedId,
          arrParsed.raw,
          depParsed.raw,
          arrParsed.seconds,
          depParsed.seconds,
          stopFk,
          seq
        );
        stopTimesCount++;
      }
    }

    // Parse shapes.txt line-by-line
    const shapesEntry = zip.getEntry('shapes.txt');
    let shapesCount = 0;
    if (shapesEntry) {
      const rawShp = shapesEntry.getData().toString('utf8');
      const lines = rawShp.split(/\r?\n/);
      const header = splitCsvLineFast((lines[0] || '').replace(/^\uFEFF/, ''));
      const idxId = header.indexOf('shape_id');
      const idxLat = header.indexOf('shape_pt_lat');
      const idxLon = header.indexOf('shape_pt_lon');
      const idxSeq = header.indexOf('shape_pt_sequence');

      const insShp = db.prepare(`
        INSERT OR IGNORE INTO shape_points (feed_id, shape_id, pt_sequence, pt_lat, pt_lon)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = splitCsvLineFast(line);
        const shapeId = cols[idxId];
        const lat = Number(cols[idxLat]);
        const lon = Number(cols[idxLon]);
        const seq = Number(cols[idxSeq]);
        if (!shapeId || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(seq)) continue;
        insShp.run(spec.feedId, shapeId, seq, lat, lon);
        shapesCount++;
      }
    }

    if (routesCount === 0 || stopsCount === 0 || tripsCount === 0 || stopTimesCount === 0) {
      throw new Error(`GTFS integrity check failed for ${spec.feedId}: empty tables`);
    }

    db.prepare(`UPDATE feed_versions SET is_active = 0 WHERE feed_id = ?`).run(spec.feedId);
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO feed_versions (
          feed_id, source_url, sha256, feed_version, service_start, service_end,
          ingested_at, is_active, routes_count, stops_count, trips_count, stop_times_count, shapes_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        spec.feedId,
        spec.url,
        sha256,
        feedVersionStr,
        serviceStart,
        serviceEnd,
        now,
        routesCount,
        stopsCount,
        tripsCount,
        stopTimesCount,
        shapesCount
      );

    return Number(info.lastInsertRowid);
  });

  const rowId = runImport();
  updateDataSourceHealth(spec.sourceId, true, null, {
    feedVersion: feedVersionStr,
    serviceStart,
    serviceEnd,
    checksum: sha256,
  });

  const inserted = db
    .prepare(`SELECT * FROM feed_versions WHERE id = ?`)
    .get(rowId) as Record<string, unknown>;
  return mapFeedVersionRow(inserted);
}

export async function ensureAllChennaiFeedsIngested(): Promise<FeedVersionRecord[]> {
  const results: FeedVersionRecord[] = [];
  for (const spec of CHENNAI_GTFS_FEEDS) {
    try {
      results.push(await ingestGtfsFeedIfNeeded(spec, false));
    } catch (err) {
      console.error(`[ZTransit] GTFS feed ingestion failed for ${spec.feedId}:`, err);
    }
  }
  return results;
}

export function getActiveFeedVersions(): FeedVersionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM feed_versions WHERE is_active = 1 ORDER BY feed_id ASC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapFeedVersionRow);
}

function mapFeedVersionRow(r: Record<string, unknown>): FeedVersionRecord {
  return {
    id: Number(r.id),
    feedId: String(r.feed_id),
    sourceUrl: String(r.source_url),
    sha256: String(r.sha256),
    feedVersion: String(r.feed_version),
    serviceStart: String(r.service_start),
    serviceEnd: String(r.service_end),
    ingestedAt: String(r.ingested_at),
    isActive: Number(r.is_active) === 1,
    routesCount: Number(r.routes_count),
    stopsCount: Number(r.stops_count),
    tripsCount: Number(r.trips_count),
    stopTimesCount: Number(r.stop_times_count),
    shapesCount: Number(r.shapes_count),
  };
}
