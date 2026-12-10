// App lock ("Lås Rolff"). WebAuthn is mocked: no real authenticator, no network, only made-up accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { env, delay, click, button, label } = require('../back-navigation/support.cjs');

const UID = '10000000-0000-4000-8000-000000000001';
const CRED = 'AQID'; // base64url of bytes 1,2,3
const b64u = (buf) => Buffer.from(new Uint8Array(buf)).toString('base64url');
const RECORD = (delay = 5, uid = UID) => ({ v: 1, uid, cred: CRED, delay });

// Installs a fake platform authenticator on the window. `wa` records every call and lets a test choose the outcome.
function webauthn(over = {}) {
  const wa = { available: true, creates: [], gets: [], create: 'ok', get: 'ok', uv: true, ...over };
  return Object.assign(wa, { setup(w) {
    w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
    Object.defineProperty(w, 'isSecureContext', { value: true, configurable: true });
    if (!w.crypto?.getRandomValues) Object.defineProperty(w, 'crypto', { value: require('node:crypto').webcrypto, configurable: true });
    if (over.noApi) return;
    w.PublicKeyCredential = { isUserVerifyingPlatformAuthenticatorAvailable: async () => wa.available };
    const authData = () => { const a = new Uint8Array(37); a[32] = wa.uv ? 0x05 : 0x01; return a.buffer; };
    Object.defineProperty(w.navigator, 'credentials', { configurable: true, value: {
      async create(o) {
        wa.creates.push(o);
        if (wa.create === 'cancel') throw Object.assign(new Error('x'), { name: 'NotAllowedError' });
        if (wa.create === 'error') throw Object.assign(new Error('x'), { name: 'SecurityError' });
        return { rawId: new Uint8Array([1, 2, 3]).buffer, response: { getAuthenticatorData: authData } };
      },
      async get(o) {
        wa.gets.push(o);
        if (wa.get === 'cancel') throw Object.assign(new Error('x'), { name: 'NotAllowedError' });
        if (wa.get === 'error') throw Object.assign(new Error('x'), { name: 'SecurityError' });
        const ch = wa.get === 'wrong-challenge' ? 'AAAA' : b64u(o.publicKey.challenge);
        const raw = wa.get === 'wrong-id' ? new Uint8Array([9]) : new Uint8Array([1, 2, 3]);
        return { rawId: raw.buffer, response: { clientDataJSON: new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: ch, origin: w.location.origin })).buffer, authenticatorData: authData() } };
      },
    } });
  } });
}
const fixture = (wa, lock) => env(false, false, (w) => { wa.setup(w); if (lock) w.__QA_LOCK = lock; });
const hide = async (w, hidden) => { Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' }); w.document.dispatchEvent(new w.Event('visibilitychange')); await delay(30); };
// Same dispatch, but returns at once: the synchronous cover must already be applied, before React has re-rendered.
const hideNow = (w, hidden) => { Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' }); w.document.dispatchEvent(new w.Event('visibilitychange')); };
const coverOn = (d) => d.documentElement.classList.contains('rolff-lock-cover');
const lockScreen = (d) => d.querySelector('dialog.app-lock[open]');
async function openLockSheet(d) {
  await click(label(d, 'Menu')); await delay(20);
  await click([...d.querySelectorAll('.menu button')].find(b => b.textContent === 'Lås Rolff')); await delay(30);
}
const sw = (d) => d.querySelector('.app-lock-settings button[role=switch]');

test('off by default: no lock screen, switch is off, and turning it on registers a platform passkey for this user', async () => {
  const wa = webauthn(); const f = await fixture(wa); const { d } = f;
  try {
    assert.equal(lockScreen(d), null);
    await openLockSheet(d);
    assert.equal(sw(d).getAttribute('aria-checked'), 'false');
    assert.equal(d.querySelector('.sheet h2').textContent, 'Lås Rolff');
    assert.equal(wa.creates.length, 0, 'nothing is asked of the phone before the user turns the lock on');
    await click(sw(d)); await delay(50);
    assert.equal(wa.creates.length, 1);
    const pk = wa.creates[0].publicKey;
    assert.equal(pk.authenticatorSelection.authenticatorAttachment, 'platform');
    assert.equal(pk.authenticatorSelection.userVerification, 'required');
    assert.equal(pk.authenticatorSelection.residentKey, 'preferred');
    assert.equal(pk.attestation, 'none');
    assert.equal(Buffer.from(pk.user.id).toString(), UID, 'bound to the signed-in user');
    assert.equal(sw(d).getAttribute('aria-checked'), 'true');
    assert.deepEqual(JSON.parse(f.w.localStorage.getItem('rolff.appLock')), { v: 1, uid: UID, cred: CRED, delay: 5 });
    assert.equal(lockScreen(d), null, 'turning it on does not lock the app you are using');
    assert.equal(d.querySelector('#app-lock-delay').value, '5', 'default is 5 minutes');
    assert.deepEqual([...d.querySelectorAll('#app-lock-delay option')].map(o => o.textContent), ['Med det samme', 'Efter 1 minut', 'Efter 5 minutter']);
  } finally { await f.close(); }
});

test('only the credential id and settings are stored: no keys, no biometric data, nothing about the user', async () => {
  const wa = webauthn(); const f = await fixture(wa); const { d } = f;
  try {
    await openLockSheet(d); await click(sw(d)); await delay(50);
    const rec = JSON.parse(f.w.localStorage.getItem('rolff.appLock'));
    assert.deepEqual(Object.keys(rec).sort(), ['cred', 'delay', 'uid', 'v']);
    assert.ok(!/tester@/.test(JSON.stringify(rec)));
  } finally { await f.close(); }
});

test('cancelling or failing the phone prompt leaves the lock off and says so in plain words', async () => {
  const wa = webauthn({ create: 'cancel' }); const f = await fixture(wa); const { d } = f;
  try {
    await openLockSheet(d); await click(sw(d)); await delay(50);
    assert.equal(sw(d).getAttribute('aria-checked'), 'false');
    assert.equal(f.w.localStorage.getItem('rolff.appLock'), null);
    assert.match(d.querySelector('.app-lock-settings .err').textContent, /Det blev afbrudt\. Låsen er ikke slået til\./);
    wa.create = 'error'; await click(sw(d)); await delay(50);
    assert.match(d.querySelector('.app-lock-settings .err').textContent, /Det lykkedes ikke at slå låsen til/);
    assert.equal(f.w.localStorage.getItem('rolff.appLock'), null);
  } finally { await f.close(); }
});

test('a passkey that did not verify the user (presence only) is refused at setup', async () => {
  const wa = webauthn({ uv: false }); const f = await fixture(wa); const { d } = f;
  try {
    await openLockSheet(d); await click(sw(d)); await delay(50);
    assert.equal(f.w.localStorage.getItem('rolff.appLock'), null);
    assert.equal(sw(d).getAttribute('aria-checked'), 'false');
  } finally { await f.close(); }
});

test('cold start with a lock: the lock screen is there from the first paint and nothing of the app is reachable', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD()); const { d, w } = f;
  try {
    const dlg = lockScreen(d);
    assert.ok(dlg, 'lock screen is open');
    assert.equal(dlg.querySelector('h1').textContent, 'Rolff er låst');
    assert.ok(d.querySelector('.convbtn'), 'the app is mounted underneath (state is kept) …');
    const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
    assert.match(css, /:root:has\(dialog\.app-lock\[open\]\) #root\{visibility:hidden\}/, '… but hidden while locked');
    assert.match(css, /dialog\.app-lock\[open\]\{[^}]*animation:none/, 'no fade-in: it is opaque from the first frame');
    assert.match(css, /dialog\.app-lock\{[^}]*background:var\(--bg\)/);
    assert.ok(!/dialog\.app-lock[^{]*\{[^}]*backdrop-filter:\s*blur/.test(css), 'not blurred');
    assert.equal(wa.gets.length, 0, 'the phone is not asked until the user taps Lås op');
    const esc = new w.Event('cancel', { cancelable: true }); dlg.dispatchEvent(esc);
    assert.equal(esc.defaultPrevented, true, 'Esc/Back cannot close the lock');
    assert.ok(lockScreen(d), 'still locked after cancel');
    d.querySelector('dialog.app-lock').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    assert.ok(lockScreen(d), 'tapping the lock screen does nothing');
  } finally { await f.close(); }
});

test('Lås op asks for the phone check with userVerification required, and only a verified answer opens the app', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD()); const { d } = f;
  try {
    await click(button(d, 'Lås op')); await delay(50);
    assert.equal(wa.gets.length, 1);
    const pk = wa.gets[0].publicKey;
    assert.equal(pk.userVerification, 'required');
    assert.equal(Buffer.from(pk.allowCredentials[0].id).toString('base64url'), CRED, 'only this passkey is accepted');
    assert.deepEqual([...pk.allowCredentials[0].transports], ['internal']);
    assert.equal(lockScreen(d), null, 'unlocked');
    assert.ok(d.querySelector('.convbtn'));
  } finally { await f.close(); }
});

test('cancelled, wrong passkey, wrong challenge and a phone error all keep it locked', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD()); const { d } = f;
  try {
    for (const mode of ['cancel', 'wrong-id', 'wrong-challenge', 'error']) {
      wa.get = mode; await click(button(d, 'Lås op')); await delay(50);
      assert.ok(lockScreen(d), mode + ': still locked');
      assert.ok(d.querySelector('.app-lock-err'), mode + ': a message is shown');
    }
    wa.uv = false; wa.get = 'ok'; await click(button(d, 'Lås op')); await delay(50);
    assert.ok(lockScreen(d), 'an answer without user verification does not unlock');
    wa.uv = true; await click(button(d, 'Lås op')); await delay(50);
    assert.equal(lockScreen(d), null);
  } finally { await f.close(); }
});

test('back in the app after 5 minutes locks it; after less it does not (default delay)', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(5)); const { d, w } = f;
  const realNow = Date.now; let t = realNow();
  w.Date = class extends Date { static now() { return t; } };
  try {
    await click(button(d, 'Lås op')); await delay(50);
    assert.equal(lockScreen(d), null);
    await delay(450); // the phone prompt window has passed
    await hide(w, true); assert.ok(lockScreen(d), 'covered while hidden (app switcher)');
    assert.equal(lockScreen(d).querySelector('button'), null, 'the cover has no buttons');
    t += 4 * 60_000 + 59_000; await hide(w, false);
    assert.equal(lockScreen(d), null, '4m59s: not locked');
    await hide(w, true); t += 5 * 60_000; await hide(w, false);
    assert.ok(lockScreen(d), '5 min: locked');
    assert.equal(lockScreen(d).querySelector('h1').textContent, 'Rolff er låst');
    assert.ok(button(d, 'Lås op'));
  } finally { await f.close(); }
});

test('leaving the app hides the chat list at once, before the lock screen has painted', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(5)); const { d, w } = f;
  try {
    await click(button(d, 'Lås op')); await delay(500); // the phone prompt window has passed
    assert.equal(coverOn(d), false, 'unlocked and in use: chats visible');
    hideNow(w, true);
    assert.equal(coverOn(d), true, 'hidden at once, with no await in between');
    await delay(30);
    assert.ok(lockScreen(d), 'the cover dialog is up as well');
    const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
    assert.match(css, /html\.rolff-lock-cover #root\{visibility:hidden\}/, 'the class really hides the app');
  } finally { await f.close(); }
});

test('back after the delay: the chats stay hidden until the phone check has passed', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(5)); const { d, w } = f;
  const realNow = Date.now; let t = realNow();
  w.Date = class extends Date { static now() { return t; } };
  try {
    await click(button(d, 'Lås op')); await delay(500);
    await hide(w, true);
    assert.equal(coverOn(d), true);
    t += 6 * 60_000; await hide(w, false);
    assert.ok(lockScreen(d), 'locked');
    assert.equal(coverOn(d), true, 'still hidden while locked');
    await click(button(d, 'Lås op')); await delay(50);
    assert.equal(lockScreen(d), null);
    assert.equal(coverOn(d), false, 'visible again once unlocked');
  } finally { await f.close(); }
});

test('back before the delay: the chats come back and the cover is gone', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(5)); const { d, w } = f;
  let t = Date.now(); w.Date = class extends Date { static now() { return t; } };
  try {
    await click(button(d, 'Lås op')); await delay(500);
    await hide(w, true);
    assert.equal(coverOn(d), true);
    t += 60_000; await hide(w, false);
    assert.equal(lockScreen(d), null, '1 min: not locked');
    assert.equal(coverOn(d), false, 'chats visible again');
  } finally { await f.close(); }
});

test('1 minute and straight away follow the chosen delay', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(1)); const { d, w } = f;
  let t = Date.now(); w.Date = class extends Date { static now() { return t; } };
  try {
    await click(button(d, 'Lås op')); await delay(500);
    await hide(w, true); t += 59_000; await hide(w, false); assert.equal(lockScreen(d), null, '59 s with a 1 minute delay');
    await hide(w, true); t += 60_000; await hide(w, false); assert.ok(lockScreen(d), '60 s locks');
    await click(button(d, 'Lås op')); await delay(500);
    await openLockSheet(d);
    assert.equal(d.querySelector('#app-lock-delay').value, '1');
    const sel = d.querySelector('#app-lock-delay'); sel.value = '0'; sel.dispatchEvent(new w.Event('change', { bubbles: true })); await delay(30);
    assert.equal(JSON.parse(w.localStorage.getItem('rolff.appLock')).delay, 0);
    d.querySelector('.overlay').dispatchEvent(new w.Event('click', { bubbles: true })); // leave the sheet open; just hide the app
    await hide(w, true);
    assert.ok(lockScreen(d)?.querySelector('h1').textContent === 'Rolff er låst', 'straight away: locked the moment the app is hidden');
  } finally { await f.close(); }
});

test('turning the lock off needs one successful unlock', async () => {
  const wa = webauthn(); const f = await fixture(wa); const { d, w } = f;
  try {
    await openLockSheet(d); await click(sw(d)); await delay(50);
    assert.equal(sw(d).getAttribute('aria-checked'), 'true');
    wa.get = 'cancel'; await click(sw(d)); await delay(50);
    assert.equal(sw(d).getAttribute('aria-checked'), 'true', 'cancelled: still on');
    assert.ok(w.localStorage.getItem('rolff.appLock'));
    assert.match(d.querySelector('.app-lock-settings .err').textContent, /Du skal låse op for at slå den fra/);
    wa.get = 'ok'; const before = wa.gets.length; await click(sw(d)); await delay(50);
    assert.equal(wa.gets.length, before + 1);
    assert.equal(sw(d).getAttribute('aria-checked'), 'false');
    assert.equal(w.localStorage.getItem('rolff.appLock'), null);
  } finally { await f.close(); }
});

test('unsupported device: the switch is disabled and the reason is explained; no phone prompt is ever made', async () => {
  for (const [mode, text] of [[{ available: false }, /ingen skærmlås/], [{ noApi: true }, /Her kan Rolff ikke bruge fingeraftryk/]]) {
    const wa = webauthn(mode); const f = await fixture(wa); const { d } = f;
    try {
      await openLockSheet(d); await delay(30);
      assert.equal(sw(d).disabled, true);
      assert.equal(sw(d).getAttribute('aria-checked'), 'false');
      assert.match(d.querySelector('.app-lock-settings .push-lead').textContent, text);
      sw(d).click(); await delay(30);
      assert.equal(wa.creates.length + wa.gets.length, 0);
      assert.equal(d.querySelector('#app-lock-delay'), null);
    } finally { await f.close(); }
  }
});

test('fallback: "Log ud og log ind igen" asks first, then signs out and removes the lock', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD()); const { d, w } = f;
  try {
    await click(button(d, 'Log ud og log ind igen'));
    assert.match(lockScreen(d).textContent, /Du bliver logget ud/);
    assert.match(lockScreen(d).textContent, /e-mail og adgangskode/);
    await click(button(d, 'Annullér'));
    assert.ok(button(d, 'Lås op'), 'cancel returns to the lock screen');
    assert.ok(w.localStorage.getItem('rolff.appLock'));
    await click(button(d, 'Log ud og log ind igen')); await click(button(d, 'Log ud')); await delay(120);
    assert.equal(lockScreen(d), null);
    assert.equal(w.localStorage.getItem('rolff.appLock'), null, 'lock removed with the session');
    assert.ok(d.querySelector('form'), 'the sign-in form (email + password) is shown');
    assert.equal(d.querySelector('.convbtn'), null);
    assert.equal(wa.gets.length, 0, 'logging out never needed the phone check');
  } finally { await f.close(); }
});

test('a lock that belongs to another account is dropped instead of locking this one', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD(5, '99999999-0000-4000-8000-000000000009')); const { d, w } = f;
  try {
    await delay(60);
    assert.equal(lockScreen(d), null);
    assert.equal(w.localStorage.getItem('rolff.appLock'), null);
  } finally { await f.close(); }
});

test('the lock sits above an open card, and unlocking returns to it', async () => {
  const wa = webauthn(); const f = await fixture(wa); const { d, w } = f;
  let t = Date.now(); w.Date = class extends Date { static now() { return t; } };
  try {
    await openLockSheet(d); await click(sw(d)); await delay(500);
    await hide(w, true); t += 6 * 60_000; await hide(w, false);
    assert.ok(lockScreen(d));
    assert.ok(d.querySelector('.sheet'), 'the card is still open underneath');
    await click(button(d, 'Lås op')); await delay(50);
    assert.equal(lockScreen(d), null);
    assert.ok(d.querySelector('.sheet'));
  } finally { await f.close(); }
});

test('English: settings, lock screen and fallback read in English', async () => {
  const wa = webauthn(); const f = await fixture(wa, RECORD()); const { d, w } = f;
  let t = Date.now(); w.Date = class extends Date { static now() { return t; } };
  try {
    await click(button(d, 'Lås op')); await delay(500);
    await click(label(d, 'Menu')); await delay(20);
    await click([...d.querySelectorAll('.menu button')].find(b => b.textContent === 'App-sprog')); await delay(30);
    await click([...d.querySelectorAll('.sheet label')].find(l => /English/.test(l.textContent)).querySelector('input')); await delay(30);
    await click(label(d, 'Close')); await delay(30);
    await click(label(d, 'Menu')); await delay(20);
    await click([...d.querySelectorAll('.menu button')].find(b => b.textContent === 'Lock Rolff')); await delay(30);
    assert.equal(d.querySelector('.sheet h2').textContent, 'Lock Rolff');
    assert.deepEqual([...d.querySelectorAll('#app-lock-delay option')].map(o => o.textContent), ['Straight away', 'After 1 minute', 'After 5 minutes']);
    assert.match(d.querySelector('.app-lock-note').textContent, /does not store your fingerprint/);
    await hide(w, true); t += 6 * 60_000; await hide(w, false);
    assert.equal(lockScreen(d).querySelector('h1').textContent, 'Rolff is locked');
    assert.ok(button(d, 'Unlock'));
    await click(button(d, 'Log out and log in again'));
    assert.match(lockScreen(d).textContent, /email and password/);
    assert.ok(button(d, 'Cancel') && button(d, 'Log out'));
  } finally { await f.close(); }
});

test('works under React StrictMode (double effects): one lock screen, unlock works', async () => {
  const wa = webauthn(); const f = await env(true, false, (w) => { wa.setup(w); w.__QA_LOCK = RECORD(); }); const { d } = f;
  try {
    assert.equal(d.querySelectorAll('dialog.app-lock').length, 1);
    await click(button(d, 'Lås op')); await delay(50);
    assert.equal(lockScreen(d), null);
  } finally { await f.close(); }
});

test('privacy policy and FAQ describe the lock in Danish and English, and never claim biometrics are stored', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../public/privatliv.html'), 'utf8');
  assert.match(html, /<h2>12\. Appens lås/);
  assert.match(html, /<h2>12\. App lock/);
  assert.match(html, /gemmer <em>ikke<\/em> dit fingeraftryk/);
  assert.match(html, /does <em>not<\/em> receive or store your fingerprint/);
  const app = fs.readFileSync(path.join(__dirname, '../../src/App.tsx'), 'utf8');
  assert.match(app, /Kan jeg låse Rolff med fingeraftryk eller kode\?/);
  assert.match(app, /Can I lock Rolff with a fingerprint or code\?/);
});

test('lockDue and the stored record are strict about their input', async () => {
  const out = await esbuild.build({ entryPoints: [path.join(__dirname, '../../src/lockCore.ts')], bundle: true, write: false, format: 'cjs', logLevel: 'silent' });
  const m = { exports: {} }; new Function('module', 'exports', out.outputFiles[0].text)(m, m.exports);
  const { lockDue, readLock } = m.exports;
  assert.equal(lockDue(null, 1e12, 0), false);
  assert.equal(lockDue(1000, 1000, 0), true);
  assert.equal(lockDue(0, 59_999, 1), false);
  assert.equal(lockDue(0, 60_000, 1), true);
  assert.equal(lockDue(0, 300_000, 5), true);
  assert.equal(lockDue(500, 100, 5), true, 'clock moved backwards counts as long enough');
  const store = new Map(); globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  for (const bad of ['', '{', '{"v":2,"uid":"a","cred":"b","delay":5}', '{"v":1,"uid":"a","cred":"b","delay":7}', '{"v":1,"uid":"","cred":"b","delay":5}', '{"v":1,"uid":"a","cred":"","delay":5}']) {
    store.set('rolff.appLock', bad); assert.equal(readLock(), null, bad);
  }
  store.set('rolff.appLock', '{"v":1,"uid":"a","cred":"b","delay":1,"extra":"x"}');
  assert.deepEqual(readLock(), { v: 1, uid: 'a', cred: 'b', delay: 1 });
  delete globalThis.localStorage;
});
