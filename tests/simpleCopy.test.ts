import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { closeDb, getDb, purgeExpiredJourneys } from '../server/db.ts';
import {
  getAlarmLostMin,
  getAlarmStopsBefore,
  getAlarmWarnStaleSec,
  getDeviationMinFixes,
  getFixFreshSec,
  getPollStatusSec,
  getSlowRatio,
  isDeviationHintEnabled,
} from '../server/env.ts';
import {
  SIMPLE_COPY,
  formatAlarmPausedNotSeen,
  formatAlarmStaleWarning,
  formatAlarmSwitchLabel,
  formatClock12hIst,
  formatDetourNear,
  formatDurationMin,
  formatExpectedTime,
  formatLiveAge,
  formatSkippedStopWarning,
  formatSlowerBusesNear,
  formatTimetableTime,
} from '../shared/simpleCopy.ts';

function collectStrings(obj: unknown): string[] {
  if (typeof obj === 'string') return [obj];
  if (Array.isArray(obj)) return obj.flatMap(collectStrings);
  if (obj && typeof obj === 'object') {
    return Object.values(obj).flatMap(collectStrings);
  }
  return [];
}

function collectKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj === 'string') return [prefix];
  if (Array.isArray(obj)) return obj.map((_, idx) => `${prefix}[${idx}]`);
  if (obj && typeof obj === 'object') {
    return Object.entries(obj).flatMap(([k, v]) => collectKeys(v, prefix ? `${prefix}.${k}` : k));
  }
  return [];
}

function splitSentences(text: string): string[] {
  return text
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function countWords(sentence: string): number {
  return sentence
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9'-]/g, ''))
    .filter(Boolean).length;
}

describe('Phase 1 — Unified Plain-Language Copy Layer (EN + Tamil)', () => {
  it('maintains 100% EN/Tamil key parity with non-empty Tamil values', () => {
    const enKeys = collectKeys(SIMPLE_COPY.en);
    const taKeys = collectKeys(SIMPLE_COPY.ta);
    assert.deepEqual(taKeys, enKeys);

    const taStrings = collectStrings(SIMPLE_COPY.ta);
    for (const s of taStrings) {
      assert.ok(s.trim().length > 0, 'Tamil copy string must not be empty');
    }
  });

  it('keeps every EN sentence under 25 words with average under 20 and zero jargon', () => {
    const dynamicSamples = [
      formatLiveAge(25, 'en'),
      formatLiveAge(540, 'en'),
      formatExpectedTime('15:42', 'en'),
      formatTimetableTime('15:38', 'en'),
      formatSlowerBusesNear('Anna Salai', 'en'),
      formatDetourNear('Mount Road', 'HIGH', 'en'),
      formatDetourNear('Mount Road', 'MEDIUM', 'en'),
      formatAlarmSwitchLabel('Central', 2, 'en'),
      formatAlarmStaleWarning(360, 'en'),
      formatAlarmPausedNotSeen(15, 'en'),
      formatSkippedStopWarning('Central', 'en'),
    ];

    const enStrings = [
      ...collectStrings(SIMPLE_COPY.en).filter((s) => !s.startsWith('http')),
      ...dynamicSamples,
    ];

    const bannedPatterns = [
      /\bgtfs\b/i,
      /\bprotobuf\b/i,
      /\btrip_id\b/i,
      /\bstop_id\b/i,
      /\bheadsign\b/i,
      /\bconfidence\b/i,
      /\bundefined\b/i,
      /\bnull\b/i,
      /\broad clear\b/i,
      /\bsafe\b/i,
      /\bverified detour\b/i,
      /\blive gps\b/i,
    ];

    let totalWords = 0;
    let totalSentences = 0;

    for (const str of enStrings) {
      // Allow API Inspector label in developer menu; check all passenger strings
      if (str === SIMPLE_COPY.en.more.apiInspectorLink) continue;

      for (const rx of bannedPatterns) {
        assert.equal(rx.test(str), false, `Banned pattern ${rx} matched copy string: "${str}"`);
      }

      for (const sentence of splitSentences(str)) {
        const words = countWords(sentence);
        assert.ok(words < 25, `Sentence has ${words} words (max 24): "${sentence}"`);
        totalWords += words;
        totalSentences += 1;
      }
    }

    const avgWords = totalWords / Math.max(1, totalSentences);
    assert.ok(avgWords < 20, `Average sentence length ${avgWords.toFixed(1)} must be < 20`);
  });

  it('enforces exact amended wordings for speed hint, privacy 24h retention, and alarm thresholds', () => {
    // Amendment 3: privacy wording explicitly states 24 hours then deleted
    assert.match(SIMPLE_COPY.en.more.privacyStatement, /start and end points/i);
    assert.match(SIMPLE_COPY.en.more.privacyStatement, /24 hours/i);
    assert.match(SIMPLE_COPY.en.more.privacyStatement, /deleted/i);

    // Amendment 4: speed hint wording
    assert.equal(
      formatSlowerBusesNear('Guindy', 'en'),
      'Buses are running slower than usual near Guindy.'
    );
    assert.ok(formatSlowerBusesNear('Guindy', 'ta').includes('Guindy'));

    // Amendment 6: pre-alarm stale warning (~360s) and pause (900s / 15 min)
    assert.equal(
      formatAlarmStaleWarning(360, 'en'),
      "Bus signal hasn't updated for 6 min. Alarm is still on."
    );
    assert.equal(
      formatAlarmPausedNotSeen(15, 'en'),
      'Alarm paused - bus not seen for 15 min'
    );

    // 12-hour IST clock & durations
    assert.equal(formatClock12hIst('15:42'), '3:42 PM');
    assert.equal(formatClock12hIst('00:05'), '12:05 AM');
    assert.equal(formatDurationMin(12, 'en'), '12 min');
    assert.equal(formatDurationMin(0, 'en'), 'Now');
  });
});

describe('Phase 1 — Threshold Configuration Defaults & Shell Integrity', () => {
  it('exposes calibrated Phase 0/1 threshold defaults with ENABLE_DEVIATION_HINT=false', () => {
    assert.equal(getFixFreshSec(), 180);
    assert.equal(getAlarmWarnStaleSec(), 360);
    assert.equal(getAlarmLostMin(), 15);
    assert.equal(getAlarmStopsBefore(), 2);
    assert.equal(getSlowRatio(), 0.55);
    assert.equal(isDeviationHintEnabled(), false);
    assert.equal(getDeviationMinFixes(), 3);
    assert.equal(getPollStatusSec(), 20);
  });

  it('removes hard-coded POPULAR_HUBS and splash overlay, and keeps all routes reachable', () => {
    const companionSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/CompanionPage.tsx'),
      'utf8'
    );
    assert.equal(companionSrc.includes('POPULAR_HUBS'), false);
    assert.equal(companionSrc.includes("'T. Nagar'"), false);

    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/Layout.tsx'),
      'utf8'
    );
    assert.equal(layoutSrc.includes('IntroJourneyOverlay'), false);
    assert.ok(layoutSrc.includes('copy.nav.plan'));
    assert.ok(layoutSrc.includes('copy.nav.buses'));
    assert.ok(layoutSrc.includes('copy.credit.reclaimName'));

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    for (const route of ['/buses', '/companion', '/routes', '/stops', '/live', '/alerts', '/inspector', '/sources']) {
      assert.ok(appSrc.includes(`path="${route}"`), `Route ${route} must remain reachable`);
    }
  });
});

describe('Phase 1 — 24-Hour Planned Journey Retention Purge', () => {
  const prevDbPath = process.env.ZTRANSIT_DB_PATH;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ztransit-purge-test-'));
  const tmpDb = path.join(tmpDir, 'purge.db');

  after(() => {
    closeDb();
    if (prevDbPath === undefined) {
      delete process.env.ZTRANSIT_DB_PATH;
    } else {
      process.env.ZTRANSIT_DB_PATH = prevDbPath;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('deletes journeys older than 24 hours while retaining recent journeys', () => {
    closeDb();
    process.env.ZTRANSIT_DB_PATH = tmpDb;
    const db = getDb();

    const nowMs = Date.parse('2026-12-13T12:00:00.000Z');
    const oldIso = new Date(nowMs - 30 * 3600 * 1000).toISOString();
    const freshIso = new Date(nowMs - 2 * 3600 * 1000).toISOString();

    const ins = db.prepare(`
      INSERT INTO journeys (journey_id, created_at, service_date, requested_time, origin_json, destination_json, plan_json)
      VALUES (?, ?, '2026-12-13', '12:00', '{}', '{}', '{}')
    `);
    ins.run('j-expired', oldIso);
    ins.run('j-fresh', freshIso);

    const res = purgeExpiredJourneys(24, nowMs);
    assert.equal(res.deleted, 1);
    assert.equal(res.remaining, 1);

    const remainingIds = (db.prepare(`SELECT journey_id FROM journeys`).all() as Array<{ journey_id: string }>).map(
      (r) => r.journey_id
    );
    assert.deepEqual(remainingIds, ['j-fresh']);
  });
});
