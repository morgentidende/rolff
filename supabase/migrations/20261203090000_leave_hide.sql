-- Leaving a conversation is no longer an all-or-nothing hide.
-- Default: set left_at (cannot write; need a new invitation to write again) but keep the
-- conversation visible to the leaver as read-only history (messages up to left_at).
-- Optional p_hide: also set hidden_at so it disappears from this user's Rolff only.
-- Never deletes the conversation, messages, or other people's memberships.

alter table public.memberships
  add column if not exists hidden_at timestamptz;

comment on column public.memberships.hidden_at is
  'When set, this user has removed the conversation from their own Rolff. Other members are unaffected.';

-- Membership this user may still view: not hidden; prefer an active row (e.g. after a new invitation).
create or replace function public._readable_membership(conv uuid, uid uuid)
returns public.memberships
language plpgsql stable security definer set search_path = public as $$
declare mem public.memberships;
begin
  select * into mem from public.memberships m
  where m.conversation_id = conv and m.user_id = uid and m.hidden_at is null
  order by (m.left_at is null) desc, m.joined_at desc
  limit 1;
  return mem;
end $$;
revoke execute on function public._readable_membership(uuid, uuid) from public, anon, authenticated;

drop function if exists public.leave_conversation(uuid);
create function public.leave_conversation(conv uuid, p_hide boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  update public.memberships
     set left_at = coalesce(left_at, clock_timestamp()),
         hidden_at = case when p_hide then coalesce(hidden_at, clock_timestamp()) else hidden_at end
   where conversation_id = conv and user_id = me and hidden_at is null
     and (left_at is null or p_hide);
  if not found then raise exception 'not_member' using errcode = 'P0001'; end if;
end $$;
revoke execute on function public.leave_conversation(uuid, boolean) from public, anon;
grant execute on function public.leave_conversation(uuid, boolean) to authenticated;

-- Visible history: left-but-not-hidden members may read messages up to left_at. No new releases after leaving.
drop function if exists public.get_messages(uuid);
create function public.get_messages(conv uuid)
returns table(id uuid, sender_id uuid, sender_name text, body text, created_at timestamptz, mine boolean, att_mime text, att_name text, att_alt text, att_pages int)
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mem public.memberships; cut timestamptz;
begin
  mem := public._readable_membership(conv, me);
  if mem.id is null then raise exception 'not_member' using errcode='42501'; end if;
  if mem.left_at is null then perform public._release_for(me, false); end if;
  cut := public._retention_cutoff(me);
  return query
    select msg.id, msg.sender_id, case when msg.sender_id is null then 'Slettet bruger' else public._label_for(me, msg.sender_id) end,
      msg.body, msg.created_at, coalesce(msg.sender_id = me, false), a.mime, a.name, a.alt, a.pages
    from public.messages msg left join public.message_attachments a on a.message_id = msg.id
    where msg.conversation_id = conv and msg.created_at >= mem.joined_at and msg.created_at >= cut
      and (mem.left_at is null or msg.created_at <= mem.left_at)
      and (msg.sender_id = me or exists (select 1 from public.message_deliveries d
             where d.message_id = msg.id and d.recipient_id = me and d.released_at is not null))
    order by msg.created_at asc limit 500;
end $$;
revoke execute on function public.get_messages(uuid) from public, anon;
grant execute on function public.get_messages(uuid) to authenticated;

-- Reply visibility follows the same readable-membership + left_at cap.
drop function if exists public.get_messages_v2(uuid);
create function public.get_messages_v2(conv uuid)
returns table(id uuid,sender_id uuid,sender_name text,body text,created_at timestamptz,mine boolean,att_mime text,att_name text,att_alt text,att_pages int,sender_email text,reply_to_id uuid,reply_body text,has_reply boolean,deliver_after timestamptz)
language plpgsql security definer set search_path=public as $$
declare mem public.memberships;
begin
  mem := public._readable_membership(conv, auth.uid());
  return query with visible as materialized (select * from public.get_messages(conv))
    select g.id,g.sender_id,g.sender_name,g.body,g.created_at,g.mine,g.att_mime,g.att_name,g.att_alt,g.att_pages,
      u.email::text, r.target_id, q.body, r.message_id is not null,
      case when g.mine and m.deliver_after is not null and m.deliver_after > clock_timestamp()
            and not exists (select 1 from public.message_deliveries d where d.message_id=g.id and d.released_at is not null)
           then m.deliver_after else null end
    from visible g
      join public.messages m on m.id=g.id
      left join auth.users u on u.id=g.sender_id
      left join public.message_replies r on r.message_id=g.id left join public.messages q on q.id=r.target_id and q.conversation_id=conv
        and q.created_at >= public._retention_cutoff(auth.uid())
        and mem.id is not null and q.created_at >= mem.joined_at and (mem.left_at is null or q.created_at <= mem.left_at)
        and (q.sender_id=auth.uid() or exists(select 1 from public.message_deliveries d where d.message_id=q.id and d.recipient_id=auth.uid() and d.released_at is not null))
    order by g.created_at,g.id;
end $$;
revoke execute on function public.get_messages_v2(uuid) from public,anon;
grant execute on function public.get_messages_v2(uuid) to authenticated;

-- v1 unchanged: old clients still only see active memberships.
-- v2: include left-but-not-hidden conversations and return left_at so the client can show them read-only.
drop function if exists public.list_my_conversations_v2();
create function public.list_my_conversations_v2()
returns table(id uuid, role public.member_role, members int, others jsonb, color text, pending_invitee text,
  last_at timestamptz, last_body text, last_mine boolean, last_sender_name text, last_att_mime text,
  pending_invitation_id uuid, pending_alias text, left_at timestamptz)
language plpgsql volatile security definer set search_path = public as $$
#variable_conflict use_column
declare me uuid := auth.uid(); cut timestamptz;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  perform public._release_for(me, false);
  cut := public._retention_cutoff(me);
  return query
    select c.id, mem.role,
      (select count(*)::int from public.memberships x where x.conversation_id=c.id and x.left_at is null),
      coalesce((select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'email', public._public_label(o.user_id),
          'alias', (select alias from public.contact_aliases a where a.owner_id = me and a.contact_user_id = o.user_id)) order by o.joined_at)
        from public.memberships o
        where o.conversation_id = c.id and o.left_at is null and o.user_id <> me), '[]'::jsonb),
      (select p.color from public.conversation_prefs p where p.user_id = me and p.conversation_id = c.id),
      case when mem.left_at is null then
        (select i.invitee_email from public.invitations i
          where i.conversation_id = c.id and i.accepted_at is null and i.revoked_at is null
            and i.expires_at > now() and i.member_version = c.member_version
            and i.invitee_email is not null
          order by i.created_at desc limit 1)
      else null end,
      lm.created_at, lm.preview, lm.mine, lm.sender_name, lm.att_mime,
      pi.id,
      (select ia.alias from public.invitation_aliases ia where ia.invitation_id = pi.id and ia.owner_id = me),
      mem.left_at
    from public.conversations c
    join lateral (
      select * from public.memberships m
      where m.conversation_id = c.id and m.user_id = me and m.hidden_at is null
      order by (m.left_at is null) desc, m.joined_at desc
      limit 1
    ) mem on true
    left join lateral (
      select i.id from public.invitations i
       where mem.left_at is null
         and i.conversation_id = c.id and i.accepted_at is null and i.revoked_at is null
         and i.member_version = c.member_version and i.expires_at > now() - interval '30 days'
         and not exists (select 1 from public.memberships o where o.conversation_id = c.id and o.left_at is null and o.user_id <> me)
       order by (i.expires_at > now() and i.invitee_email is not null) desc, i.created_at desc limit 1
    ) pi on true
    left join lateral (
      select msg.created_at,
        case when a.message_id is not null and msg.body = 'Vedhæftning: ' || a.name then null
             else left(msg.body, 120) end as preview,
        coalesce(msg.sender_id = me, false) as mine,
        case when msg.sender_id is null then 'Slettet bruger'
             when msg.sender_id = me then null
             else public._label_for(me, msg.sender_id) end as sender_name,
        a.mime as att_mime
      from public.messages msg left join public.message_attachments a on a.message_id = msg.id
      where msg.conversation_id = c.id and msg.created_at >= mem.joined_at and msg.created_at >= cut
        and (mem.left_at is null or msg.created_at <= mem.left_at)
        and (msg.sender_id = me or exists (select 1 from public.message_deliveries d
               where d.message_id = msg.id and d.recipient_id = me and d.released_at is not null))
      order by msg.created_at desc, msg.id desc
      limit 1
    ) lm on true
    order by coalesce(lm.created_at, c.created_at) desc, c.id;
end $$;
revoke execute on function public.list_my_conversations_v2() from public, anon;
grant execute on function public.list_my_conversations_v2() to authenticated;

-- Transcript export is allowed for left-but-not-hidden members, capped at left_at. Hidden members cannot export.
drop function if exists public.begin_conversation_export(uuid,uuid,timestamptz,timestamptz,text,text);
create function public.begin_conversation_export(p_uid uuid, conv uuid, p_from timestamptz, p_to timestamptz, p_kind text, p_email text)
returns table(export_id uuid, verify_code text, created_at timestamptz, recipient text, exporter_email text, partners text[], partial boolean)
language plpgsql security definer set search_path = public, extensions as $$
declare me_email text; rcpt text; code text; row_id uuid; at timestamptz; part boolean; mem public.memberships;
begin
  mem := public._readable_membership(conv, p_uid);
  if p_uid is null or mem.id is null
    then raise exception 'not_member' using errcode='42501'; end if;
  if public._effective_plan(p_uid) <> 'text_attachments' then raise exception 'plan_required' using errcode='42501'; end if;
  if p_from is not null and p_to is not null and p_from > p_to then raise exception 'bad_period' using errcode='22023'; end if;
  select lower(u.email) into me_email from auth.users u where u.id=p_uid;
  if me_email is null then raise exception 'no_email' using errcode='22023'; end if;
  if p_kind = 'self' then rcpt := me_email;
  elsif p_kind = 'other' then
    rcpt := lower(btrim(coalesce(p_email,'')));
    if char_length(rcpt) > 254 or rcpt !~ '^[a-z0-9._%+''-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' or rcpt ~ '\.\.'
      then raise exception 'bad_email' using errcode='22023'; end if;
  else raise exception 'bad_input' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('conversation_export:' || p_uid::text, 0));
  if (select count(*) from public.conversation_exports e where e.exporter_id=p_uid and e.status<>'failed' and e.created_at > now() - interval '1 hour') >= 3
    or (select count(*) from public.conversation_exports e where e.exporter_id=p_uid and e.status<>'failed' and e.created_at > now() - interval '24 hours') >= 10
    then raise exception 'rate_limited' using errcode='P0001'; end if;
  if p_kind = 'other' and (select count(*) from public.conversation_exports e where e.exporter_id=p_uid and e.recipient_kind='other' and e.status<>'failed' and e.created_at > now() - interval '24 hours') >= 5
    then raise exception 'rate_limited' using errcode='P0001'; end if;
  part := p_from is not null or p_to is not null or mem.left_at is not null;
  loop
    code := upper(encode(gen_random_bytes(10),'hex'));
    begin
      insert into public.conversation_exports(verify_code,conversation_id,exporter_id,recipient_kind,recipient_email,period_from,period_to,partial)
        values (code,conv,p_uid,p_kind,rcpt,p_from,coalesce(p_to, mem.left_at),part) returning id, conversation_exports.created_at into row_id, at;
      exit;
    exception when unique_violation then null; end;
  end loop;
  return query select row_id, code, at, rcpt, me_email,
    coalesce((select array_agg(public._label_for(p_uid, o.user_id) order by o.joined_at) from public.memberships o where o.conversation_id=conv and o.left_at is null and o.user_id<>p_uid), '{}'::text[]),
    part;
end $$;
revoke execute on function public.begin_conversation_export(uuid,uuid,timestamptz,timestamptz,text,text) from public, anon, authenticated;
grant execute on function public.begin_conversation_export(uuid,uuid,timestamptz,timestamptz,text,text) to service_role;

drop function if exists public.get_export_messages(uuid, uuid, timestamptz, timestamptz);
create function public.get_export_messages(p_uid uuid, conv uuid, p_from timestamptz, p_to timestamptz)
returns table(id uuid, sender_label text, sender_email text, sender_deleted boolean, mine boolean, body text, created_at timestamptz,
  att_mime text, att_name text, att_size int, att_pages int, att_sha256 text, reply_to_id uuid, has_reply boolean, reply_visible boolean,
  thumb_count int)
language plpgsql stable security definer set search_path = public, extensions as $$
declare mem public.memberships; cut timestamptz;
begin
  mem := public._readable_membership(conv, p_uid);
  if mem.id is null then raise exception 'not_member' using errcode='42501'; end if;
  cut := public._retention_cutoff(p_uid);
  return query
    with visible as materialized (
      select msg.* from public.messages msg
      where msg.conversation_id=conv and msg.created_at >= mem.joined_at and msg.created_at >= cut
        and (mem.left_at is null or msg.created_at <= mem.left_at)
        and (p_from is null or msg.created_at >= p_from) and (p_to is null or msg.created_at <= p_to)
        and (msg.sender_id=p_uid or exists(select 1 from public.message_deliveries d where d.message_id=msg.id and d.recipient_id=p_uid and d.released_at is not null))
      order by msg.created_at, msg.id limit 5000)
    select v.id, case when v.sender_id is null then 'Slettet bruger' else public._label_for(p_uid, v.sender_id) end, u.email::text, v.sender_id is null,
      coalesce(v.sender_id=p_uid,false), v.body, v.created_at, a.mime, a.name, a.size, a.pages,
      case when a.message_id is null then null else encode(digest(a.data,'sha256'),'hex') end,
      r.target_id, r.message_id is not null,
      (q.id is not null and q.created_at >= mem.joined_at and q.created_at >= cut
        and (mem.left_at is null or q.created_at <= mem.left_at)
        and (q.sender_id=p_uid or exists(select 1 from public.message_deliveries d where d.message_id=q.id and d.recipient_id=p_uid and d.released_at is not null))),
      (select count(*)::int from public.message_reactions th where th.message_id = v.id)
    from visible v left join auth.users u on u.id=v.sender_id left join public.message_attachments a on a.message_id=v.id
      left join public.message_replies r on r.message_id=v.id left join public.messages q on q.id=r.target_id and q.conversation_id=conv
    order by v.created_at, v.id;
end $$;
revoke execute on function public.get_export_messages(uuid,uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.get_export_messages(uuid,uuid,timestamptz,timestamptz) to service_role;

-- Account data export lists membership metadata including hidden_at. It never contains message bodies.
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
    'moderation_attempts_metadata', coalesce((select jsonb_agg(jsonb_build_object('conversation_id', a.conversation_id, 'decision', a.decision, 'reason_code', a.reason_code, 'created_at', a.created_at)) from public.moderation_attempts a where a.sender_id = p_uid), '[]')
  ) into r;
  return r;
end $$;
revoke execute on function public.export_user_data(uuid) from public, anon, authenticated;
grant execute on function public.export_user_data(uuid) to service_role;

-- Cancelling a pending-only invitation must still hide the empty row from the inviter's list
-- (there is no history to keep; nobody else was ever in the conversation).
create or replace function public.cancel_pending_invitation(inv uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); i invitations;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  select * into i from invitations where id = inv for update;
  if not found or i.accepted_at is not null or not public.is_active_member(i.conversation_id, me)
    then raise exception 'not_found' using errcode='P0002'; end if;
  if exists (select 1 from memberships o where o.conversation_id = i.conversation_id and o.left_at is null and o.user_id <> me)
    then raise exception 'not_pending_only' using errcode='P0001'; end if;
  update invitations x set revoked_at = now(), declined_at = now(), declined_by = me
   where x.conversation_id = i.conversation_id and x.accepted_at is null and x.revoked_at is null;
  update memberships
     set left_at = coalesce(left_at, now()), hidden_at = coalesce(hidden_at, now())
   where conversation_id = i.conversation_id and user_id = me and hidden_at is null;
end $$;
revoke execute on function public.cancel_pending_invitation(uuid) from public, anon, authenticated;
grant execute on function public.cancel_pending_invitation(uuid) to authenticated;
