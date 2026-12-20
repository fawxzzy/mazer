-- Play streak + daily coin claim follow the ACCOUNT, not the device (streak lab, `?lab=streak`). PROPOSED, NOT APPLIED.
-- Draft of 2026-12-19. Needs Zac's box on this file's sha256 before any apply; nothing here has touched production.
--
-- New objects only. Nothing existing is altered, no live function body is replaced, so no md5 guard is needed
-- (mazer_reset_progression, mazer_complete_level, the coin/seen/mail/stars sync functions and the username/auth SQL are
-- untouched). The coin LEDGER is deliberately not written: its event ids are level-bound (`L<level>:<seed>:<cell>`), so
-- paying a streak coin through it needs a replaced live function and its own proposal with an md5 guard. Here the claim
-- is recorded per account (claimed_coins_total); wiring that total into the spendable balance is a separate step.
--
--   1. mazer.mazer_streak_states            ONE row per account: current_streak, best_streak, last_play_day,
--                                           last_claim_day, claimed_coins_total.
--   2. mazer.mazer_streak_state_build_v1    internal helper (no client grant): the answer JSON for (user, today).
--   3. mazer.mazer_streak_state_v1(p_expected_user_id)   pure read, writes nothing.
--   4. mazer.mazer_streak_play_v1(p_expected_user_id)    records "played today" (idempotent per UTC day) and rolls the streak.
--   5. mazer.mazer_streak_claim_v1(p_expected_user_id)   pays the daily claim ONCE per UTC day, only after a play today.
--
-- Days are UTC dates read on the server (never a client clock). Streak rules:
--   * first play ever, or a gap of more than one day: current_streak = 1;
--   * a play the day after last_play_day: current_streak + 1; a second play the same day changes nothing;
--   * best_streak = the highest current_streak ever reached; the READ answer shows current_streak 0 once a full day was
--     missed (last_play_day < today - 1) without writing, so the badge never shows a dead streak as alive.
--   * the claim pays a flat 3 coins (the lab's +3), once per UTC day, and only when last_play_day = today.
--     Answer `status`: claimed | already_claimed | not_played.
--
-- Access: clients (anon, authenticated) get NO table privilege; RLS is enabled with NO policy. The only path is the three
-- SECURITY DEFINER functions (search_path '', lock_timeout 3s), which take the user id from auth.uid() only and refuse a
-- mismatched p_expected_user_id (28000, same contract as the coin/seen/mail/stars sync). service_role may SELECT.
-- Rows go with the account (ON DELETE CASCADE). The helper is executable by nobody but the owner.
--
-- Privacy: no PII. Day numbers and a coin count only. No IP, device id, user agent, address or free text.
-- Leaderboards: NOT part of this change (nothing here is readable across accounts).
--
-- Locks: the foreign key takes SHARE ROW EXCLUSIVE (+ ACCESS SHARE) on auth.users until COMMIT (same as the coin/seen,
-- mail and stars applies). lock_timeout 3s bounds the queue wait; a blocked apply fails and changes nothing. Apply in a
-- low-traffic window after a fresh waiting-locks read.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_STREAK_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regclass('auth.users') is null then
    raise exception 'MAZER_STREAK_PREIMAGE_MISSING_AUTH_USERS';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_STREAK_PREIMAGE_MISSING_AUTH_UID';
  end if;
  -- New objects only: never adopt an existing table or function of these names (any shape), never re-run.
  if to_regclass('mazer.mazer_streak_states') is not null then
    raise exception 'MAZER_STREAK_PREIMAGE_TABLE_EXISTS';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_streak_state_build_v1', 'mazer_streak_state_v1', 'mazer_streak_play_v1', 'mazer_streak_claim_v1')
  ) then
    raise exception 'MAZER_STREAK_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. The rows --------------------------------------------------------------------------------------------------------

create table mazer.mazer_streak_states (
  user_id uuid not null references auth.users (id) on delete cascade,
  current_streak integer not null,
  best_streak integer not null,
  last_play_day date not null,
  last_claim_day date,
  claimed_coins_total integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mazer_streak_states_pkey primary key (user_id),
  constraint mazer_streak_states_current_check check (current_streak between 1 and 100000),
  constraint mazer_streak_states_best_check check (best_streak between current_streak and 100000),
  constraint mazer_streak_states_coins_check check (claimed_coins_total between 0 and 1000000000)
);

comment on table mazer.mazer_streak_states is
  'One row per account: play streak (UTC days) and the daily coin claim. Written only by mazer_streak_play_v1 and mazer_streak_claim_v1.';
comment on column mazer.mazer_streak_states.last_play_day is
  'UTC date of the most recent recorded play (server clock).';
comment on column mazer.mazer_streak_states.claimed_coins_total is
  'Coins paid by the daily claim so far. NOT yet part of the spendable balance (the coin ledger is level-bound).';

-- Client roles: nothing. RLS on (not forced), no policy. Support reads through service_role.
revoke all on table mazer.mazer_streak_states from public, anon, authenticated, service_role;
grant select on table mazer.mazer_streak_states to service_role;
alter table mazer.mazer_streak_states enable row level security;

-- 2. Answer builder (internal) ---------------------------------------------------------------------------------------

create function mazer.mazer_streak_state_build_v1(p_user_id uuid, p_today date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'today', p_today,
    'currentStreak', coalesce(case when s.last_play_day >= p_today - 1 then s.current_streak else 0 end, 0),
    'bestStreak', coalesce(s.best_streak, 0),
    'lastPlayDay', s.last_play_day,
    'lastClaimDay', s.last_claim_day,
    'playedToday', coalesce(s.last_play_day = p_today, false),
    'claimable', coalesce(s.last_play_day = p_today and s.last_claim_day is distinct from p_today, false),
    'claimCoins', 3,
    'claimedCoinsTotal', coalesce(s.claimed_coins_total, 0))
  from (select 1) as one
  left join mazer.mazer_streak_states s on s.user_id = p_user_id;
$$;

revoke all on function mazer.mazer_streak_state_build_v1(uuid, date) from public, anon, authenticated, service_role;

-- 3. Read -------------------------------------------------------------------------------------------------------------

create function mazer.mazer_streak_state_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_streak_state_v1 account mismatch' using errcode = '28000';
  end if;
  return mazer.mazer_streak_state_build_v1(v_user_id, (pg_catalog.timezone('utc', pg_catalog.now()))::date);
end;
$$;

-- 4. Record a play ---------------------------------------------------------------------------------------------------

create function mazer.mazer_streak_play_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_streak_play_v1 account mismatch' using errcode = '28000';
  end if;

  -- One atomic upsert. A second play on the same UTC day matches no row (the where clause) and changes nothing.
  insert into mazer.mazer_streak_states as t (user_id, current_streak, best_streak, last_play_day)
  values (v_user_id, 1, 1, v_today)
  on conflict (user_id) do update set
    current_streak = case when t.last_play_day = v_today - 1 then least(t.current_streak + 1, 100000) else 1 end,
    best_streak = greatest(t.best_streak, case when t.last_play_day = v_today - 1 then least(t.current_streak + 1, 100000) else 1 end),
    last_play_day = v_today,
    updated_at = pg_catalog.now()
  where t.last_play_day < v_today;

  return mazer.mazer_streak_state_build_v1(v_user_id, v_today);
end;
$$;

-- 5. Daily claim -----------------------------------------------------------------------------------------------------

create function mazer.mazer_streak_claim_v1(p_expected_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  c_claim_coins constant integer := 3;
  v_user_id uuid := (select auth.uid());
  v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;
  v_last_play date;
  v_last_claim date;
  v_status text;
begin
  if v_user_id is null or p_expected_user_id is distinct from v_user_id then
    raise exception 'mazer_streak_claim_v1 account mismatch' using errcode = '28000';
  end if;

  -- Row lock: two taps (or two devices) at once serialise here, so the second one sees already_claimed.
  select s.last_play_day, s.last_claim_day
    into v_last_play, v_last_claim
  from mazer.mazer_streak_states s
  where s.user_id = v_user_id
  for update;

  if not found or v_last_play is distinct from v_today then
    v_status := 'not_played';
  elsif v_last_claim is not distinct from v_today then
    v_status := 'already_claimed';
  else
    update mazer.mazer_streak_states t
       set last_claim_day = v_today,
           claimed_coins_total = t.claimed_coins_total + c_claim_coins,
           updated_at = pg_catalog.now()
     where t.user_id = v_user_id;
    v_status := 'claimed';
  end if;

  return mazer.mazer_streak_state_build_v1(v_user_id, v_today) || pg_catalog.jsonb_build_object('status', v_status);
end;
$$;

-- ACL for the three client functions: authenticated only.
revoke all on function mazer.mazer_streak_state_v1(uuid) from public, anon, service_role;
revoke all on function mazer.mazer_streak_play_v1(uuid) from public, anon, service_role;
revoke all on function mazer.mazer_streak_claim_v1(uuid) from public, anon, service_role;
grant execute on function mazer.mazer_streak_state_v1(uuid) to authenticated;
grant execute on function mazer.mazer_streak_play_v1(uuid) to authenticated;
grant execute on function mazer.mazer_streak_claim_v1(uuid) to authenticated;

comment on function mazer.mazer_streak_state_v1(uuid) is
  'Auth-bound read of the caller''s play streak and claim state (UTC days). Writes nothing.';
comment on function mazer.mazer_streak_play_v1(uuid) is
  'Auth-bound: records a play for today (UTC), idempotent per day, rolls the streak.';
comment on function mazer.mazer_streak_claim_v1(uuid) is
  'Auth-bound: pays the flat daily claim once per UTC day, only after a play today. Answer status: claimed | already_claimed | not_played.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected access --------------------------------

do $postcondition$
declare
  v_table constant text := 'mazer.mazer_streak_states';
  v_fn text;
begin
  if has_table_privilege('anon', v_table, 'select,insert,update,delete,truncate,references,trigger')
     or has_table_privilege('authenticated', v_table, 'select,insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_STREAK_POSTCONDITION_CLIENT_TABLE_PRIVILEGE';
  end if;
  if not has_table_privilege('service_role', v_table, 'select')
     or has_table_privilege('service_role', v_table, 'insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_STREAK_POSTCONDITION_SERVICE_ROLE';
  end if;
  if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = v_table::regclass)
     or exists (select 1 from pg_catalog.pg_policy p where p.polrelid = v_table::regclass) then
    raise exception 'MAZER_STREAK_POSTCONDITION_RLS';
  end if;
  foreach v_fn in array array[
    'mazer.mazer_streak_state_v1(uuid)', 'mazer.mazer_streak_play_v1(uuid)', 'mazer.mazer_streak_claim_v1(uuid)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_STREAK_POSTCONDITION_FUNCTION_ACL';
    end if;
  end loop;
  if has_function_privilege('authenticated', 'mazer.mazer_streak_state_build_v1(uuid,date)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_streak_state_build_v1(uuid,date)', 'execute')
     or has_function_privilege('service_role', 'mazer.mazer_streak_state_build_v1(uuid,date)', 'execute') then
    raise exception 'MAZER_STREAK_POSTCONDITION_HELPER_ACL';
  end if;
end;
$postcondition$;

commit;
