-- Run as supabase_auth_admin (the role Auth signs users up with) AFTER the apply: the SECURITY DEFINER guard must run under
-- that role, a blocked name is refused and a good name signs up. Rolled back.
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
select pg_temp.chk('auth-admin identity', current_user::text, 'supabase_auth_admin');
-- the auth role has no read access to the Mazer tables, so rows are counted on auth.users only
select pg_temp.chk('aa-1 blocked refused for the auth role',
  pg_temp.signup(pg_temp.uid(1), jsonb_build_object('username', pg_temp.rot13('Ovt_Nff'), 'display_name', 'x')), '22023|MAZER_SIGNUP_NAME_BLOCKED|reason=blocked');
select pg_temp.chk('aa-1 no auth row', (select count(*)::text from auth.users where id = pg_temp.uid(1)), '0');
select pg_temp.chk('aa-2 good name signs up for the auth role', pg_temp.signup(pg_temp.uid(2), '{"username":"Auth.Ok","display_name":"Auth.Ok"}'), 'ok');
select pg_temp.chk('aa-2 auth row', (select count(*)::text from auth.users where id = pg_temp.uid(2)), '1');
rollback;
