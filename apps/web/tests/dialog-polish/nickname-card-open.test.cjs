// Kontaktens kaldenavn: the card must finish its fade/scale before the field is focused, and a
// shrinking visualViewport (Android keyboard) must not move the card up. Synthetic only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, label, click } = require('../back-navigation/support.cjs');
const fs = require('node:fs');
const path = require('node:path');

const CARD_IN_MS = 240;

async function openNickname(w, d) {
  const btn = d.querySelector('.convbtn');
  assert.ok(btn, 'conversation');
  btn.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  await delay(40);
  const dlg = d.querySelector('dialog.contact-alias-dialog[open]');
  assert.ok(dlg, 'nickname card open');
  return dlg;
}

test('nickname card: the field is focused only after the open animation, with preventScroll', { timeout: 10000 }, async () => {
  const fx = await env(false); const { w, d } = fx;
  try {
    const dlg = await openNickname(w, d);
    const input = d.getElementById('contact-alias-input');
    assert.ok(input);
    // During the fade/scale the keyboard must not open, so the input is not focused yet.
    assert.notEqual(d.activeElement, input, 'input is not focused in the same tick as showModal');
    await delay(CARD_IN_MS + 80);
    assert.equal(d.activeElement, input, 'input is focused once the card has opened');
    assert.match(fs.readFileSync(path.join(__dirname, '../../src/ContactAlias.tsx'), 'utf8'), /focusAfterCardOpen\(input\.current, live\)/);
    assert.match(fs.readFileSync(path.join(__dirname, '../../src/modalLayer.ts'), 'utf8'), /el\.focus\(\{ preventScroll: true \}\)/);
  } finally { await fx.close(); }
});

test('nickname card: a visualViewport shrink (keyboard) does not change the card top', { timeout: 15000 }, async () => {
  let vv;
  const fx = await env(false, false, w => {
    vv = new w.EventTarget();
    Object.assign(vv, { width: 390, height: 844, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(w, 'visualViewport', { configurable: true, value: vv });
  });
  const { w, d } = fx;
  try {
    await click(d.querySelector('.convbtn')); await delay(40);
    assert.ok(d.querySelector('.topbar.chat'), 'chat open');
    // Re-open the nickname card from the conversation menu so useUnderChatHeader has a chat header.
    const x = d.querySelector('dialog[open] button[aria-label="Luk"]');
    // Opening the chat may not have opened the nickname card; open it now.
    await click(label(d, 'Menu'));
    const item = [...d.querySelectorAll('.menu button')].find(el => (el.querySelector('.menu-label')?.textContent || el.textContent).trim() === 'Kontaktens kaldenavn');
    assert.ok(item, 'menu item');
    await click(item); await delay(60);
    const dlg = d.querySelector('dialog.contact-alias-dialog[open]');
    assert.ok(dlg);
    const topBefore = dlg.style.top;
    assert.equal(topBefore, '64px', 'starts under the header');
    // Simulate the Android keyboard shrinking the visible viewport, including a window.resize
    // (Chrome often fires both). The card top must stay put.
    const tops = [topBefore];
    for (const h of [700, 560, 420, 280, 230]) {
      vv.height = h;
      vv.dispatchEvent(new w.Event('resize'));
      w.dispatchEvent(new w.Event('resize'));
      await delay(80);
      tops.push(dlg.style.top);
    }
    assert.ok(tops.every((t) => t === '64px'), 'top never moved: ' + JSON.stringify(tops));
    assert.equal(d.querySelector('dialog.contact-alias-dialog[open]'), dlg, 'same dialog (no remount)');
  } finally { await fx.close(); }
});

test('viewport helper no longer scrolls the focused field to the center (that shoved the card up)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../src/viewport.ts'), 'utf8');
  assert.match(src, /block: "nearest"/);
  assert.doesNotMatch(src, /scrollIntoView\?\.\(\{ block: "center"/);
  const css = fs.readFileSync(path.join(__dirname, '../../src/styles.css'), 'utf8');
  assert.match(css, /\.contact-alias-dialog\{transform-origin:top center\}/);
});
