-- mazer-streak-login-20261227: the streak is a LOGIN streak (Zac 2026-12-27). PROPOSED, NOT APPLIED.
-- "Consecutive days the player logged in, nothing else. The first day you log in counts as 1." It drives the menu
-- streak badge AND the Streak leaderboard (best-ever login streak).
--
-- What this file does (one transaction, all or nothing):
--   1. NEW   mazer.mazer_streak_login_v1(p_expected_user_id uuid) -> jsonb
--            Records today's sign-in for the caller: first day = 1, yesterday -> +1, a gap -> 1 (never 0); best = max.
--            The same atomic upsert as mazer_streak_play_v1 (2026-12-19), so the state shape, the claim rule and the
--            state builder are unchanged. The client sends it on the first sight of the account each UTC day.
--   2. REPLACED IN PLACE  mazer.mazer_leaderboard_streak_v1(p_limit integer default 50) -> jsonb
--            Same name, argument, return shape, owner and ACL. Source moves from the best streak of finished Daily-maze
--            attempts (mazer.mazer_daily_attempts) to mazer.mazer_streak_states.best_streak: the badge's own row, so the
--            counter and the board read ONE source. Shared ranks on equal streaks; display order inside a rank is
--            username (C collation), then user_id (the login table keeps no "reached on" day).
-- What it does NOT change: the mazer_streak_states shape, state/play/claim functions, Daily tables, coins, Daily
-- streak coins (coins_streak stays a Daily-maze rule: follow-up for Zac), any row.
--
-- Guard (MAZER-SQL-CHANGE-PROCESS): the LIVE body of mazer_leaderboard_streak_v1 must have md5(prosrc) =
-- 667fe75d13acf24bf6de8eb89fc6ac9c, the md5 of the body in docs/ops/sql-proposals/mazer-boards-20261219/apply.sql (LF),
-- recomputed in scratch. It has NOT been read back from production by this proposal: run preimage.sql read-only right
-- before the apply and confirm board_md5 equals it. The guard fails closed: any other live body stops the apply and
-- nothing is written.
-- After the apply, signing in alone makes the 3-coin daily streak claim available every day (the claim rule is
-- last_play_day = today and is unchanged). Coin amounts are not changed.
-- Order: preimage.sql (read-only) -> this file -> postimage-readback.sql (read-only) -> optionally backfill.sql.
-- Rollback: rollback.sql (drops the login function, restores the exact 2026-12-24 board body; md5 re-checked).

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  v_board_md5 text;
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_MISSING_AUTH_UID';
  end if;
  if to_regclass('mazer.mazer_streak_states') is null or to_regclass('mazer.mazer_profiles') is null then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_MISSING_TABLE';
  end if;
  if to_regprocedure('mazer.mazer_streak_state_build_v1(uuid, date)') is null
     or to_regprocedure('mazer.mazer_streak_play_v1(uuid)') is null then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_MISSING_STREAK_FUNCTIONS';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname = 'mazer_streak_login_v1') then
    raise exception 'MAZER_STREAK_LOGIN_ALREADY_APPLIED';
  end if;
  select pg_catalog.md5(p.prosrc) into v_board_md5
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)');
  if v_board_md5 is null then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_MISSING_BOARD';
  end if;
  if v_board_md5 <> '667fe75d13acf24bf6de8eb89fc6ac9c' then
    raise exception 'MAZER_STREAK_LOGIN_PREIMAGE_BOARD_MD5 live=%', v_board_md5;
  end if;
end;
$preflight$;

-- 1. Record today's sign-in ----------------------------------------------------------------------------------------

create function mazer.mazer_streak_login_v1(p_expected_user_id uuid)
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
    raise exception 'mazer_streak_login_v1 account mismatch' using errcode = '28000';
  end if;

  -- One atomic upsert. A second sign-in on the same UTC day matches no row (the where clause) and changes nothing.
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

revoke all on function mazer.mazer_streak_login_v1(uuid) from public, anon, service_role;
grant execute on function mazer.mazer_streak_login_v1(uuid) to authenticated;

comment on function mazer.mazer_streak_login_v1(uuid) is
  'Login streak (2026-12-27): records today''s UTC sign-in for the caller (first day 1, consecutive +1, gap 1, best kept) and returns the streak state. Idempotent per day. Bound to auth.uid() (28000 on mismatch).';

-- 2. Streak board = best-ever LOGIN streak (the badge's own row) ----------------------------------------------------

create or replace function mazer.mazer_leaderboard_streak_v1(p_limit integer default 50)
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  with me as (
    select auth.uid() as user_id
  ),
  ranked as (
    select
      s.user_id,
      p.username,
      s.best_streak,
      pg_catalog.rank() over (order by s.best_streak desc) as rank_value,
      pg_catalog.row_number() over (order by s.best_streak desc, p.username collate pg_catalog."C", s.user_id) as row_pos
    from mazer.mazer_streak_states s
    join mazer.mazer_profiles p on p.user_id = s.user_id
    where p.username is not null
      and not p.leaderboard_hidden
  )
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', r.rank_value,
          'username', r.username,
          'value', r.best_streak,
          'isRequestingUser', coalesce(r.user_id = me.user_id, false)
        ) order by r.row_pos)
      from ranked r
      where r.row_pos <= least(greatest(coalesce(p_limit, 50), 1), 100)
    ), '[]'::jsonb),
    'self', case when me.user_id is null then null else pg_catalog.jsonb_build_object(
      'rank', (select r.rank_value from ranked r where r.user_id = me.user_id),
      'value', coalesce((select s.best_streak from mazer.mazer_streak_states s where s.user_id = me.user_id), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

comment on function mazer.mazer_leaderboard_streak_v1(integer) is
  'Read-only best-streak board: best-ever LOGIN streak (mazer_streak_states.best_streak, the menu badge''s own row; 2026-12-27), ranks shared on equal streaks, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected shape or access --------------------------

do $postcondition$
declare
  v_fn text;
begin
  foreach v_fn in array array['mazer.mazer_streak_login_v1(uuid)', 'mazer.mazer_leaderboard_streak_v1(integer)'] loop
    if not (select p.prosecdef from pg_catalog.pg_proc p where p.oid = to_regprocedure(v_fn)) then
      raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_NOT_DEFINER %', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_AUTHENTICATED_CANNOT_EXECUTE %', v_fn;
    end if;
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_ANON_CAN_EXECUTE %', v_fn;
    end if;
    if has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_SERVICE_ROLE_CAN_EXECUTE %', v_fn;
    end if;
  end loop;
  if (select p.prosrc from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)')) like '%mazer_daily_attempts%' then
    raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_BOARD_STILL_READS_DAILY';
  end if;
end;
$postcondition$;

commit;
