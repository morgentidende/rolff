// Synthetic UI checks for the dialog/sheet polish. Mocked Supabase only (see back-navigation/mock-supabase.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { env, delay, button, label, click } = require('../back-navigation/support.cjs');
const src = f => fs.readFileSync(path.join(__dirname, '../../src', f), 'utf8');
const css = src('styles.css');

test('Kaldenavn: no autofill of own emails, neutral placeholder, Gem plus ✕ close, reset only when an alias exists', { timeout: 8000 }, async () => {
  const fx = await env(false); const { w, d } = fx;
  try {
    d.querySelector('.convbtn').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await delay(30);
    const dlg = d.querySelector('dialog.contact-alias-dialog[open]'); assert.ok(dlg);
    const input = d.getElementById('contact-alias-input');
    assert.equal(input.getAttribute('name'), 'contact-nickname');
    assert.equal(input.getAttribute('autocomplete'), 'off');
    assert.equal(input.getAttribute('inputmode'), 'text');
    assert.equal(input.getAttribute('type'), 'text');
    assert.equal(input.getAttribute('placeholder'), 'Skriv et kaldenavn');
    assert.ok(!/@/.test(input.getAttribute('placeholder')), 'placeholder never shows an email');
    assert.match(d.getElementById('contact-alias-original').textContent, /kontakt@example\.invalid/, 'original name shown as help text instead');
    const actions = dlg.querySelector('.row.end'); assert.ok(actions, 'Gem is right-aligned, not full-width');
    assert.deepEqual([...actions.querySelectorAll('button')].map(b => b.textContent), ['Gem']);
    assert.ok(!dlg.querySelector('.dialog-actions'), 'no full-width action row');
    assert.ok(dlg.querySelector('.sheethead button[aria-label="Luk"]'), '✕ close in the header');
    assert.ok(![...dlg.querySelectorAll('button')].some(b => /^(Annuller|Cancel)$/.test(b.textContent.trim())), 'no Annuller next to ✕');
    assert.ok(![...dlg.querySelectorAll('button')].some(b => b.textContent === 'Nulstil kaldenavn'), 'no reset without an alias');
  } finally { await fx.close(); }
});

test('Beskedfrekvens: one-line name + role line, options open, no Indstillinger, no Gem, no Forlad', { timeout: 8000 }, async () => {
  const fx = await env(false); const { w, d } = fx;
  try {
    await click(d.querySelector('.convbtn')); await delay(40);
    await click(label(d, 'Menu')); await click(button(d, 'Beskedfrekvens')); await delay(40);
    const rows = [...d.querySelectorAll('.member-list > li')]; assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(r => r.querySelector('.member-name').textContent), ['Dig', 'Testkontakt']);
    assert.deepEqual(rows.map(r => r.querySelector('.member-role').textContent), ['Part', 'Part']);
    assert.equal(d.querySelector('button.member-settings'), null, 'settings toggle is gone');
    assert.equal(d.querySelector('.person-settings fieldset'), null, 'no fieldset chrome');
    assert.ok(d.querySelector('.freq-title'), 'frequency heading is visible at once');
    assert.ok(d.querySelector('.person-settings [role=radiogroup]'), 'choices are visible at once');
    assert.ok(![...d.querySelectorAll('.sheet button')].some(b => b.textContent.trim() === 'Gem'));
    assert.ok(!d.body.textContent.includes('Indstillinger for denne person'));
    assert.equal(d.querySelector('.member-leave'), null, 'leave is not on this card');
    assert.ok(![...d.querySelectorAll('.sheet button')].some(b => b.textContent.trim() === 'Forlad samtalen'));
  } finally { await fx.close(); }
});

test('Beskedfrekvens: closing after a change flushes a save and shows the saved pill', { timeout: 8000 }, async () => {
  const fx = await env(false); const { w, d } = fx;
  try {
    await click(d.querySelector('.convbtn')); await delay(40);
    await click(label(d, 'Menu')); await click(button(d, 'Beskedfrekvens')); await delay(40);
    const min = [...d.querySelectorAll('.person-settings .choice')].find(c => c.textContent.includes('Højest 1 hvert minut'));
    assert.ok(min, '1 per minute choice');
    await click(min.querySelector('input')); await delay(30);
    await click(d.querySelector('.sheet [aria-label="Luk"], .sheet [aria-label="Close"]'));
    await delay(80);
    const pill = d.querySelector('.toast-pill');
    assert.ok(pill, 'saved pill');
    assert.equal(pill.textContent, 'Indstillinger for Beskedfrekvens er gemt');
    assert.ok(pill.classList.contains('is-success'));
    assert.ok(w.QA.calls.some(c => c.name === 'set_person_limit' && c.args && c.args.p_interval_min === 1));
  } finally { await fx.close(); }
});

test('Beskedfrekvens: a failed save shows the error pill on close', { timeout: 8000 }, async () => {
  const fx = await env(false, false, (win) => { win.__personLimitError = 'not_found'; }); const { w, d } = fx;
  try {
    await click(d.querySelector('.convbtn')); await delay(40);
    await click(label(d, 'Menu')); await click(button(d, 'Beskedfrekvens')); await delay(40);
    const min = [...d.querySelectorAll('.person-settings .choice')].find(c => c.textContent.includes('Højest 1 hvert minut'));
    await click(min.querySelector('input')); await delay(30);
    await click(d.querySelector('.sheet [aria-label="Luk"], .sheet [aria-label="Close"]'));
    await delay(80);
    const pill = d.querySelector('.toast-pill');
    assert.ok(pill, 'error pill');
    assert.equal(pill.textContent, 'Kunne ikke gemme Beskedfrekvens – prøv igen');
    assert.ok(!pill.classList.contains('is-success'));
  } finally { await fx.close(); }
});

test('CSS: composer hidden behind any modal; sheets and dialogs stay in the visible area above the keyboard; buttons never wrap', () => {
  assert.match(css, /:root:has\(dialog\[open\]\) \.chat-wrap \.card\.composer,:root:has\(\.overlay\) \.chat-wrap \.card\.composer\{visibility:hidden\}/);
  assert.match(css, /\.chat-wrap \.card\.composer dialog\[open\]\{visibility:visible\}/, 'dialogs inside the composer stay visible');
  assert.match(css, /\.overlay\{bottom:var\(--kbd-inset,0px\)\}/);
  assert.match(css, /\.contact-alias-dialog\{bottom:auto;max-height:min\(88dvh,calc\(var\(--vv-h,100dvh\) - 68px\)\)/);
  assert.match(css, /dialog\.composer-upgrade,dialog\.blocking-dialog\{bottom:var\(--kbd-inset,0px\)/);
  assert.match(css, /\.dialog-actions button\{[^}]*white-space:nowrap/);
  assert.match(css, /\.member-name\{white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
  assert.match(css, /\.member-text\{flex:1;min-width:0/);
  assert.match(css, /button\[aria-disabled=true\]\{opacity:\.55\}/);
});

test('viewportVars: keyboard inset = layout height minus the visible viewport', async () => {
  const out = await esbuild.build({ entryPoints: [path.join(__dirname, '../../src/viewport.ts')], bundle: true, write: false, format: 'cjs', logLevel: 'silent' });
  const m = { exports: {} }; new Function('module', 'exports', out.outputFiles[0].text)(m, m.exports);
  const { viewportVars } = m.exports;
  assert.deepEqual(viewportVars({ innerHeight: 844, visualViewport: { height: 514, offsetTop: 0 } }), { vh: 514, inset: 330 });
  assert.deepEqual(viewportVars({ innerHeight: 844, visualViewport: { height: 514, offsetTop: 100 } }), { vh: 514, inset: 230 });
  assert.deepEqual(viewportVars({ innerHeight: 800, visualViewport: null }), { vh: 800, inset: 0 });
});

test('Non-credential fields never invite address/email autofill', () => {
  const app = src('App.tsx'), alias = src('ContactAlias.tsx'), exp = src('ConversationExport.tsx'), bl = src('BlockingLists.tsx');
  assert.match(alias, /name="contact-nickname" type="text" inputMode="text" autoComplete="off"/);
  assert.match(exp, /id="export-email" name="recipient-email" type="email" inputMode="email" autoComplete="off"/);
  assert.match(app, /const inviteEmailProps = \{ name: "invitee-email", type: "email", inputMode: "email", enterKeyHint: "send", autoComplete: "off"/);
  assert.match(app, /id="rb" name="report-description" autoComplete="off"/);
  assert.match(app, /id="fb" name="feedback" autoComplete="off"/);
  assert.match(bl, /id="blocked-word"[^>]*autoComplete="off"/);
  assert.match(bl, /id="blocked-topic"[^>]*autoComplete="off"/);
});

test('Kontakt and Slet konto: tapping an incomplete form explains why and moves focus', { timeout: 8000 }, async () => {
  const fx = await env(false); const { w, d } = fx;
  try {
    await click(label(d, 'Menu')); await click(button(d, 'Kontakt')); await delay(30);
    const send = button(d, 'Send'); assert.equal(send.disabled, false); assert.equal(send.getAttribute('aria-disabled'), 'true');
    send.closest('form').requestSubmit(); await delay(20);
    assert.equal(d.getElementById('fb-hint').textContent, 'Skriv din besked for at sende.'); assert.equal(d.activeElement, d.getElementById('fb'));
    assert.ok(!w.QA.calls.some(c => c.name === 'feedback'));
    await click(d.querySelector('.sheethead button.icon')); await delay(20);
    await click(label(d, 'Menu')); await click(button(d, 'Konto (e-mail og adgangskode)')); await delay(40);
    const del = button(d, 'Slet konto, slet alle data og opsig abonnement'); assert.equal(del.getAttribute('aria-disabled'), 'true');
    del.closest('form').requestSubmit(); await delay(20);
    assert.match(d.getElementById('delpw-hint').textContent, /Skriv din adgangskode/); assert.equal(d.activeElement, d.getElementById('delpw'));
    const pw = d.getElementById('delpw'); Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(pw, 'x'); pw.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(10);
    del.closest('form').requestSubmit(); await delay(20);
    assert.equal(d.getElementById('delack-hint').textContent, 'Sæt flueben i ”Jeg forstår …” for at slette.'); assert.equal(d.activeElement, d.getElementById('delack'));
    assert.equal(d.getElementById('delack').getAttribute('aria-describedby'), 'delack-hint');
    const row = d.getElementById('delack').closest('label.check-row');
    assert.ok(row.classList.contains('needs-attention'), 'reddish box kept');
    const fs = require('node:fs'); const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
    assert.match(css, /\.check-row\.needs-attention\{padding:8px 12px;border-radius:10px;box-sizing:border-box\}/);
    await click(d.getElementById('delack')); assert.ok(!d.getElementById('delack-hint'), 'cleared when ticked');
  } finally { await fx.close(); }
});

test('Front page: pills row, dismissible press-and-hold tip remembered in localStorage, hidden after first use', { timeout: 8000 }, async () => {
  let fx = await env(false); let { w, d } = fx;
  try {
    assert.ok(!d.querySelector('.convlist-head h2'));
    const pills = [...d.querySelectorAll('.convlist-head button')].map(b => b.textContent.trim());
    assert.equal(pills[pills.length - 1], 'Invitér til Rolff');
    const hint = d.querySelector('.convhint'); assert.ok(hint); assert.match(hint.textContent, /Hold fingeren på en samtale/);
    await click(hint.querySelector('button[aria-label="Skjul tip"]'));
    assert.equal(d.querySelector('.convhint'), null); assert.equal(w.localStorage.getItem('convHintDismissed'), '1');
  } finally { await fx.close(); }
  fx = await env(false); ({ w, d } = fx);
  try {
    assert.ok(d.querySelector('.convhint'), 'fresh device shows the tip');
    d.querySelector('.convbtn').dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await delay(30);
    assert.equal(d.querySelector('.convhint'), null, 'gone after the gesture was used once'); assert.equal(w.localStorage.getItem('convHintDismissed'), '1');
  } finally { await fx.close(); }
});

test('PWA icons: separate any/maskable/monochrome entries, cache-busted; maskable and apple icons have no transparency', () => {
  const pub = p => path.join(__dirname, '../../public', p);
  const m = JSON.parse(fs.readFileSync(pub('manifest.webmanifest'), 'utf8'));
  const by = k => m.icons.filter(i => i.purpose === k).map(i => i.sizes);
  assert.deepEqual(by('any').filter(s => s !== 'any'), ['192x192', '512x512']);
  assert.deepEqual(by('maskable'), ['192x192', '512x512']);
  assert.deepEqual(by('monochrome'), ['512x512']);
  assert.ok(m.icons.every(i => /\?v=\d+$/.test(i.src)), 'icon URLs are versioned so phones refetch');
  const png = f => { const b = fs.readFileSync(pub(f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] }; };
  for (const f of ['icons/rolff-maskable-512.png', 'icons/rolff-maskable-192.png', 'apple-touch-icon.png']) assert.equal(png(f).colorType, 2, `${f} is opaque RGB`);
  assert.deepEqual([png('apple-touch-icon.png').w, png('apple-touch-icon.png').h], [180, 180]);
  assert.equal(png('icons/rolff-monochrome-512.png').colorType, 6, 'monochrome keeps alpha');
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\.\/apple-touch-icon\.png\?v=5"/);
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest\?v=5"/);
});

test('Day separators: I dag / I går / weekday / date, in da and en; tail stays on the first bubble of a group', async () => {
  const out = await esbuild.build({ entryPoints: [path.join(__dirname, '../../src/daySeparator.ts')], bundle: true, write: false, format: 'cjs', logLevel: 'silent' });
  const m = { exports: {} }; new Function('module', 'exports', out.outputFiles[0].text)(m, m.exports);
  const { dayLabel, dayKey, groupMessagesByDay } = m.exports; const now = new Date(2026, 10, 13, 8, 51);
  const at = (d, h, mi = 0) => new Date(2026, 10, d, h, mi).toISOString();
  assert.equal(dayLabel(at(13, 0, 5), 'da', now), 'I dag'); assert.equal(dayLabel(at(13, 0, 5), 'en', now), 'Today');
  assert.equal(dayLabel(at(12, 22, 57), 'da', now), 'I går'); assert.equal(dayLabel(at(12, 22, 57), 'en', now), 'Yesterday');
  assert.equal(dayLabel(at(10, 12), 'da', now), 'Tirsdag'); assert.equal(dayLabel(at(10, 12), 'en', now), 'Tuesday');
  assert.match(dayLabel(at(2, 12), 'da', now), /^Man\.? 2\. november$/); assert.match(dayLabel(at(2, 12), 'en', now), /^Mon,? 2 November$/);
  assert.notEqual(dayKey(at(12, 23, 59)), dayKey(at(13, 0, 1)));
  const grouped = groupMessagesByDay([{ created_at: at(10, 12), id: 1 }, { created_at: at(10, 18), id: 2 }, { created_at: at(13, 8), id: 3 }]);
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped.map(g => [g.start, g.msgs.length]), [[0, 2], [2, 1]]);
  const app = src('App.tsx');
  assert.match(app, /tailed=\{newDay \|\| !sameSender\(timelineMsgs\[i - 1\], m\)\}/, 'tail on the first bubble of each group (WhatsApp style), new group per day');
  assert.match(app, /className="day-group"/);
  assert.match(app, /className="day-sep" role="separator"/);
  assert.match(css, /\.day-group\{display:flex;flex-direction:column/);
  assert.match(css, /\.day-sep\{[^}]*position:sticky/);
  assert.match(css, /\.day-sep span\{[^}]*background:#e8eceb/);
  assert.match(css, /\[data-theme=dark\] \.day-sep span\{background:#1b2629/);
  assert.match(css, /\.chat-wrap > \.pendbar-slot,\.chat-wrap > \.pendbar,\.chat-wrap > \.notice\.row\{position:relative;z-index:3\}/);
  assert.doesNotMatch(css, /\.msgs > \.day-sep/);
  assert.match(css, /\.msg\.mine \.message-time\{opacity:1;color:var\(--mine-time\)\}/);
  assert.match(css, /\.composer-send:disabled\{opacity:1;background:/);
});

test('Luna checking state: crisp 32px robot (no glow blur), separate "Tjekker…" chip, busy send button; animation untouched', () => {
  const luna = src('LunaRobot.tsx'), lcss = src('lunaRobot.css'), comp = src('ComposerInput.tsx');
  assert.match(luna, /<span className="luna-robot-slot"><LunaRobot size=\{32\} \/><\/span>/);
  assert.match(luna, /filter=\{crisp \? undefined : `url\(#\$\{id\}g\)`\}/);
  assert.match(lcss, /\.luna-in-composer \.luna-check-label\{display:inline-flex;[^}]*border-radius:999px/);
  assert.match(lcss, /@keyframes lr-bob/); assert.match(lcss, /@keyframes lr-eyes/);
  assert.match(comp, /className=\{`composer-send\$\{counting \? " is-countdown" : ""\}`\} aria-busy=\{busy \|\| undefined\}/);
  assert.match(comp, /busy \? <span className="send-spinner" aria-hidden="true" \/>/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.send-spinner\{animation:none/);
});

test('blocked box never pushes the composer away: capped height, internal scroll, smaller with keyboard, no shrinking children', () => {
  assert.match(css, /\.blockbox\{[^}]*max-height:min\(40dvh,calc\(var\(--vv-h,100dvh\) \* \.4\)\);overflow-y:auto;overscroll-behavior:contain/);
  assert.match(css, /\.blockbox > \*\{flex-shrink:0\}/);
  assert.match(css, /html\[data-keyboard\] \.blockbox\{max-height:calc\(var\(--vv-h,100dvh\) \* \.34\)\}/);
  assert.match(css, /\.blockbox-reason\{[^}]*-webkit-line-clamp:7/);
  assert.match(css, /\.blockbox-flag\{[^}]*overflow-wrap:anywhere;[^}]*-webkit-line-clamp:2;[^}]*overflow:hidden/);
  const bn = src('BlockedNotice.tsx');
  assert.match(bn, /role="alert" aria-labelledby="blockbox-title"/);
  assert.match(bn, /"Ikke sendt" : "Not sent"/); assert.match(bn, /"Mere" : "More"/); assert.match(bn, /"Markeret:" : "Flagged:"/);
  assert.doesNotMatch(bn, /ordre|dikter|dictate/i);
});

test('messenger look: time inside the bubble (no sent tick), original low-opacity wallpaper, Signal-style list rows', () => {
  const mb = src('MessageBubble.tsx');
  assert.match(mb, /<span className="msg-meta"><time className="message-time"/);
  assert.doesNotMatch(mb, /msg-tick|has-tick|da \? "Sendt" : "Sent"/);
  assert.match(mb, /msg-meta-spacer/);
  assert.doesNotMatch(css, /msg-tick|has-tick/);
  const ops = [...css.matchAll(/stroke-opacity='([\d.]+)'/g)].map(m => Number(m[1]));
  assert.equal(ops.length, 2); for (const o of ops) assert.ok(o > 0 && o < 0.04, `wallpaper opacity ${o} < 4%`);
  assert.match(css, /\.chat-wrap > \.msgs\{background-color:var\(--bg\);background-image:var\(--wallpaper\)/);
  assert.match(css, /\[data-theme=dark\]\{--bg:#0d1417;[^}]*--theirs:#1f2c30;--mine:#0A6570;--mine-text:#e9f2f0;--mine-time:#b9dcd4/);
  assert.match(css, /\.convlist \.convrow button\.dot\{width:48px;height:48px/);
  assert.match(css, /\.convprev\{white-space:normal;display:-webkit-box;[^}]*-webkit-line-clamp:2/);
});

test('Own bubbles show the time only, never a sent tick', { timeout: 8000 }, async () => {
  const fx = await env(false); const { d } = fx;
  try {
    await click(d.querySelector('.convbtn')); await delay(40);
    const mine = d.querySelector('.msg.mine'); assert.ok(mine);
    assert.ok(mine.querySelector('.msg-meta time.message-time'), 'time stays in the bubble');
    assert.equal(d.querySelectorAll('.msg-tick').length, 0);
    assert.equal(d.querySelectorAll('.msg-meta-spacer.has-tick').length, 0);
    assert.ok(![...d.querySelectorAll('.sr-only')].some(el => /^(Sendt|Sent)$/.test((el.textContent || '').trim())), 'no Sendt/Sent screen-reader label');
  } finally { await fx.close(); }
});


test('every card uses the shared ✕ close; Annuller/Cancel is not a second close', () => {
  const header = src('CardHeader.tsx');
  assert.match(header, /aria-label=\{closeLabel\(lang\)\}/);
  assert.match(header, /Close.*Luk|code === "en" \? "Close" : "Luk"/);
  for (const [f, re] of [
    ['App.tsx', /<div className="sheethead"><h2>\{title\}<\/h2><button type="button" className="icon" aria-label=\{lang === "da" \? "Luk" : "Close"\}/],
    ['confirmDialog.tsx', /<CardHeader title=\{req\.title\} titleId="confirm-title"/],
    ['MuteDialog.tsx', /<CardHeader title=\{da \? "Slå notifikationer fra" : "Mute notifications"\}/],
    ['ContactAlias.tsx', /<CardHeader title=\{da \? "Kontaktens kaldenavn"/],
    ['PendingInviteMenu.tsx', /<CardHeader title=\{title\}/],
    ['BlockingLists.tsx', /<CardHeader title=\{title\} titleId="blocking-dialog-title"/],
    ['ComposerInput.tsx', /<CardHeader title=\{da \? "Vil du dele billeder og filer\?"/],
    ['native/PermissionDialog.tsx', /<CardHeader title=\{title\} titleId=\{`perm-\$\{kind\}`\}/],
  ]) assert.match(src(f), re, f + ' has the shared close');
  // Action-row Annuller/Cancel that only closes must be gone. "Annullér invitation" (a real action) and
  // composer "Annullér svar/rettelse" stay. confirmDialog callers may still pass cancel= for compatibility.
  for (const f of ['ContactAlias.tsx', 'ReceiveSettings.tsx', 'MuteDialog.tsx', 'BlockingLists.tsx', 'ComposerInput.tsx', 'ConversationExport.tsx']) {
    const s = src(f);
    assert.doesNotMatch(s, /da \? "Annuller" : "Cancel"/, f);
    assert.doesNotMatch(s, /da \? "Måske senere" : "Maybe later"/, f);
  }
  assert.doesNotMatch(src('confirmDialog.tsx'), /req\.cancel/);
});
