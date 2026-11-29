// Invite email field: "Vælg fra kontakter" is hidden unless a picker is available,
// fills the field without sending, and prefers the first address when a
// contact has several emails. Synthetic mocks only — no real contacts.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { env, delay, label, click } = require('./support.cjs');
const put = async (w, el, v) => { Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(20); };

const btn = (d, text) => [...d.querySelectorAll('button')].find(b => b.textContent.trim() === text);
async function openFrontInvite(d) {
  const open = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Invitér til Rolff');
  assert.ok(open, 'front Invitér til Rolff');
  await click(open); await delay(60);
}
async function openChatInvite(d, w) {
  w.QA.allowMemberInvite(true);
  await click(d.querySelector('.convbtn')); await delay(80);
  await click(label(d, 'Invitér person til denne samtale')); await delay(60);
}

test('without a picker the contacts button is hidden on both invite cards', async () => {
  const f = await env(); const { d, w } = f; try {
    await openFrontInvite(d);
    assert.equal(btn(d, 'Vælg fra kontakter'), undefined);
    assert.ok(btn(d, 'Vælg visitkort (.vcf)'), 'vcf fallback is always available');
    d.querySelector('.sheet [aria-label="Luk"]').click(); await delay(40);
    await openChatInvite(d, w);
    assert.equal(btn(d, 'Vælg fra kontakter'), undefined);
    assert.ok(btn(d, 'Vælg visitkort (.vcf)'));
    assert.ok(d.getElementById('me'), 'in-conversation email field still there');
  } finally { await f.close(); }
});

test('Invitér til Rolff: picking one email fills the field and is not stored or sent yet', async () => {
  const f = await env(); const { d, w } = f; try {
    const picked = [];
    w.QA.setContactEmailPicker({
      supported: () => true,
      pickEmails: async () => { picked.push('anna@example.invalid'); return ['anna@example.invalid']; },
    });
    await openFrontInvite(d);
    const b = btn(d, 'Vælg fra kontakter'); assert.ok(b, 'button shown when supported');
    await click(b); await delay(20);
    assert.equal(d.getElementById('ie').value, 'anna@example.invalid');
    assert.equal(picked.length, 1);
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0, 'only fills the field');
    assert.ok(!d.body.textContent.includes('Kontakten har flere e-mails'));
  } finally { await f.close(); }
});

test('Invitér person til denne samtale: several emails, user chooses one', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({
      supported: () => true,
      pickEmails: async () => ['arbejde@example.invalid', 'privat@example.invalid'],
    });
    await openChatInvite(d, w);
    assert.ok(btn(d, 'Vælg fra kontakter'));
    await click(btn(d, 'Vælg fra kontakter')); await delay(20);
    assert.equal(d.getElementById('me').value, 'arbejde@example.invalid', 'first valid email is filled at once');
    assert.match(d.querySelector('.contact-emails').textContent, /Kontakten har flere e-mails/);
    const priv = btn(d, 'privat@example.invalid'); assert.ok(priv);
    await click(priv); await delay(20);
    assert.equal(d.getElementById('me').value, 'privat@example.invalid');
    assert.equal(d.querySelector('.contact-emails'), null, 'chooser closes');
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
  } finally { await f.close(); }
});

test('cancelling the picker leaves the field unchanged', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({ supported: () => true, pickEmails: async () => [] });
    await openFrontInvite(d);
    await put(w, d.getElementById('ie'), 'allerede@example.invalid');
    await click(btn(d, 'Vælg fra kontakter')); await delay(20);
    assert.equal(d.getElementById('ie').value, 'allerede@example.invalid');
    assert.equal(d.querySelector('.err'), null);
  } finally { await f.close(); }
});

test('a picker failure is explained and the field is left alone', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({ supported: () => true, pickEmails: async () => { throw Error('boom'); } });
    await openFrontInvite(d);
    await put(w, d.getElementById('ie'), 'allerede@example.invalid');
    await click(btn(d, 'Vælg fra kontakter')); await delay(20);
    assert.match(d.querySelector('.err').textContent, /Kontakten kunne ikke åbnes/);
    assert.equal(d.getElementById('ie').value, 'allerede@example.invalid');
  } finally { await f.close(); }
});


test('uniqueEmails and the Web Contact Picker API fill the field from a Mor-like result', async () => {
  const f = await env(); const { d, w } = f; try {
    const ue = w.QA.uniqueEmails;
    assert.equal(JSON.stringify(ue([{ email: ['mor@example.invalid', 'mor@example.invalid'] }])), JSON.stringify(['mor@example.invalid']));
    assert.equal(JSON.stringify(ue([{ name: ['Mor'], email: [{ address: 'mor@example.invalid' }, { address: 'mor@example.invalid' }] }])), JSON.stringify(['mor@example.invalid']));
    assert.equal(JSON.stringify(ue([{ email: 'mailto:mor@example.invalid' }])), JSON.stringify(['mor@example.invalid']));
    assert.equal(JSON.stringify(ue([{ email: 'Mor <mor@example.invalid>' }])), JSON.stringify(['mor@example.invalid']));
    assert.equal(JSON.stringify(ue('one@example.invalid')), JSON.stringify(['one@example.invalid']));
    assert.equal(JSON.stringify(ue(['one@example.invalid'])), JSON.stringify(['one@example.invalid']));
    assert.equal(JSON.stringify(ue(['one@example.invalid', 'two@example.invalid'])), JSON.stringify(['one@example.invalid', 'two@example.invalid']));
    assert.equal(JSON.stringify(ue({ email: 'one@example.invalid' })), JSON.stringify(['one@example.invalid']));
    assert.equal(JSON.stringify(ue({ email: ['one@example.invalid', 'two@example.invalid'] })), JSON.stringify(['one@example.invalid', 'two@example.invalid']));
    assert.equal(JSON.stringify(ue({ emails: [{ address: 'one@example.invalid' }, { value: 'two@example.invalid' }] })), JSON.stringify(['one@example.invalid', 'two@example.invalid']));
    assert.equal(JSON.stringify(ue('one@example.invalid, two@example.invalid')), JSON.stringify(['one@example.invalid', 'two@example.invalid']));
    assert.ok(!ue('one@example.invalid, two@example.invalid').some((x) => x.includes(',')));
    assert.equal(JSON.stringify(ue('')), JSON.stringify([]));
    assert.equal(JSON.stringify(ue([])), JSON.stringify([]));
    assert.equal(JSON.stringify(ue({})), JSON.stringify([]));
    assert.equal(JSON.stringify(ue(null)), JSON.stringify([]));
    assert.equal(JSON.stringify(ue([{ name: ['Katrine Sofie Sennels'], email: ['katrine.sof@gmail.com', 'k.sennels@example.invalid'] }])), JSON.stringify(['katrine.sof@gmail.com', 'k.sennels@example.invalid']));

    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: {
        select: async (props, opts) => {
          w.__pickedProps = { props: [...props], multiple: !!(opts && opts.multiple) };
          return [{ name: ['Mor'], email: [{ address: 'mor@example.invalid' }, { address: 'mor@example.invalid' }] }];
        },
      },
    });
    await openFrontInvite(d);
    const b = btn(d, 'Vælg fra kontakter'); assert.ok(b, 'button shown when navigator.contacts.select exists');
    await click(b); await delay(40);
    assert.equal(d.getElementById('ie').value, 'mor@example.invalid');
    assert.deepEqual(w.__pickedProps.props, ['name', 'email']);
    assert.equal(w.__pickedProps.multiple, false);
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
  } finally { await f.close(); }
});

test('two emails from the Web Contact Picker fill the first address and do not send', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: {
        select: async () => [{ name: ['Katrine Sofie Sennels'], email: ['katrine.sof@gmail.com', 'k.sennels@example.invalid'] }],
      },
    });
    await openFrontInvite(d);
    await click(btn(d, 'Vælg fra kontakter')); await delay(40);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
    assert.match(d.querySelector('.contact-emails').textContent, /Kontakten har flere e-mails/);
    assert.equal(d.querySelector('#ie-err'), null, 'no validation error');
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
  } finally { await f.close(); }
});

test('a leftover submit after the picker does not show a validation error or send', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({
      supported: () => true,
      pickEmails: async () => ['katrine.sof@gmail.com', 'k.sennels@example.invalid'],
    });
    await openFrontInvite(d);
    await click(btn(d, 'Vælg fra kontakter')); await delay(20);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
    d.getElementById('ie').form.requestSubmit();
    await delay(30);
    assert.equal(d.querySelector('#ie-err'), null, 'ghost submit is ignored');
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
  } finally { await f.close(); }
});

test('the picked address survives a remount of the invite card', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({
      supported: () => true,
      pickEmails: async () => ['katrine.sof@gmail.com', 'k.sennels@example.invalid'],
    });
    await openFrontInvite(d);
    await click(btn(d, 'Vælg fra kontakter')); await delay(20);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
    d.querySelector('.sheet [aria-label="Luk"]').click(); await delay(40);
    assert.ok(!d.getElementById('ie'));
    await openFrontInvite(d);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com', 'draft fills the remounted field');
  } finally { await f.close(); }
});

test('popstate while the system picker is open does not close the card or lose the address', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    let resolveSelect;
    const pending = new Promise((r) => { resolveSelect = r; });
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: { select: async () => pending },
    });
    await openFrontInvite(d);
    assert.ok(d.querySelector('.sheet'));
    const opened = click(btn(d, 'Vælg fra kontakter'));
    await delay(20);
    w.history.back();
    await delay(40);
    assert.ok(d.querySelector('.sheet'), 'invite card stays open during the native sheet');
    resolveSelect([{ name: ['Katrine Sofie Sennels'], email: ['katrine.sof@gmail.com', 'k.sennels@example.invalid'] }]);
    await opened;
    await delay(40);
    assert.ok(d.querySelector('.sheet'));
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
  } finally { await f.close(); }
});

function tapBackdrop(w, d) {
  const overlay = d.querySelector('.overlay.anchored-overlay') || d.querySelector('.overlay');
  assert.ok(overlay, 'invite overlay');
  overlay.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
  overlay.dispatchEvent(new w.Event('pointerup', { bubbles: true }));
  overlay.click();
}

function fireSheetLifecycle(w, d) {
  const vis = { value: 'hidden' };
  Object.defineProperty(d, 'visibilityState', { configurable: true, get: () => vis.value });
  d.dispatchEvent(new w.Event('visibilitychange'));
  vis.value = 'visible';
  d.dispatchEvent(new w.Event('visibilitychange'));
  w.dispatchEvent(new w.Event('blur'));
  w.dispatchEvent(new w.Event('focus'));
  w.dispatchEvent(new w.Event('resize'));
  w.history.back();
}

test('a leftover backdrop tap after the 800 ms window does not close the card before select() fills the field', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    let resolveSelect;
    const pending = new Promise((r) => { resolveSelect = r; });
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: {
        getProperties: async () => ['name', 'email', 'tel'],
        select: async () => pending,
      },
    });
    await openFrontInvite(d);
    assert.ok(d.querySelector('.sheet'));
    const opened = click(btn(d, 'Vælg fra kontakter'));
    await delay(20);
    fireSheetLifecycle(w, d);
    await delay(1000);
    tapBackdrop(w, d);
    await delay(40);
    assert.ok(d.querySelector('.sheet'), 'invite card stays open after a leftover backdrop tap');
    assert.ok(d.getElementById('ie'), 'field is still mounted');
    d.getElementById('ie').form.requestSubmit();
    await delay(30);
    assert.equal(d.querySelector('#ie-err'), null, 'submit is still ignored while the picker is open');
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
    resolveSelect([{ name: ['Katrine Sofie Sennels'], email: ['katrine.sof@gmail.com', 'k.sennels@example.invalid'] }]);
    await opened;
    await delay(40);
    assert.ok(d.querySelector('.sheet'));
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
    assert.equal(d.querySelector('#ie-err'), null);
    const diag = d.querySelector('.contact-diag');
    assert.ok(diag, 'Fejlinfo is shown after a pick attempt');
    assert.match(diag.textContent, /Fejlinfo/);
    assert.match(diag.textContent, /ka\*\*\*@gmail\.com/);
    assert.ok(!diag.textContent.includes('katrine.sof@gmail.com'), 'full email is masked');
    assert.match(diag.textContent, /backdrop-close-blocked/);
    assert.match(diag.textContent, /visibilitychange/);
    assert.match(diag.textContent, /select\(\):/);
    assert.match(diag.textContent, /getProperties\(\):/);
  } finally { await f.close(); }
});

test('Fejlinfo shows the raw, masked picker result and the field value', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker({
      supported: () => true,
      pickEmails: async () => ['katrine.sof@gmail.com', 'k.sennels@example.invalid'],
    });
    await openFrontInvite(d);
    await click(btn(d, 'Vælg fra kontakter')); await delay(40);
    const diag = d.querySelector('[data-testid="contact-diag"]');
    assert.ok(diag);
    assert.match(diag.textContent, /Fejlinfo \(kun på denne enhed, sendes ikke\)/);
    assert.match(diag.textContent, /field: ka\*\*\*@gmail\.com/);
    assert.ok(!diag.textContent.includes('katrine.sof@gmail.com'));
    assert.ok(!diag.textContent.includes('k.sennels@example.invalid'));
  } finally { await f.close(); }
});

test('closing the card while select() is still pending keeps the address for a reopen', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    let resolveSelect;
    const pending = new Promise((r) => { resolveSelect = r; });
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: { select: async () => pending },
    });
    await openFrontInvite(d);
    const opened = click(btn(d, 'Vælg fra kontakter'));
    await delay(20);
    d.querySelector('.sheet [aria-label="Luk"]').click(); await delay(40);
    assert.ok(!d.getElementById('ie'), 'card can still be closed with X');
    resolveSelect([{ name: ['Katrine Sofie Sennels'], email: ['katrine.sof@gmail.com'] }]);
    await opened;
    await delay(40);
    await openFrontInvite(d);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com', 'draft is written even if the card unmounted mid-pick');
  } finally { await f.close(); }
});


const SAMPLE_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Sennels;Katrine Sofie;;;',
  'FN:Katrine Sofie Sennels',
  'EMAIL;TYPE=INTERNET:katrine.sof@gmail.com',
  'item1.EMAIL;TYPE=WORK:k.sennels@example.invalid',
  'TEL;TYPE=CELL:+4500000000',
  'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD',
  'END:VCARD',
].join('\n');

test('emailsFromVCard reads EMAIL lines and ignores photo data', async () => {
  const f = await env(); const { w } = f; try {
    const emails = w.QA.emailsFromVCard(SAMPLE_VCF);
    assert.equal(JSON.stringify(emails), JSON.stringify(['katrine.sof@gmail.com', 'k.sennels@example.invalid']));
    assert.equal(JSON.stringify(w.QA.emailsFromVCard('')), JSON.stringify([]));
    assert.equal(JSON.stringify(w.QA.emailsFromVCard('BEGIN:VCARD\nFN:No Mail\nEND:VCARD')), JSON.stringify([]));
    const folded = 'BEGIN:VCARD\nEMAIL;TYPE=INTERNET\r\n :folded@example.invalid\r\nEND:VCARD';
    assert.equal(JSON.stringify(w.QA.emailsFromVCard(folded)), JSON.stringify(['folded@example.invalid']));
  } finally { await f.close(); }
});

test('choosing a .vcf visitkort fills the first email and is not sent', async () => {
  const f = await env(); const { d, w } = f; try {
    await openFrontInvite(d);
    const input = d.querySelector('input[type="file"][accept*="vcf"]');
    assert.ok(input, 'hidden vcf input');
    const file = new w.File([SAMPLE_VCF], 'katrine.vcf', { type: 'text/vcard' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await delay(80);
    assert.equal(d.getElementById('ie').value, 'katrine.sof@gmail.com');
    assert.match(d.querySelector('.contact-emails').textContent, /Kontakten har flere e-mails/);
    assert.equal(w.QA.calls.filter(c => c.function === 'invite-email').length, 0);
  } finally { await f.close(); }
});

test('an immediate empty select() after the page is hidden explains the fallback', async () => {
  const f = await env(); const { d, w } = f; try {
    w.QA.setContactEmailPicker(null);
    w.QA.clearInviteEmailDrafts();
    let resolveSelect;
    const pending = new Promise((r) => { resolveSelect = r; });
    Object.defineProperty(w.navigator, 'contacts', {
      configurable: true,
      value: { getProperties: async () => ['name', 'email'], select: async () => pending },
    });
    await openFrontInvite(d);
    const opened = click(btn(d, 'Vælg fra kontakter'));
    await delay(20);
    Object.defineProperty(d, 'visibilityState', { configurable: true, get: () => 'hidden' });
    d.dispatchEvent(new w.Event('visibilitychange'));
    await delay(20);
    resolveSelect([]);
    await opened;
    await delay(40);
    assert.ok(d.querySelector('.sheet'), 'card stays open');
    assert.equal(d.getElementById('ie').value, '');
    assert.match(d.querySelector('.contact-empty-hint').textContent, /Kontaktlisten lukkede, før der blev valgt nogen/);
    assert.ok(btn(d, 'Vælg visitkort (.vcf)'));
    const diag = d.querySelector('[data-testid="contact-diag"]');
    assert.ok(diag);
    assert.match(diag.textContent, /select\(\): \[\]/);
  } finally { await f.close(); }
});
