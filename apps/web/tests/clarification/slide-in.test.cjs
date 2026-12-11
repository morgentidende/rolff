// New messages slide in from the side, WhatsApp-style: mine from the right,
// theirs from the left. History and the initial load never animate.
// Mocked Supabase only (fabricated data, no network).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { env, delay, button, label, click } = require('./support.cjs');
const put = async (w, el, v) => { Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(30); };
const sliding = (d) => [...d.querySelectorAll('.msg.slide-in-mine, .msg.slide-in-theirs')];

test('new messages slide in from the side; history does not animate', async () => {
  const f = await env(); const { w, d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    await delay(150);
    // Opening history: the seeded message is on screen with no slide-in.
    const seed = d.querySelector('.msg.mine');
    assert.ok(seed, 'seed bubble on screen');
    assert.match(seed.textContent, /Kun en opdigtet testbesked/);
    assert.equal(sliding(d).length, 0, 'history never slides in');
    // An incoming message arrives, then I send one: the next load() brings both.
    w.QA.receiveMessage('Hej, det passer fint');
    w.QA.holdSends();
    await put(w, label(d, 'Skriv en besked'), 'Det passer fint, vi ses fredag.');
    await click(label(d, 'Send besked'));
    w.QA.releaseSends('accepted'); await delay(120);
    const theirs = [...d.querySelectorAll('.msg.theirs.slide-in-theirs')];
    assert.equal(theirs.length, 1, 'incoming bubble slides in from the left');
    assert.match(theirs[0].textContent, /Hej, det passer fint/);
    const mine = [...d.querySelectorAll('.msg.mine.slide-in-mine')];
    assert.equal(mine.length, 1, 'own bubble slides in from the right');
    assert.match(mine[0].textContent, /Det passer fint, vi ses fredag/);
    assert.equal(sliding(d).length, 2, 'only the two new bubbles slide in');
    // The slide-in class clears once the animation is done.
    await delay(600);
    assert.equal(sliding(d).length, 0, 'slide-in class clears after the animation');
  } finally { await f.close(); }
});

test('slide-in CSS: short slide + fade from the side, off with reduced motion', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
  assert.match(css, /\.msg\.slide-in-mine\{[^}]*animation:\s*msg-slide-in-mine\s*\.25s\s*ease-out/);
  assert.match(css, /\.msg\.slide-in-theirs\{[^}]*animation:\s*msg-slide-in-theirs\s*\.25s\s*ease-out/);
  assert.match(css, /@keyframes msg-slide-in-mine\{from\{opacity:0;transform:translateX\(14px\)\}/);
  assert.match(css, /@keyframes msg-slide-in-theirs\{from\{opacity:0;transform:translateX\(-14px\)\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.msg\.slide-in-mine,\.msg\.slide-in-theirs\{animation:none\}\}/);
});
