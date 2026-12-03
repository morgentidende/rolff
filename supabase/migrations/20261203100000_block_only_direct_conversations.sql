-- Conversation blocks are only for 1:1 chats (exactly two active members), like WhatsApp groups.
-- Invitations to a blocked conversation are refused, so a third party cannot join and outrun the block.
-- Existing blocks on conversations that no longer have exactly two active members are cleared once.

create or replace function public._active_member_count(conv uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from memberships where conversation_id = conv and left_at is null;
$$;

create or replace function public._raise_if_not_direct_conversation(conv uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public._active_member_count(conv) is distinct from 2 then
    raise exception 'not_direct' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public._active_member_count(uuid), public._raise_if_not_direct_conversation(uuid) from public, anon, authenticated;

create or replace function public.block_conversation(conv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_active_member(conv, auth.uid()) then raise exception 'not_member' using errcode='42501'; end if;
  perform public._raise_if_not_direct_conversation(conv);
  insert into conversation_blocks(conversation_id, user_id) values (conv, auth.uid()) on conflict do nothing;
end $$;

revoke execute on function public.block_conversation(uuid) from public, anon;
grant execute on function public.block_conversation(uuid) to authenticated;

create or replace function public._enforce_direct_conversation_block()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._raise_if_not_direct_conversation(new.conversation_id);
  return new;
end;
$$;

revoke all on function public._enforce_direct_conversation_block() from public, anon, authenticated;

drop trigger if exists conversation_blocks_direct on public.conversation_blocks;
create trigger conversation_blocks_direct
  before insert on public.conversation_blocks
  for each row execute function public._enforce_direct_conversation_block();

-- New invitations, and reissuing a link, are refused while any active member has blocked.
-- Revoking or marking an invitation accepted is still allowed (accept is stopped on memberships).
create or replace function public._enforce_invitation_not_blocked()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.token_hash is distinct from old.token_hash) then
    perform public._raise_if_conversation_blocked(new.conversation_id, auth.uid());
  end if;
  return new;
end;
$$;

revoke all on function public._enforce_invitation_not_blocked() from public, anon, authenticated;

drop trigger if exists invitations_not_while_blocked on public.invitations;
create trigger invitations_not_while_blocked
  before insert or update on public.invitations
  for each row execute function public._enforce_invitation_not_blocked();

-- Accepting (or rejoining) is refused while the conversation is blocked. The joiner is never
-- the blocker, so the error is the neutral cannot_deliver and reveals nothing.
create or replace function public._enforce_membership_not_blocked()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.left_at is null and (tg_op = 'INSERT' or old.left_at is not null) then
    perform public._raise_if_conversation_blocked(new.conversation_id, new.user_id);
  end if;
  return new;
end;
$$;

revoke all on function public._enforce_membership_not_blocked() from public, anon, authenticated;

drop trigger if exists memberships_not_while_blocked on public.memberships;
create trigger memberships_not_while_blocked
  before insert or update of left_at on public.memberships
  for each row execute function public._enforce_membership_not_blocked();

delete from public.conversation_blocks b
 where public._active_member_count(b.conversation_id) is distinct from 2;
