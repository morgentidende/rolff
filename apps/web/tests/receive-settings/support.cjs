const assert = require('node:assert/strict');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const esbuild = require('esbuild');
const webRoot = path.resolve(__dirname, '../..');
let bundle;
async function appBundle() {
    return bundle ??= esbuild.build({
        entryPoints: [path.join(__dirname, 'entry.tsx')], bundle: true, write: false,
        format: 'iife', jsx: 'automatic', logLevel: 'silent',
        plugins: [{ name: 'synthetic-only', setup(b) {
                    b.onResolve({ filter: /^\.\/supabase$/ }, () => ({ path: path.join(__dirname, 'mock-supabase.ts') }));
                    b.onResolve({ filter: /^\.\/receiveTimezone$/ }, () => ({ path: path.join(__dirname, 'mock-timezone.ts') }));
                } }],
    }).then(r => r.outputFiles[0].text);
}
const delay = ms => new Promise(r => setTimeout(r, ms));
// Must match RECEIVE_AUTOSAVE_MS in ReceiveSettings.tsx.
const AUTOSAVE_MS = 700;
async function waitUntil(fn, msg, tries = 80) {
    for (let i = 0; i < tries; i++) { if (fn()) return; await delay(25); }
    assert.fail(msg);
}
async function waitSaved(w, before, msg = 'autosave should have run') {
    await waitUntil(() => (w.__receiveSaves ?? 0) > before, msg);
    // The mock increments before React adopts the saved days; wait one frame for the UI.
    await delay(25);
}
async function closeTimes(d) {
    const x = d.querySelector('.sheethead button[aria-label="Luk"], .sheethead button[aria-label="Close"]');
    assert.ok(x, 'sheet close');
    x.click();
    await delay(40);
}
function toastPill(d) { return d.querySelector('.toast-pill'); }

async function env(strict = false, pauseAuth = false, opts = {}) {
    const errors = [], network = [], vc = new VirtualConsole();
    vc.on('jsdomError', e => errors.push(e.message));
    vc.on('error', (...args) => errors.push(args.map(String).join(' | ')));
    vc.on('warn', (...args) => errors.push(args.map(String).join(' | ')));
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {
        url: 'https://synthetic.invalid/fixture' + (opts.lang === 'en' ? '?lang=en' : '') + (strict ? (opts.lang === 'en' ? '&' : '?') + 'strict=1' : ''),
        runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc,
        // No resources option: jsdom never loads subresources. Only bundled code runs.
        beforeParse(w) {
            w.__QA_PAUSE_AUTH = pauseAuth;
            w.matchMedia = () => ({ matches: false, addEventListener() { }, removeEventListener() { } });
            w.HTMLElement.prototype.scrollIntoView = function () { };
            // Not an Android close-request emulator: tests explicitly dispatch cancel.
            w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
            w.HTMLDialogElement.prototype.close = function () {
                if (!this.open)
                    return;
                this.open = false;
                this.dispatchEvent(new w.Event('close'));
            };
            w.ResizeObserver = class {
                observe() { }
                disconnect() { }
            };
            const blocked = name => { network.push(name); throw new Error('Unexpected network: ' + name); };
            w.fetch = async () => blocked('fetch');
            for (const name of ['XMLHttpRequest', 'WebSocket', 'EventSource'])
                w[name] = class {
                    constructor() { blocked(name); }
                };
            w.navigator.sendBeacon = () => blocked('sendBeacon');
        },
    });
    dom.window.eval(await appBundle());
    await delay(70);
    return {
        dom, w: dom.window, d: dom.window.document, errors,
        async close() {
            dom.window.QA?.unmount();
            await delay(10);
            dom.window.close();
            assert.deepEqual(network, [], 'No network capability may be used');
            assert.deepEqual(errors, [], 'React warnings, console errors and jsdom errors fail CI');
        },
    };
}
function button(d, text) {
    const b = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === text);
    assert.ok(b, 'button: ' + text);
    return b;
}
function label(d, name) {
    const b = d.querySelector(`[aria-label="${name}"]`);
    assert.ok(b, 'aria-label: ' + name);
    return b;
}
async function click(b) { b.click(); await delay(25); }
async function back(w) { w.history.back(); await delay(40); }
async function forward(w) { w.history.forward(); await delay(40); }
function assertPrivateHistory(w) {
    const state = w.history.state;
    assert.deepEqual(Object.keys(state), ['__rolffBack']);
    const marker = state.__rolffBack;
    assert.deepEqual(Object.keys(marker).sort(), ['doc', 'kind', 'v']);
    assert.equal(marker.v, 1);
    assert.equal(typeof marker.doc, 'string');
    assert.ok(['base', 'guard'].includes(marker.kind));
    assert.ok(!/example\.invalid|synthetic|kladde|testbesked|40000000|30000000|20000000|10000000/i.test(JSON.stringify(state)));
    assert.ok(Object.values(marker).every(v => typeof v !== 'function' && typeof v !== 'object'), 'No callbacks or payload objects in history');
}
async function openConversation(d) {
    // De-flake: on a slow CI runner the list may not have rendered yet (max 2 s, same as back-navigation/support.cjs).
    for (let i = 0; i < 40 && !d.querySelector('.convbtn'); i++) await delay(50);
    const row = d.querySelector('.convbtn');
    assert.ok(row, 'conversation row');
    row.click();
    await delay(60);
    assert.ok(d.querySelector('.topbar.chat'), 'chat is open');
}
async function openTimes(d, w, next) {
    if (w && w.__resetReceiveSettingsMock) w.__resetReceiveSettingsMock(next);
    if (!d.querySelector('.topbar.chat')) await openConversation(d);
    await click(label(d, 'Menu'));
    const times = [...d.querySelectorAll('button')].find(b => /^(Modtagetider|Receive times)$/.test(b.textContent.trim()));
    assert.ok(times, 'Modtagetider / Receive times');
    await click(times);
    await delay(40);
}
module.exports = { webRoot, env, delay, button, label, click, back, forward, assertPrivateHistory, openConversation, openTimes, AUTOSAVE_MS, waitUntil, waitSaved, closeTimes, toastPill };

