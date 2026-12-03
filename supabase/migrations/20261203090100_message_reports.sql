-- Message reports for the Rolff team: a received message the user finds too harsh,
-- or an own send that the filter blocked and the user thinks was a mistake.
-- The blocked text is not stored at send time (moderation_attempts is metadata only),
-- so a blocked report must include a client-supplied snapshot, capped to message length.
-- No mail is sent from this migration. A later admin view or daily digest can read the table.

create table public.message_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  kind text not null check (kind in ('received', 'blocked')),
  reason text not null check (reason in ('too_harsh', 'blocked_by_mistake')),
  comment text not null default '' check (char_length(comment) <= 500),
  message_text text not null check (char_length(message_text) between 1 and 480),
  sender_id uuid references auth.users(id) on delete set null,
  sent_at timestamptz,
  status text not null default 'new' check (status in ('new', 'reviewed', 'closed')),
  created_at timestamptz not null default now(),
  check (
    (kind = 'received' and reason = 'too_harsh')
    or (kind = 'blocked' and reason = 'blocked_by_mistake')
  )
);
create index message_reports_reporter_created on public.message_reports (reporter_id, created_at);
create index message_reports_created on public.message_reports (created_at);

alter table public.message_reports enable row level security;
revoke all on public.message_reports from public, anon, authenticated;
grant all on public.message_reports to service_role;
grant select on public.message_reports to authenticated;

create policy message_reports_select_own on public.message_reports
  for select to authenticated
  using (reporter_id = auth.uid());

-- Service-role queue for a later admin screen or digest. Not exposed to app users.
create view public.message_reports_admin as
  select id, reporter_id, conversation_id, message_id, kind, reason, comment,
         message_text, sender_id, sent_at, status, created_at
    from public.message_reports;
revoke all on public.message_reports_admin from public, anon, authenticated;
grant select on public.message_reports_admin to service_role;

create or replace function public.submit_message_report(
  conv uuid,
  p_kind text,
  p_reason text,
  p_comment text default '',
  p_message_id uuid default null,
  p_message_text text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  snap text;
  snap_sender uuid;
  snap_at timestamptz;
  rid uuid;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_kind is null or p_reason is null
     or not (
       (p_kind = 'received' and p_reason = 'too_harsh')
       or (p_kind = 'blocked' and p_reason = 'blocked_by_mistake')
     )
  then raise exception 'bad_input' using errcode = '22023'; end if;
  if char_length(coalesce(p_comment, '')) > 500 then raise exception 'bad_input' using errcode = '22023'; end if;
  if not exists (
    select 1 from memberships m
     where m.conversation_id = conv and m.user_id = me and m.left_at is null
  ) then raise exception 'not_member' using errcode = '42501'; end if;
  if (select count(*) from message_reports r where r.reporter_id = me and r.created_at > now() - interval '24 hours') >= 20
    then raise exception 'rate_limited' using errcode = 'P0001'; end if;

  if p_kind = 'received' then
    if p_message_id is null then raise exception 'bad_input' using errcode = '22023'; end if;
    select case
             when char_length(g.body) >= 1 then g.body
             when g.att_name is not null then left('[' || g.att_name || ']', 480)
             else null
           end,
           g.sender_id, g.created_at
      into snap, snap_sender, snap_at
      from get_messages_v3(conv) g
     where g.id = p_message_id and g.mine = false;
    if snap is null then raise exception 'bad_messages' using errcode = '22023'; end if;
  else
    if p_message_id is not null then raise exception 'bad_input' using errcode = '22023'; end if;
    snap := trim(both from coalesce(p_message_text, ''));
    if char_length(snap) < 1 or char_length(snap) > 480 then raise exception 'bad_input' using errcode = '22023'; end if;
    snap_sender := me;
    snap_at := now();
  end if;

  insert into message_reports (
    reporter_id, conversation_id, message_id, kind, reason, comment,
    message_text, sender_id, sent_at
  ) values (
    me, conv, p_message_id, p_kind, p_reason, coalesce(p_comment, ''),
    snap, snap_sender, snap_at
  ) returning id into rid;
  return rid;
end $$;

revoke all on function public.submit_message_report(uuid, text, text, text, uuid, text) from public, anon;
grant execute on function public.submit_message_report(uuid, text, text, text, uuid, text) to authenticated;

-- For a later scheduled job. Not invoked automatically here.
create or replace function public.purge_old_message_reports()
returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from message_reports where created_at < now() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_old_message_reports() from public, anon, authenticated;
grant execute on function public.purge_old_message_reports() to service_role;

-- Include the reporter's own filter reports in "Download my data".
-- Built on the 20261203090000_leave_hide export (memberships.hidden_at) so neither change is lost.
create or replace function public.export_user_data(p_uid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if (select count(*) from public.export_log where user_id = p_uid and created_at > now() - interval '24 hours') >= 3
    then raise exception 'rate_limited' using errcode='P0001'; end if;
  insert into public.export_log(user_id) values (p_uid);
  select jsonb_build_object(
    'account', (select jsonb_build_object('user_id', u.id, 'email', u.email, 'created_at', u.created_at) from auth.users u where u.id = p_uid),
    'profile', (select jsonb_build_object('display_name', p.display_name, 'public_name', p.public_name, 'locale', p.locale, 'theme', p.theme, 'ai_consent_at', p.ai_consent_at, 'age_confirmed_at', p.age_confirmed_at) from public.profiles p where p.user_id = p_uid),
    'privacy_settings', (select to_jsonb(x) - 'user_id' from public.user_privacy x where x.user_id = p_uid),
    'receive_settings', (select to_jsonb(x) - 'user_id' from public.receive_settings x where x.user_id = p_uid),
    'receive_windows', coalesce((select jsonb_agg(to_jsonb(x) - 'user_id' - 'id') from public.receive_windows x where x.user_id = p_uid), '[]'),
    'conversation_receive_settings', coalesce((select jsonb_agg(to_jsonb(x) - 'user_id') from public.conversation_receive_settings x where x.user_id = p_uid), '[]'),
    'conversation_receive_windows', coalesce((select jsonb_agg(to_jsonb(x) - 'user_id' - 'id') from public.conversation_receive_windows x where x.user_id = p_uid), '[]'),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', m.conversation_id, 'role', m.role, 'joined_at', m.joined_at, 'left_at', m.left_at, 'hidden_at', m.hidden_at)) from public.memberships m where m.user_id = p_uid), '[]'),
    'own_private_aliases', coalesce((select jsonb_agg(jsonb_build_object('contact_user_id', a.contact_user_id, 'alias', a.alias)) from public.contact_aliases a where a.owner_id = p_uid), '[]'),
    'own_blocked_topics', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', w.conversation_id, 'word', w.word, 'created_at', w.created_at)) from public.conversation_blocked_topics w where w.user_id = p_uid), '[]'),
    'own_blocked_words', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', w.conversation_id, 'word', w.word, 'created_at', w.created_at)) from public.conversation_blocked_words w where w.user_id = p_uid), '[]'),
    'own_attachment_blocks', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', b.conversation_id, 'block_photos', b.block_photos, 'block_files', b.block_files, 'updated_at', b.updated_at)) from public.conversation_attachment_blocks b where b.user_id = p_uid), '[]'),
    'own_conversation_blocks', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', b.conversation_id, 'created_at', b.created_at)) from public.conversation_blocks b where b.user_id = p_uid), '[]'),
    'invitations_created', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', i.conversation_id, 'role', i.role, 'invitee_email', i.invitee_email, 'created_at', i.created_at, 'expires_at', i.expires_at, 'accepted_at', i.accepted_at, 'revoked_at', i.revoked_at, 'private_nickname', (select ia.alias from public.invitation_aliases ia where ia.invitation_id = i.id and ia.owner_id = p_uid))) from public.invitations i where i.created_by = p_uid), '[]'),
    'consents_given', coalesce((select jsonb_agg(jsonb_build_object('invitation_id', c.invitation_id, 'role', c.role, 'created_at', c.created_at)) from public.invitation_consents c where c.user_id = p_uid), '[]'),
    'feedback', coalesce((select jsonb_agg(jsonb_build_object('category', f.category, 'body', f.body, 'created_at', f.created_at)) from public.feedback f where f.user_id = p_uid), '[]'),
    'reports_metadata', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', r2.conversation_id, 'category', r2.category, 'attached_count', r2.attached_count, 'created_at', r2.created_at)) from public.report_log r2 where r2.user_id = p_uid), '[]'),
    'message_reports', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', mr.conversation_id, 'kind', mr.kind, 'reason', mr.reason, 'comment', mr.comment, 'message_text', mr.message_text, 'status', mr.status, 'created_at', mr.created_at) order by mr.created_at) from public.message_reports mr where mr.reporter_id = p_uid), '[]'),
    'moderation_attempts_metadata', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', a.conversation_id, 'decision', a.decision, 'reason_code', a.reason_code, 'created_at', a.created_at)) from public.moderation_attempts a where a.sender_id = p_uid), '[]')
  ) into r;
  return r;
end $$;
revoke execute on function public.export_user_data(uuid) from public, anon, authenticated;
grant execute on function public.export_user_data(uuid) to service_role;
