-- A conversation block now stops everyone, including the member who set it.
-- The blocker gets a distinct error (own_block) so the app can tell them to unblock;
-- anyone else still only sees cannot_deliver (nothing about who or when).
create or replace function public._raise_if_conversation_blocked(conv uuid, p_actor uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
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
revoke all on function public._raise_if_conversation_blocked(uuid, uuid) from public, anon, authenticated;
grant execute on function public._raise_if_conversation_blocked(uuid, uuid) to service_role;

create or replace function public._enforce_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._raise_if_conversation_blocked(new.conversation_id, new.sender_id);
  return new;
end $$;

-- Adding a 👍 follows the same rule as sending. Removing one's own 👍 stays allowed.
create or replace function public.toggle_message_thumb(p_message uuid)
returns table(message_id uuid, i_thumbed boolean, thumb_count int)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  conv uuid;
  mem memberships;
  existed boolean;
begin
  if me is null then raise exception 'not_member' using errcode='42501'; end if;
  select m.conversation_id into conv from messages m where m.id = p_message;
  if conv is null then raise exception 'invalid_message' using errcode='42501'; end if;
  select * into mem from memberships where conversation_id = conv and user_id = me and left_at is null;
  if not found then raise exception 'not_member' using errcode='42501'; end if;
  if not exists (
    select 1 from messages m
    where m.id = p_message and m.conversation_id = conv
      and m.created_at >= mem.joined_at and m.created_at >= _retention_cutoff(me)
      and (m.sender_id = me or exists (
        select 1 from message_deliveries d
        where d.message_id = m.id and d.recipient_id = me and d.released_at is not null))
  ) then raise exception 'invalid_message' using errcode='42501'; end if;

  select exists(select 1 from message_reactions r where r.message_id = p_message and r.user_id = me) into existed;
  if existed then
    delete from message_reactions r where r.message_id = p_message and r.user_id = me;
  else
    if mem.role = 'reader' then raise exception 'read_only' using errcode='42501'; end if;
    perform public._raise_if_conversation_blocked(conv, me);
    insert into message_reactions(message_id, user_id, emoji) values (p_message, me, '👍');
  end if;

  return query
    select p_message,
      exists(select 1 from message_reactions r where r.message_id = p_message and r.user_id = me),
      (select count(*)::int from message_reactions r where r.message_id = p_message);
end $$;

-- Editing or resuming a delayed message is a new send and must be refused while blocked.
create or replace function public.update_delayed_message(p_approval uuid, p_sender uuid, p_id uuid, p_body text)
returns table(message_id uuid)
language plpgsql security definer set search_path = public, extensions as $$
declare m messages; h text := encode(digest(p_body,'sha256'),'hex'); ok uuid;
begin
  if char_length(p_body) < 1 or char_length(p_body) > 480 then raise exception 'length' using errcode='22001'; end if;
  select * into m from messages where id=p_id and sender_id=p_sender for update;
  if not found or not public._delayed_pending(p_id) then raise exception 'no_longer_pending' using errcode='P0001'; end if;
  if not exists(select 1 from memberships where conversation_id=m.conversation_id and user_id=p_sender and left_at is null and role <> 'reader')
    then raise exception 'not_member' using errcode='42501'; end if;
  perform public._raise_if_conversation_blocked(m.conversation_id, p_sender);
  update moderation_approvals set consumed_at = clock_timestamp()
   where id=p_approval and sender_id=p_sender and conversation_id=m.conversation_id and body_hash=h
     and consumed_at is null and expires_at > now()
  returning id into ok;
  if ok is null then raise exception 'approval_invalid' using errcode='P0001'; end if;
  update messages
     set body=p_body, body_hash=h, edited_at=clock_timestamp(),
         deliver_after=clock_timestamp() + interval '30 seconds'
   where id=m.id;
  return query select m.id;
end $$;

create or replace function public.resume_held_message(p_approval uuid, p_sender uuid, p_id uuid)
returns table(message_id uuid, due timestamptz)
language plpgsql security definer set search_path = public, extensions as $$
declare m messages; ok uuid; d timestamptz;
begin
  select * into m from messages where id=p_id and sender_id=p_sender for update;
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  if not public._delayed_pending(p_id) then raise exception 'no_longer_pending' using errcode='P0001'; end if;
  if m.deliver_after <> 'infinity'::timestamptz then return query select m.id, m.deliver_after; return; end if;
  if not exists(select 1 from memberships where conversation_id=m.conversation_id and user_id=p_sender and left_at is null and role <> 'reader')
    then raise exception 'not_member' using errcode='42501'; end if;
  perform public._raise_if_conversation_blocked(m.conversation_id, p_sender);
  update moderation_approvals set consumed_at = clock_timestamp()
   where id=p_approval and sender_id=p_sender and conversation_id=m.conversation_id and body_hash=m.body_hash
     and consumed_at is null and expires_at > now()
  returning id into ok;
  if ok is null then raise exception 'approval_invalid' using errcode='P0001'; end if;
  d := clock_timestamp() + interval '30 seconds';
  update messages set deliver_after = d where id=m.id;
  return query select m.id, d;
end $$;

-- "Send now" completes a send, so it is also refused while the conversation is blocked.
create or replace function public.release_delayed_message(p_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid := auth.uid(); m public.messages;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  select * into m from public.messages where id=p_id and sender_id=me for update;
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  if m.deliver_after = 'infinity'::timestamptz then raise exception 'held' using errcode='P0001'; end if;
  perform public._raise_if_conversation_blocked(m.conversation_id, me);
  if m.deliver_after is null
     or exists (select 1 from public.message_deliveries d where d.message_id=m.id and d.released_at is not null) then
    return false;
  end if;
  if m.deliver_after > clock_timestamp() then
    update public.messages set deliver_after = clock_timestamp() where id=m.id;
  end if;
  perform public._release_for(d.recipient_id, false)
    from public.message_deliveries d where d.message_id=m.id and d.released_at is null;
  return true;
end $$;
