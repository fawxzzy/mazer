-- Scratch stub for the sign-up name guard, run by `scratch-pg.mjs build --extra` as the runner role (postgres, NOT a
-- superuser), BEFORE the #903 apply.sql (docs/ops/sql-proposals/mazer-minage-names-20261219/apply.sql), which the build
-- applies next, so every pair run starts from "#903 applied, this proposal not applied".
--
-- Sources:
--  * mazer.mazer_profiles, mazer_enforce_username_origin, mazer_protect_leaderboard_hidden, mazer_set_username,
--    mazer_username_changes, mazer_throttle_username_change: copied unchanged from the #903 stub
--    (mazer-minage-names-20261219/scratch-test/pg17/app-stub.sql; its sources are listed there). The unique index
--    mazer_profiles_username_unique_idx and the three profile triggers match the live read of 2026-12-24.
--  * LIVE bodies, read 2026-12-24 read-only (pg_proc.prosrc through the read-only wrapper) and pasted byte for byte
--    (LF; live has no CR): mazer_claim_signup_username (md5 fa185d0a...), mazer_register_new_user (81a17b13...),
--    mazer_register_profile_for (07ded06f...), mazer_ensure_profile (d5f3f7b5...), account_private.guard_username_claim
--    (3bc03705...). preimage-absence.sql re-reads these md5s; on this stub they read true, so the bytes are the same.
--    Owner postgres, SECURITY DEFINER, search_path and the ACLs as read live (2026-12-11 pack and 2026-12-24 read).
--    Installed from the live pg_get_functiondef text as is: mazer.mazer_before_user_created (the Auth hook; it lives
--    in schema mazer, not public) and account_private.username_claim_normalize.
--  * The four triggers on auth.users: names, timing, events and functions as read live 2026-12-24.
--  * STAND-INS (live body not installed): mazer_generated_username (live uses a vault key), mazer.mazer_register_failures
--    (the columns mazer_register_new_user writes), account_private.sync_username_signin_index (a no-op; the live body
--    maintains a private sign-in lookup table, fires after every Mazer trigger and writes nothing the guard reads).
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role, supabase_auth_admin;

create table mazer.mazer_profiles (
  user_id uuid not null,
  display_name text,
  selected_control_mode text not null default 'stick',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision bigint not null default 0,
  username text not null,
  username_origin text not null,
  leaderboard_hidden boolean not null default false,
  constraint mazer_profiles_pkey primary key (user_id),
  constraint mazer_profiles_user_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  check (display_name is null or char_length(display_name) <= 64),
  check (revision >= 0),
  check (selected_control_mode = any (array['stick', 'arrows'])),
  check (jsonb_typeof(settings) = 'object'),
  check (username is null or (char_length(username) >= 2 and char_length(username) <= 15 and username ~ '^[a-zA-Z0-9._-]+$')),
  check (username_origin = any (array['generated', 'claimed']))
);
create unique index mazer_profiles_username_unique_idx on mazer.mazer_profiles (lower(username)) where username is not null;
alter table mazer.mazer_profiles enable row level security;
alter table mazer.mazer_profiles force row level security;
revoke all on mazer.mazer_profiles from public;
grant select, insert, update on mazer.mazer_profiles to authenticated;
grant select (username) on mazer.mazer_profiles to supabase_auth_admin;
create policy mazer_profiles_owner_insert_r001 on mazer.mazer_profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy mazer_profiles_owner_select_r001 on mazer.mazer_profiles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy mazer_profiles_owner_update_r001 on mazer.mazer_profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Mazer Auth hook can inspect usernames" on mazer.mazer_profiles for select to supabase_auth_admin
  using (true);

create function mazer.mazer_enforce_username_origin() returns trigger language plpgsql set search_path = '' as $live$
begin
  if new.username is distinct from old.username then
    new.username_origin := 'claimed';
  else
    new.username_origin := old.username_origin;
  end if;
  return new;
end;
$live$;

create function mazer.mazer_protect_leaderboard_hidden() returns trigger language plpgsql set search_path = '' as $live$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.leaderboard_hidden := false;
    else
      new.leaderboard_hidden := old.leaderboard_hidden;
    end if;
  end if;
  return new;
end;
$live$;

create function mazer.mazer_set_username(p_expected_user_id uuid, p_username text) returns text language plpgsql
security definer set search_path = '' as $live$
declare
  v_user_id uuid := (select auth.uid());
  v_username text := pg_catalog.btrim(p_username);
  v_saved text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_set_username account mismatch' using errcode = '28000';
  end if;

  if v_username is null
    or pg_catalog.char_length(v_username) not between 2 and 15
    or v_username !~ '^[a-zA-Z0-9._-]+$'
  then
    raise exception 'MAZER_USERNAME_INVALID' using errcode = '22023';
  end if;

  update mazer.mazer_profiles p
  set
    username = v_username,
    display_name = v_username,
    updated_at = pg_catalog.clock_timestamp()
  where p.user_id = v_user_id
  returning p.username into v_saved;

  if not found then
    raise exception 'MAZER_PROFILE_MISSING' using errcode = 'P0002';
  end if;

  return v_saved;
end;
$live$;

revoke all on function mazer.mazer_enforce_username_origin() from public;
revoke all on function mazer.mazer_protect_leaderboard_hidden() from public;
revoke all on function mazer.mazer_set_username(uuid, text) from public, anon;
grant execute on function mazer.mazer_set_username(uuid, text) to authenticated;
create trigger mazer_enforce_username_origin_before_update before update of username, username_origin on mazer.mazer_profiles
  for each row execute function mazer.mazer_enforce_username_origin();
create trigger mazer_protect_leaderboard_hidden_before_write before insert or update on mazer.mazer_profiles
  for each row execute function mazer.mazer_protect_leaderboard_hidden();

create table mazer.mazer_username_changes (
  user_id uuid not null,
  changed_at timestamptz not null,
  constraint mazer_username_changes_pkey primary key (user_id, changed_at),
  constraint mazer_username_changes_user_fkey foreign key (user_id)
    references mazer.mazer_profiles (user_id) on delete cascade
);
alter table mazer.mazer_username_changes enable row level security;
revoke all on table mazer.mazer_username_changes from public, anon, authenticated, service_role;

create function mazer.mazer_throttle_username_change() returns trigger language plpgsql security definer
set search_path = '' as $fn$
declare
  c_day_limit constant integer := 1;
  c_week_limit constant integer := 3;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_day_edge timestamptz;
  v_week_edge timestamptz;
  v_retry_day integer := 0;
  v_retry_week integer := 0;
  v_retry integer;
begin
  if new.username is not distinct from old.username then
    return new;
  end if;
  if (select auth.uid()) is null then
    return new;
  end if;
  if old.username_origin = 'generated' then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_username_change:' || old.user_id::text, 0));
  select c.changed_at into v_day_edge from mazer.mazer_username_changes c
  where c.user_id = old.user_id order by c.changed_at desc offset (c_day_limit - 1) limit 1;
  if v_day_edge is not null and v_day_edge > v_now - interval '24 hours' then
    v_retry_day := pg_catalog.ceil(extract(epoch from (v_day_edge + interval '24 hours' - v_now)))::integer;
  end if;
  select c.changed_at into v_week_edge from mazer.mazer_username_changes c
  where c.user_id = old.user_id order by c.changed_at desc offset (c_week_limit - 1) limit 1;
  if v_week_edge is not null and v_week_edge > v_now - interval '7 days' then
    v_retry_week := pg_catalog.ceil(extract(epoch from (v_week_edge + interval '7 days' - v_now)))::integer;
  end if;
  if v_retry_day > 0 or v_retry_week > 0 then
    v_retry := greatest(v_retry_day, v_retry_week);
    raise exception 'MAZER_USERNAME_RATE_LIMITED' using
      errcode = 'PT429',
      detail = pg_catalog.format('retry_after_seconds=%s window=%s', v_retry, case when v_retry_week >= v_retry_day then 'week' else 'day' end),
      hint = 'The username was changed recently. Try again later.';
  end if;
  insert into mazer.mazer_username_changes (user_id, changed_at) values (old.user_id, v_now);
  delete from mazer.mazer_username_changes c
  where c.user_id = old.user_id and c.changed_at < v_now - interval '30 days';
  return new;
end;
$fn$;
revoke all on function mazer.mazer_throttle_username_change() from public, anon, authenticated, service_role;
create trigger mazer_throttle_username_change_before_update
  before update of username on mazer.mazer_profiles
  for each row
  when (new.username is distinct from old.username)
  execute function mazer.mazer_throttle_username_change();

-- Stand-ins ----------------------------------------------------------------------------------------------------------
create function mazer.mazer_generated_username(p_user_id uuid, p_attempt integer) returns text language sql
immutable set search_path = '' as $stub$
  select 'Mazer-' || pg_catalog.lpad((pg_catalog.abs(pg_catalog.hashtextextended(p_user_id::text || ':' || p_attempt::text, 0)) % 1000000)::text, 6, '0')
$stub$;
revoke all on function mazer.mazer_generated_username(uuid, integer) from public;

create table mazer.mazer_register_failures (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  sqlstate text,
  message text,
  created_at timestamptz not null default now()
);
alter table mazer.mazer_register_failures enable row level security;
revoke all on table mazer.mazer_register_failures from public, anon, authenticated, service_role;

create schema if not exists account_private;
revoke all on schema account_private from public;
CREATE OR REPLACE FUNCTION account_private.username_claim_normalize(p_username text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  select lower(trim(coalesce(p_username, '')))
$function$;
revoke all on function account_private.username_claim_normalize(text) from public;
create function account_private.sync_username_signin_index() returns trigger language plpgsql security definer
set search_path = '' as $stub$
begin
  return null;
end;
$stub$;

-- LIVE bodies (2026-12-24) -------------------------------------------------------------------------------------------
create function mazer.mazer_ensure_profile(p_expected_user_id uuid, p_display_name text) returns text language plpgsql
security definer set search_path = '' as $live$
declare
  v_user_id uuid := (select auth.uid());
  v_display_name text := nullif(pg_catalog.btrim(p_display_name), '');
  v_typed text;
  v_username text;
  v_attempt integer;
  v_candidate text;
  v_constraint text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_ensure_profile account mismatch' using errcode = '28000';
  end if;

  if v_display_name is not null and pg_catalog.char_length(v_display_name) > 64 then
    v_display_name := pg_catalog.left(v_display_name, 64);
  end if;

  select p.username into v_username
  from mazer.mazer_profiles p
  where p.user_id = v_user_id;
  if found then
    return v_username;
  end if;

  -- Host-typed username (own auth row only; auth.uid() is the sole key).
  select pg_catalog.btrim(u.raw_user_meta_data ->> 'username') into v_typed
  from auth.users u
  where u.id = v_user_id;

  if v_typed is not null
    and pg_catalog.char_length(v_typed) between 2 and 15
    and v_typed ~ '^[a-zA-Z0-9._-]+$'
    and v_typed !~* '^mazer-[0-9]{6}$'
  then
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (v_user_id, coalesce(v_display_name, v_typed), v_typed, 'claimed');
      return v_typed;
    exception when unique_violation then
      get stacked diagnostics v_constraint = CONSTRAINT_NAME;
      if v_constraint = 'mazer_profiles_pkey' then
        -- A concurrent call (second tab / device) created the row first.
        select p.username into v_username
        from mazer.mazer_profiles p
        where p.user_id = v_user_id;
        return v_username;
      elsif v_constraint is distinct from 'mazer_profiles_username_unique_idx' then
        raise;
      end if;
      -- Typed name already held by another player: fall through to a generated handle.
    end;
  end if;

  for v_attempt in 0..999999 loop
    v_candidate := mazer.mazer_generated_username(v_user_id, v_attempt);
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (v_user_id, v_display_name, v_candidate, 'generated');
      return v_candidate;
    exception when unique_violation then
      get stacked diagnostics v_constraint = CONSTRAINT_NAME;
      if v_constraint = 'mazer_profiles_pkey' then
        select p.username into v_username
        from mazer.mazer_profiles p
        where p.user_id = v_user_id;
        return v_username;
      elsif v_constraint is distinct from 'mazer_profiles_username_unique_idx' then
        raise;
      end if;
      -- Only a handle collision is retryable.
    end;
  end loop;

  raise exception 'MAZER_USERNAME_SPACE_EXHAUSTED';
end;
$live$;
revoke all on function mazer.mazer_ensure_profile(uuid, text) from public, anon;
grant execute on function mazer.mazer_ensure_profile(uuid, text) to authenticated;

create function mazer.mazer_register_profile_for(p_user_id uuid, p_typed text, p_display_name text) returns text
language plpgsql security definer set search_path = '' as $live$
declare
  v_display_name text := nullif(pg_catalog.btrim(p_display_name), '');
  v_typed text := pg_catalog.btrim(p_typed);
  v_username text;
  v_attempt integer;
  v_candidate text;
  v_constraint text;
begin
  if p_user_id is null then
    raise exception 'MAZER_REGISTER_USER_ID_REQUIRED' using errcode = '22023';
  end if;
  if v_display_name is not null and pg_catalog.char_length(v_display_name) > 64 then
    v_display_name := pg_catalog.left(v_display_name, 64);
  end if;

  select p.username into v_username from mazer.mazer_profiles p where p.user_id = p_user_id;
  if found then
    return v_username;
  end if;

  -- Host-typed username: same rules as mazer_ensure_profile v2.
  if v_typed is not null
    and pg_catalog.char_length(v_typed) between 2 and 15
    and v_typed ~ '^[a-zA-Z0-9._-]+$'
    and v_typed !~* '^mazer-[0-9]{6}$'
  then
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (p_user_id, coalesce(v_display_name, v_typed), v_typed, 'claimed');
      return v_typed;
    exception when unique_violation then
      get stacked diagnostics v_constraint = CONSTRAINT_NAME;
      if v_constraint = 'mazer_profiles_pkey' then
        select p.username into v_username from mazer.mazer_profiles p where p.user_id = p_user_id;
        return v_username;
      elsif v_constraint is distinct from 'mazer_profiles_username_unique_idx' then
        raise;
      end if;
      -- Typed name already held by another profile: fall through to a generated handle.
    end;
  end if;

  for v_attempt in 0..999999 loop
    v_candidate := mazer.mazer_generated_username(p_user_id, v_attempt);
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (p_user_id, v_display_name, v_candidate, 'generated');
      return v_candidate;
    exception when unique_violation then
      get stacked diagnostics v_constraint = CONSTRAINT_NAME;
      if v_constraint = 'mazer_profiles_pkey' then
        select p.username into v_username from mazer.mazer_profiles p where p.user_id = p_user_id;
        return v_username;
      elsif v_constraint is distinct from 'mazer_profiles_username_unique_idx' then
        raise;
      end if;
      -- Only a handle collision is retryable.
    end;
  end loop;

  raise exception 'MAZER_USERNAME_SPACE_EXHAUSTED';
end;
$live$;
revoke all on function mazer.mazer_register_profile_for(uuid, text, text) from public, anon, authenticated, service_role;

create function mazer.mazer_claim_signup_username() returns trigger language plpgsql security definer
set search_path = '' as $live$
declare
  user_metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  app_namespace text := user_metadata ->> 'app_namespace';
  candidate text := user_metadata ->> 'username';
  display_name text := user_metadata ->> 'display_name';
  attempt integer;
  collision_constraint text;
begin
  if app_namespace is distinct from 'mazer' then return new; end if;

  if candidate is not null then
    if display_name is distinct from candidate
      or char_length(candidate) not between 2 and 15
      or candidate !~ '^[A-Za-z0-9._-]+$'
    then
      raise exception using errcode = '22023', message = 'MAZER_SIGNUP_USERNAME_INVALID';
    end if;
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (new.id, display_name, candidate, 'claimed');
    exception when unique_violation then
      get stacked diagnostics collision_constraint = CONSTRAINT_NAME;
      if collision_constraint = 'mazer_profiles_username_unique_idx' then
        raise exception using errcode = '23505', message = 'MAZER_SIGNUP_USERNAME_TAKEN';
      end if;
      raise;
    end;
    return new;
  end if;

  for attempt in 0..999999 loop
    candidate := mazer.mazer_generated_username(new.id, attempt);
    begin
      insert into mazer.mazer_profiles (user_id, display_name, username, username_origin)
      values (new.id, display_name, candidate, 'generated');
      return new;
    exception when unique_violation then
      get stacked diagnostics collision_constraint = CONSTRAINT_NAME;
      if collision_constraint is distinct from 'mazer_profiles_username_unique_idx' then raise; end if;
      -- Retry only the username collision; unrelated unique failures fail closed.
    end;
  end loop;
  raise exception 'MAZER_USERNAME_SPACE_EXHAUSTED';
end;
$live$;
revoke all on function mazer.mazer_claim_signup_username() from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_claim_signup_username() to supabase_auth_admin;

create function mazer.mazer_register_new_user() returns trigger language plpgsql security definer
set search_path = '' as $live$
begin
  begin
    if coalesce(new.is_anonymous, false) then
      return new;
    end if;
    if (new.raw_user_meta_data ->> 'app_namespace') is not distinct from 'mazer' then
      return new; -- mazer_claim_signup_username owns the Mazer-namespace path
    end if;
    perform mazer.mazer_register_profile_for(
      new.id,
      new.raw_user_meta_data ->> 'username',
      new.raw_user_meta_data ->> 'display_name'
    );
  exception when others then
    -- Never block a sign-up. Best-effort breadcrumb; the account stays unregistered and self-heals
    -- at its first Mazer sign-in (mazer_ensure_profile) or via a re-run of the backfill.
    begin
      raise warning 'MAZER_REGISTER_NEW_USER_FAILED sqlstate=%', sqlstate;
      insert into mazer.mazer_register_failures (user_id, sqlstate, message)
      values (new.id, sqlstate, pg_catalog.left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return new;
end;
$live$;
revoke all on function mazer.mazer_register_new_user() from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_register_new_user() to supabase_auth_admin;

create function account_private.guard_username_claim() returns trigger language plpgsql security definer
set search_path = pg_catalog, account_private as $live$
declare
  new_claim text;
  old_claim text;
  lock_claim text;
begin
  new_claim := account_private.username_claim_normalize(new.raw_user_meta_data ->> 'username');
  if tg_op = 'UPDATE' then
    old_claim := account_private.username_claim_normalize(old.raw_user_meta_data ->> 'username');
    -- Unchanged claim (every sign-in rewrites the row): never re-judge it. This is what keeps
    -- the already-colliding accounts working.
    if new_claim = old_claim then
      return new;
    end if;
  end if;
  if new_claim = '' then
    return new;
  end if;

  -- Same lock key as account_private.sync_username_signin_index; acquire in lexical order so a
  -- rename swap cannot deadlock against the AFTER trigger.
  for lock_claim in
    select claim from unnest(array[old_claim, new_claim]) claim
    where claim is not null and claim <> ''
    group by claim order by claim
  loop
    perform pg_advisory_xact_lock(hashtextextended('account_username:' || lock_claim, 0));
  end loop;

  -- The expression is inlined on purpose (same text as account_private.username_claim_normalize):
  -- a function with a SET clause cannot be inlined and costs a call per scanned row.
  -- "is distinct from": a NULL new.id must not make the comparison NULL and let a taken name through.
  if exists (
    select 1 from auth.users other_user
    where lower(trim(coalesce(other_user.raw_user_meta_data ->> 'username', ''))) = new_claim
      and other_user.id is distinct from new.id
  ) then
    raise exception using errcode = '23505', message = 'ACCOUNT_USERNAME_TAKEN';
  end if;
  return new;
end;
$live$;
revoke all on function account_private.guard_username_claim() from public, anon, authenticated, service_role;

-- The Auth hook (live def via pg_get_functiondef, md5 of the def d9f7c36b...; whether it is registered as the
-- before-user-created hook is UNKNOWN, provider config). check-signup.sql calls it the way Auth would, before the insert.
CREATE OR REPLACE FUNCTION mazer.mazer_before_user_created(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  user_metadata jsonb := coalesce(event -> 'user' -> 'user_metadata', '{}'::jsonb);
  app_namespace text := user_metadata ->> 'app_namespace';
  candidate text := user_metadata ->> 'username';
  display_name text := user_metadata ->> 'display_name';
  claim text := lower(trim(coalesce(candidate, '')));
  claimed_by_account boolean := false;
begin
  if claim <> '' then
    begin
      -- Best-effort friendly check. Fails open: the BEFORE trigger on auth.users is the authority.
      claimed_by_account := exists (
        select 1 from auth.users existing_user
        where lower(trim(coalesce(existing_user.raw_user_meta_data ->> 'username', ''))) = claim
      );
    exception
      when query_canceled then   -- "when others" does not catch 57014
        raise warning 'MAZER_HOOK_GLOBAL_USERNAME_PRECHECK_CANCELED_FAILING_OPEN';
        claimed_by_account := false;
      when others then
        raise warning 'MAZER_HOOK_GLOBAL_USERNAME_PRECHECK_FAILED_FAILING_OPEN sqlstate=% message=%', sqlstate, sqlerrm;
        claimed_by_account := false;
    end;
  end if;

  if app_namespace is distinct from 'mazer' then
    if claimed_by_account then
      return jsonb_build_object('error', jsonb_build_object('http_code', 409, 'message', 'ACCOUNT_USERNAME_TAKEN'));
    end if;
    return '{}'::jsonb;
  end if;
  if candidate is null then return '{}'::jsonb; end if;
  if display_name is distinct from candidate
    or char_length(candidate) not between 2 and 15
    or candidate !~ '^[A-Za-z0-9._-]+$'
  then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'MAZER_SIGNUP_USERNAME_INVALID'));
  end if;
  if exists (select 1 from mazer.mazer_profiles where lower(username) = lower(candidate)) or claimed_by_account then
    return jsonb_build_object('error', jsonb_build_object('http_code', 409, 'message', 'MAZER_SIGNUP_USERNAME_TAKEN'));
  end if;
  return '{}'::jsonb;
end;
$function$;
revoke all on function mazer.mazer_before_user_created(jsonb) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_before_user_created(jsonb) to supabase_auth_admin;

create trigger account_guard_username_claim before insert or update of raw_user_meta_data on auth.users
  for each row execute function account_private.guard_username_claim();
create trigger mazer_claim_signup_username_after_insert after insert on auth.users
  for each row execute function mazer.mazer_claim_signup_username();
create trigger mazer_register_user_after_insert after insert on auth.users
  for each row execute function mazer.mazer_register_new_user();
create trigger sync_username_signin_index after insert or delete or update on auth.users
  for each row execute function account_private.sync_username_signin_index();
