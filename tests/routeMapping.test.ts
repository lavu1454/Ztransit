import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { closeDb, getDb } from '../server/db.ts';
import { ingestTrafficAlertsPoll } from '../server/incidents.ts';
import {
  getRouteMappingReport,
  resolveProviderRouteTokens,
  splitCompoundProviderRoutes,
  syncRouteMappingFromStoredIncidents,
} from '../server/routeMapping.ts';

let tempDir = '';
let prevDbPath: string | undefined;

function seedSampleMtcRoutes() {
  const db = getDb();
  const insAgency = db.prepare(`
    INSERT OR IGNORE INTO agencies (id, feed_id, source_agency_id, agency_name, agency_url, agency_timezone, agency_lang)
    VALUES ('mtc:MTC', 'mtc', 'MTC', 'Metropolitan Transport Corporation', 'https://mtcbus.tn.gov.in', 'Asia/Kolkata', 'en')
  `);
  insAgency.run();

  const insRoute = db.prepare(`
    INSERT OR IGNORE INTO routes (id, feed_id, source_route_id, agency_id, route_short_name, route_long_name, route_type)
    VALUES (?, 'mtc', ?, 'mtc:MTC', ?, ?, 3)
  `);
  insRoute.run('mtc:21G', '21G', '21G', 'BROADWAY TO TAMBARAM');
  insRoute.run('mtc:16A', '16A', '16A', 'KOYAMBEDU TO VANDALUR');
  insRoute.run('mtc:20P', '20P', '20P', 'VILLIVAKKAM TO BROADWAY');
  insRoute.run('mtc:102X', '102X', '102X', 'BROADWAY TO KELAMBAKKAM');
  insRoute.run('mtc:102x', '102x', '102x', 'BROADWAY TO KELAMBAKKAM EXPRESS');
  insRoute.run('mtc:21M KUD', '21M KUD', '21M KUD', 'BROADWAY TO KUDUVANCHERY');
  insRoute.run('mtc:109T CD', '109T CD', '109T CD', 'KOVALAM TO BROADWAY');
}

before(() => {
  prevDbPath = process.env.ZTRANSIT_DB_PATH;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-phase2-'));
  closeDb();
  process.env.ZTRANSIT_DB_PATH = path.join(tempDir, 'routemap-test.db');
  getDb();
  seedSampleMtcRoutes();
});

beforeEach(() => {
  const db = getDb();
  db.exec(`
    DELETE FROM route_alias_map;
    DELETE FROM unmapped_provider_routes;
    DELETE FROM incident_events;
    DELETE FROM incidents;
  `);
});

after(() => {
  closeDb();
  if (prevDbPath === undefined) {
    delete process.env.ZTRANSIT_DB_PATH;
  } else {
    process.env.ZTRANSIT_DB_PATH = prevDbPath;
  }
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Splits compound provider route values defensively while preserving spaced MTC variants', () => {
  const split = splitCompoundProviderRoutes([
    '16A/20P',
    ' 21G ; 102X ',
    '21M KUD',
    '109T   CD',
    '16A',
  ]);
  assert.deepEqual(split.tokens, ['16A', '20P', '21G', '102X', '21M KUD', '109T CD']);
});

test('Maps exact, normalized, and multiple case-variant GTFS routes and preserves unmapped routes', () => {
  const res = resolveProviderRouteTokens(['21G', '102X', '21M KUD', '578T', '133', 'P570S'], {
    persist: true,
    sampleIncidentId: 'reclaim_traffic:chennai:TEST_1',
  });

  assert.equal(res.unmappedTokens.length, 3);
  assert.deepEqual(res.unmappedTokens, ['578T', '133', 'P570S']);

  const variantMatch = res.resolved.find((r) => r.token === '102X');
  assert.ok(variantMatch);
  assert.equal(variantMatch.mapped, true);
  assert.equal(variantMatch.matches.length, 2);
  assert.deepEqual(
    variantMatch.matches.map((m) => m.gtfsRouteId).sort(),
    ['mtc:102X', 'mtc:102x']
  );

  const spacedMatch = res.resolved.find((r) => r.token === '21M KUD');
  assert.ok(spacedMatch);
  assert.equal(spacedMatch.mapped, true);
  assert.equal(spacedMatch.matches[0].gtfsRouteId, 'mtc:21M KUD');

  const report = getRouteMappingReport();
  assert.equal(report.summary.mappedTokensCount, 3);
  assert.equal(report.summary.unmappedTokensCount, 3);
  assert.equal(report.summary.mappedPct, 50);
  assert.equal(report.summary.totalGtfsMappingsCount, 4);
  assert.deepEqual(
    report.unmappedRoutes.map((u) => u.providerRouteId).sort(),
    ['133', '578T', 'P570S']
  );
});

test('Live incident ingestion persists route mappings and syncRouteMappingFromStoredIncidents computes coverage', () => {
  ingestTrafficAlertsPoll({
    city: 'chennai',
    endpoint: '/traffic/v1/chennai/alerts',
    finishedAtMs: 1_760_000_000_000,
    httpStatus: 200,
    fetchOk: true,
    rawPayload: {
      type: 'FeatureCollection',
      city: 'chennai',
      freshness: { ok: true, source_updated: 1760000000, fetched: 1760000000 },
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.27, 13.06] },
          properties: {
            id: 'CHEP-1',
            city: 'chennai',
            type: 'diversion',
            place: 'Victoria Hostel Road',
            text: 'Cricket diversion',
            route_ids: ['21G', '16A/20P', '102X', '578T'],
          },
        },
      ],
    },
  });

  const report = syncRouteMappingFromStoredIncidents();
  assert.equal(report.summary.mappedTokensCount, 4);
  assert.equal(report.summary.unmappedTokensCount, 1);
  assert.equal(report.summary.mappedPct, 80);
  assert.equal(report.unmappedRoutes[0].providerRouteId, '578T');
  assert.equal(report.unmappedRoutes[0].sampleIncidentId, 'reclaim_traffic:chennai:CHEP-1');
});
