-- Frequency, receive times and blocks (conversation block, blocked words/topics,
-- attachment blocks) only apply in a chat where exactly two people can write.
-- Readers do not count. Stored settings are kept if a third writer joins; they
-- start applying again if the chat returns to two writers.
-- This migration is shipped in the draft only; do not apply it to production here.

create or replace function public._active_writer_count(conv uuid)
returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.memberships
   where conversation_id = conv and left_at is null and role in ('parent','writer');
$$;

create or replace function public._raise_if_not_two_writers(conv uuid)
returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if public._active_writer_count(conv) is distinct from 2 then
    raise exception 'not_direct' using errcode = 'P0001';
  end if;
end $$;

revoke all on function public._active_writer_count(uuid), public._raise_if_not_two_writers(uuid)
  from public, anon, authenticated;

-- "Direct" for these rules now means exactly two writers (readers allowed).
create or replace function public._raise_if_not_direct_conversation(conv uuid)
returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._raise_if_not_two_writers(conv);
end $$;

-- A stored conversation block is ignored while more than two people can write.
create or replace function public._raise_if_conversation_blocked(conv uuid, p_actor uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if public._active_writer_count(conv) is distinct from 2 then
    return;
  end if;
  if not exists (
    select 1 from conversation_blocks b
      join memberships m on m.conversation_id = b.conversation_id and m.user_id = b.user_id and m.left_at is null
    where b.conversation_id = conv
  ) then
    return;
  end if;
  if exists (
    select 1 from conversation_blocks b
      join memberships m on m.conversation_id = b.conversation_id and m.user_id = b.user_id and m.left_at is null
    where b.conversation_id = conv and b.user_id = p_actor
  ) then
    raise exception 'own_block' using errcode='42501';
  end if;
  raise exception 'cannot_deliver' using errcode='42501';
end $$;

create or replace function public._send_limits(conv uuid, p_sender uuid)
returns table(max_chars int, chars_by uuid, next_at timestamptz, next_by uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if public._active_writer_count(conv) is distinct from 2 then
    return query select null::int, null::uuid, null::timestamptz, null::uuid;
    return;
  end if;
  return query
  with r as (
    select l.recipient_id, l.interval_min,
      (select max(msg.created_at) from message_deliveries d join messages msg on msg.id=d.message_id
        where d.recipient_id=l.recipient_id and msg.sender_id=p_sender) as last_at
    from person_limits l join memberships m on m.user_id=l.recipient_id and m.conversation_id=conv and m.left_at is null
    where l.sender_id=p_sender),
  f as (select recipient_id, last_at + make_interval(mins => interval_min) t from r
        where interval_min is not null and last_at is not null and last_at + make_interval(mins => interval_min) > clock_timestamp()
        order by t desc, recipient_id limit 1)
  select null::int, null::uuid, (select t from f), (select recipient_id from f);
end $$;

-- Setting a frequency still needs a shared chat where exactly those two can write.
create or replace function public.set_person_limit(p_sender uuid, p_max_chars int, p_interval_min int)
returns table(max_chars int, interval_min int) language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated' using errcode='P0001'; end if;
  if p_sender is null or p_sender = me or not exists (
      select 1 from memberships a
        join memberships b on a.conversation_id = b.conversation_id
      where a.user_id = me and b.user_id = p_sender
        and a.left_at is null and b.left_at is null
        and a.role in ('parent','writer') and b.role in ('parent','writer')
        and public._active_writer_count(a.conversation_id) = 2)
    then raise exception 'not_found' using errcode='P0001'; end if;
  if p_interval_min is not null and (p_interval_min < 1 or p_interval_min > 1440) then raise exception 'bad_interval' using errcode='P0001'; end if;
  if p_interval_min is null then
    delete from person_limits where recipient_id=me and sender_id=p_sender;
  else
    insert into person_limits values (me, p_sender, null, p_interval_min, now())
      on conflict (recipient_id, sender_id) do update set max_chars=excluded.max_chars, interval_min=excluded.interval_min, updated_at=now();
  end if;
  return query select null::int, p_interval_min;
end $$;

create or replace function public.add_blocked_word(conv uuid, p_word text, p_ack boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); w text; wid uuid;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  if not public.is_active_member(conv, me) then raise exception 'not_member' using errcode='42501'; end if;
  perform public._raise_if_not_two_writers(conv);
  -- The user must confirm (per word) that the sender will be told which word matched.
  if p_ack is not true then raise exception 'ack_required' using errcode='P0001'; end if;
  w := lower(regexp_replace(trim(coalesce(p_word,'')), '\s+', ' ', 'g'));
  if char_length(w) < 2 or char_length(w) > 120 then raise exception 'length' using errcode='P0001'; end if;
  if (select count(*) from conversation_blocked_words where conversation_id=conv and user_id=me) >= 50
    then raise exception 'too_many' using errcode='P0001'; end if;
  insert into conversation_blocked_words(conversation_id, user_id, word) values (conv, me, w)
    on conflict (conversation_id, user_id, word) do update set word = excluded.word returning id into wid;
  return wid;
end $$;

create or replace function public.add_blocked_topic(conv uuid,p_word text,p_ack boolean default false) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare me uuid:=auth.uid(); w text:=regexp_replace(trim(coalesce(p_word,'')), '\s+', ' ', 'g'); result uuid;
begin
 if me is null or not public.is_active_member(conv,me) then raise exception 'not_member' using errcode='42501'; end if;
 perform public._raise_if_not_two_writers(conv);
 if p_ack is not true then raise exception 'ack_required' using errcode='P0001'; end if;
 perform 1 from public.conversations where id=conv for key share;
 perform 1 from public.conversation_filter_revision where conversation_id=conv for update;
 if char_length(w) not between 2 and 240 then raise exception 'length'; end if;
 if (select count(*) from public.conversation_blocked_topics where conversation_id=conv and user_id=me)>=20 then raise exception 'too_many'; end if;
 insert into public.conversation_blocked_topics(conversation_id,user_id,word) values(conv,me,w)
 on conflict(conversation_id,user_id,word) do update set word=excluded.word returning id into result;
 return result;
end $$;

create or replace function public.set_my_attachment_blocks(conv uuid, p_block_photos boolean, p_block_files boolean)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not public.is_active_member(conv, auth.uid()) then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  perform public._raise_if_not_two_writers(conv);
  if p_block_photos is null or p_block_files is null then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into public.conversation_attachment_blocks(conversation_id, user_id, block_photos, block_files, updated_at)
  values (conv, auth.uid(), p_block_photos, p_block_files, now())
  on conflict (conversation_id, user_id) do update
    set block_photos = excluded.block_photos,
        block_files = excluded.block_files,
        updated_at = now();
  return public.get_my_attachment_blocks(conv);
end $$;

create or replace function public.recipient_attachment_blocks(conv uuid, p_sender uuid default auth.uid())
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare r jsonb;
begin
  if p_sender is null then raise exception 'not_authorized' using errcode = 'P0001'; end if;
  if auth.uid() is not null and auth.uid() is distinct from p_sender then
    raise exception 'not_authorized' using errcode = 'P0001';
  end if;
  if not public.is_active_member(conv, p_sender) then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  if public._active_writer_count(conv) is distinct from 2 then
    return jsonb_build_object('block_photos', false, 'block_files', false);
  end if;
  select jsonb_build_object(
    'block_photos', coalesce(bool_or(b.block_photos), false),
    'block_files', coalesce(bool_or(b.block_files), false)
  ) into r
  from public.memberships m
  left join public.conversation_attachment_blocks b
    on b.conversation_id = m.conversation_id and b.user_id = m.user_id
  where m.conversation_id = conv and m.left_at is null and m.user_id <> p_sender;
  return coalesce(r, jsonb_build_object('block_photos', false, 'block_files', false));
end $$;

create or replace function public.recipient_filter_snapshot(conv uuid,p_sender uuid) returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select case when public._active_writer_count(conv) = 2 then
   jsonb_build_object('revision',r.revision::text,
     'words',coalesce((select jsonb_agg(b.word order by b.id) from public.conversation_blocked_words b join public.memberships m on m.conversation_id=b.conversation_id and m.user_id=b.user_id and m.left_at is null where b.conversation_id=conv and b.user_id<>p_sender),'[]'::jsonb),
     'topics',coalesce((select jsonb_agg(b.word order by b.id) from public.conversation_blocked_topics b join public.memberships m on m.conversation_id=b.conversation_id and m.user_id=b.user_id and m.left_at is null where b.conversation_id=conv and b.user_id<>p_sender),'[]'::jsonb))
 else jsonb_build_object('revision',r.revision::text,'words','[]'::jsonb,'topics','[]'::jsonb)
 end
 from public.conversation_filter_revision r where r.conversation_id=conv and public.is_active_member(conv,p_sender)
$$;

drop function if exists public.list_my_conversations_v2();
create or replace function public.list_my_conversations_v2()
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
          'alias', (select alias from public.contact_aliases a where a.owner_id = me and a.contact_user_id = o.user_id),
          'role', o.role) order by o.joined_at)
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


create or replace function public.in_receive_window(uid uuid, at timestamptz, conv uuid)
returns boolean language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare s_enabled boolean; s_tz text; local_ts timestamp; dow int; mins int; prev_dow int; has_row boolean := false;
begin
  if conv is not null and public._active_writer_count(conv) is distinct from 2 then
    return true;
  end if;
  if conv is not null then
    select enabled, timezone into s_enabled, s_tz
      from public.conversation_receive_settings
      where user_id = uid and conversation_id = conv;
    has_row := found;
  end if;
  if not has_row then
    -- Fail-safe: no per-conversation row means "use the user's global windows".
    -- That keeps existing callers and chats created before the first save
    -- consistent with the template the sheet also shows as inherited times.
    return public.in_receive_window(uid, at);
  end if;
  if not s_enabled then return true; end if;
  local_ts := at at time zone s_tz;
  dow := extract(isodow from local_ts)::int;
  mins := extract(hour from local_ts)::int * 60 + extract(minute from local_ts)::int;
  prev_dow := case when dow = 1 then 7 else dow - 1 end;
  return exists (
    select 1 from public.conversation_receive_windows w
    where w.user_id = uid and w.conversation_id = conv and (
      (w.start_minute < w.end_minute and w.weekday = dow and mins >= w.start_minute and mins < w.end_minute)
      or (w.start_minute > w.end_minute and w.weekday = dow and mins >= w.start_minute)
      or (w.start_minute > w.end_minute and w.weekday = prev_dow and mins < w.end_minute)
    ));
end $$;
revoke all on function public.in_receive_window(uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.in_receive_window(uuid, timestamptz, uuid) to service_role;


create or replace function public.save_my_conversation_receive_settings(
  p_conv uuid, p_enabled boolean, p_windows jsonb, p_mode text, p_timezone text,
  p_device_id uuid, p_expected_revision bigint, p_take_over boolean default false
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); s public.conversation_receive_settings; had boolean;
  controller uuid; synced timestamptz; w jsonb; d int; a int; b int;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  if not public.is_active_member(p_conv, me) then raise exception 'not_member' using errcode='42501'; end if;
  perform public._raise_if_not_two_writers(p_conv);
  perform pg_advisory_xact_lock(hashtextextended('rolff:receive:'||me::text,0));
  select * into s from public.conversation_receive_settings
    where user_id=me and conversation_id=p_conv for update;
  had:=found;
  if p_expected_revision is distinct from (case when had then s.timezone_revision else 0 end) then
    raise exception 'settings_conflict' using errcode='40001';
  end if;
  if p_enabled is null or p_mode is null or p_mode not in ('auto','fixed') or p_take_over is null then
    raise exception 'invalid_settings' using errcode='22023';
  end if;
  if p_timezone is null or not exists(select 1 from pg_timezone_names where name=p_timezone)
    or not (p_timezone='UTC' or (position('/' in p_timezone)>0 and p_timezone !~ '^(posix|right)/')
            or (had and p_timezone=s.timezone)) then
    raise exception 'invalid_timezone' using errcode='22023';
  end if;
  if jsonb_typeof(p_windows) is distinct from 'array' then raise exception 'invalid_windows' using errcode='22023'; end if;
  if jsonb_array_length(p_windows)>128 then raise exception 'invalid_windows' using errcode='22023'; end if;
  if p_enabled and jsonb_array_length(p_windows)=0 then raise exception 'windows_required' using errcode='22023'; end if;
  for w in select value from jsonb_array_elements(p_windows) loop
    if jsonb_typeof(w) is distinct from 'object'
      or jsonb_typeof(w->'weekday') is distinct from 'number'
      or jsonb_typeof(w->'start_minute') is distinct from 'number'
      or jsonb_typeof(w->'end_minute') is distinct from 'number'
      or (w->>'weekday') !~ '^[0-9]+$' or (w->>'start_minute') !~ '^[0-9]+$' or (w->>'end_minute') !~ '^[0-9]+$' then
      raise exception 'invalid_windows' using errcode='22023';
    end if;
    begin d:=(w->>'weekday')::int; a:=(w->>'start_minute')::int; b:=(w->>'end_minute')::int;
    exception when numeric_value_out_of_range then raise exception 'invalid_windows' using errcode='22023'; end;
    if d not between 1 and 7 or a not between 0 and 1439 or b not between 0 and 1440 or a=b then
      raise exception 'invalid_windows' using errcode='22023';
    end if;
  end loop;
  if p_mode='auto' then
    if had and s.timezone_mode='auto' and s.timezone_device_id is distinct from p_device_id and not p_take_over then
      if p_timezone is distinct from s.timezone then raise exception 'timezone_control_required' using errcode='42501'; end if;
      controller:=s.timezone_device_id; synced:=s.timezone_synced_at;
    else
      if p_device_id is null then raise exception 'device_required' using errcode='22023'; end if;
      controller:=p_device_id; synced:=clock_timestamp();
    end if;
  else controller:=null; synced:=null;
  end if;
  insert into public.conversation_receive_settings(
    user_id,conversation_id,timezone,enabled,timezone_mode,timezone_device_id,timezone_revision,timezone_synced_at)
    values(me,p_conv,p_timezone,p_enabled,p_mode,controller,case when had then s.timezone_revision+1 else 1 end,synced)
    on conflict (user_id, conversation_id) do update set
      timezone=excluded.timezone, enabled=excluded.enabled, timezone_mode=excluded.timezone_mode,
      timezone_device_id=excluded.timezone_device_id, timezone_revision=excluded.timezone_revision,
      timezone_synced_at=excluded.timezone_synced_at;
  delete from public.conversation_receive_windows where user_id=me and conversation_id=p_conv;
  insert into public.conversation_receive_windows(user_id,conversation_id,weekday,start_minute,end_minute)
    select me,p_conv,(value->>'weekday')::int,(value->>'start_minute')::int,(value->>'end_minute')::int
    from jsonb_array_elements(p_windows);
  perform public._write_receive_template(me,p_enabled,p_windows,p_mode,p_timezone,controller,synced);
  return public._conversation_receive_result(me,p_conv,p_device_id);
end $$;
revoke all on function public.save_my_conversation_receive_settings(uuid,boolean,jsonb,text,text,uuid,bigint,boolean)
  from public, anon;
grant execute on function public.save_my_conversation_receive_settings(uuid,boolean,jsonb,text,text,uuid,bigint,boolean)
  to authenticated;
