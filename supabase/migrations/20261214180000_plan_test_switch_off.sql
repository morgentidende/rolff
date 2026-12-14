-- Security fix 2026-12-14: the plan test switch (free premium upgrade via
-- set_my_plan_test) was still enabled in production. Turn it off and keep it
-- off on fresh installs. Already applied directly in prod on 2026-12-14;
-- this migration makes the repo state match and prevents re-enabling by replay.
update public.app_flags set value = false where key = 'plan_test_switch';
insert into public.app_flags values ('plan_test_switch', false)
  on conflict (key) do update set value = false;
