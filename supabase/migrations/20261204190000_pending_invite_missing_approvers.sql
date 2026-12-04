-- Pending invitation rows tell existing members who still needs to approve.
-- The list is only returned by list_pending_invitations, which already requires
-- an active membership. peek_invitation is unchanged, so a pending invitee never
-- sees this list (or any conversation content).
drop function if exists public.list_pending_invitations(uuid);
create function public.list_pending_invitations(conv uuid)
returns table(id uuid, role public.member_role, invitee_email text, expires_at timestamptz, consents int, required int,
  i_consented boolean, mine boolean, expired boolean, mail_failed boolean, can_manage boolean, missing_approvers jsonb)
language sql stable security definer set search_path = public as $$
  select i.id, i.role, i.invitee_email, i.expires_at,
    (select count(*)::int from invitation_consents ic join memberships m on m.conversation_id = i.conversation_id and m.user_id = ic.user_id and m.left_at is null
       where ic.invitation_id=i.id and ic.member_version=i.member_version),
    (select count(*)::int from memberships m where m.conversation_id=i.conversation_id and m.left_at is null),
    exists(select 1 from invitation_consents ic where ic.invitation_id=i.id and ic.user_id=auth.uid()),
    i.created_by = auth.uid(),
    i.expires_at <= now(),
    i.mail_failed_at is not null,
    exists(select 1 from memberships m where m.conversation_id = i.conversation_id and m.user_id = auth.uid() and m.left_at is null and m.role = 'parent'),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'label', public._label_for(auth.uid(), m.user_id)
      ) order by m.joined_at, m.user_id)
      from public.memberships m
      where m.conversation_id = i.conversation_id and m.left_at is null
        and not exists (
          select 1 from public.invitation_consents ic
          where ic.invitation_id = i.id and ic.user_id = m.user_id and ic.member_version = i.member_version
        )
    ), '[]'::jsonb)
  from invitations i join conversations c on c.id=i.conversation_id
  where i.conversation_id = conv and public.is_active_member(conv, auth.uid())
    and i.accepted_at is null and i.revoked_at is null and i.member_version = c.member_version
    and i.expires_at > now() - interval '30 days'
$$;

revoke execute on function public.list_pending_invitations(uuid) from public, anon, authenticated;
grant execute on function public.list_pending_invitations(uuid) to authenticated;
