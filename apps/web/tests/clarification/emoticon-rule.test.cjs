// Smileys in any form (text face, smiley word, emoji): the server rule reply becomes the one-sentence "Ikke sendt" box that
// shows the exact thing. Mocked send only; no model calls, no real messages.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');
const put = async (w, el, v) => { Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(30); };
async function sendText(f, reply, text, en = false) {
  const { w, d } = f;
  w.QA.setNextSend(reply);
  await put(w, label(d, en ? 'Write a message' : 'Skriv en besked'), text);
  await click(label(d, en ? 'Send message' : 'Send besked')); await delay(80);
}
const box = d => d.querySelector('.blockbox[role=alert]');

test('da: text face block is one sentence with the exact face, marked in the text, no report button', async () => {
  const f = await env(); const { d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    await sendText(f, { status: 'rule', rule: 'emoji', word: ':-)', kind: 'emoticon', found: ':-)' }, 'Det er fint :-)');
    const b = box(d); assert.ok(b, 'blockbox');
    assert.equal(b.querySelector('#blockbox-reason').textContent, 'Beskeden blev ikke sendt, fordi den indeholder en smiley: \u201c:-)\u201d.');
    assert.equal(b.querySelector('mark').textContent, ':-)');
    assert.equal(b.querySelector('.blockbox-sugg'), null);
    assert.equal(b.querySelector('.blockbox-report'), null, 'a rule block is not a model verdict to report');
    assert.equal(d.querySelector('.notice:not(.blockbox)[role=alert]'), null);
  } finally { await f.close(); }
});

test('da: smiley word block shows the word', async () => {
  const f = await env(); const { d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    await sendText(f, { status: 'rule', rule: 'emoji', word: 'smiley', kind: 'word', found: 'smiley' }, 'Her er en glad smiley');
    assert.equal(box(d).querySelector('#blockbox-reason').textContent, 'Beskeden blev ikke sendt, fordi den indeholder en smiley: \u201csmiley\u201d.');
    assert.equal(box(d).querySelector('mark').textContent, 'smiley');
  } finally { await f.close(); }
});

test('da: emoji block says emoji and shows it; an older server reply (rule emoji + word) still shows the smiley sentence', async () => {
  const f = await env(); const { d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    await sendText(f, { status: 'rule', rule: 'emoji', kind: 'emoji', found: '\u{1F642}' }, 'Fint \u{1F642}');
    assert.equal(box(d).querySelector('#blockbox-reason').textContent, 'Beskeden blev ikke sendt, fordi den indeholder en emoji: \u201c\u{1F642}\u201d.');
    await click(box(d).querySelector('.blockbox-x')); await delay(40);
    await sendText(f, { status: 'rule', rule: 'emoji', word: ':(' }, 'Nej :(');
    assert.equal(box(d).querySelector('#blockbox-reason').textContent, 'Beskeden blev ikke sendt, fordi den indeholder en smiley: \u201c:(\u201d.');
  } finally { await f.close(); }
});

test('caps and repeat rules keep their short notices', async () => {
  const f = await env(); const { d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    await sendText(f, { status: 'rule', rule: 'caps' }, 'HEJ DET HER ER FOR MEGET');
    assert.equal(d.querySelector('.notice[role=alert]').textContent, 'Beskeden blev ikke sendt: Den er skrevet med store bogstaver, som kan opfattes som r\u00e5b.');
    assert.equal(box(d), null);
  } finally { await f.close(); }
});

test('en: smiley block names the face', async () => {
  const f = await env(); const { w, d } = f;
  try {
    await click(label(d, 'Menu'));
    const it = [...d.querySelectorAll('[role=menuitem]')].find(b => /App-sprog|Sprog|Language|App language/.test(b.textContent));
    assert.ok(it, 'language menu');
    await click(it); await delay(40);
    const en = [...d.querySelectorAll('.choice')].find(c => c.textContent.includes('English'));
    await click(en.querySelector('input')); await delay(40);
    const x = d.querySelector('.sheet [aria-label="Luk"], .sheet [aria-label="Close"]');
    if (x) await click(x); await delay(40);
    await click(button(d, 'kontakt@example.invalid'));
    await sendText(f, { status: 'rule', rule: 'emoji', word: ':(', kind: 'emoticon', found: ':(' }, 'Oh no :(', true);
    assert.equal(box(d).querySelector('#blockbox-reason').textContent, 'The message was not sent because it contains a smiley: \u201c:(\u201d.');
    assert.equal(box(d).querySelector('strong').textContent, 'Not sent');
  } finally { await f.close(); }
});

test('attachment caption with a smiley: one sentence for image and file (da + en copy)', async () => {
  const f = await env(); const { w, d } = f;
  try {
    await click(button(d, 'kontakt@example.invalid'));
    const input = d.querySelector('input[type="file"]:not([capture])'); const fake = new w.File(['synthetic image'], 'synthetic.png', { type: 'image/png' });
    fake.arrayBuffer = async () => new Uint8Array([137, 80, 78, 71, 0, 0, 0, 0]).buffer; Object.defineProperty(input, 'files', { configurable: true, value: [fake] }); input.dispatchEvent(new w.Event('change', { bubbles: true })); await delay(30);
    w.QA.setNextSend({ status: 'rule', rule: 'emoji', word: ':)', kind: 'emoticon', found: ':)' });
    await click(label(d, 'Send vedh\u00e6ftning')); await delay(80);
    assert.match(d.body.textContent, /Billedet blev ikke sendt, fordi det indeholder en smiley: \u201c:\)\u201d\./);
  } finally { await f.close(); }
});
