// Live password checklist on new-password fields only. Synthetic; no real accounts or mail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');

function fill(w, el, value) {
    const proto = w.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
}

function rules(d, id) {
    const list = d.getElementById(id);
    assert.ok(list, 'checklist ' + id);
    assert.equal(list.getAttribute('aria-live'), 'polite');
    return [...list.querySelectorAll('li')].map((li) => ({
        text: li.textContent.replace(/^(Opfyldt|Ikke opfyldt endnu|Met|Not met yet)\.\s*/, '').trim(),
        met: li.classList.contains('met'),
        unmet: li.classList.contains('unmet'),
    }));
}

test('signup checklist updates live; submit stays off until every rule and the repeat field are met', { timeout: 8000 }, async () => {
    const fx = await env(false, true);
    const { w, d } = fx;
    try {
        await click(button(d, 'Opret konto'));
        fill(w, d.getElementById('e'), 'katrine@example.invalid');
        const empty = rules(d, 'pwrules');
        assert.equal(empty.length, 7);
        assert.ok(empty.every((r) => r.unmet && !r.met));
        assert.ok(empty.some((r) => r.text === 'Mindst 8 tegn'));
        assert.ok(empty.some((r) => r.text === 'Mindst ét specialtegn (fx ! ? #)'));
        const submit = [...d.querySelectorAll('form button[type=submit]')].find((b) => b.textContent.trim() === 'Opret konto');
        assert.ok(submit.disabled, 'disabled while empty');

        fill(w, d.getElementById('p'), 'katrine1');
        await delay(20);
        const partial = Object.fromEntries(rules(d, 'pwrules').map((r) => [r.text, r.met]));
        assert.equal(partial['Mindst 8 tegn'], true);
        assert.equal(partial['Mindst ét stort bogstav'], false);
        assert.equal(partial['Mindst ét lille bogstav'], true);
        assert.equal(partial['Mindst ét tal'], true);
        assert.equal(partial['Mindst ét specialtegn (fx ! ? #)'], false);
        assert.equal(partial['Må ikke være eller indeholde din e-mail'], false);
        assert.equal(partial['Må ikke være et almindeligt kodeord som 123456'], true);
        assert.ok(submit.disabled);

        fill(w, d.getElementById('p'), 'Solskov#42');
        fill(w, d.getElementById('p2'), 'Solskov#42');
        await delay(20);
        const all = rules(d, 'pwrules');
        assert.ok(all.every((r) => r.met && !r.unmet));
        for (const b of d.querySelectorAll('.card input[type=checkbox]')) b.click();
        await delay(10);
        assert.equal(submit.disabled, false);

        w.QA.calls.length = 0;
        d.querySelector('form').requestSubmit();
        await delay(40);
        assert.ok(w.QA.calls.find((c) => c.auth === 'signUp'));
    } finally { await fx.close(); }
});

test('login has no checklist and can still submit an older, short password', { timeout: 8000 }, async () => {
    const fx = await env(false, true);
    const { w, d } = fx;
    try {
        assert.ok(!d.getElementById('pwrules'));
        fill(w, d.getElementById('e'), 'tester@example.invalid');
        fill(w, d.getElementById('p'), '123');
        const submit = [...d.querySelectorAll('form button[type=submit]')].find((b) => b.textContent.trim() === 'Log ind');
        assert.equal(submit.disabled, false);
        w.QA.calls.length = 0;
        d.querySelector('form').requestSubmit();
        await delay(40);
        const call = w.QA.calls.find((c) => c.auth === 'signInWithPassword');
        assert.ok(call);
        assert.equal(call.args.password, '123');
    } finally { await fx.close(); }
});

test('Konto change-password and recovery screens use the same checklist', { timeout: 8000 }, async () => {
    const fx = await env(false);
    const { w, d } = fx;
    try {
        await click(label(d, 'Menu'));
        await click(button(d, 'Konto (e-mail og adgangskode)'));
        await delay(40);
        const card = d.querySelector('[role=dialog][aria-label="Konto"]');
        assert.ok(card);
        fill(w, d.getElementById('cp1'), 'Solskov#42');
        fill(w, d.getElementById('cp2'), 'Solskov#42');
        await delay(20);
        assert.ok(rules(d, 'cprules').every((r) => r.met));
        const change = [...card.querySelectorAll('button[type=submit]')].find((b) => b.textContent.trim() === 'Skift adgangskode');
        // current password is still empty, so HTML required blocks submit, but our rule/pair gate is open
        assert.equal(change.disabled, false);
    } finally { await fx.close(); }

    const rec = await env(false, false, 'auth=recovery&th=abcdefgh123');
    try {
        const { w, d } = rec;
        let dlg;
        for (let i = 0; i < 40 && !(dlg = d.querySelector('[role=dialog][aria-label="Vælg ny adgangskode"]')); i++) await delay(50);
        assert.ok(dlg, 'recovery card');
        const empty = rules(d, 'nprules');
        assert.equal(empty.length, 7);
        assert.ok(empty.every((r) => r.unmet));
        const gem = button(dlg, 'Gem');
        assert.ok(gem.disabled);
        fill(w, d.getElementById('np'), 'Solskov#42');
        fill(w, d.getElementById('np2'), 'Solskov#42');
        await delay(20);
        assert.ok(rules(d, 'nprules').every((r) => r.met));
        assert.equal(gem.disabled, false);
    } finally { await rec.close(); }
});

test('English signup checklist uses English rule text', { timeout: 8000 }, async () => {
    const fx = await env(false, true);
    const { w, d } = fx;
    try {
        const sel = d.querySelector('select[aria-label]');
        sel.value = 'en';
        sel.dispatchEvent(new w.Event('change', { bubbles: true }));
        await delay(20);
        await click(button(d, 'Create account'));
        const items = rules(d, 'pwrules');
        assert.ok(items.some((r) => r.text === 'At least 8 characters'));
        assert.ok(items.some((r) => r.text === 'At least one special character (e.g. ! ? #)'));
        assert.ok(items.some((r) => r.text === 'Must not be a common password such as 123456'));
    } finally { await fx.close(); }
});
