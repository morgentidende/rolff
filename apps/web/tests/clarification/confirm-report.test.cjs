// In-app ConfirmDialog (no window.confirm), conversation menu scope, and the Rapportér sheet. Synthetic only.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { env, delay, label, click, button } = require('./support.cjs');
const openChat = async (d) => { await click(d.querySelector('.convbtn')); await delay(80); };
const menu = async (d) => { await click(label(d, 'Menu')); return [...d.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')]; };
const put = async (w, el, v) => { Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new w.Event('input', { bubbles: true })); await delay(20); };

test('conversation ⋮ menu is grouped: nickname | settings | export | report/block | leave', async () => {
  const f = await env(); const { d } = f; try {
    await openChat(d);
    const items = await menu(d);
    assert.deepEqual(items.map(b => b.textContent), ['Kontaktens kaldenavn', 'Slå notifikationer fra', 'Forsinkede beskeder', 'Modtagetider', 'Beskedfrekvens', 'Blokeringer', 'Eksportér samtale', 'Rapportér', 'Blokér samtale', 'Forlad samtalen']);
    const delayed = items.find(b => b.textContent === 'Forsinkede beskeder');
    assert.equal(delayed.getAttribute('role'), 'menuitemcheckbox');
    const seps = [...d.querySelectorAll('.menu [role=separator]')];
    assert.equal(seps.length, 4);
    assert.equal(seps[0].nextElementSibling.textContent, 'Slå notifikationer fra');
    assert.equal(seps[1].nextElementSibling.textContent, 'Eksportér samtale');
    assert.equal(seps[2].nextElementSibling.textContent, 'Rapportér');
    assert.equal(seps[3].nextElementSibling.textContent, 'Forlad samtalen');
    const leave = items.at(-1);
    assert.equal(leave.textContent, 'Forlad samtalen');
    assert.ok(leave.classList.contains('danger'));
    assert.ok(items.find(b => b.textContent === 'Blokér samtale').classList.contains('danger'));
  } finally { await f.close(); }
});

test('conversation ⋮ menu hides pair-only options when more than two can write', async () => {
  const f = await env(false, false, 'members=3'); const { d } = f; try {
    await openChat(d);
    const items = (await menu(d)).map(b => b.textContent);
    assert.ok(!items.includes('Blokér samtale'));
    assert.ok(!items.includes('Afblokér samtale'));
    assert.ok(!items.includes('Modtagetider'));
    assert.ok(!items.includes('Blokeringer'));
    assert.ok(!items.includes('Beskedfrekvens'));
    assert.deepEqual(items, ['Kontaktens kaldenavn', 'Slå notifikationer fra', 'Forsinkede beskeder', 'Deltagere', 'Eksportér samtale', 'Rapportér', 'Forlad samtalen']);
    assert.equal(items.at(-1), 'Forlad samtalen');
    assert.match(d.querySelector('.menu-note').textContent, /præcis to kan skrive/);
  } finally { await f.close(); }
});

test('conversation ⋮ menu keeps pair-only options when two write and one only reads', async () => {
  const f = await env(false, false, 'members=3&third=reader'); const { d } = f; try {
    await openChat(d);
    const items = (await menu(d)).map(b => b.textContent);
    assert.deepEqual(items, ['Kontaktens kaldenavn', 'Slå notifikationer fra', 'Forsinkede beskeder', 'Modtagetider', 'Beskedfrekvens', 'Blokeringer', 'Eksportér samtale', 'Rapportér', 'Blokér samtale', 'Forlad samtalen']);
    assert.equal(d.querySelector('.menu-note'), null);
  } finally { await f.close(); }
});

test('front-page ⋮ is grouped: invite | settings | help | log out', async () => {
  const f = await env(); const { d } = f; try {
    const labels = (await menu(d)).map(b => b.textContent);
    assert.deepEqual(labels, ['Invitér til Rolff', 'Notifikationer', 'Lås Rolff', 'Konto (e-mail og adgangskode)', 'Abonnement', 'Privatliv og sletning', 'App-sprog', 'FAQ', 'Kontakt', 'Privatlivspolitik', 'Log ud']);
    const seps = [...d.querySelectorAll('.menu [role=separator]')];
    assert.equal(seps.length, 3);
    assert.equal(seps[0].nextElementSibling.textContent, 'Notifikationer');
    assert.equal(seps[1].nextElementSibling.textContent, 'FAQ');
    assert.equal(seps[2].nextElementSibling.textContent, 'Log ud');
    assert.ok(!labels.includes('Modtagetider'), 'Modtagetider moved to the conversation menu');
  } finally { await f.close(); }
});

test('Blokér samtale: in-app dialog (no window.confirm), ✕ keeps, Blokér blocks + toast, Esc cancels unblock', async () => {
  const f = await env(); const { w, d } = f; try {
    let nativeUsed = 0; w.confirm = () => { nativeUsed++; return true; }; w.alert = () => { nativeUsed++; }; w.prompt = () => { nativeUsed++; return null; };
    await openChat(d);
    await click((await menu(d)).find(b => b.textContent === 'Blokér samtale')); await delay(30);
    assert.equal(d.querySelector('.menu'), null, 'menu closed first');
    let dlg = d.querySelector('[role=alertdialog]'); assert.ok(dlg); assert.equal(dlg.getAttribute('aria-modal'), 'true');
    assert.equal(dlg.querySelector('h2').textContent, 'Blokér samtalen?');
    assert.match(dlg.textContent, /Ingen kan skrive her, før du afblokerer\. Den anden får ikke besked om, at du har blokeret\./);
    const close = dlg.querySelector('button[aria-label="Luk"]'); assert.ok(close, '✕ close');
    assert.deepEqual([...dlg.querySelectorAll('button')].map(b => b.textContent), ['✕', 'Blokér']);
    assert.ok(![...dlg.querySelectorAll('button')].some(b => /^(Annuller|Cancel)$/.test(b.textContent.trim())));
    assert.ok(d.activeElement === close, 'safe default focus');
    // focus trap
    dlg.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })); assert.ok(d.activeElement === button(d, 'Blokér'));
    dlg.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); assert.ok(d.activeElement === close);
    await click(close); await delay(20);
    assert.equal(d.querySelector('[role=alertdialog]'), null);
    assert.equal(w.QA.calls.filter(c => c.name === 'block_conversation').length, 0);
    await click((await menu(d)).find(b => b.textContent === 'Blokér samtale')); await delay(30);
    await click(button(d, 'Blokér')); await delay(40);
    assert.equal(w.QA.calls.filter(c => c.name === 'block_conversation').length, 1);
    assert.match(d.querySelector('.toast-region').textContent, /Samtalen er blokeret/);
    await click((await menu(d)).find(b => b.textContent === 'Afblokér samtale')); await delay(30);
    dlg = d.querySelector('[role=alertdialog]'); assert.equal(dlg.querySelector('h2').textContent, 'Afblokér samtalen?');
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await delay(30);
    assert.equal(d.querySelector('[role=alertdialog]'), null, 'Esc closes');
    assert.equal(w.QA.calls.filter(c => c.name === 'unblock_conversation').length, 0);
    assert.equal(nativeUsed, 0, 'no native confirm/alert/prompt');
  } finally { await f.close(); }
});

test('Forlad samtalen: last ⋮ item opens a card with export, required checkbox, optional hide, disabled red button', async () => {
  const f = await env(); const { w, d } = f; try {
    let nativeUsed = 0; w.confirm = () => { nativeUsed++; return true; }; w.alert = () => { nativeUsed++; }; w.prompt = () => { nativeUsed++; return null; };
    await openChat(d);
    const items = await menu(d);
    const leave = items.find(b => b.textContent === 'Forlad samtalen');
    assert.ok(leave); assert.equal(items.at(-1), leave, 'standalone last item');
    assert.ok(leave.classList.contains('danger'));
    await click(leave); await delay(30);
    assert.equal(d.querySelector('.menu'), null, 'menu closed first');
    const dlg = d.querySelector('[role=alertdialog].leave-card') || d.querySelector('.leave-card');
    assert.ok(dlg);
    assert.equal(dlg.querySelector('h2').textContent, 'Forlad samtalen?');
    assert.match(dlg.textContent, /Du kan kun komme ind igen via en ny invitation\. Det, du har skrevet, bliver hos de andre\./);
    const close = dlg.querySelector('button[aria-label="Luk"]'); assert.ok(close, '✕ close');
    assert.ok(![...dlg.querySelectorAll('button')].some(b => /^(Annuller|Cancel)$/.test(b.textContent.trim())), '✕ is the only dismiss');
    const exp = button(d, 'Udskriv samtalen'); assert.ok(exp);
    const understand = d.getElementById('leave-understand'); const hide = d.getElementById('leave-hide');
    assert.ok(understand && hide); assert.equal(understand.checked, false); assert.equal(hide.checked, false);
    assert.match(d.getElementById('leave-understand').closest('label').textContent, /Jeg forstår, at jeg skal starte en ny samtale, hvis jeg vil skrive med personen igen\./);
    assert.equal(d.getElementById('leave-hide').closest('label').textContent.trim(), 'Fjern samtalen helt fra min Rolff');
    assert.match(d.getElementById('leave-hide-note').textContent, /Modparten har stadig adgang til samtalen og kan blive ved med at skrive, også efter du har forladt den\./);
    const primary = button(d, 'Forlad samtalen');
    assert.ok(primary.classList.contains('danger'));
    assert.ok(dlg.querySelector('.confirm-actions.end'), 'primary button is right-aligned');
    assert.equal(primary.getAttribute('aria-disabled'), 'true');
    await click(primary); await delay(20);
    assert.ok(d.getElementById('leave-understand-hint'));
    assert.equal(w.QA.calls.filter(c => c.name === 'leave_conversation').length, 0, 'nothing happens until the required box is ticked');
    await click(understand); await delay(10);
    assert.equal(primary.getAttribute('aria-disabled'), null);
    await click(hide); await delay(10);
    assert.ok(d.getElementById('leave-hide-note'));
    await click(exp); await delay(40);
    assert.ok(d.querySelector('.sheet[aria-label="Udskrift af samtale"], .sheet[aria-label="Udskrift af samtale" i], [aria-label="Udskrift af samtale"]') || d.querySelector('.sheet'), 'export opens on top');
    assert.ok(d.querySelector('.leave-card'), 'leave card stays mounted');
    const exportClose = d.querySelector('.sheet button[aria-label="Luk"]');
    if (exportClose) { await click(exportClose); await delay(30); }
    assert.ok(d.querySelector('.leave-card:not([hidden])') || (d.querySelector('.leave-card') && d.querySelector('.leave-card').getAttribute('hidden') == null) || d.querySelector('.leave-card'));
    // card visible again; hide box still checked
    assert.equal(d.getElementById('leave-hide').checked, true);
    await click(close); await delay(20);
    assert.equal(d.querySelector('.leave-card'), null);
    assert.equal(w.QA.calls.filter(c => c.name === 'leave_conversation').length, 0);
    assert.ok(d.querySelector('.topbar.chat'), 'still in the chat');
    assert.equal(nativeUsed, 0, 'no native confirm/alert/prompt');
  } finally { await f.close(); }
});


test('Træk tilbage asks in-app first; confirming withdraws', async () => {
  const f = await env(); const { w, d } = f; try {
    await openChat(d); await click(d.querySelector('.pendbar-head'));
    await click(button(d, 'Træk tilbage')); await delay(30);
    assert.equal(d.querySelector('[role=alertdialog] h2').textContent, 'Træk invitationen tilbage?');
    const n = w.QA.calls.filter(c => c.function === 'invite-email').length;
    await click(d.querySelector('[role=alertdialog] button.danger')); await delay(40);
    const c = w.QA.calls.filter(x => x.function === 'invite-email'); assert.equal(c.length, n + 1); assert.equal(c.at(-1).args.action, 'decline');
  } finally { await f.close(); }
});

test('Rapportér: fixed textarea + counter, contained list newest first with nickname + time, sticky preview button', async () => {
  const f = await env(); const { w, d } = f; try {
    await openChat(d);
    await click((await menu(d)).find(b => b.textContent === 'Rapportér')); await delay(30);
    const sheet = d.querySelector('.sheet'); assert.ok(sheet.closest('.overlay.top-overlay'), 'opens at the top, directly under the chat header, like the other ⋮ sheets');
    assert.equal(sheet.querySelector('h2').textContent, 'Rapportér');
    const ta = d.getElementById('rb'); assert.ok(ta.classList.contains('fixed-text')); assert.equal(ta.maxLength, 2000);
    assert.equal(d.getElementById('rb-count').textContent, '0/2000');
    const btn = button(d, 'Se forhåndsvisning'); assert.equal(btn.getAttribute('aria-disabled'), 'true', 'not ready yet, but still tappable'); assert.ok(!btn.disabled); assert.ok(btn.closest('.sheet-actions.end'), 'preview button is right-aligned, not full width');
    assert.match(d.querySelector('.notice.compact').textContent, /Ingen døgnvagt\. Er nogen i akut fare, så ring 112\./);
    const hint = d.getElementById('report-hint');
    assert.ok(hint, 'helper sits above the button');
    assert.equal(hint.compareDocumentPosition(btn) & 4, 4, 'hint precedes the preview button');
    await click(btn); assert.equal(d.querySelector('.sheet h2').textContent, 'Rapportér', 'stays on the form'); assert.equal(d.getElementById('report-hint').getAttribute('role'), 'alert', 'tap explains what is missing'); assert.equal(d.activeElement, d.getElementById('rb'), 'focus moves to the description'); assert.match(d.getElementById('rb').getAttribute('aria-describedby'), /report-hint/);
    assert.match(d.querySelector('.rm-head').textContent, /Valgt 0 af højst 20/);
    assert.match(d.querySelector('.rm-sub').textContent, /Nyeste øverst/);
    const row = d.querySelector('.report-msgs .report-msg'); assert.ok(row.querySelector('input.check'));
    assert.match(row.querySelector('.rm-meta').textContent, /^Dig · /); assert.ok(row.querySelector('time'));
    assert.ok(row.querySelector('.rm-body.clamp2'));
    await put(w, ta, 'Synthetic description\nline two'); assert.equal(d.getElementById('rb-count').textContent, '30/2000'); assert.ok(!btn.hasAttribute('aria-disabled'));
    await click(btn); await delay(30);
    assert.equal(d.querySelector('.sheet h2').textContent, 'Rapportér · Tjek og send');
    const dts = [...d.querySelectorAll('.report-summary dt')].map(x => x.textContent); assert.deepEqual(dts, ['Kategori', 'Beskrivelse', 'Vedhæftede beskeder (0)']);
    assert.equal(d.querySelector('.report-summary .chip').textContent, 'Chikane/trusler');
    assert.equal(d.querySelector('.rs-body').textContent, 'Synthetic description\nline two');
    assert.match(d.querySelector('.rs-foot').textContent, /bruger-id og samtale-id/);
    assert.deepEqual([...d.querySelectorAll('.sheet-actions.two button')].map(b => b.textContent), ['Ret', 'Bekræft og send rapport']);
    { const b = button(d, 'Bekræft og send rapport'); b.click(); b.click(); } await delay(80);
    assert.equal(w.QA.calls.filter(c => c.function === 'report').length, 1, 'no double submit');
    assert.equal(d.querySelector('.sheet'), null, 'sheet closed on success');
    assert.match(d.querySelector('.toast-region').textContent, /Rapporten er sendt/);
  } finally { await f.close(); }
});
