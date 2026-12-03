// Long-press "Rapportér til Rolff-teamet" on a received message, and the same sheet from a blocked send.
// Synthetic data only; no real messages or mail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');

const menuLabel = (b) => (b.querySelector('span:last-child') || b).textContent.trim();
const menuButton = (d, text) => {
    const b = [...d.querySelectorAll('.message-panel [role=menuitem]')].find((el) => menuLabel(el) === text);
    assert.ok(b, 'menuitem: ' + text);
    return b;
};

const otherMsg = {
    id: '40000000-0000-4000-8000-000000000010',
    sender_id: '30000000-0000-4000-8000-000000000001',
    sender_email: 'kontakt@example.invalid',
    body: 'Kan vi aftale afhentning kl. 16?',
    created_at: '2026-11-07T07:58:00Z',
    mine: false,
};
const mineMsg = {
    id: '40000000-0000-4000-8000-000000000001',
    sender_id: '10000000-0000-4000-8000-000000000001',
    sender_email: 'tester@example.invalid',
    body: 'Ja, det passer fint.',
    created_at: '2026-11-07T08:00:00Z',
    mine: true,
};

async function openChat(w, d, messages) {
    w.__QA_FIXTURE = { messages: messages.map((m) => ({ ...m })) };
    await click(d.querySelector('.convbtn'));
    await delay(40);
}

async function openTheirsMenu(w, d) {
    const theirs = d.querySelector('.msg.theirs');
    assert.ok(theirs);
    theirs.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await delay(30);
    return theirs;
}

function fill(w, el, value) {
    const desc = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value');
    desc.set.call(el, value);
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
}

test('received message: long-press opens the report sheet; comment is optional; confirmation is calm', { timeout: 10000 }, async () => {
    const fx = await env();
    const { w, d } = fx;
    try {
        await openChat(w, d, [otherMsg, mineMsg]);
        await openTheirsMenu(w, d);
        await click(menuButton(d, 'Rapportér til Rolff-teamet'));
        await delay(40);
        const sheet = d.querySelector('[role=dialog][aria-label="Rapportér til Rolff-teamet"]');
        assert.ok(sheet);
        assert.ok(sheet.querySelector('button[aria-label="Luk"]'));
        assert.ok(![...sheet.querySelectorAll('button')].some((b) => /^(Annuller|Cancel)$/.test(b.textContent.trim())));
        assert.match(sheet.textContent, /Kan vi aftale afhentning kl\. 16\?/);
        assert.doesNotMatch(sheet.textContent, /Beskeden er for grov/);
        assert.equal(sheet.querySelector('.notice.compact'), null);
        assert.match(sheet.textContent, /Modtaget besked/);
        assert.match(sheet.textContent, /Skriv gerne, hvorfor du mener, at denne besked burde være blevet blokeret af Rolff\./);
        assert.doesNotMatch(sheet.textContent, /ikke burde være blevet blokeret/);
        const ta = sheet.querySelector('#mrc');
        assert.ok(ta);
        assert.equal(sheet.querySelector('#mrc-count').textContent.trim(), '0/500');
        fill(w, ta, 'Jeg synes, tonen er for hård.');
        await delay(20);
        assert.match(sheet.querySelector('#mrc-count').textContent, /29\/500/);
        w.QA.calls.length = 0;
        await click(button(sheet, 'Rapportér'));
        await delay(40);
        const call = w.QA.calls.find((c) => c.name === 'submit_message_report');
        assert.ok(call);
        assert.equal(call.args.p_kind, 'received');
        assert.equal(call.args.p_reason, 'too_harsh');
        assert.equal(call.args.p_comment, 'Jeg synes, tonen er for hård.');
        assert.equal(call.args.p_message_id, otherMsg.id);
        assert.match(sheet.textContent, /Tak\. Rolff-teamet kigger på det\./);
        assert.ok(sheet.querySelector('button[aria-label="Luk"]'));
        await click(button(sheet, 'OK'));
        await delay(20);
        assert.equal(d.querySelector('[role=dialog][aria-label="Rapportér til Rolff-teamet"]'), null);
    } finally { await fx.close(); }
});

test('own messages do not offer Rapportér til Rolff-teamet', { timeout: 10000 }, async () => {
    const fx = await env();
    const { w, d } = fx;
    try {
        await openChat(w, d, [otherMsg, mineMsg]);
        const mine = d.querySelector('.msg.mine');
        mine.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await delay(30);
        const items = [...d.querySelectorAll('.message-panel [role=menuitem]')].map(menuLabel);
        assert.ok(!items.includes('Rapportér til Rolff-teamet'));
        assert.ok(!items.includes('Blokér ord eller emne') || items.includes('Kopiér'));
    } finally { await fx.close(); }
});
