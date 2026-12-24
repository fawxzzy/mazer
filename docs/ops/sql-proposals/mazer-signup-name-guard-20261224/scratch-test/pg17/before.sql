-- BEFORE this proposal (run on a database with #903 applied and the guard NOT applied, after seed.sql). Proves the
-- half-made account Zac forbids with REAL inserts into auth.users, then the self-heal call that later raises. Rolled back.
-- Every check raises CHECK_FAILED on a miss and NOTICE CHECK_PASS on a pass.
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

-- 1. Account-site sign-up (no app_namespace) with a blocked typed name: the account is KEPT, no profile, a 22023 failure row.
select pg_temp.case_('before-1 blocked no-namespace', 21, 'r13:Ovt_Nff', null, 'ok', 'user=1 profile=- failures=1');
select pg_temp.chk('before-1 failure row is 22023',
  (select string_agg(sqlstate, ',') from mazer.mazer_register_failures where user_id = pg_temp.uid(21)), '22023');
-- 2. The same account later signs in to Mazer: mazer_ensure_profile (as that user) raises the same refusal.
create function pg_temp.heal(p_id uuid) returns text language plpgsql as $$
declare v_state text;
begin
  perform set_config('request.jwt.claim.sub', p_id::text, true);
  execute 'set local role authenticated';
  begin
    perform mazer.mazer_ensure_profile(p_id, null);
    execute 'reset role';
    return 'healed';
  exception when others then
    v_state := sqlstate;
    execute 'reset role';
    return v_state;
  end;
end $$;
select pg_temp.chk('before-2 ensure_profile raises 22023 for the half-made account', pg_temp.heal(pg_temp.uid(21)), '22023');
select pg_temp.chk('before-2 still no profile', pg_temp.shape(pg_temp.uid(21)), 'user=1 profile=- failures=1');
-- 3. A typed name held only as someone else's Mazer name: today the sign-up succeeds with a generated handle instead.
select pg_temp.case_('before-3 taken no-namespace', 22, 'Shadow', null, 'ok', 'user=1 profile=Mazer-%/generated failures=0');
-- 4. Mazer namespace is already refused by the claim trigger (22023 from the profile trigger): no rows.
select pg_temp.case_('before-4 reserved mazer namespace', 23, 'r13:Nqzva', 'mazer', '22023|%', 'user=0 profile=- failures=0');
rollback;
