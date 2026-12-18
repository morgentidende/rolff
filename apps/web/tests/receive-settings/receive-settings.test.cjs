const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click, openConversation, openTimes, webRoot, AUTOSAVE_MS, waitUntil, waitSaved, closeTimes, toastPill } = require('./support.cjs');
const label0 = label;
const enableSwitch = (d) => d.querySelector('.times-enable button[role=switch]');
async function changeFirstStart(d, w, minutes) {
  const sel = d.querySelector('.dayrow select');
  assert.ok(sel, 'first time select');
  sel.value = String(minutes);
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  await delay(25);
}
async function turnOn(d) {
  const sw = enableSwitch(d);
  assert.ok(sw, 'Slå modtagetider til');
  if (sw.getAttribute('aria-checked') !== 'true') await click(sw);
}
test('front-page menu no longer has Modtagetider; conversation menu does', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d } = fixture;
  try {
    await click(label(d, 'Menu'));
    const home = [...d.querySelectorAll('[role=menuitem]')].map(b => b.textContent.trim());
    assert.ok(!home.includes('Modtagetider'), home.join(', '));
    await click(label(d, 'Menu'));
    await openConversation(d);
    await click(label(d, 'Menu'));
    const conv = [...d.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')].map(b => b.textContent.trim());
    assert.ok(conv.includes('Modtagetider'), conv.join(', '));
  } finally {
    await fixture.close();
  }
});

test('enabling modtagetider prefills Mon-Sun 18-19 as seven fixed day rows', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w);
    assert.ok(d.querySelector('.times'), 'sheet shows receive settings');
    // Receive times are off: timezone and days are collapsed, with a short hint. No greyed "Åben" switches.
    assert.ok(!d.querySelector('.times-details').classList.contains('is-open'), 'details collapsed while off');
    assert.ok(d.querySelector('.times-details-inner').hasAttribute('inert'), 'collapsed week cannot be edited');
    assert.match(d.querySelector('#days-hint').textContent, /Modtagetider er slået fra/);
    assert.match(d.querySelector('#days-hint').textContent, /Slå dem til for at ændre tiderne/);
    assert.doesNotMatch(d.querySelector('.times').textContent, /Sæt kryds/);
    const toggle = enableSwitch(d);
    assert.ok(toggle);
    assert.equal(toggle.getAttribute('aria-checked'), 'false');
    assert.equal(d.querySelector('#times-enable-label').textContent, 'Slå modtagetider til');
    await click(toggle);
    assert.equal(toggle.getAttribute('aria-checked'), 'true', 'toggle on');
    assert.ok(d.querySelector('.times-details').classList.contains('is-open'), 'details expand when on');
    assert.equal(d.querySelectorAll('.dayrow').length, 7, 'one row per weekday');
    assert.match(d.querySelector('#days-hint-on').textContent, /kun får nye beskeder i de tidsrum, du vælger her/);
    assert.match(d.querySelector('#days-hint-on').textContent, /når frem, når næste tidsrum begynder/);
    assert.match(d.querySelector('#days-hint-on').textContent, /følger altid telefonens tidszone/);
    const labels = [...d.querySelectorAll('.day-label')].map(n => n.textContent.trim());
    assert.deepEqual(labels, ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag']);
    const on = [...d.querySelectorAll('.dayrow .toggle-switch')].every(b => b.getAttribute('aria-checked') === 'true');
    assert.ok(on, 'all days on');
    const times = [...d.querySelectorAll('.dayrow')].map(row => [...row.querySelectorAll('select')].map(s => s.value));
    assert.ok(times.every(t => t[0] === String(18 * 60) && t[1] === String(19 * 60)), 'each day is 18:00–19:00');
    assert.ok(![...d.querySelectorAll('button')].some(b => /^(Gem|Save)$/.test(b.textContent.trim())), 'no Gem button');
    assert.ok(!d.querySelector('.times-save, .times-actions'), 'no sticky save footer');
    assert.ok(![...d.querySelectorAll('button')].some(b => /^(Annuller|Cancel)$/.test(b.textContent.trim())), 'no Annuller; the sheet ✕ closes');
    assert.ok(d.querySelector('.sheethead button[aria-label="Luk"]'), 'sheet ✕ is present');
  } finally {
    await fixture.close();
  }
});

test('enabling with every day off is explained and nothing is saved', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w);
    await turnOn(d);
    assert.equal(d.querySelectorAll('.dayrow').length, 7);
    for (const sw of [...d.querySelectorAll('.dayrow .toggle-switch')]) await click(sw);
    assert.ok([...d.querySelectorAll('.day-closed')].length === 7 && [...d.querySelectorAll('.day-closed')].every(n => /^Lukket$/.test(n.textContent || '')), 'off days say Lukket');
    const hint = [...d.querySelectorAll('.times .meta, .times [role=status]')].map(n => n.textContent || '').join(' ');
    assert.match(hint, /Tilføj mindst ét tidsrum|Add at least one time window/i);
    const before = w.__receiveSaves ?? 0;
    await delay(AUTOSAVE_MS + 120);
    assert.equal(w.__receiveSaves ?? 0, before, 'nothing saved');
    assert.ok([...d.querySelectorAll('.times [role=alert]')].some(n => /Tilføj mindst ét tidsrum/.test(n.textContent)), 'autosave attempt shows why');
  } finally {
    await fixture.close();
  }
});

test('overlapping ranges on the same day are merged automatically on autosave', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 1080, end_minute: 1140 }, { weekday: 1, start_minute: 1020, end_minute: 1200 }, { weekday: 3, start_minute: 1080, end_minute: 1140 }] });
    const mon = d.querySelectorAll('.dayrow')[0];
    assert.equal(mon.querySelectorAll('.wrow').length, 2, 'Monday shows two ranges');
    const before = w.__receiveSaves ?? 0;
    mon.querySelectorAll('select')[0].dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitSaved(w, before, 'saved after auto-merge');
    assert.deepEqual(JSON.parse(JSON.stringify(w.__receiveLastSave.windows)), [{ weekday: 1, start_minute: 1020, end_minute: 1200 }, { weekday: 3, start_minute: 1080, end_minute: 1140 }]);
    await waitUntil(() => d.querySelectorAll('.dayrow')[0].querySelectorAll('.wrow').length === 1, 'Monday shows the merged range');
  } finally { await fixture.close(); }
});

test('start = end is explained and not saved; overnight windows are allowed and explained', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 2, start_minute: 1200, end_minute: 1200 }, { weekday: 5, start_minute: 1320, end_minute: 120 }] });
    assert.match(d.querySelector('.times').textContent, /fortsætter det over midnat/);
    const before = w.__receiveSaves ?? 0;
    const tue = d.querySelectorAll('.dayrow')[1];
    tue.querySelector('select').dispatchEvent(new w.Event('change', { bubbles: true }));
    await delay(AUTOSAVE_MS + 120);
    assert.equal(w.__receiveSaves ?? 0, before);
    assert.match(d.querySelector('.times [role=alert]').textContent, /Start og slut er ens for tirsdag/);
    await click(tue.querySelector('.toggle-switch'));
    await waitSaved(w, before, 'overnight window alone saves');
  } finally { await fixture.close(); }
});

test('no timezone choice anywhere: a saved fixed zone just opens the week, times follow the device', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, mode: 'fixed', timezone: 'America/New_York' });
    assert.ok(d.querySelector('.times'), 'sheet shows receive settings');
    assert.equal(d.querySelectorAll('.dayrow').length, 7, 'the week is shown');
    assert.ok(!d.querySelector('#timezone-choices'), 'no timezone fieldset');
    assert.ok(!d.querySelector('#timezone-results'), 'no timezone list');
    assert.ok(!d.querySelector('#timezone-search'), 'no timezone search');
    assert.ok(!d.querySelector('input[name=timezone-mode]'), 'no auto/fixed radio choice');
    assert.ok(!/fast tidszone/.test(d.querySelector('.times').textContent), 'fixed timezone is not mentioned');
    const before = w.__receiveSaves ?? 0;
    await changeFirstStart(d, w, 17 * 60);
    await waitSaved(w, before);
    assert.equal(w.__receiveLastSave.mode, 'auto');
    assert.equal(w.__receiveLastSave.timezone, w.Intl.DateTimeFormat().resolvedOptions().timeZone);
  } finally { await fixture.close(); }
});

test('plus adds a second range on one day; copy sends that day to all days', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 1080, end_minute: 1140 }] });
    const mon = d.querySelectorAll('.dayrow')[0];
    assert.match(d.querySelectorAll('.dayrow')[1].textContent, /Lukket/);
    assert.equal(d.querySelectorAll('.day-copy').length, 1, 'copy is shown once, on the first open day');
    assert.match(mon.querySelector('.day-copy').textContent, /Kopiér til alle dage/);
    await click(mon.querySelector('.day-add'));
    assert.equal(mon.querySelectorAll('.wrow').length, 2);
    await click(mon.querySelector('.day-copy'));
    assert.equal(d.querySelectorAll('.day-closed').length, 0, 'copy turned other days on');
    assert.equal(d.querySelectorAll('.day-copy').length, 1, 'still only one copy link after every day is open');
    const before = w.__receiveSaves ?? 0;
    await waitSaved(w, before);
    const byDay = new Map();
    for (const wdw of w.__receiveLastSave.windows) {
      byDay.set(wdw.weekday, (byDay.get(wdw.weekday) || 0) + 1);
    }
    assert.deepEqual([...byDay.keys()].sort(), [1, 2, 3, 4, 5, 6, 7]);
    assert.ok([...byDay.values()].every(n => n === 2), 'every day has two ranges');
  } finally { await fixture.close(); }
});

test('the week is collapsed and not saved over when receive times are off', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 2, start_minute: 600, end_minute: 720 }] });
    assert.ok(d.querySelector('.times-details').classList.contains('is-open'));
    const before = w.__receiveSaves ?? 0;
    await click(enableSwitch(d));
    assert.ok(!d.querySelector('.times-details').classList.contains('is-open'), 'days are collapsed while off');
    assert.match(d.querySelector('#days-hint').textContent, /Modtagetider er slået fra/);
    // Turning off without editing the week keeps the stored windows, not a preview.
    await waitSaved(w, before);
    assert.deepEqual(JSON.parse(JSON.stringify(w.__receiveLastSave.windows)), [{ weekday: 2, start_minute: 600, end_minute: 720 }]);
    assert.equal(w.__receiveLastSave.enabled, false);
    await turnOn(d);
    const rows = d.querySelectorAll('.dayrow');
    assert.equal(rows.length, 7);
    assert.equal(rows[1].querySelector('.day-open').textContent, 'Åben', 'saved Tuesday window is shown once on');
    assert.match(rows[0].querySelector('.day-closed').textContent, /Lukket/);
    assert.deepEqual([...rows[1].querySelectorAll('select')].map(x => x.value), ['600', '720']);
  } finally { await fixture.close(); }
});

test('the week is edited like Google Business: Åben/Lukket, from–to, extra windows, copy to all days', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 480, end_minute: 960 }] });
    const rows = () => d.querySelectorAll('.dayrow');
    assert.equal(rows()[0].querySelector('.day-open').textContent, 'Åben');
    assert.equal(rows()[3].querySelector('.day-closed').textContent, 'Lukket');
    assert.ok(!rows()[3].querySelector('.day-ranges').classList.contains('is-open'), 'closed day times are collapsed');
    assert.ok(rows()[3].querySelector('.day-ranges').hasAttribute('inert'), 'closed day times cannot be edited');
    await click(rows()[3].querySelector('.toggle-switch'));
    assert.ok(rows()[3].querySelector('.day-ranges').classList.contains('is-open'), 'Thursday times slide open');
    assert.ok(!rows()[3].querySelector('.day-ranges').hasAttribute('inert'));
    assert.equal(rows()[3].querySelectorAll('.wrow').length, 1, 'opening Thursday shows one from–to window');
    await click(rows()[3].querySelector('.day-add'));
    assert.equal(rows()[3].querySelectorAll('.wrow').length, 2, 'second window on the same day');
    assert.ok(rows()[3].querySelector('.rm'), 'second window can be removed');
    await click(rows()[3].querySelector('.rm'));
    assert.equal(rows()[3].querySelectorAll('.wrow').length, 1);
    const sel = rows()[0].querySelectorAll('select')[0];
    sel.value = String(9 * 60); sel.dispatchEvent(new w.Event('change', { bubbles: true })); await delay(25);
    assert.equal(rows()[0].querySelectorAll('select')[0].value, '540');
    await click(rows()[0].querySelector('.day-copy'));
    assert.ok([...rows()].every(r => [...r.querySelectorAll('select')].map(x => x.value).join() === '540,960'), 'Monday copied to every day');
    const before = w.__receiveSaves ?? 0;
    await waitSaved(w, before);
    const saved = JSON.parse(JSON.stringify(w.__receiveLastSave.windows));
    assert.equal(saved.length, 7);
    assert.ok(saved.every(x => x.start_minute === 540 && x.end_minute === 960));
  } finally { await fixture.close(); }
});

test('the card has no Gem footer; time selects keep the shared chevron', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(webRoot, 'src/styles.css'), 'utf8');
  assert.doesNotMatch(css, /\.times-save\{/);
  assert.doesNotMatch(css, /\.times-actions\{/);
  // Dropdown selects keep the shared chevron: 16px from the right edge, 44px text padding.
  assert.match(css, /select\{appearance:none[^}]*padding-right:44px[^}]*background-position:right 16px center/);
  assert.match(css, /\.times \.wrow select\.tsel\{[^}]*padding:8px 44px 8px 12px/);
  assert.match(css, /--motion-accordion:\.28s ease-in-out/);
  assert.match(css, /\.faq-a\{display:grid;grid-template-rows:0fr;transition:grid-template-rows var\(--motion-accordion\)/);
  assert.match(css, /\.times-details\{display:grid;grid-template-rows:0fr;transition:grid-template-rows var\(--motion-accordion\)/);
  assert.match(css, /\.day-ranges\{display:grid;grid-template-rows:0fr;transition:grid-template-rows var\(--motion-accordion\)/);
  assert.match(css, /\.times-details\.is-open\{grid-template-rows:1fr\}/);
  assert.match(css, /\.day-ranges\.is-open\{grid-template-rows:1fr\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.times-details,\.day-ranges\{transition:none\}/);
});

test('a change is debounced and not saved immediately', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 1080, end_minute: 1140 }] });
    const before = w.__receiveSaves ?? 0;
    await changeFirstStart(d, w, 17 * 60);
    await delay(Math.max(200, AUTOSAVE_MS - 350));
    assert.equal(w.__receiveSaves ?? 0, before, 'still waiting for the debounce');
    await waitSaved(w, before);
    assert.equal(w.__receiveLastSave.mode, 'auto');
    assert.equal(w.__receiveLastSave.timezone, w.Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.deepEqual(JSON.parse(JSON.stringify(w.__receiveLastSave.windows)), [{ weekday: 1, start_minute: 1020, end_minute: 1140 }]);
  } finally { await fixture.close(); }
});

test('closing the card flushes a pending save at once and shows the saved pill', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 1080, end_minute: 1140 }] });
    const before = w.__receiveSaves ?? 0;
    await changeFirstStart(d, w, 17 * 60);
    await closeTimes(d);
    await waitSaved(w, before, 'close flushes without waiting for the debounce');
    await waitUntil(() => toastPill(d)?.classList.contains('is-shown'), 'saved pill is shown');
    const pill = toastPill(d);
    assert.equal(pill.textContent, 'Indstillinger for Modtagetider er gemt');
    assert.ok(pill.classList.contains('is-success'), 'check mark via is-success');
  } finally { await fixture.close(); }
});

test('closing without a change shows no pill', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, mode: 'fixed', timezone: 'Europe/Copenhagen' });
    const before = w.__receiveSaves ?? 0;
    await closeTimes(d);
    await delay(200);
    assert.equal(w.__receiveSaves ?? 0, before, 'nothing saved');
    assert.equal(toastPill(d), null);
  } finally { await fixture.close(); }
});

test('a failed save keeps the local state and shows an error pill on close', { timeout: 10000 }, async () => {
  const fixture = await env(false);
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: false, mode: 'fixed', timezone: 'Europe/Copenhagen' });
    w.__receiveSaveError = 'synthetic_save_failed';
    const attempts = w.__receiveSaveAttempts ?? 0;
    await turnOn(d);
    assert.equal(enableSwitch(d).getAttribute('aria-checked'), 'true', 'local switch stays on');
    await delay(AUTOSAVE_MS + 120);
    assert.ok((w.__receiveSaveAttempts ?? 0) > attempts, 'save was attempted');
    assert.equal(w.__receiveSaves ?? 0, 0, 'failed save is not counted as saved');
    assert.match(d.querySelector('.times ~ .err, .times .err, .err')?.textContent || d.body.textContent, /Kunne ikke gemme Modtagetider/);
    assert.equal(enableSwitch(d).getAttribute('aria-checked'), 'true', 'local state is kept');
    await closeTimes(d);
    await waitUntil(() => toastPill(d)?.textContent?.includes('Kunne ikke gemme Modtagetider'), 'error pill is shown');
    const pill = toastPill(d);
    assert.equal(pill.textContent, 'Kunne ikke gemme Modtagetider – prøv igen');
    assert.ok(!pill.classList.contains('is-success'), 'error pill has no check');
  } finally { await fixture.close(); }
});

test('English close pill uses the shared saved wording', { timeout: 10000 }, async () => {
  const fixture = await env(false, false, { lang: 'en' });
  const { d, w } = fixture;
  try {
    await openTimes(d, w, { enabled: true, windows: [{ weekday: 1, start_minute: 1080, end_minute: 1140 }] });
    assert.equal(d.querySelector('.sheet h2')?.textContent, 'Receive times');
    assert.match(d.querySelector('#days-hint-on').textContent, /always follow your phone’s timezone/);
    const before = w.__receiveSaves ?? 0;
    await changeFirstStart(d, w, 17 * 60);
    await closeTimes(d);
    await waitSaved(w, before);
    await waitUntil(() => toastPill(d)?.classList.contains('is-shown'), 'EN saved pill is shown');
    assert.equal(toastPill(d).textContent, 'Receive time settings saved');
    assert.ok(toastPill(d).classList.contains('is-success'));
  } finally { await fixture.close(); }
});
