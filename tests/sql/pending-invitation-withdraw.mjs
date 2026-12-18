// Withdrawn invitation ("Kald en invitation tilbage"): the invitee must be told
// "[inviter] har aflyst sin invitation." — peek_invitation returns the withdrawn row,
// while a plain rejection by another member and a plain expiry stay invisible (no row).
export async function testPendingInvitationWithdraw({ db, as, svc, t, assert, rejects }) {
  const mk = async (...emails) => (await db.query(`insert into auth.users(email) values ${emails.map((_, i) => `($${i + 1})`).join(',')} returning id`, emails)).rows.map(r => r.id);
  const [P, Q, R] = await mk('pw-p@test.invalid', 'pw-q@test.invalid', 'pw-r@test.invalid');
  await t('withdraw: a live invitation peeks as not withdrawn, with the sender e-mail', async () => {
    const a = (await as(P, `select * from create_email_invitation('pw-q@test.invalid')`))[0];
    const pk = (await as(Q, `select * from peek_invitation($1)`, [a.token]))[0];
    assert.equal(pk.withdrawn, false); assert.equal(pk.inviter_email, 'pw-p@test.invalid'); assert.equal(pk.invitee_email, 'pw-q@test.invalid');
  });
  await t('withdraw: after Annullér invitation the invitee sees it was cancelled by the sender, and accept is refused', async () => {
    const a = (await as(P, `select * from create_email_invitation('pw-q@test.invalid')`))[0];
    await as(P, `select cancel_pending_invitation($1)`, [a.invitation_id]);
    const pk = (await as(Q, `select * from peek_invitation($1)`, [a.token]))[0];
    assert.ok(pk, 'peek still answers for a withdrawn invitation');
    assert.equal(pk.withdrawn, true); assert.equal(pk.inviter_email, 'pw-p@test.invalid');
    await rejects(as(Q, `select accept_invitation($1)`, [a.token]), /invalid_invitation/);
  });
  await t('withdraw: withdrawing twice is refused (the sender already left the pending conversation)', async () => {
    const a = (await as(P, `select * from create_email_invitation('pw-q@test.invalid')`))[0];
    await as(P, `select cancel_pending_invitation($1)`, [a.invitation_id]);
    await rejects(as(P, `select cancel_pending_invitation($1)`, [a.invitation_id]), /not_found/);
  });
  await t('withdraw: an expired (not withdrawn) invitation peeks as nothing, as before', async () => {
    const a = (await as(P, `select * from create_email_invitation('pw-q@test.invalid')`))[0];
    await db.query(`update invitations set expires_at = now() - interval '1 hour' where id = $1`, [a.invitation_id]);
    assert.equal((await as(Q, `select * from peek_invitation($1)`, [a.token])).length, 0);
    await rejects(as(Q, `select accept_invitation($1)`, [a.token]), /invalid_invitation/);
  });
  await t('withdraw: a rejection by another member is NOT shown as the sender cancelling', async () => {
    // P and R share a conversation; P invites Q into it; R (not the sender) declines -> peek must not blame P.
    const first = (await as(P, `select * from create_email_invitation('pw-r@test.invalid')`))[0];
    await as(R, `select accept_invitation($1)`, [first.token]);
    const conv = first.conversation_id;
    const mv = (await db.query(`select member_version from conversations where id=$1`, [conv])).rows[0].member_version;
    const ins = (await db.query(`insert into invitations(conversation_id, created_by, role, token_hash, member_version, expires_at, invitee_email)
      values ($1,$2,'parent',extensions.digest('pw-token-r','sha256'),$3, now() + interval '72 hours','pw-q@test.invalid') returning id`, [conv, P, mv])).rows[0];
    await as(R, `select decline_invitation($1)`, [ins.id]);
    assert.equal((await as(Q, `select * from peek_invitation($1)`, ['pw-token-r'])).length, 0, 'no row: not the sender who stopped it');
    await rejects(as(Q, `select accept_invitation($1)`, ['pw-token-r']), /invalid_invitation/);
  });
}
