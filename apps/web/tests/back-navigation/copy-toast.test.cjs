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
const WINDOWS_11 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MACOS_14 = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// What Chrome actually sends on every Android phone since v110: the version is frozen to 10 and the model to K.
const FROZEN_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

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

function setUserAgentData(w, platformVersion, { fail = false } = {}) {
  Object.defineProperty(w.navigator, 'userAgentData', {
    configurable: true,
    value: {
      getHighEntropyValues: async () => {
        if (fail) throw new Error('denied');
        return { platformVersion };
      },
    },
  });
}

async function openChat(d) {
  await click(d.querySelector('.convbtn'));
}

async function copyMessage(w, d) {
  // Under parallel load the chat can take a moment to render after opening;
  // wait for the message row instead of assuming the fixed delays are enough.
  let msg = null;
  for (let i = 0; i < 40 && !(msg = d.querySelector('.msg')); i++) await delay(50);
  assert.ok(msg, 'message row renders before copy');
  msg.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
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

test('osShowsClipboardConfirmAsync reads the real version from userAgentData, not the frozen UA', async () => {
  const { osShowsClipboardConfirmAsync } = await toastMod();
  const withVersion = (platformVersion, ua = FROZEN_UA) => ({
    userAgent: ua,
    userAgentData: { getHighEntropyValues: async () => ({ platformVersion }) },
  });
  // Chrome freezes the UA to Android 10 on every phone; the real version (14) still says yes.
  assert.equal(await osShowsClipboardConfirmAsync(withVersion('14.0.0')), true);
  assert.equal(await osShowsClipboardConfirmAsync(withVersion('13.0.0')), true);
  assert.equal(await osShowsClipboardConfirmAsync(withVersion('12.0.0')), false);
  // No userAgentData: fall back to the UA parse.
  assert.equal(await osShowsClipboardConfirmAsync({ userAgent: FROZEN_UA }), false);
  assert.equal(await osShowsClipboardConfirmAsync({ userAgent: ANDROID_14 }), true);
  assert.equal(await osShowsClipboardConfirmAsync({ userAgent: IPHONE }), false);
  assert.equal(await osShowsClipboardConfirmAsync(undefined), false);
  // A failing high-entropy call also falls back to the UA parse.
  const failing = { userAgent: ANDROID_14, userAgentData: { getHighEntropyValues: async () => { throw new Error('denied'); } } };
  assert.equal(await osShowsClipboardConfirmAsync(failing), true);
  const failingFrozen = { userAgent: FROZEN_UA, userAgentData: { getHighEntropyValues: async () => { throw new Error('denied'); } } };
  assert.equal(await osShowsClipboardConfirmAsync(failingFrozen), false);
});

test('osShowsClipboardConfirmAsync never suppresses the pill on desktop, even when platformVersion is 13+', async () => {
  const { osShowsClipboardConfirmAsync } = await toastMod();
  const desktop = (platformVersion, ua, platform) => ({
    userAgent: ua,
    userAgentData: { platform, getHighEntropyValues: async () => ({ platformVersion }) },
  });
  // Desktop Chrome reports the OS version as platformVersion (Windows 11 and macOS 14 are both >= 13), but desktops show no system pill, so ours must stay.
  assert.equal(await osShowsClipboardConfirmAsync(desktop('14.0.0', WINDOWS_11, 'Windows')), false);
  assert.equal(await osShowsClipboardConfirmAsync(desktop('14.2.1', MACOS_14, 'macOS')), false);
  // Same without the platform field: the UA alone must gate it.
  assert.equal(await osShowsClipboardConfirmAsync(desktop('15.0.0', WINDOWS_11, undefined)), false);
  // And a phone with the platform field still suppresses on Android 14.
  assert.equal(await osShowsClipboardConfirmAsync(desktop('14.0.0', FROZEN_UA, 'Android')), true);
});

test('osShowsClipboardConfirmAsync asks userAgentData only once per browser', async () => {
  const { osShowsClipboardConfirmAsync } = await toastMod();
  let calls = 0;
  const nav = {
    userAgent: FROZEN_UA,
    userAgentData: { getHighEntropyValues: async () => { calls += 1; return { platformVersion: '14.0.0' }; } },
  };
  assert.equal(await osShowsClipboardConfirmAsync(nav), true);
  assert.equal(await osShowsClipboardConfirmAsync(nav), true);
  assert.equal(calls, 1, 'platform version is cached');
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

test('frozen Chrome UA with real Android 14 skips the in-app toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    setUA(w, FROZEN_UA);
    setUserAgentData(w, '14.0.0');
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.equal(d.querySelectorAll('.toast-pill').length, 0, 'frozen UA must not bring back the second pill on Android 14');
  } finally {
    await fixture.close();
  }
});

test('desktop Chrome with platformVersion 14 still shows the in-app toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    setUA(w, WINDOWS_11);
    setUserAgentData(w, '14.0.0');
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.equal(d.querySelectorAll('.toast-pill').length, 1, 'desktop shows no system pill, so ours must show');
    assert.equal(d.querySelector('.toast-pill').textContent, 'Kopieret');
  } finally {
    await fixture.close();
  }
});

test('frozen Chrome UA with real Android 12 still shows the in-app toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    setUA(w, FROZEN_UA);
    setUserAgentData(w, '12.0.0');
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.equal(d.querySelectorAll('.toast-pill').length, 1);
    assert.equal(d.querySelector('.toast-pill').textContent, 'Kopieret');
  } finally {
    await fixture.close();
  }
});

test('frozen Chrome UA without userAgentData falls back to the UA check and shows the toast', { timeout: 10000 }, async () => {
  const fixture = await env();
  const { w, d } = fixture;
  try {
    const clip = stubClipboard(w);
    setUA(w, FROZEN_UA);
    await openAndCopy(w, d);
    assert.equal(clip.copied(), 'Kun en opdigtet testbesked.');
    assert.equal(d.querySelectorAll('.toast-pill').length, 1, 'no userAgentData means the frozen UA (10) still shows the pill');
    assert.equal(d.querySelector('.toast-pill').textContent, 'Kopieret');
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
