-- A withdrawn invitation must say so to the invitee: "[inviter] har aflyst sin invitation."
--
-- Withdrawing already works server-side (cancel_pending_invitation() for a conversation that
-- only waits, decline_invitation() when the sender stops their own invitation in a live one):
-- both revoke the invitation, and accept_invitation() then refuses it. But peek_invitation()
-- returned no row for a revoked invitation, so the invitee landing on the link only saw the
-- generic "invalid, expired or already used" — indistinguishable from a typo'd link.
--
-- peek_invitation() now also returns a row for an invitation the SENDER withdrew, with the new
-- column withdrawn = true, so the landing page can show "[inviter e-mail] har aflyst sin
-- invitation." Withdrawn means: revoked, never accepted, and declined_by = created_by (the
-- sender stopped their own invitation). A rejection by another member (declined_by is that
-- member, not the sender) and plain expiry keep returning no row, exactly as before.
-- The inviter label is _public_label(created_by), i.e. the sender's e-mail, as everywhere else.
drop function public.peek_invitation(text);
create function public.peek_invitation(p_token text)
returns table(inviter_email text, invitee_email text, expires_at timestamptz, withdrawn boolean)
language sql stable security definer set search_path = public, extensions as $$
  select _public_label(i.created_by), i.invitee_email, i.expires_at,
    i.revoked_at is not null as withdrawn
  from invitations i
  where i.token_hash = digest(p_token,'sha256') and i.accepted_at is null
    and ((i.revoked_at is null and i.expires_at > now())
      or (i.revoked_at is not null and i.declined_by = i.created_by))
  order by i.revoked_at is not null
  limit 1
$$;
revoke execute on function public.peek_invitation(text) from public, anon, authenticated;
grant execute on function public.peek_invitation(text) to anon, authenticated;
