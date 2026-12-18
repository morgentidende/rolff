-- Modtagetider: fast tidszone fjernes — tiderne følger altid enhedens tidszone.
--
-- Hvad der sker med en gemt fast tidszone (vigtigt, ingen stille ændring):
-- * Rækker med timezone_mode='fixed' ændres til 'auto', men den gemte zone og
--   vinduerne røres IKKE, og der sættes ingen controller endnu
--   (timezone_device_id forbliver null). Leveringen (in_receive_window) bruger
--   derfor fortsat den hidtil gemte zone, indtil brugerens enhed næste gang
--   åbner appen.
-- * Første enhed, der derefter synkroniserer (appen synkroniserer ved åbning),
--   overtager rækken: sync-funktionerne nedenfor "claimer" rækker uden
--   controller og erstatter den gemte zone med enhedens zone. Fra det
--   tidspunkt tolkes modtagetiderne i enhedens tidszone.
-- * Gemninger med p_mode='fixed' (gamle app-versioner) behandles fremover
--   som 'auto' med den gemmende enhed som controller.
-- * En gemning/synkronisering fra en enhed kan claime en række uden
--   controller; en række, der allerede har en ANDEN controller, kræver
--   fortsat eksplicit overtagelse (timezone_control_required / not_controller).

alter table public.receive_settings drop constraint receive_timezone_controller;
alter table public.receive_settings add constraint receive_timezone_controller
  check (timezone_mode = 'auto' or timezone_device_id is null);
alter table public.conversation_receive_settings drop constraint conversation_receive_timezone_controller;
alter table public.conversation_receive_settings add constraint conversation_receive_timezone_controller
  check (timezone_mode = 'auto' or timezone_device_id is null);
alter table public.receive_settings alter column timezone_mode set default 'auto';
alter table public.conversation_receive_settings alter column timezone_mode set default 'auto';
update public.receive_settings set timezone_mode='auto' where timezone_mode='fixed';
update public.conversation_receive_settings set timezone_mode='auto' where timezone_mode='fixed';

create or replace function public.save_my_receive_settings(p_enabled boolean,p_windows jsonb,p_mode text,p_timezone text,p_device_id uuid,p_expected_revision bigint,p_take_over boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); s public.receive_settings; had boolean; controller uuid; synced timestamptz; w jsonb; d int; a int; b int;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  -- Shared release locks are mutually compatible even for conversations with many
  -- recipients. Settings updates take one exclusive lock, including for missing rows.
  perform pg_advisory_xact_lock(hashtextextended('rolff:receive:'||me::text,0));
  select * into s from public.receive_settings where user_id=me for update; had:=found;
  if p_expected_revision is distinct from (case when had then s.timezone_revision else 0 end) then raise exception 'settings_conflict' using errcode='40001'; end if;
  if p_enabled is null or p_mode is null or p_mode not in ('auto','fixed') or p_take_over is null then raise exception 'invalid_settings' using errcode='22023'; end if;
  p_mode:='auto'; -- Fast tidszone er fjernet: enhver gemning følger enhedens tidszone.
  if p_timezone is null or not exists(select 1 from pg_timezone_names where name=p_timezone) or not (p_timezone='UTC' or (position('/' in p_timezone)>0 and p_timezone !~ '^(posix|right)/') or (had and p_timezone=s.timezone)) then raise exception 'invalid_timezone' using errcode='22023'; end if;
  if jsonb_typeof(p_windows) is distinct from 'array' then raise exception 'invalid_windows' using errcode='22023'; end if;
  if jsonb_array_length(p_windows)>128 then raise exception 'invalid_windows' using errcode='22023'; end if;
  if p_enabled and jsonb_array_length(p_windows)=0 then raise exception 'windows_required' using errcode='22023'; end if;
  for w in select value from jsonb_array_elements(p_windows) loop
    if jsonb_typeof(w) is distinct from 'object' or jsonb_typeof(w->'weekday') is distinct from 'number' or jsonb_typeof(w->'start_minute') is distinct from 'number' or jsonb_typeof(w->'end_minute') is distinct from 'number' or (w->>'weekday') !~ '^[0-9]+$' or (w->>'start_minute') !~ '^[0-9]+$' or (w->>'end_minute') !~ '^[0-9]+$' then raise exception 'invalid_windows' using errcode='22023'; end if;
    begin d:=(w->>'weekday')::int; a:=(w->>'start_minute')::int; b:=(w->>'end_minute')::int; exception when numeric_value_out_of_range then raise exception 'invalid_windows' using errcode='22023'; end;
    if d not between 1 and 7 or a not between 0 and 1439 or b not between 0 and 1440 or a=b then raise exception 'invalid_windows' using errcode='22023'; end if;
  end loop;
  if p_mode='auto' then
    if had and s.timezone_mode='auto' and s.timezone_device_id is not null and s.timezone_device_id is distinct from p_device_id and not p_take_over then
      -- Another device may edit the windows without silently taking over the zone.
      if p_timezone is distinct from s.timezone then raise exception 'timezone_control_required' using errcode='42501'; end if;
      controller:=s.timezone_device_id; synced:=s.timezone_synced_at;
    else
      if p_device_id is null then raise exception 'device_required' using errcode='22023'; end if;
      controller:=p_device_id; synced:=clock_timestamp();
    end if;
  else controller:=null; synced:=null;
  end if;
  insert into public.receive_settings(user_id,timezone,enabled,timezone_mode,timezone_device_id,timezone_revision,timezone_synced_at)
    values(me,p_timezone,p_enabled,p_mode,controller,case when had then s.timezone_revision+1 else 1 end,synced)
    on conflict(user_id) do update set timezone=excluded.timezone,enabled=excluded.enabled,timezone_mode=excluded.timezone_mode,timezone_device_id=excluded.timezone_device_id,timezone_revision=excluded.timezone_revision,timezone_synced_at=excluded.timezone_synced_at;
  delete from public.receive_windows where user_id=me;
  insert into public.receive_windows(user_id,weekday,start_minute,end_minute)
    select me,(value->>'weekday')::int,(value->>'start_minute')::int,(value->>'end_minute')::int from jsonb_array_elements(p_windows);
  return public._receive_timezone_result(me,p_device_id);
end $$;
revoke all on function public.save_my_receive_settings(boolean,jsonb,text,text,uuid,bigint,boolean) from public,anon;
grant execute on function public.save_my_receive_settings(boolean,jsonb,text,text,uuid,bigint,boolean) to authenticated;

create or replace function public.save_my_conversation_receive_settings(
  p_conv uuid, p_enabled boolean, p_windows jsonb, p_mode text, p_timezone text,
  p_device_id uuid, p_expected_revision bigint, p_take_over boolean default false
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); s public.conversation_receive_settings; had boolean;
  controller uuid; synced timestamptz; w jsonb; d int; a int; b int;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  if not public.is_active_member(p_conv, me) then raise exception 'not_member' using errcode='42501'; end if;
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
  p_mode:='auto'; -- Fast tidszone er fjernet: enhver gemning følger enhedens tidszone.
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
    if had and s.timezone_mode='auto' and s.timezone_device_id is not null and s.timezone_device_id is distinct from p_device_id and not p_take_over then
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

create or replace function public.sync_my_receive_timezone(p_timezone text,p_device_id uuid,p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); s public.receive_settings;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rolff:receive:'||me::text,0));
  select * into s from public.receive_settings where user_id=me for update;
  if not found then raise exception 'receive_settings_missing' using errcode='22023'; end if;
  if s.timezone_mode<>'auto' or p_device_id is null or (s.timezone_device_id is not null and s.timezone_device_id is distinct from p_device_id) then raise exception 'timezone_not_controller' using errcode='42501'; end if;
  if p_expected_revision is distinct from s.timezone_revision then raise exception 'settings_conflict' using errcode='40001'; end if;
  if p_timezone is null or not exists(select 1 from pg_timezone_names where name=p_timezone) or not (p_timezone='UTC' or (position('/' in p_timezone)>0 and p_timezone !~ '^(posix|right)/') or p_timezone=s.timezone) then raise exception 'invalid_timezone' using errcode='22023'; end if;
  update public.receive_settings set timezone=p_timezone,timezone_device_id=p_device_id,timezone_revision=timezone_revision+1,timezone_synced_at=clock_timestamp() where user_id=me;
  return public._receive_timezone_result(me,p_device_id);
end $$;
revoke all on function public.sync_my_receive_timezone(text,uuid,bigint) from public,anon;
grant execute on function public.sync_my_receive_timezone(text,uuid,bigint) to authenticated;

create or replace function public.sync_my_conversation_receive_timezone(
  p_conv uuid, p_timezone text, p_device_id uuid, p_expected_revision bigint
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); s public.conversation_receive_settings;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  if not public.is_active_member(p_conv, me) then raise exception 'not_member' using errcode='42501'; end if;
  if p_timezone is null or not exists(select 1 from pg_timezone_names where name=p_timezone)
    or not (p_timezone='UTC' or (position('/' in p_timezone)>0 and p_timezone !~ '^(posix|right)/')) then
    raise exception 'invalid_timezone' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rolff:receive:'||me::text,0));
  select * into s from public.conversation_receive_settings
    where user_id=me and conversation_id=p_conv for update;
  if not found then raise exception 'receive_settings_missing' using errcode='22023'; end if;
  if p_expected_revision is distinct from s.timezone_revision then raise exception 'settings_conflict' using errcode='40001'; end if;
  if s.timezone_mode is distinct from 'auto' or (s.timezone_device_id is not null and s.timezone_device_id is distinct from p_device_id) then
    raise exception 'timezone_not_controller' using errcode='42501';
  end if;
  update public.conversation_receive_settings
    set timezone=p_timezone, timezone_device_id=p_device_id, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and conversation_id=p_conv;
  update public.receive_settings
    set timezone=p_timezone, timezone_device_id=p_device_id, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and timezone_mode='auto' and (timezone_device_id is not distinct from p_device_id or timezone_device_id is null);
  return public._conversation_receive_result(me,p_conv,p_device_id);
end $$;
revoke all on function public.sync_my_conversation_receive_timezone(uuid,text,uuid,bigint) from public, anon;
grant execute on function public.sync_my_conversation_receive_timezone(uuid,text,uuid,bigint) to authenticated;

create or replace function public.sync_my_conversation_receive_timezones(p_timezone text, p_device_id uuid)
returns int language plpgsql security definer set search_path = pg_catalog, public as $$
declare me uuid:=auth.uid(); n int; c int;
begin
  if me is null then raise exception 'unauthenticated' using errcode='42501'; end if;
  if p_device_id is null or p_timezone is null or not exists(select 1 from pg_timezone_names where name=p_timezone)
    or not (p_timezone='UTC' or (position('/' in p_timezone)>0 and p_timezone !~ '^(posix|right)/')) then
    raise exception 'invalid_timezone' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rolff:receive:'||me::text,0));
  -- Rows converted from a fixed timezone have no controller yet: this device claims
  -- them and their stored zone becomes this device's zone.
  update public.conversation_receive_settings
    set timezone_device_id=p_device_id, timezone=p_timezone, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and timezone_mode='auto' and timezone_device_id is null;
  get diagnostics n = row_count;
  update public.receive_settings
    set timezone_device_id=p_device_id, timezone=p_timezone, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and timezone_mode='auto' and timezone_device_id is null;
  update public.conversation_receive_settings
    set timezone=p_timezone, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and timezone_mode='auto' and timezone_device_id is not distinct from p_device_id
      and timezone is distinct from p_timezone;
  get diagnostics c = row_count; n = n + c;
  update public.receive_settings
    set timezone=p_timezone, timezone_revision=timezone_revision+1, timezone_synced_at=clock_timestamp()
    where user_id=me and timezone_mode='auto' and timezone_device_id is not distinct from p_device_id
      and timezone is distinct from p_timezone;
  return n;
end $$;
revoke all on function public.sync_my_conversation_receive_timezones(text,uuid) from public, anon;
grant execute on function public.sync_my_conversation_receive_timezones(text,uuid) to authenticated;
