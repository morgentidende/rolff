-- Pending invitation rows lost WHO they were waiting for once the invitation expired.
--
-- Invitations expire after 72 hours, but the conversation row stays pending for up to
-- 30 days (the invitation can still be renewed, see list_pending_invitations()).
-- pending_invitee, however, was only read from invitations with expires_at > now(),
-- so after three days the e-mail vanished and the row fell back to the generic
-- "Venter på den anden part" / "Waiting for the other party" — several identical,
-- indistinguishable rows when a user had invited more than one person.
--
-- Fix: pending_invitee now comes from the very invitation the row is waiting for
-- (the pi lateral, which already picks that invitation inside the 30-day window),
-- regardless of whether its 72 hours have run out. Both list functions also return
-- the new column pending_invited_at (that invitation's created_at) so the row can
-- show when the invitation was sent: "Invitation sendt 12.12.26 — venter på accept".
-- Nothing else changes: the invitee-facing peek_invitation() is untouched, and a
-- caller's own pending_alias keeps winning over the e-mail in the client.

drop function public.list_my_conversations_v2();
drop function public.list_my_conversations();
create function public.list_my_conversations()
returns table(id uuid, role public.member_role, members int, others jsonb, color text, pending_invitee text,
  pending_invitation_id uuid, pending_alias text, pending_invited_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, m.role,
    (select count(*)::int from memberships x where x.conversation_id=c.id and x.left_at is null),
    coalesce((select jsonb_agg(jsonb_build_object('user_id', o.user_id, 'email', _public_label(o.user_id),
        'alias', (select alias from contact_aliases a where a.owner_id = auth.uid() and a.contact_user_id = o.user_id)) order by o.joined_at)
      from memberships o
      where o.conversation_id = c.id and o.left_at is null and o.user_id <> auth.uid()), '[]'::jsonb),
    (select p.color from conversation_prefs p where p.user_id = auth.uid() and p.conversation_id = c.id),
    pi.invitee_email,
    pi.id,
    (select ia.alias from invitation_aliases ia where ia.invitation_id = pi.id and ia.owner_id = auth.uid()),
    pi.created_at
  from conversations c join memberships m on m.conversation_id=c.id and m.user_id=auth.uid() and m.left_at is null
  left join lateral (
    -- the invitation this row is waiting for: the same one pending_invitation_id comes from,
    -- live or expired within the last 30 days; its e-mail and sent time now follow the row
    select i.id, i.invitee_email, i.created_at from invitations i
     where i.conversation_id = c.id and i.accepted_at is null and i.revoked_at is null
       and i.member_version = c.member_version and i.expires_at > now() - interval '30 days'
       and not exists (select 1 from memberships o where o.conversation_id = c.id and o.left_at is null and o.user_id <> auth.uid())
     order by (i.expires_at > now() and i.invitee_email is not null) desc, i.created_at desc limit 1
  ) pi on true
  order by c.created_at desc
$$;
revoke execute on function public.list_my_conversations() from public, anon;
grant execute on function public.list_my_conversations() to authenticated;

create function public.list_my_conversations_v2()
returns table(id uuid, role public.member_role, members int, others jsonb, color text, pending_invitee text,
  last_at timestamptz, last_body text, last_mine boolean, last_sender_name text, last_att_mime text,
  pending_invitation_id uuid, pending_alias text, left_at timestamptz, pending_invited_at timestamptz)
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
      case when mem.left_at is null then pi.invitee_email else null end,
      lm.created_at, lm.preview, lm.mine, lm.sender_name, lm.att_mime,
      pi.id,
      (select ia.alias from public.invitation_aliases ia where ia.invitation_id = pi.id and ia.owner_id = me),
      mem.left_at,
      pi.created_at
    from public.conversations c
    join lateral (
      select * from public.memberships m
      where m.conversation_id = c.id and m.user_id = me and m.hidden_at is null
      order by (m.left_at is null) desc, m.joined_at desc
      limit 1
    ) mem on true
    left join lateral (
      select i.id, i.invitee_email, i.created_at from public.invitations i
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
