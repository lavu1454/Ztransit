#!/usr/bin/env node
/**
 * WCAG 2.2 AA Contrast Verification Script for ZTransit Clearway Tokens.
 * Calculates exact relative luminance and contrast ratios across light & dark themes.
 */

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function linearize(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const LIGHT = {
  navy: '#17324D',
  onNavy: '#FFFFFF',
  navyMuted: '#CBD5E1',
  blue: '#2457A7',
  onBlue: '#FFFFFF',
  tealText: '#06636D',
  bg: '#F6F8FA',
  surface: '#FFFFFF',
  surfaceSubtle: '#EEF2F6',
  ink: '#253247',
  muted: '#526171',
  controlBorder: '#7A8799',
  focusRing: '#2457A7',
  live: '#166534',
  liveBg: '#E7F5EC',
  warn: '#8A4B00',
  warnBg: '#FDF1DC',
  error: '#B42318',
  errorBg: '#FDECEA',
  unavail: '#475467',
  unavailBg: '#EEF1F5',
  info: '#1E4D99',
  infoBg: '#E8EFFA',
};

const DARK = {
  navy: '#0B1420',
  onNavy: '#F1F5F9',
  navyMuted: '#A9B8CB',
  blue: '#5B93E8',
  onBlue: '#091322',
  tealText: '#56CBD7',
  bg: '#0F1623',
  surface: '#172033',
  surfaceSubtle: '#1E2940',
  ink: '#E6EBF2',
  muted: '#9AA8BC',
  controlBorder: '#6E809B',
  focusRing: '#7DB0F7',
  live: '#7CE09B',
  liveBg: '#122E1E',
  warn: '#F7C266',
  warnBg: '#2E210C',
  error: '#FCA5A5',
  errorBg: '#361414',
  unavail: '#CBD5E1',
  unavailBg: '#1E293B',
  info: '#93C5FD',
  infoBg: '#152544',
};

function buildChecks(t, mode) {
  return [
    { name: `${mode}: Body ink on bg`, fg: t.ink, bg: t.bg, min: 4.5 },
    { name: `${mode}: Body ink on surface`, fg: t.ink, bg: t.surface, min: 4.5 },
    { name: `${mode}: Body ink on subtle surface`, fg: t.ink, bg: t.surfaceSubtle, min: 4.5 },
    { name: `${mode}: Muted text on bg`, fg: t.muted, bg: t.bg, min: 4.5 },
    { name: `${mode}: Muted text on surface`, fg: t.muted, bg: t.surface, min: 4.5 },
    { name: `${mode}: Muted text on subtle surface`, fg: t.muted, bg: t.surfaceSubtle, min: 4.5 },
    { name: `${mode}: Header text on navy`, fg: t.onNavy, bg: t.navy, min: 4.5 },
    { name: `${mode}: Header muted text on navy`, fg: t.navyMuted, bg: t.navy, min: 4.5 },
    { name: `${mode}: Primary CTA text on blue`, fg: t.onBlue, bg: t.blue, min: 4.5 },
    { name: `${mode}: Teal accent text on surface`, fg: t.tealText, bg: t.surface, min: 4.5 },
    { name: `${mode}: LIVE badge text on LIVE bg`, fg: t.live, bg: t.liveBg, min: 4.5 },
    { name: `${mode}: WARN/STALE text on WARN bg`, fg: t.warn, bg: t.warnBg, min: 4.5 },
    { name: `${mode}: ERROR/DISRUPTION text on ERROR bg`, fg: t.error, bg: t.errorBg, min: 4.5 },
    { name: `${mode}: UNAVAILABLE text on UNAVAILABLE bg`, fg: t.unavail, bg: t.unavailBg, min: 4.5 },
    { name: `${mode}: INFO/PREDICTED text on INFO bg`, fg: t.info, bg: t.infoBg, min: 4.5 },
    { name: `${mode}: Control border on surface (UI 3:1)`, fg: t.controlBorder, bg: t.surface, min: 3.0 },
    { name: `${mode}: Control border on bg (UI 3:1)`, fg: t.controlBorder, bg: t.bg, min: 3.0 },
    { name: `${mode}: Focus ring on surface (UI 3:1)`, fg: t.focusRing, bg: t.surface, min: 3.0 },
    { name: `${mode}: Focus ring on bg (UI 3:1)`, fg: t.focusRing, bg: t.bg, min: 3.0 },
  ];
}

const checks = [...buildChecks(LIGHT, 'Light'), ...buildChecks(DARK, 'Dark')];
let failures = 0;

for (const c of checks) {
  const ratio = contrastRatio(c.fg, c.bg);
  const pass = ratio >= c.min;
  if (!pass) failures++;
  const status = pass ? 'PASS' : 'FAIL';
  console.log(`${status} | ${ratio.toFixed(2)}:1 (min ${c.min}:1) | ${c.name} [${c.fg} on ${c.bg}]`);
}

console.log(`\nSummary: ${checks.length - failures}/${checks.length} token pairs passed WCAG 2.2 AA.`);
if (failures > 0) {
  process.exit(1);
}
