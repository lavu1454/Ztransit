import type {
  RouteMappingMatch,
  RouteMappingMethod,
  RouteMappingReport,
  UnmappedProviderRouteRecord,
} from '../shared/types.ts';
import { getDb } from './db.ts';

// Verified explicit aliases only (must never guess fuzzy route numbers)
const VERIFIED_ROUTE_ALIASES: Record<string, string[]> = {};

export interface SplitProviderRoutesResult {
  rawValues: string[];
  tokens: string[];
}

export function normalizeRouteToken(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function splitCompoundProviderRoutes(rawValues: unknown): SplitProviderRoutesResult {
  if (!Array.isArray(rawValues)) {
    return { rawValues: [], tokens: [] };
  }
  const seenRaw = new Set<string>();
  const rawList: string[] = [];
  const seenTok = new Set<string>();
  const tokens: string[] = [];

  for (const item of rawValues) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const rawStr = String(item).trim().replace(/\s+/g, ' ');
    if (!rawStr) continue;
    if (!seenRaw.has(rawStr)) {
      seenRaw.add(rawStr);
      rawList.push(rawStr);
    }

    // Defensive compound splitting on '/', ',', ';'
    for (const part of rawStr.split(/[\/,;]+/)) {
      const cleaned = part.trim().replace(/\s+/g, ' ');
      if (cleaned && !seenTok.has(cleaned)) {
        seenTok.add(cleaned);
        tokens.push(cleaned);
      }
    }
  }

  return { rawValues: rawList, tokens };
}

interface GtfsRouteRow {
  id: string;
  feed_id: string;
  source_route_id: string;
  route_short_name: string;
  route_long_name: string;
}

export interface ResolvedRouteTokenResult {
  token: string;
  normalizedToken: string;
  mapped: boolean;
  method: RouteMappingMethod | null;
  matches: RouteMappingMatch[];
}

export function resolveProviderRouteTokens(
  tokens: string[],
  opts?: {
    persist?: boolean;
    sampleIncidentId?: string | null;
    verifiedAt?: string;
    feedId?: string;
  }
): {
  resolved: ResolvedRouteTokenResult[];
  mappedGtfsRouteIds: Set<string>;
  mappedGtfsShortNames: Set<string>;
  unmappedTokens: string[];
  primaryMethod: RouteMappingMethod | null;
} {
  const db = getDb();
  const feedId = opts?.feedId || 'mtc';
  const verifiedAt = opts?.verifiedAt || new Date().toISOString();
  const persist = Boolean(opts?.persist);

  const gtfsRoutes = db
    .prepare(
      `SELECT id, feed_id, source_route_id, route_short_name, route_long_name
       FROM routes
       WHERE feed_id = ?`
    )
    .all(feedId) as GtfsRouteRow[];

  const byExact = new Map<string, GtfsRouteRow[]>();
  const byNormalized = new Map<string, GtfsRouteRow[]>();

  for (const r of gtfsRoutes) {
    for (const key of [r.route_short_name, r.source_route_id]) {
      const exactKey = key.trim();
      if (exactKey) {
        const list = byExact.get(exactKey) || [];
        if (!list.some((x) => x.id === r.id)) list.push(r);
        byExact.set(exactKey, list);
      }

      const normKey = normalizeRouteToken(key);
      if (normKey) {
        const list = byNormalized.get(normKey) || [];
        if (!list.some((x) => x.id === r.id)) list.push(r);
        byNormalized.set(normKey, list);
      }
    }
  }

  const upsertAlias = persist
    ? db.prepare(`
        INSERT INTO route_alias_map (
          provider_route_id, gtfs_route_id, gtfs_short_name, feed_id, method, variant_kind, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_route_id, gtfs_route_id) DO UPDATE SET
          gtfs_short_name = excluded.gtfs_short_name,
          method = excluded.method,
          variant_kind = excluded.variant_kind,
          verified_at = excluded.verified_at
      `)
    : null;

  const upsertUnmapped = persist
    ? db.prepare(`
        INSERT INTO unmapped_provider_routes (
          provider_route_id, normalized_token, sample_incident_id, first_seen_at, last_seen_at, count
        ) VALUES (?, ?, ?, ?, ?, 1)
        ON CONFLICT(provider_route_id) DO UPDATE SET
          normalized_token = excluded.normalized_token,
          sample_incident_id = COALESCE(excluded.sample_incident_id, unmapped_provider_routes.sample_incident_id),
          last_seen_at = excluded.last_seen_at,
          count = unmapped_provider_routes.count + 1
      `)
    : null;

  const deleteFromUnmapped = persist
    ? db.prepare(`DELETE FROM unmapped_provider_routes WHERE provider_route_id = ?`)
    : null;

  const resolved: ResolvedRouteTokenResult[] = [];
  const mappedGtfsRouteIds = new Set<string>();
  const mappedGtfsShortNames = new Set<string>();
  const unmappedTokens: string[] = [];
  let primaryMethod: RouteMappingMethod | null = null;

  const runResolution = () => {
    for (const rawToken of tokens) {
      const token = rawToken.trim().replace(/\s+/g, ' ');
      if (!token) continue;
      const norm = normalizeRouteToken(token);

      const seenRouteIds = new Set<string>();
      const matches: RouteMappingMatch[] = [];
      let tokenMethod: RouteMappingMethod | null = null;

      // 1. Exact GTFS route_short_name / source_route_id match
      for (const r of byExact.get(token) || []) {
        if (seenRouteIds.has(r.id)) continue;
        seenRouteIds.add(r.id);
        tokenMethod = tokenMethod || 'exact';
        matches.push({
          providerRouteId: token,
          gtfsRouteId: r.id,
          gtfsShortName: r.route_short_name,
          feedId: r.feed_id,
          routeLongName: r.route_long_name,
          method: 'exact',
          variantKind: 'primary',
          verifiedAt,
        });
      }

      // 2. Normalized case/whitespace variants (captures multiple case-variants e.g. 102X + 102x)
      for (const r of byNormalized.get(norm) || []) {
        if (seenRouteIds.has(r.id)) continue;
        seenRouteIds.add(r.id);
        tokenMethod = tokenMethod || 'normalized';
        matches.push({
          providerRouteId: token,
          gtfsRouteId: r.id,
          gtfsShortName: r.route_short_name,
          feedId: r.feed_id,
          routeLongName: r.route_long_name,
          method: 'normalized',
          variantKind: 'case_variant',
          verifiedAt,
        });
      }

      // 3. Verified explicit aliases only (if no direct exact/normalized match)
      if (matches.length === 0 && VERIFIED_ROUTE_ALIASES[norm]) {
        for (const aliasTarget of VERIFIED_ROUTE_ALIASES[norm]) {
          for (const r of byNormalized.get(normalizeRouteToken(aliasTarget)) || []) {
            if (seenRouteIds.has(r.id)) continue;
            seenRouteIds.add(r.id);
            tokenMethod = tokenMethod || 'alias';
            matches.push({
              providerRouteId: token,
              gtfsRouteId: r.id,
              gtfsShortName: r.route_short_name,
              feedId: r.feed_id,
              routeLongName: r.route_long_name,
              method: 'alias',
              variantKind: 'alias',
              verifiedAt,
            });
          }
        }
      }

      if (matches.length > 0 && tokenMethod) {
        if (!primaryMethod) primaryMethod = tokenMethod;
        for (const m of matches) {
          mappedGtfsRouteIds.add(m.gtfsRouteId);
          mappedGtfsShortNames.add(m.gtfsShortName.toUpperCase());
          upsertAlias?.run(
            m.providerRouteId,
            m.gtfsRouteId,
            m.gtfsShortName,
            m.feedId,
            m.method,
            m.variantKind,
            m.verifiedAt
          );
        }
        deleteFromUnmapped?.run(token);
        resolved.push({
          token,
          normalizedToken: norm,
          mapped: true,
          method: tokenMethod,
          matches,
        });
      } else {
        unmappedTokens.push(token);
        upsertUnmapped?.run(token, norm, opts?.sampleIncidentId ?? null, verifiedAt, verifiedAt);
        resolved.push({
          token,
          normalizedToken: norm,
          mapped: false,
          method: null,
          matches: [],
        });
      }
    }
  };

  if (persist) {
    db.transaction(runResolution)();
  } else {
    runResolution();
  }

  return {
    resolved,
    mappedGtfsRouteIds,
    mappedGtfsShortNames,
    unmappedTokens,
    primaryMethod,
  };
}

export function syncRouteMappingFromStoredIncidents(opts?: {
  includeReplay?: boolean;
}): RouteMappingReport {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, route_ids_json
       FROM incidents
       ${opts?.includeReplay ? '' : 'WHERE is_replay = 0'}`
    )
    .all() as Array<{ id: string; route_ids_json: string }>;

  const tokenSampleMap = new Map<string, string>();
  for (const row of rows) {
    let raw: unknown = [];
    try {
      raw = JSON.parse(row.route_ids_json || '[]');
    } catch {
      raw = [];
    }
    const { tokens } = splitCompoundProviderRoutes(raw);
    for (const tok of tokens) {
      if (!tokenSampleMap.has(tok)) {
        tokenSampleMap.set(tok, row.id);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    // Re-evaluate tokens cleanly without inflating counts when called in batch sync
    for (const [tok, sampleIncidentId] of tokenSampleMap.entries()) {
      const existingUnmapped = db
        .prepare(`SELECT provider_route_id FROM unmapped_provider_routes WHERE provider_route_id = ?`)
        .get(tok);
      if (existingUnmapped) {
        // Still try resolving in case GTFS was updated
        resolveProviderRouteTokens([tok], { persist: true, sampleIncidentId, verifiedAt: nowIso });
      } else {
        resolveProviderRouteTokens([tok], { persist: true, sampleIncidentId, verifiedAt: nowIso });
      }
    }
  });
  tx();

  return getRouteMappingReport();
}

export function getRouteMappingReport(): RouteMappingReport {
  const db = getDb();

  const aliasRows = db
    .prepare(
      `SELECT ram.provider_route_id, ram.gtfs_route_id, ram.gtfs_short_name, ram.feed_id,
              ram.method, ram.variant_kind, ram.verified_at, r.route_long_name
       FROM route_alias_map ram
       JOIN routes r ON r.id = ram.gtfs_route_id
       ORDER BY ram.provider_route_id ASC, ram.gtfs_route_id ASC`
    )
    .all() as Array<{
    provider_route_id: string;
    gtfs_route_id: string;
    gtfs_short_name: string;
    feed_id: string;
    method: RouteMappingMethod;
    variant_kind: 'primary' | 'case_variant' | 'alias';
    verified_at: string;
    route_long_name: string;
  }>;

  const unmappedRows = db
    .prepare(
      `SELECT provider_route_id, normalized_token, sample_incident_id, first_seen_at, last_seen_at, count
       FROM unmapped_provider_routes
       ORDER BY count DESC, provider_route_id ASC`
    )
    .all() as Array<{
    provider_route_id: string;
    normalized_token: string;
    sample_incident_id: string | null;
    first_seen_at: string;
    last_seen_at: string;
    count: number;
  }>;

  const gtfsBusRoutesCount = Number(
    (
      db.prepare(`SELECT COUNT(*) as c FROM routes WHERE feed_id = 'mtc'`).get() as {
        c: number;
      }
    ).c || 0
  );

  const grouped = new Map<string, { method: RouteMappingMethod; matches: RouteMappingMatch[] }>();
  let latestVerifiedAt: string | null = null;

  for (const r of aliasRows) {
    if (!latestVerifiedAt || r.verified_at > latestVerifiedAt) {
      latestVerifiedAt = r.verified_at;
    }
    const existing = grouped.get(r.provider_route_id);
    const match: RouteMappingMatch = {
      providerRouteId: r.provider_route_id,
      gtfsRouteId: r.gtfs_route_id,
      gtfsShortName: r.gtfs_short_name,
      feedId: r.feed_id,
      routeLongName: r.route_long_name,
      method: r.method,
      variantKind: r.variant_kind,
      verifiedAt: r.verified_at,
    };
    if (!existing) {
      grouped.set(r.provider_route_id, { method: r.method, matches: [match] });
    } else {
      existing.matches.push(match);
    }
  }

  const mappedRoutes = Array.from(grouped.entries()).map(([providerRouteId, data]) => ({
    providerRouteId,
    method: data.method,
    matches: data.matches,
  }));

  const unmappedRoutes: UnmappedProviderRouteRecord[] = unmappedRows.map((u) => ({
    providerRouteId: u.provider_route_id,
    normalizedToken: u.normalized_token,
    sampleIncidentId: u.sample_incident_id,
    firstSeenAt: u.first_seen_at,
    lastSeenAt: u.last_seen_at,
    count: Number(u.count),
  }));

  const mappedTokensCount = mappedRoutes.length;
  const unmappedTokensCount = unmappedRoutes.length;
  const totalDistinctTokens = mappedTokensCount + unmappedTokensCount;
  const mappedPct =
    totalDistinctTokens > 0
      ? Number(((mappedTokensCount / totalDistinctTokens) * 100).toFixed(2))
      : null;

  return {
    summary: {
      totalDistinctTokens,
      mappedTokensCount,
      unmappedTokensCount,
      mappedPct,
      totalGtfsMappingsCount: aliasRows.length,
      gtfsBusRoutesCount,
      verifiedAt: latestVerifiedAt,
      limitations: [
        'Unmapped provider route tokens remain explicitly unmapped and never contribute HIGH confidence.',
        'Provider stop_ids in Chennai traffic alerts do not match local MTC GTFS source_stop_ids and are excluded from HIGH-confidence conditions.',
        'Route mapping covers MTC GTFS bus routes; CMRL Metro alerts are tracked separately without Reclaim Metro rerouting.',
      ],
    },
    mappedRoutes,
    unmappedRoutes,
  };
}
