// Ret glides instead of jumping: the edited bubble fades/slides out of the timeline while its text
// moves into the composer, the list glides to the bottom, and the chat column follows the keyboard
// (CSS height transition on --app-h). Motion is off in jsdom by default (motionConfig), so the
// instant behaviour stays the default there; tests opt in via QA.setMotion(true).
// Mocked Supabase only (fabricated data, no network).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { env, delay, button, click } = require('../back-navigation/support.cjs');

const mine = (over = {}) => ({
    id: '40000000-0000-4000-8000-0000000000aa',
    sender_id: '10000000-0000-4000-8000-000000000001',
    sender_email: 'tester@example.invalid',
    body: 'Godmorgen hej',
    created_at: '2026-11-07T08:00:00Z',
    mine: true,
    deliver_after: new Date(Date.now() + 20000).toISOString(),
    held: false,
    ...over,
});
const theirs = {
    id: '40000000-0000-4000-8000-0000000000bb',
    sender_id: '20000000-0000-4000-8000-000000000002',
    sender_email: 'alex@example.invalid',
    body: 'Kan vi mødes?',
    created_at: '2026-11-07T07:55:00Z',
    mine: false,
};
async function open(w, d, messages) {
    w.__QA_FIXTURE = { messages };
    await click(d.querySelector('.convbtn'));
    await delay(60);
}
const composer = (d) => d.querySelector('textarea');
const mineBubbles = (d) => [...d.querySelectorAll('.msg.mine')];

test('Ret with motion off (default): bubble hidden at once, composer marks edit mode', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine()]);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(mineBubbles(d).length, 0, 'message being edited is hidden from the timeline');
    assert.equal(d.querySelector('.msg.editing-out'), null, 'no exit animation when motion is off');
    assert.equal(composer(d).value, 'Godmorgen hej');
    assert.ok(d.querySelector('.card.composer.is-editing'), 'composer marks edit mode');
    await e.close();
});

test('Ret with motion on: bubble fades/slides out, then leaves the timeline', async () => {
    const e = await env(); const { w, d } = e;
    try {
        w.QA.setMotion(true);
        await open(w, d, [theirs, mine()]);
        await click(button(d, 'Ret')); await delay(80);
        assert.equal(mineBubbles(d).length, 1, 'bubble stays mounted during the exit animation');
        assert.ok(d.querySelector('.msg.mine.editing-out'), 'exiting bubble carries the exit class');
        assert.equal(d.querySelector('.msg-pending-actions'), null, 'no Ret/Slet buttons on the exiting bubble');
        assert.equal(composer(d).value, 'Godmorgen hej');
        assert.ok(d.querySelector('.card.composer.is-editing'), 'composer marks edit mode');
        await delay(400);
        assert.equal(mineBubbles(d).length, 0, 'bubble leaves the timeline once the animation is done');
        assert.equal(d.querySelector('.msg.editing-out'), null, 'exit class clears with the bubble');
    } finally { await e.close(); }
});

test('Ret: composer is focused without scrolling the page (no reveal-scroll above the keyboard)', async () => {
    const e = await env(); const { w, d } = e;
    try {
        await open(w, d, [theirs, mine()]);
        const focusOpts = []; const scrolls = [];
        const origFocus = w.HTMLTextAreaElement.prototype.focus;
        w.HTMLTextAreaElement.prototype.focus = function (opts) { focusOpts.push(opts); return origFocus.call(this, opts); };
        w.HTMLElement.prototype.scrollIntoView = function (opts) { scrolls.push(opts); };
        await click(button(d, 'Ret')); await delay(120);
        assert.equal(d.activeElement, composer(d), 'composer has focus after Ret');
        assert.ok(focusOpts.length >= 1, 'composer was focused');
        assert.ok(focusOpts.every((o) => o && o.preventScroll === true), `every focus prevents scroll, got ${JSON.stringify(focusOpts)}`);
        assert.deepEqual(scrolls, [], 'nothing scrolls the page into view on Ret');
    } finally { await e.close(); }
});

test('Source: keyboard reveal-scroll is undone, pinch-zoom pan is left alone', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/App.tsx'), 'utf8');
    assert.match(src, /if \(kbd && window\.scrollY && !\(v && v\.scale > 1\.01\)\) window\.scrollTo\(0, 0\)/);
    assert.match(src, /v\?\.addEventListener\("scroll", onChange\)/);
    assert.doesNotMatch(src, /!v\?\.offsetTop/);
});

test('CSS: column glides with the keyboard, edit exit + composer settle are 250 ms ease-out, all off with reduced motion', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
    assert.match(css, /\.wrap\.chat-wrap\{[^}]*transition:height \.25s ease-out/);
    assert.match(css, /\.msg\.editing-out\{animation:msg-edit-out \.25s ease-out both;pointer-events:none\}/);
    assert.match(css, /@keyframes msg-edit-out\{from\{opacity:1;transform:translateX\(0\)\}to\{opacity:0;transform:translateX\(14px\)\}\}/);
    assert.match(css, /\.card\.composer\.is-editing \.composer-entry\{animation:composer-edit-in \.25s ease-out both\}/);
    assert.match(css, /@keyframes composer-edit-in\{from\{opacity:\.55;transform:translateY\(5px\)\}to\{opacity:1;transform:translateY\(0\)\}\}/);
    assert.match(css, /:root\[data-kbd\] \.chat-wrap:not\(:has\(\.searchbar\)\) > \.notice\[role=note\]:first-child\{max-height:0;opacity:0;padding-top:0;padding-bottom:0;visibility:hidden\}/);
    assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.msg\.editing-out\{animation:none\}\}/);
    assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.card\.composer\.is-editing \.composer-entry\{animation:none\}\}/);
    assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.wrap\.chat-wrap\{transition:none\}\.chat-wrap > \.notice\[role=note\]:first-child\{transition:none\}\}/);
});
