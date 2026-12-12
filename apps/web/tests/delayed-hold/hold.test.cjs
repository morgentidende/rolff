// Ret on a delayed message pauses it on the server. The paused message stays visible as a
// paused bubble (Ret/Slet); tapping Ret opens its text in the plain composer — no
// banner, no extra buttons. Sending again saves the text and restarts the full delay.
// There is no Genoptag button: Ret then Send is how a paused message is sent. In edit
// mode there is no Slet anywhere, and emptying the
// field deletes the paused message with no confirm dialog.
// Mocked Supabase only (fabricated data, no network).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { env, delay, button, label, click } = require('../back-navigation/support.cjs');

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
const hold = (w) => w.QA.calls.filter((c) => c.name === 'hold_delayed_message');
const editSend = (w) => w.QA.calls.filter((c) => c.function === 'send-message' && c.args.edit_message_id);
const cancel = (w) => w.QA.calls.filter((c) => c.name === 'cancel_delayed_message');
async function open(w, d, messages) {
    w.__QA_FIXTURE = { messages };
    await click(d.querySelector('.convbtn'));
    await delay(60);
}
const composer = (d) => d.querySelector('textarea');
const mineBubbles = (d) => [...d.querySelectorAll('.msg.mine')];
const heldBubble = (d) => d.querySelector('.msg.mine.is-held');
const bubbleBtn = (d, name) => {
    const b = [...(d.querySelector('.msg-pending-actions')?.querySelectorAll('button') ?? [])].find((x) => x.textContent.trim() === name);
    assert.ok(b, 'bubble button: ' + name);
    return b;
};
const setComposer = async (w, d, text) => {
    const input = composer(d);
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await delay(30);
};

test('Ret: the server hold is requested first, the text opens in the plain composer with no banner, the bubble is hidden only while editing', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine()]);
    assert.match(d.querySelector('.msg-pending-sec').textContent, /\d+ s/, 'counting before Ret');
    assert.ok(d.querySelector('.composer-send.is-countdown'), 'ring on the send button before Ret');
    assert.equal(mineBubbles(d).length, 1);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(hold(w).length, 1);
    assert.equal(hold(w)[0].args.p_id, '40000000-0000-4000-8000-0000000000aa');
    assert.equal(d.querySelector('.reply-composer'), null, 'no edit banner');
    assert.equal(d.querySelector('.edit-composer-actions'), null, 'no banner buttons');
    assert.equal(composer(d).value, 'Godmorgen hej');
    assert.equal(mineBubbles(d).length, 0, 'message being edited is hidden from the timeline');
    assert.equal(d.querySelector('.msg-pending-sec'), null, 'no countdown or paused label in the timeline');
    assert.ok(d.querySelector('.msg.theirs'), 'other messages stay in the timeline');
    assert.doesNotMatch(d.querySelector('.msgs')?.textContent ?? '', /Godmorgen hej/, 'held body is not in the chat list');
    assert.equal(d.querySelector('.composer-send.is-countdown'), null, 'no ring/countdown on Send while paused');
    assert.equal(d.querySelector('.msg-pending-actions'), null);
    // The countdown stays stopped, even after the old 20 s would have elapsed (clock moved forward).
    await delay(300);
    assert.equal(w.QA.calls.filter((c) => c.name === 'release_delayed_message').length, 0, 'never sent now / auto-released while held');
    await e.close();
});

test('Ret then Send: the edited text is saved and the full delay starts over', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine()]);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(d.querySelector('.reply-composer'), null, 'no banner while editing');
    assert.equal(composer(d).value, 'Godmorgen hej');
    await setComposer(w, d, 'Godmorgen hej, og velkommen');
    await click(label(d, 'Send besked')); await delay(100);
    assert.equal(editSend(w).length, 1);
    assert.equal(editSend(w)[0].args.edit_message_id, '40000000-0000-4000-8000-0000000000aa');
    assert.equal(editSend(w)[0].args.body, 'Godmorgen hej, og velkommen');
    assert.equal(composer(d).value, '');
    assert.equal(mineBubbles(d).length, 1, 'message is back in the chat as a delayed send');
    assert.match(mineBubbles(d)[0].textContent, /Godmorgen hej, og velkommen/);
    assert.match(d.querySelector('.msg-pending-sec').textContent, /\d+ s/, 'countdown is back');
    const secs = parseInt(d.querySelector('.msg-pending-sec').textContent.replace(/\D/g, ''), 10);
    assert.ok(secs >= 28 && secs <= 30, 'fresh full delay, got ' + secs);
    await e.close();
});

test('Race: already delivered when Ret is tapped -> clear message, editor does not open, nothing edited', async () => {
    const e = await env(); const { w, d } = e;
    w.__QA_HOLD_RESULT = 'sent';
    await open(w, d, [mine()]);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(hold(w).length, 1);
    assert.equal(d.querySelector('.reply-composer'), null, 'no editor');
    assert.equal(composer(d).value, '');
    assert.match(d.body.textContent, /Beskeden er allerede sendt, så den kan ikke rettes\./);
    assert.equal(w.QA.calls.filter((c) => c.function === 'send-message').length, 0);
    await e.close();
});

test('A paused message shows as a paused bubble with Ret/Slet and no Genoptag, in the row and in the long-press menu', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine({ held: true, deliver_after: null })]);
    assert.equal(mineBubbles(d).length, 1, 'paused bubble is in the timeline');
    assert.ok(heldBubble(d), 'bubble marked as held');
    assert.match(d.querySelector('.msg-pending-sec').textContent, /sat på pause/);
    assert.equal(composer(d).value, '', 'composer stays empty');
    assert.equal(d.querySelector('.reply-composer'), null, 'no banner');
    assert.deepEqual([...d.querySelector('.msg-pending-actions').querySelectorAll('button')].map((b) => b.textContent.trim()), ['Ret', 'Slet']);
    heldBubble(d).dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await delay(40);
    const panel = d.querySelector('.message-panel');
    assert.ok(panel, 'menu opens');
    assert.deepEqual([...panel.querySelectorAll('[role=menuitem]')].map((b) => (b.querySelector('span:last-child') || b).textContent.trim()), ['Ret', 'Slet', 'Besvar', 'Kopiér', 'Information']);
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await delay(20);
    await e.close();
});

test('A message that is still paused (app was closed while editing) shows as a paused bubble, not in the composer', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [mine({ held: true, deliver_after: null })]);
    assert.equal(mineBubbles(d).length, 1, 'paused bubble after reload');
    assert.match(d.querySelector('.msg-pending-sec').textContent, /sat på pause/);
    assert.equal(composer(d).value, '', 'composer stays empty');
    assert.equal(d.querySelector('.reply-composer'), null, 'no banner');
    assert.equal(d.querySelector('.composer-send.is-countdown'), null);
    assert.equal(w.QA.calls.filter((c) => c.name === 'release_delayed_message').length, 0);
    await e.close();
});

const notDelivered = (w) => assert.equal(w.QA.calls.filter((c) => c.name === 'release_delayed_message').length, 0);

test('Slet on the paused bubble: the held message is deleted straight away, with no confirmation', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine({ held: true, deliver_after: null })]);
    assert.equal(composer(d).value, '');
    assert.equal(mineBubbles(d).length, 1);
    await click(bubbleBtn(d, 'Slet')); await delay(80);
    assert.equal(d.querySelector('.confirm-card'), null, 'no confirm dialog for deleting a delayed message');
    assert.equal(cancel(w).length, 1);
    assert.equal(d.querySelector('.reply-composer'), null);
    assert.equal(composer(d).value, '');
    assert.equal(mineBubbles(d).length, 0);
    assert.match(d.body.textContent, /Beskeden er slettet/);
    assert.doesNotMatch(d.querySelector('.msgs')?.textContent ?? '', /Godmorgen hej/);
    await e.close();
});

test('(f) Emptying the field while editing deletes the paused message: RPC called, editId cleared, "Beskeden er slettet" toast, no dialog', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine()]);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(composer(d).value, 'Godmorgen hej');
    assert.equal(d.querySelector('.confirm-card'), null, 'no dialog before emptying');
    await setComposer(w, d, ''); await delay(100);
    assert.equal(cancel(w).length, 1);
    assert.equal(cancel(w)[0].args.p_id, '40000000-0000-4000-8000-0000000000aa');
    assert.equal(d.querySelector('.confirm-card'), null, 'no confirm dialog for manual delete');
    assert.match(d.body.textContent, /Beskeden er slettet/);
    assert.equal(composer(d).value, '');
    assert.equal(mineBubbles(d).length, 0, 'paused message is gone');
    assert.doesNotMatch(d.querySelector('.msgs')?.textContent ?? '', /Godmorgen hej/);
    assert.equal(d.querySelector('.reply-composer'), null);
    notDelivered(w);
    await e.close();
});

test('(g) There is no Genoptag button anywhere, and no Slet button in edit mode', async () => {
    const e = await env(); const { w, d } = e;
    await open(w, d, [theirs, mine()]);
    await click(button(d, 'Ret')); await delay(80);
    assert.equal(composer(d).value, 'Godmorgen hej', 'editing');
    const names = [...d.querySelectorAll('button')].map((b) => b.textContent.trim());
    assert.equal(names.filter((n) => n === 'Genoptag').length, 0, 'no Genoptag while editing');
    assert.equal(names.filter((n) => n === 'Slet').length, 0, 'no Slet while editing');
    assert.equal(d.querySelector('.reply-composer'), null, 'no banner');
    assert.equal(d.querySelector('.msg-pending-actions'), null, 'no bubble action row while editing');
    await e.close();
});
