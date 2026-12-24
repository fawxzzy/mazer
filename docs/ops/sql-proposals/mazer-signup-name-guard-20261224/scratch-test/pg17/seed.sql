-- Seed run after the clone, BEFORE the apply, as the runner (postgres), on a database that already has #903 applied.
-- Every row is a REAL insert into auth.users with sign-up metadata, so the live triggers (account guard, Mazer claim,
-- register_new_user, sync) fire exactly as they do for a sign-up. Refused names are rot13-encoded and decoded here.
create function pg_temp.rot13(p text) returns text language sql immutable as $$
  select pg_catalog.translate(p, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    'NOPQRSTUVWXYZABCDEFGHIJKLMnopqrstuvwxyzabcdefghijklm') $$;

-- s1: good name, account-site style (no app_namespace)
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', '{"username":"Zed.Seed","display_name":"Zed Seed"}');
-- s2: good name, Mazer namespace
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a2', '{"username":"Neo.Seed","display_name":"Neo.Seed","app_namespace":"mazer"}');
-- s3: signs up as Shadowtmp, then the profile is renamed to Shadow (a name held ONLY in mazer_profiles, not in metadata)
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a3', '{"username":"Shadowtmp","display_name":"Shadowtmp"}');
alter table mazer.mazer_profiles disable trigger user;
update mazer.mazer_profiles set username = 'Shadow' where user_id = '00000000-0000-0000-0000-0000000000a3';
alter table mazer.mazer_profiles enable trigger user;
-- s4: no typed name (OAuth-like): keeps a generated handle
insert into auth.users (id, raw_app_meta_data, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a4', '{"provider":"google"}', '{}');
-- CONTROL: the half-made account. A blocked typed name on the account site with #903 only: the auth row stays, the
-- profile trigger refuses, register_new_user swallows 22023 and logs mazer_register_failures.
insert into auth.users (id, raw_user_meta_data)
select '00000000-0000-0000-0000-0000000000c1'::uuid,
       jsonb_build_object('username', pg_temp.rot13('Shpx.Eha'), 'display_name', 'Control');
