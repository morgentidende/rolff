// Luna's per-message block explanation in the orange box. Synthetic text, mocked send responses only.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');
const put = async (w, el, v) => { Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(30); };
const EXPL = 'Beskeden kan virke som en anklage og gøre den anden defensiv, så det praktiske let forsvinder.';
// Standard text comes from i18n `blocked` (wording handled in a separate PR), so match its stable frame only.
const isStd = t => t === 'Beskeden blev ikke sendt, fordi den indeholder et personangreb.';
async function sendText(f, response) {
  const { w, d } = f; await click(button(d, 'kontakt@example.invalid'));
  w.QA.setNextSend(response); await put(w, label(d, 'Skriv en besked'), 'Opdigtet blokeret testbesked.');
  await click(label(d, 'Send besked')); await delay(80);
  return d.querySelector('.notice[role=alert]');
}
test('text: explanation replaces the standard reason, as plain text', async () => {
  const f = await env(); try {
    const box = await sendText(f, { status: 'blocked', reason_code: 'controlling_demand', spans: [], suggestion: '', explanation: EXPL });
    assert.ok(box); const first = box.querySelector('p');
    assert.equal(first.textContent, 'Beskeden blev ikke sendt, fordi den kan unødigt provokere til vrede.');
    assert.ok(first.classList.contains('block-explained'));
    assert.ok(!/ordre/.test(box.textContent));
    assert.ok(!/et ord i beskeden/.test(box.textContent));
  } finally { await f.close(); }
});
for (const [name, explanation] of [['missing', undefined], ['empty', ''], ['non-string', { x: 1 }], ['too long', 'a'.repeat(361)], ['only markup', '<b></b>']])
  test(`text: ${name} explanation falls back to the standard text`, async () => {
    const f = await env(); try {
      const r = { status: 'blocked', reason_code: 'personal_attack', spans: [], suggestion: '' }; if (explanation !== undefined) r.explanation = explanation;
      const box = await sendText(f, r); assert.ok(box); assert.ok(isStd(box.querySelector('p').textContent), box.querySelector('p').textContent);
    } finally { await f.close(); }
  });
test('text: HTML in an explanation is never rendered as markup', async () => {
  const f = await env(); try {
    const box = await sendText(f, { status: 'blocked', reason_code: 'other_harmful', spans: [], suggestion: '', explanation: 'Tonen kan virke hård <img src=x onerror="window.__pwned=1"> for modtageren.' });
    assert.equal(box.querySelector('img'), null); assert.equal(f.w.__pwned, undefined);
    assert.ok(!/[<>]/.test(box.textContent)); assert.match(box.textContent, /Beskeden blev ikke sendt, fordi den kan opfattes som sårende/);
  } finally { await f.close(); }
});
for (const explanation of [EXPL, undefined]) test(`file: ${explanation ? 'with model explanation' : 'without model explanation'} uses the same short reason`, async () => {
  const f = await env(); const { w, d } = f; try {
    await click(button(d, 'kontakt@example.invalid'));
    const input = d.querySelector('input[type="file"]'); const fake = new w.File(['synthetic image'], 'synthetic.png', { type: 'image/png' });
    fake.arrayBuffer = async () => new Uint8Array([137, 80, 78, 71, 0, 0, 0, 0]).buffer; Object.defineProperty(input, 'files', { configurable: true, value: [fake] }); input.dispatchEvent(new w.Event('change', { bubbles: true })); await delay(30);
    w.QA.setNextSend({ status: 'blocked', reason_code: 'controlling_demand', spans: [], suggestion: '', ...(explanation ? { explanation } : {}) });
    await click(label(d, 'Send vedhæftning')); await delay(80);
    assert.match(d.body.textContent, /Billedet blev ikke sendt, fordi det kan unødigt provokere til vrede\./);
    assert.ok(!d.body.textContent.includes('et ord i beskeden'));
    assert.ok(!d.body.textContent.includes('teksten dikterer'));
  } finally { await f.close(); }
});
test('compact blocked box: header + close, marked text, quoted suggestion with primary button (no Mere for a short reason)', async () => {
  const f = await env(); const { w, d } = f; try {
    const box = await sendText(f, { status: 'blocked', reason_code: 'controlling_demand', spans: ['blokeret'], suggestion: 'Opdigtet venligt forslag.', explanation: EXPL });
    assert.ok(box.classList.contains('blockbox'));
    assert.equal(box.querySelector('.blockbox-head strong').textContent, 'Ikke sendt');
    assert.equal(box.querySelector('.blockbox-flag mark').textContent, 'blokeret');
    assert.equal(box.querySelectorAll('.blockbox-flag').length, 1);
    assert.equal(box.querySelector('.blockbox-quote').textContent, 'Opdigtet venligt forslag.');
    const use = box.querySelector('.blockbox-use'); assert.equal(use.textContent, 'Brug forslag'); assert.ok(!use.classList.contains('ghost'));
    assert.equal(box.querySelector('.blockbox-sugg-k').textContent, 'Forslag');
    assert.equal(box.querySelector('.blockbox-more'), null); assert.equal(box.querySelector('.blockbox-fine'), null);
    await click(use); await delay(30);
    assert.equal(label(d, 'Skriv en besked').value, 'Opdigtet venligt forslag.'); assert.equal(d.querySelector('.blockbox'), null);
  } finally { await f.close(); }
});
test('compact blocked box: close (X) dismisses and keeps the typed text; no suggestion section when Luna has none', async () => {
  const f = await env(); const { d } = f; try {
    const box = await sendText(f, { status: 'blocked', reason_code: 'personal_attack', spans: [], suggestion: '', explanation: EXPL });
    assert.equal(box.querySelector('.blockbox-use'), null); assert.equal(box.querySelector('.blockbox-guide'), null); assert.ok(!/Vejledning/.test(box.textContent));
    assert.equal(box.querySelector('.blockbox-flag'), null);
    await click(box.querySelector('button[aria-label="Luk"]')); await delay(30);
    assert.equal(d.querySelector('.blockbox'), null); assert.equal(label(d, 'Skriv en besked').value, 'Opdigtet blokeret testbesked.');
  } finally { await f.close(); }
});

test('file: placeholder stand-in is never shown; the marked word and suggestion are used instead', async () => {
  const f = await env(); const { w, d } = f; try {
    await click(button(d, 'kontakt@example.invalid'));
    const input = d.querySelector('input[type="file"]'); const fake = new w.File(['synthetic image'], 'synthetic.png', { type: 'image/png' });
    fake.arrayBuffer = async () => new Uint8Array([137, 80, 78, 71, 0, 0, 0, 0]).buffer; Object.defineProperty(input, 'files', { configurable: true, value: [fake] }); input.dispatchEvent(new w.Event('change', { bubbles: true })); await delay(30);
    w.QA.setNextSend({ status: 'blocked', reason_code: 'other_harmful', spans: ['Lortebøger'], suggestion: 'Dårlige bøger', explanation: 'Udtrykket "et ord i beskeden" er et bandeord og kan virke groft for modtageren.' });
    await click(label(d, 'Send vedhæftning')); await delay(80);
    const notice = [...d.querySelectorAll('.notice')].map(n => n.textContent).join(' ');
    assert.equal(notice.includes('Billedet blev ikke sendt, fordi det indeholder et bandeord: “Lortebøger”. Prøv fx: “Dårlige bøger”.'), true, notice);
    assert.ok(!notice.includes('et ord i beskeden'));
    assert.ok(!notice.includes('Markeret:'));
  } finally { await f.close(); }
});
