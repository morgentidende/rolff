// leave_conversation: default keeps a read-only history for the leaver; p_hide hides it only for them.
// Synthetic data only. Never deletes the conversation or other members' access.
export async function testLeaveConversation({ db, as, svc, t, assert }) {
  const rejects = (p, re) => assert.rejects(p, re);
  const [A, B, C] = (await db.query(`insert into auth.users(email) values ('leave-a@example.invalid'),('leave-b@example.invalid'),('leave-c@example.invalid') returning id`)).rows.map(r => r.id);
  const mk = async (members) => {
    const id = (await db.query(`insert into conversations(created_by) values($1) returning id`, [members[0]])).rows[0].id;
    for (const u of members) await db.query(`insert into memberships(conversation_id,user_id,role,joined_at) values($1,$2,'parent',now()-interval '1 day')`, [id, u]);
    return id;
  };
  let k = 0;
  const put = async (cv, sender, body, ago = '1 hour', recipients = null) => {
    const id = (await db.query(`insert into messages(conversation_id,sender_id,body,body_hash,idempotency_key,created_at) values($1,$2,$3,'h',$4,now()-$5::interval) returning id`, [cv, sender, body, 'leave-key-' + (++k), ago])).rows[0].id;
    const recips = recipients ?? (await db.query(`select user_id from memberships where conversation_id=$1 and user_id<>$2 and left_at is null`, [cv, sender])).rows.map(r => r.user_id);
    for (const u of recips) await db.query(`insert into message_deliveries(message_id,recipient_id,released_at) values($1,$2,now())`, [id, u]);
    return id;
  };

  const pair = await mk([A, B]);
  const before = await put(pair, B, 'Besked før A forlader', '2 hours');

  await t('Forlad uden skjul: samtalen bliver stående som læse-historik; v1 skjuler den stadig', async () => {
    await as(A, `select leave_conversation($1)`, [pair]);
    const v2 = await as(A, `select * from list_my_conversations_v2()`);
    assert.equal(v2.length, 1); assert.equal(v2[0].id, pair); assert.ok(v2[0].left_at); assert.equal(v2[0].last_body, 'Besked før A forlader');
    assert.equal((await as(A, `select * from list_my_conversations()`)).length, 0);
    const rows = await as(A, `select id, body from get_messages($1) order by created_at`, [pair]);
    assert.equal(rows.length, 1); assert.equal(rows[0].id, before);
    const mem = (await db.query(`select left_at, hidden_at from memberships where conversation_id=$1 and user_id=$2`, [pair, A])).rows[0];
    assert.ok(mem.left_at); assert.equal(mem.hidden_at, null);
  });

  await t('Forlad uden skjul: nye beskeder efter left_at vises ikke for den, der gik; de andre kan stadig skrive', async () => {
    const after = await put(pair, B, 'Besked efter A forlod', '1 minute', [A]); // A already left; deliver anyway to show the cap, not delivery
    const aMsgs = await as(A, `select body from get_messages($1)`, [pair]);
    assert.deepEqual(aMsgs.map(r => r.body), ['Besked før A forlader']);
    const bList = await as(B, `select * from list_my_conversations_v2()`);
    assert.equal(bList.length, 1); assert.equal(bList[0].left_at, null); assert.equal(bList[0].last_body, 'Besked efter A forlod');
    const bMsgs = await as(B, `select body from get_messages($1) order by created_at`, [pair]);
    assert.deepEqual(bMsgs.map(r => r.body), ['Besked før A forlader', 'Besked efter A forlod']);
    assert.ok(after);
  });

  await t('Forlad uden skjul: de andres medlemskab og beskeder slettes ikke', async () => {
    const others = await db.query(`select user_id, left_at, hidden_at from memberships where conversation_id=$1 and user_id=$2`, [pair, B]);
    assert.equal(others.rows[0].left_at, null); assert.equal(others.rows[0].hidden_at, null);
    assert.equal((await db.query(`select count(*)::int n from messages where conversation_id=$1`, [pair])).rows[0].n, 2);
    assert.equal((await db.query(`select count(*)::int n from conversations where id=$1`, [pair])).rows[0].n, 1);
  });

  await t('Udskrift er tilladt efter forlad, men kun historikken til left_at; skjult medlemskab afvises', async () => {
    const exp = await svc(`select * from get_export_messages($1,$2,null,null)`, [A, pair]);
    assert.deepEqual(exp.map(r => r.body), ['Besked før A forlader']);
    const group = await mk([A, B, C]);
    await as(A, `select leave_conversation($1, true)`, [group]);
    await rejects(svc(`select * from get_export_messages($1,$2,null,null)`, [A, group]), /not_member/);
    await rejects(svc(`select * from begin_conversation_export($1,$2,null,null,'self',null)`, [A, group]), /not_member/);
  });

  const hideCv = await mk([A, B]);
  await put(hideCv, B, 'Skal skjules for A', '3 hours');
  await t('Forlad med skjul: samtalen forsvinder kun fra As liste og get_messages; B er uændret', async () => {
    const msgsBefore = (await db.query(`select count(*)::int n from messages where conversation_id=$1`, [hideCv])).rows[0].n;
    await as(A, `select leave_conversation($1, true)`, [hideCv]);
    assert.equal((await as(A, `select * from list_my_conversations_v2()`)).filter(r => r.id === hideCv).length, 0);
    await rejects(as(A, `select * from get_messages($1)`, [hideCv]), /not_member/);
    const b = await as(B, `select * from list_my_conversations_v2()`);
    assert.ok(b.some(r => r.id === hideCv && r.left_at == null));
    const bMsgs = await as(B, `select body from get_messages($1)`, [hideCv]);
    assert.deepEqual(bMsgs.map(r => r.body), ['Skal skjules for A']);
    const mem = (await db.query(`select left_at, hidden_at from memberships where conversation_id=$1 and user_id=$2`, [hideCv, A])).rows[0];
    assert.ok(mem.left_at); assert.ok(mem.hidden_at);
    const bMem = (await db.query(`select left_at, hidden_at from memberships where conversation_id=$1 and user_id=$2`, [hideCv, B])).rows[0];
    assert.equal(bMem.left_at, null); assert.equal(bMem.hidden_at, null);
    assert.equal((await db.query(`select count(*)::int n from messages where conversation_id=$1`, [hideCv])).rows[0].n, msgsBefore);
  });

  await t('Konto-udskrift: hidden_at står på medlemskabet; der er ingen beskedtekster i eksporten', async () => {
    const data = (await svc(`select export_user_data($1) r`, [A]))[0].r;
    const row = data.memberships.find(m => m.conversation_id === hideCv);
    assert.ok(row); assert.ok(row.left_at); assert.ok(row.hidden_at);
    assert.equal(data.messages, undefined);
  });

  await t('Forlad to gange uden skjul afvises; skjul bagefter er tilladt', async () => {
    const cv = await mk([A, B]);
    await as(A, `select leave_conversation($1)`, [cv]);
    await rejects(as(A, `select leave_conversation($1)`, [cv]), /not_member/);
    await as(A, `select leave_conversation($1, true)`, [cv]);
    const mem = (await db.query(`select hidden_at from memberships where conversation_id=$1 and user_id=$2`, [cv, A])).rows[0];
    assert.ok(mem.hidden_at);
    await rejects(as(A, `select leave_conversation($1, true)`, [cv]), /not_member/);
  });

  await t('Ny invitation efter forlad (ikke skjult) giver én aktiv række, ikke to', async () => {
    const cv = await mk([A, B]);
    await as(A, `select leave_conversation($1)`, [cv]);
    await db.query(`insert into memberships(conversation_id,user_id,role,joined_at) values($1,$2,'parent',now())`, [cv, A]);
    const list = (await as(A, `select * from list_my_conversations_v2()`)).filter(r => r.id === cv);
    assert.equal(list.length, 1); assert.equal(list[0].left_at, null);
  });
}
