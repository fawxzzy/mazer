-- Behaviour + catalog checks for apply.sql, run by `scratch-pg.mjs pair --check` after the apply as the runner role
-- (postgres, NOT a superuser). Every sign-up is a REAL insert into auth.users (hook first, like Auth). Raises CHECK_FAILED
-- on a miss and NOTICE CHECK_PASS on a pass; the whole file is rolled back. Seed: a1 Zed.Seed, a2 Neo.Seed (mazer
-- namespace), a3 Shadowtmp renamed to profile Shadow, a4 OAuth-like, c1 the half-made control from before the apply.
-- Names stay rot13-encoded (r13:...); a miss is reported by case label only.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.rot13(p text) returns text language sql immutable as $$
  select pg_catalog.translate(p, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    'NOPQRSTUVWXYZABCDEFGHIJKLMnopqrstuvwxyzabcdefghijklm') $$;
create function pg_temp.uid(p_n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000d' || lpad(p_n::text, 4, '0'))::uuid $$;
-- One sign-up the way Auth does it: the before-user-created hook first (its error stops the sign-up), then a REAL insert
-- into auth.users with the metadata. Returns 'ok' or 'hook|code|message' or 'sqlstate|message|detail'.
create function pg_temp.signup(p_id uuid, p_meta jsonb, p_app jsonb default null, p_anon boolean default false)
returns text language plpgsql as $$
declare
  v_hook jsonb := mazer.mazer_before_user_created(jsonb_build_object('user', jsonb_build_object('user_metadata', p_meta)));
  v_detail text;
begin
  if v_hook ? 'error' then
    return 'hook|' || (v_hook -> 'error' ->> 'http_code') || '|' || (v_hook -> 'error' ->> 'message');
  end if;
  begin
    insert into auth.users (id, raw_app_meta_data, raw_user_meta_data, is_anonymous) values (p_id, p_app, p_meta, p_anon);
    return 'ok';
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    return sqlstate || '|' || sqlerrm || '|' || coalesce(v_detail, '');
  end;
end $$;
create function pg_temp.shape(p_id uuid) returns text language sql as $$
  select 'user=' || (select count(*) from auth.users where id = p_id)
    || ' profile=' || coalesce((select username || '/' || username_origin from mazer.mazer_profiles where user_id = p_id), '-')
    || ' failures=' || (select count(*) from mazer.mazer_register_failures where user_id = p_id) $$;
create function pg_temp.chk(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected and p_actual not like p_expected then
    raise exception 'CHECK_FAILED % actual=[%] expected=[%]', p_label, p_actual, p_expected;
  end if;
  raise notice 'CHECK_PASS %', p_label;
end $$;
-- Runs one sign-up and checks the outcome and the rows it left behind. A name written r13:<text> is rot13-decoded here, so no file spells a refused word.
create function pg_temp.case_(p_label text, p_n integer, p_username text, p_ns text, p_expect text, p_shape text,
  p_anon boolean default false, p_display_same boolean default true)
returns void language plpgsql as $$
declare
  v_name text := case when p_username like 'r13:%' then pg_temp.rot13(substr(p_username, 5)) else p_username end;
  v_meta jsonb := '{}'::jsonb;
begin
  if v_name is not null then
    v_meta := jsonb_build_object('username', v_name) || case when p_display_same then jsonb_build_object('display_name', v_name) else '{}'::jsonb end;
  end if;
  if p_ns is not null then v_meta := v_meta || jsonb_build_object('app_namespace', p_ns); end if;
  perform pg_temp.chk(p_label || ' outcome', pg_temp.signup(pg_temp.uid(p_n), v_meta, null, p_anon), p_expect);
  perform pg_temp.chk(p_label || ' rows', pg_temp.shape(pg_temp.uid(p_n)), p_shape);
end $$;

-- Refused: the whole sign-up, nothing left behind (no auth row, no identity, no profile, no failure row).
select pg_temp.case_('01 blocked, account site', 1, 'r13:Ovt_Nff', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked', 'user=0 profile=- failures=0');
select pg_temp.case_('02 reserved, account site', 2, 'r13:Nqzva', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=reserved', 'user=0 profile=- failures=0');
select pg_temp.case_('03 length 1', 3, 'a', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=length', 'user=0 profile=- failures=0');
select pg_temp.case_('04 length 16', 4, 'abcdefghijklmnop', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=length', 'user=0 profile=- failures=0');
select pg_temp.case_('05 charset', 5, 'bad name', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=charset', 'user=0 profile=- failures=0');
select pg_temp.case_('06 no letter', 6, '123456', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=letter', 'user=0 profile=- failures=0');
select pg_temp.case_('07 taken as a Mazer profile name (case-insensitive)', 7, 'shadow', null, '23505|MAZER_SIGNUP_USERNAME_TAKEN|reason=taken', 'user=0 profile=- failures=0');
select pg_temp.case_('08 taken as account metadata: the hook answers 409 first, unchanged', 8, 'zed.seed', null, 'hook|409|ACCOUNT_USERNAME_TAKEN', 'user=0 profile=- failures=0');
select pg_temp.case_('09 blocked, Mazer namespace', 9, 'r13:Ovt_Nff', 'mazer', '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked', 'user=0 profile=- failures=0');
select pg_temp.case_('10 blocked, other namespace', 10, 'r13:Ovt_Nff', 'fitness', '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked', 'user=0 profile=- failures=0');
select pg_temp.case_('11 blocked with padding (trimmed like the writers do)', 11, 'r13:  Ovt_Nff  ', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked', 'user=0 profile=- failures=0');
select pg_temp.case_('12 blocked, display name differs', 12, 'r13:Ovt_Nff', null, '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked', 'user=0 profile=- failures=0', false, false);
select pg_temp.case_('13 taken, Mazer namespace: the hook says 409 first, unchanged', 13, 'Shadow', 'mazer', 'hook|409|MAZER_SIGNUP_USERNAME_TAKEN', 'user=0 profile=- failures=0');

-- Allowed: sign up exactly as before.
select pg_temp.case_('21 good name, account site', 21, 'Fresh.A', null, 'ok', 'user=1 profile=Fresh.A/claimed failures=0');
select pg_temp.case_('22 good name with padding', 22, '  Zed.Q  ', null, 'ok', 'user=1 profile=Zed.Q/claimed failures=0');
select pg_temp.case_('23 no typed name', 23, null, null, 'ok', 'user=1 profile=Mazer-%/generated failures=0');
select pg_temp.case_('24 empty typed name', 24, '', null, 'ok', 'user=1 profile=Mazer-%/generated failures=0');
select pg_temp.case_('25 spaces only', 25, '   ', null, 'ok', 'user=1 profile=Mazer-%/generated failures=0');
select pg_temp.case_('26 handle-shaped name Mazer-123456 (never saved as typed)', 26, 'Mazer-123456', null, 'ok', 'user=1 profile=Mazer-%/generated failures=0');
select pg_temp.case_('27 anonymous user with a blocked name', 27, 'r13:Ovt_Nff', null, 'ok', 'user=1 profile=- failures=0', true);
select pg_temp.case_('28 good name, Mazer namespace', 28, 'Neo.Two', 'mazer', 'ok', 'user=1 profile=Neo.Two/claimed failures=0');
select pg_temp.case_('29 no typed name, Mazer namespace', 29, null, 'mazer', 'ok', 'user=1 profile=Mazer-%/generated failures=0');
select pg_temp.chk('30 OAuth-like sign-up (provider only)',
  pg_temp.signup(pg_temp.uid(30), '{}'::jsonb, '{"provider":"google"}'::jsonb), 'ok');
select pg_temp.chk('30 rows', pg_temp.shape(pg_temp.uid(30)), 'user=1 profile=Mazer-%/generated failures=0');

-- Existing rows and other statements are untouched.
select pg_temp.chk('41 the half-made control from before the apply is unchanged', pg_temp.shape('00000000-0000-0000-0000-0000000000c1'), 'user=1 profile=- failures=1');
create function pg_temp.upd() returns text language plpgsql as $$
begin
  update auth.users set raw_user_meta_data = jsonb_build_object('username', pg_temp.rot13('Shpx.Eha')) where id = '00000000-0000-0000-0000-0000000000c1';
  return 'ok';
exception when others then return sqlstate || '|' || sqlerrm;
end $$;
select pg_temp.chk('42 a metadata update on an existing user is never judged (INSERT-only trigger)', pg_temp.upd(), 'ok');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.chk('43 account delete still cascades (profile gone)', pg_temp.shape('00000000-0000-0000-0000-0000000000a1'), 'user=0 profile=- failures=0');
select pg_temp.chk('44 seeded profile names survive', (select string_agg(username, ',' order by username) from mazer.mazer_profiles
  where user_id in ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3')), 'Neo.Seed,Shadow');

-- Catalog.
select pg_temp.chk('51 function: definer, owner postgres, empty search_path',
  (select p.prosecdef::text || '/' || pg_get_userbyid(p.proowner) || '/' || coalesce(p.proconfig::text, '-') from pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_signup_name_guard()')), 'true/postgres/{"search_path=\"\""}');
select pg_temp.chk('52 ACL: only auth admin may execute',
  has_function_privilege('anon', 'mazer.mazer_signup_name_guard()', 'execute')::text || has_function_privilege('authenticated', 'mazer.mazer_signup_name_guard()', 'execute')::text
  || has_function_privilege('service_role', 'mazer.mazer_signup_name_guard()', 'execute')::text || has_function_privilege('supabase_auth_admin', 'mazer.mazer_signup_name_guard()', 'execute')::text,
  'falsefalsefalsetrue');
select pg_temp.chk('53 trigger: AFTER INSERT row, enabled, first of its kind by name',
  (select string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_trigger t
    where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal and (t.tgtype & 2) = 0 and (t.tgtype & 4) = 4),
  'mazer_check_signup_name_after_insert,mazer_claim_signup_username_after_insert,mazer_register_user_after_insert,sync_username_signin_index');
rollback;
