const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('./support.cjs');
const cid = '20000000-0000-4000-8000-000000000001';
const cid2 = '20000000-0000-4000-8000-000000000002';
const cid3 = '20000000-0000-4000-8000-000000000003';

const menuItems = (d) => [...d.querySelectorAll('.menu [role=menuitem],.menu [role=menuitemcheckbox]')].map((b) => b.querySelector('.menu-label').textContent.trim());
const menuItem = (d, text) => {
    const b = [...d.querySelectorAll('.menu button')].find((el) => el.querySelector('.menu-label')?.textContent.trim() === text);
    assert.ok(b, 'menu item: ' + text + ' in ' + JSON.stringify(menuItems(d)));
    return b;
};
async function openChat(d) { await click(d.querySelector('.convbtn')); await delay(80); }
async function openMenu(d) { await click(label(d, 'Menu')); }
function notice(d) { return d.querySelector('.notice.conv-blocked'); }
function confirm(d, text) { return [...d.querySelectorAll('.confirm-card button')].find((b) => b.textContent.trim() === text); }

test('a blocked conversation hides the composer and shows a notice with the text alone and Afblokér right-aligned', async () => {
    const e = await env(false, false, (w) => { w.__QA_BLOCKS = [{ conversation_id: cid }]; });
    const { d } = e;
    await openChat(d);
    assert.equal(d.querySelector('.card.composer'), null, 'composer is replaced, not left active');
    assert.equal(d.querySelector('textarea'), null, 'no writing field');
    const box = notice(d);
    assert.ok(box, 'block notice is shown');
    assert.equal(box.getAttribute('role'), 'status');
    assert.equal(box.querySelector('p').textContent, 'Du har blokeret samtalen. De andre kan ikke skrive her.');
    assert.ok(!box.textContent.includes('Ingen kan skrive her'), 'wording stays truthful: the blocker can still send on the server');
    const actions = box.querySelector('.conv-blocked-actions');
    assert.ok(actions, 'actions row is separate from the text');
    assert.equal(actions.previousElementSibling.tagName, 'P');
    const btn = button(d, 'Afblokér');
    assert.ok(btn, 'Afblokér is present');
    assert.equal(btn.className.includes('ghost'), false, 'primary button, not the old inline ghost');
    assert.ok(actions.contains(btn));
    await e.close();
});

test('Afblokér asks for confirmation, then restores the composer; cancelling leaves the conversation blocked', async () => {
    const e = await env(false, false, (w) => { w.__QA_BLOCKS = [{ conversation_id: cid }]; });
    const { d, w } = e;
    await openChat(d);
    await click(button(d, 'Afblokér'));
    const dlg = d.querySelector('.confirm-card');
    assert.ok(dlg, 'confirm dialog opens');
    assert.equal(dlg.querySelector('#confirm-title')?.textContent, 'Afblokér samtalen?');
    // Confirm cards close with X only (no Annuller), same as the rest of Rolff.
    const cancel = dlg.querySelector('button[aria-label="Luk"]');
    assert.ok(cancel, 'X close is the dismiss control');
    await click(cancel);
    assert.ok(notice(d), 'still blocked after cancel');
    assert.equal(d.querySelector('.card.composer'), null);
    assert.equal(w.QA.calls.filter((c) => c.name === 'unblock_conversation').length, 0);

    await click(button(d, 'Afblokér'));
    await click(confirm(d, 'Afblokér'));
    await delay(40);
    assert.equal(notice(d), null);
    assert.ok(d.querySelector('.card.composer'), 'composer returns after unblock');
    assert.equal(w.QA.calls.filter((c) => c.name === 'unblock_conversation').length, 1);
    await e.close();
});

test('front page: a discreet blocked icon sits on the preview line; muted and blocked can appear together', async () => {
    const e = await env(false, false, (w) => {
        w.__QA_PENDING = 'flags';
        w.__QA_BLOCKS = [{ conversation_id: cid }, { conversation_id: cid3 }];
        w.__QA_MUTES = [
            { conversation_id: cid2, mute_until: null, always: true },
            { conversation_id: cid3, mute_until: null, always: true },
        ];
    });
    const { d } = e;
    await delay(80);
    const rows = [...d.querySelectorAll('.convrow')];
    assert.equal(rows.length, 3);
    const icons = (row) => [...row.querySelectorAll('.convmuted')].map((el) => el.getAttribute('aria-label'));
    assert.deepEqual(icons(rows[0]), ['Blokeret']);
    assert.deepEqual(icons(rows[1]), ['Lydløs']);
    assert.deepEqual(icons(rows[2]), ['Blokeret', 'Lydløs']);
    for (const row of rows) {
        const flags = row.querySelector('.convflags');
        assert.ok(flags, 'icons share a flags group');
        assert.ok(flags.closest('.convmeta'), 'icons sit on the preview line');
        assert.ok(!flags.closest('.convtop'), 'icons are not on the name/time line');
        assert.ok(row.querySelector('.convtop .convtime'), 'timestamp stays on the top line');
    }
    assert.ok(!d.querySelector('.convrow').textContent.includes('Blokeret'), 'no visible text, icon only');
    const blocked = rows[0].querySelector('.convmuted[aria-label="Blokeret"]');
    assert.equal(blocked.getAttribute('role'), 'img');
    assert.ok(blocked.querySelector('svg'), 'uses the shared circle-slash glyph');
    await e.close();
});

test('no blocked icon when the conversation is not blocked; the icon appears after blocking from the menu', async () => {
    const e = await env();
    const { d, w } = e;
    assert.equal(d.querySelector('.convmuted[aria-label="Blokeret"]'), null);
    await openChat(d);
    assert.ok(d.querySelector('.card.composer'), 'composer is shown when not blocked');
    assert.equal(notice(d), null);
    await openMenu(d);
    await click(menuItem(d, 'Blokér samtale'));
    await click(confirm(d, 'Blokér'));
    await delay(40);
    assert.ok(notice(d), 'notice replaces the composer after blocking');
    assert.equal(d.querySelector('.card.composer'), null);
    await click(label(d, 'Tilbage'));
    await delay(80);
    const icon = d.querySelector('.convrow .convmuted[aria-label="Blokeret"]');
    assert.ok(icon, 'icon appears on the list after blocking');
    assert.equal(w.QA.calls.some((c) => c.name === 'block_conversation'), true);
    await e.close();
});

test('English: You blocked this conversation. The others cannot write here. Unblock / Blocked', async () => {
    const e = await env(false, false, (w) => { w.__QA_BLOCKS = [{ conversation_id: cid }]; });
    const { d } = e;
    await click(label(d, 'Menu')); await click(button(d, 'App-sprog'));
    await click([...d.querySelectorAll('.sheet .choice')].find((c) => c.textContent.includes('English')));
    await delay(40);
    const icon = d.querySelector('.convmuted[aria-label="Blocked"]');
    assert.ok(icon, 'list label is Blocked');
    await openChat(d);
    assert.equal(notice(d).querySelector('p').textContent, 'You blocked this conversation. The others cannot write here.');
    assert.ok(button(d, 'Unblock'));
    await e.close();
});
