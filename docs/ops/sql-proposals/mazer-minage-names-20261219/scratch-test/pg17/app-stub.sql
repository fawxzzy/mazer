-- Scratch stub for the minage-names proposal, run by `scratch-pg.mjs build --extra` as the runner role (postgres, NOT a
-- superuser), so the runner owns the schema and the profile table exactly as on the live project (owner postgres).
--
-- Sources (each a STAND-IN until a fresh live preimage re-confirms it):
--  * mazer.mazer_profiles columns, checks, unique index, RLS (enabled + forced), owner policies, client grants:
--    live capture of 2026-11-24 (docs/ops/sql-proposals/mazer-username-throttle-20261124/scratch-test/throttletest.cjs)
--    plus the 2026-12-11 coin-seen preimage (owner postgres).
--  * mazer_set_username, mazer_enforce_username_origin, mazer_protect_leaderboard_hidden: the LIVE bodies captured
--    2026-11-24 (live-bodies.json in that folder; md5 pins 1b1fae6c / 15faddd6 / a2d34bf2 there), pasted here with LF
--    line ends (set_username is stored live with CRLF; line ends do not change plpgsql behaviour).
--  * mazer_throttle_username_change + mazer.mazer_username_changes: the applied MAZER-ACCT-047 apply.sql body.
--  * The signup path (auth hook mazer_before_user_created, trigger mazer_claim_signup_username on auth.users,
--    mazer_generated_username with its vault key) is NOT stubbed: check.sql inserts profile rows directly, which fires
--    the new trigger the same way the signup trigger's insert does (a row trigger does not care who inserts).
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
