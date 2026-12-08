// "Fejl? Rapportér til Rolff-teamet" from the Ikke sendt box. Synthetic blocked send only; no real mail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');

const put = async (w, el, v) => {
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    await delay(30);
};

test('Ikke sendt box can send the blocked text to the Rolff team with a comment', { timeout: 10000 }, async () => {
    const f = await env();
    const { w, d } = f;
    try {
        await click(button(d, 'kontakt@example.invalid'));
        w.QA.setNextSend({ status: 'blocked', reason_code: 'controlling_demand', spans: [], suggestion: '' });
        await put(w, label(d, 'Skriv en besked'), 'Opdigtet blokeret testbesked.');
        await click(label(d, 'Send besked'));
        await delay(80);
        const box = d.querySelector('.blockbox');
        assert.ok(box);
        const reportBtn = [...box.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Fejl? Rapportér til Rolff-teamet');
        assert.ok(reportBtn, 'report action on the box');
        await click(reportBtn);
        await delay(40);
        const sheet = d.querySelector('[role=dialog][aria-label="Rapportér til Rolff-teamet"]');
        assert.ok(sheet);
        assert.ok(sheet.querySelector('button[aria-label="Luk"]'));
        assert.match(sheet.textContent, /Opdigtet blokeret testbesked\./);
        assert.doesNotMatch(sheet.textContent, /Beskeden blev blokeret ved en fejl/);
        assert.equal(sheet.querySelector('.notice.compact'), null);
        assert.match(sheet.textContent, /Ikke sendt \(blokeret\)/);
        assert.match(sheet.textContent, /Skriv gerne, hvorfor du mener, at denne besked ikke burde være blevet blokeret af Rolff\./);
        assert.doesNotMatch(sheet.textContent, /denne besked burde være blevet blokeret/);
        const ta = sheet.querySelector('#mrc');
        Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Det var roligt ment.');
        ta.dispatchEvent(new w.Event('input', { bubbles: true }));
        await delay(20);
        w.QA.calls.length = 0;
        await click(button(sheet, 'Rapportér'));
        await delay(40);
        const call = w.QA.calls.find((c) => c.name === 'submit_message_report');
        assert.ok(call);
        assert.equal(call.args.p_kind, 'blocked');
        assert.equal(call.args.p_reason, 'blocked_by_mistake');
        assert.equal(call.args.p_comment, 'Det var roligt ment.');
        assert.equal(call.args.p_message_text, 'Opdigtet blokeret testbesked.');
        assert.equal(call.args.p_message_id, null);
        assert.match(sheet.textContent, /Tak\. Rolff-teamet kigger på det\./);
    } finally { await f.close(); }
});
