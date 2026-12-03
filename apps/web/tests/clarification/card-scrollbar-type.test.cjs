// Card scrollbar inset + shared type scale. CSS/source assertions only; no real mail or model calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../../src');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');

test('type scale tokens exist for every card text role', () => {
  for (const token of [
    '--type-title-size:20px',
    '--type-section-size:16px',
    '--type-label-size:14px',
    '--type-body-size:16px',
    '--type-helper-size:13px',
    '--type-meta-size:13px',
    '--type-button-size:16px',
    '--type-badge-size:13px',
  ]) assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('card titles, helpers, labels, counters and buttons use the shared tokens', () => {
  assert.match(css, /\.sheethead h2\{[^}]*font-size:var\(--type-title-size\)/);
  assert.match(css, /label\{[^}]*font-size:var\(--type-label-size\)/);
  assert.match(css, /\.meta\{[^}]*font-size:var\(--type-meta-size\)/);
  assert.match(css, /\.char-count\{[^}]*font-size:var\(--type-meta-size\)/);
  assert.match(css, /\.rm-sub\{[^}]*font-size:var\(--type-helper-size\)/);
  assert.match(css, /\.field-hint\{[^}]*font-size:var\(--type-helper-size\)/);
  assert.match(css, /button\{[^}]*font-size:var\(--type-button-size\)/);
  assert.match(css, /input,select,textarea\{[^}]*font-size:var\(--type-body-size\)/);
  assert.doesNotMatch(css, /\.rm-sub\{[^}]*font-size:1[234](\.\d)?px/);
  assert.doesNotMatch(css, /\.sa-hint\{[^}]*font-size:12px/);
  assert.doesNotMatch(css, /\.field-hint\{[^}]*font-size:13\.5px/);
  assert.match(css, /\.plans \.plan h3\{[^}]*font-size:var\(--type-section-size\)/);
  assert.match(css, /\.times-enable/);
  assert.match(css, /\.tz-option-row\{[^}]*min-height:44px/);
  assert.match(css, /\.tz-option-row\.is-selected\{background:color-mix\(in srgb,var\(--accent\)/);
  assert.match(css, /--danger:#b42318/);
});

test('sheets and dialogs scroll an inner container; the shell keeps overflow hidden and the radius', () => {
  assert.match(css, /\.sheet\{[^}]*overflow:hidden/);
  assert.match(css, /\.overlay\.top-overlay \.sheet\{[^}]*overflow:hidden/);
  assert.match(css, /\.sheet\.anchored-card\{[^}]*overflow:hidden/);
  assert.match(css, /\.confirm-card\{[^}]*overflow:hidden/);
  assert.match(css, /\.contact-alias-dialog\{[^}]*overflow:hidden/);
  assert.match(css, /\.card-scroll\{[^}]*overflow-y:auto/);
  assert.match(css, /\.card-scroll\{[^}]*margin:0 var\(--scroll-end-gap,5px\) var\(--card-radius,16px\) 0/);
  assert.match(app, /className="card-scroll"/);
  assert.match(app, /className="report-msgs-shell"/);
  assert.match(css, /\.report-msgs-shell\{[^}]*overflow:hidden[^}]*border-radius:12px/);
  assert.match(css, /\.report-msgs\{[^}]*overflow-y:auto/);
  // Overlay scrollbars on Android sit on the scroller edge; the scroller is inset from the shell radius.
  assert.doesNotMatch(css, /\.overlay\.top-overlay \.sheet\{[^}]*overflow-y:auto/);
});

test('report honesty is short; the rest and Rolff-teamet live in the FAQ; preview is right-aligned', () => {
  assert.match(app, /Ingen døgnvagt\. Er nogen i akut fare, så ring 112\./);
  assert.match(app, /No 24\/7 staff\. If anyone is in immediate danger, call 112\./);
  assert.doesNotMatch(app, /Rolffs udvikler/);
  assert.doesNotMatch(app, /Rolff's developer/);
  assert.match(app, /mailes til Rolff-teamet/);
  assert.match(app, /e-mailed to the Rolff team/);
  assert.match(app, /kontakt politiet \(114\)/);
  assert.match(app, /contact the police \(114\)/);
  assert.match(app, /sheet-actions end/);
  const form = app.slice(app.indexOf('function ReportForm'), app.indexOf('function FeedbackForm'));
  const hintAt = form.indexOf('id="report-hint"');
  const btnAt = form.indexOf('Se forhåndsvisning');
  const actionsAt = form.indexOf('sheet-actions end');
  assert.ok(actionsAt > 0 && hintAt > actionsAt && btnAt > hintAt, 'helper text sits above the preview button, inside the sticky footer');
});
