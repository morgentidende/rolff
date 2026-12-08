const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { env, delay, button, click } = require('./support.cjs');

const ANDROID_14 = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_13 = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_12 = 'Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function toastMod() {
  const out = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../../src/toast.tsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    external: ['react'], logLevel: 'silent',
  });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
  return m.exports;
}

function stubClipboard(w, { fail = false } = {}) {
  let copied = null;
  Object.defineProperty(w.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (t) => {
        if (fail) throw new Error('denied');
        copied = t;
      },
    },
  });
  return { copied: () => copied };
}

function setUA(w, ua) {
  Object.defineProperty(w.navigator, 'userAgent', { configurable: true, value: ua });
}

async function openChat(d) {
  await click(d.querySelector('.convbtn'));
}

async function copyMessage(w, d) {
  d.querySelector('.msg').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await delay(30);
  await click(button(d, 'Kopiér'));
  await delay(20);
}

async function openAndCopy(w, d) {
  await openChat(d);
  await copyMessage(w, d);
}

test('osShowsClipboardConfirm is only Android 13 and later', async () => {
  const { osShowsClipboardConfirm } = await toastMod();
  assert.equal(osShowsClipboardConfirm(ANDROID_14), true);
  assert.equal(osShowsClipboardConfirm(ANDROID_13), true);
  assert.equal(osShowsClipboardConfirm(ANDROID_12), false);
  assert.equal(osShowsClipboardConfirm(IPHONE), false);
  assert.equal(osShowsClipboardConfirm('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0.0.0'), false);
  assert.equal(osShowsClipboardConfirm(''), false);
});

test('copying a message shows exactly one Kopieret toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.ok(!d.querySelector('.message-feedback'));
    assert.equal(d.querySelectorAll('.toast-region').length, 1, 'one shared toast region');
    const pills = d.querySelectorAll('.toast-pill');
    assert.equal(pills.length, 1, 'copying shows exactly one toast');
    assert.equal(pills[0].textContent, 'Kopieret');
    assert.ok(pills[0].classList.contains('is-shown'));
    assert.ok(!d.querySelector('.msgs').contains(d.querySelector('.toast-region')));
  } finally {
    await fixture.close();
  }
});

test('repeated copy still keeps exactly one toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    stubClipboard(w);
    await openAndCopy(w, d);
    await copyMessage(w, d);
    assert.equal(d.querySelectorAll('.toast-pill').length, 1, 'repeated copy keeps one pill');
    assert.equal(d.querySelector('.toast-pill').textContent, 'Kopieret');
  } finally {
    await fixture.close();
  }
});

test('Android 13+ copy writes the text and skips the in-app toast, so only the system pill would show', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    setUA(w, ANDROID_13);
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.equal(d.querySelectorAll('.toast-pill').length, 0, 'no second in-app pill on Android 13+');
  } finally {
    await fixture.close();
  }
});

test('Android 12 and iPhone still get the in-app Kopieret toast', { timeout: 10000 }, async () => {
  for (const ua of [ANDROID_12, IPHONE]) {
    const fixture = await env();
    const { w, d } = fixture;
    try {
      const clip = stubClipboard(w);
      setUA(w, ua);
      await openAndCopy(w, d);
      assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
      assert.equal(d.querySelectorAll('.toast-pill').length, 1);
      assert.equal(d.querySelector('.toast-pill').textContent, 'Kopieret');
    } finally {
      await fixture.close();
    }
  }
});

test('failed copy always shows one error toast, including on Android 13+', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    stubClipboard(w, { fail: true });
    setUA(w, ANDROID_13);
    await openAndCopy(w, d);
    const pills = d.querySelectorAll('.toast-pill');
    assert.equal(pills.length, 1);
    assert.equal(pills[0].textContent, 'Kunne ikke kopiere');
  } finally {
    await fixture.close();
  }
});

test('one shared Toast, clipboard writes go through copyText, toast uses shared tokens', () => {
  const root = path.resolve(__dirname, '../..');
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const bubble = fs.readFileSync(path.join(root, 'src/MessageBubble.tsx'), 'utf8');
  const toast = fs.readFileSync(path.join(root, 'src/toast.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const srcFiles = fs.readdirSync(path.join(root, 'src')).filter((f) => /\.(tsx|ts|jsx|js)$/.test(f));
  let toastMounts = 0;
  let writeSites = [];
  for (const f of srcFiles) {
    const text = fs.readFileSync(path.join(root, 'src', f), 'utf8');
    toastMounts += [...text.matchAll(/<Toast\b/g)].length;
    if (f !== 'toast.tsx' && /clipboard\.writeText/.test(text)) writeSites.push(f);
  }
  assert.equal(toastMounts, 1, 'exactly one <Toast /> in the app');
  assert.deepEqual(writeSites, [], 'only toast.tsx calls clipboard.writeText');
  assert.match(bubble, /copyText\(/);
  assert.match(app, /copyText\(/);
  assert.match(toast, /osShowsClipboardConfirm/);
  assert.match(css, /:root\{[^}]*;--toast-bg:rgba\(32,33,36,\.86\)/);
  assert.match(css, /\[data-theme=dark\]\{[^}]*;--toast-bg:rgba\(232,234,237,\.9\)/);
  assert.match(css, /\.toast-pill\{[^}]*background:var\(--toast-bg\)/);
  assert.match(css, /\.toast-pill\{[^}]*color:var\(--toast-fg\)/);
  assert.match(css, /\.toast-pill\{[^}]*font-size:var\(--toast-size\)/);
  assert.match(css, /\.toast-pill\.is-success::before\{[^}]*color:var\(--toast-check\)/);
});
