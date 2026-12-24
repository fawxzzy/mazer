-- Leaderboard tabs (`?lab=boards`): Coins, Streak and Level boards as three READ-ONLY ranking functions.
-- PROPOSED, NOT APPLIED. Round 3 of 2026-12-19 (Zac's decisions of 2026-12-19). Needs Zac's box on this file's sha256.
--
-- New objects only: three functions. No table, column, index, trigger or policy is created or changed, no live function
-- body is replaced (the live Endless board functions mazer_leaderboard_page / _self_rank are NOT touched), nothing is
-- written by any function (language sql, STABLE, no DML), so no md5 guard is needed.
--
--   1. mazer.mazer_leaderboard_coins_v1(p_limit)    top N by LIFETIME coins EARNED + the caller's own row.
--   2. mazer.mazer_leaderboard_streak_v1(p_limit)   top N by BEST-EVER daily-maze streak + the caller's own row.
--   3. mazer.mazer_leaderboard_level_v1(p_limit)    top N by highest Endless level + the caller's own row.
--
-- Sources (Zac 2026-12-19, README "Decisions"):
--   * coins = every coin EARNED, never reduced by spending, summed from the three account-bound stores:
--       mazer.mazer_coin_events kind 'grant' rows (board coins; APPLIED 2026-12-12),
--       mazer.mazer_daily_attempts coins_finish + coins_streak + coins_rank (daily maze; PROPOSED 20261218),
--       mazer.mazer_streak_states.claimed_coins_total (daily streak claim; PROPOSED 20261219).
--     Every amount is set by the server (a grant row is amount 1 by a check constraint, one per coin id, capped per
--     level; daily coins are written only by mazer_daily_record_v1 / _state_v1 on a replay-verified finish; a claim is a
--     server constant once per UTC day). Spends will be rows of another kind and are excluded by kind = 'grant'.
--   * streak = the best streak of SERVER-VERIFIED daily-maze finishes: max(mazer_daily_attempts.streak) over status
--     'finished'. That streak is computed by mazer_daily_record_v1 from the previous day's stored finish; the client
--     sends no counter. The client-attested play streak (mazer_streak_states, mazer_streak_play_v1) is NOT ranked.
--   * level = mazer.mazer_progression_states.player_level, mode 'endless' (the same number as the live Endless board).
--
-- Ranked population = the live Endless board's: a username is set and the account is not leaderboard_hidden (QA
-- accounts, MAZER-ACCT-044). Coins and streak list only a value above zero.
-- TIES (Zac 2026-12-19): an equal value is ONE rank, competition style (1, 2, 2, 4): rank() over (value desc). The
-- secondary keys only order the rows inside one rank, they never split it:
--   coins:  username, then user_id (the three stores share no "reached at" time; no invented precision).
--   streak: the first day that best streak was reached, asc (got there first), then user_id.
--   level:  level_reached_at asc nulls last (got there first; the live board's own key), then user_id.
--
-- Answer (jsonb, one call per tab): {"rows": [{"rank", "username", "value", "isRequestingUser"}...] (the first N rows in
--   display order; a tie that straddles row N is cut at N rows, so the answer stays bounded), "self": null for no caller, else
--   {"rank": int|null, "value": int, "hasUsername": bool}}. Ranks can repeat. self.rank is null when not listed.
-- N = least(greatest(coalesce(p_limit, 50), 1), 100).
--
-- Access: SECURITY DEFINER (the source tables have no client privilege and RLS with no policy), search_path ''. Execute
-- for authenticated only; anon, public and service_role get nothing. Only a username, a rank and a number leave the
-- server: never a user id, an e-mail, a coin event or a day.
-- Cost: coins and streak aggregate their whole source tables per call (seq scan + hash aggregate); the preimage reads
-- the row counts, and a per-account totals table is the follow-up if they grow (README "Cost and locks").
-- Locks: CREATE FUNCTION + GRANT only. lock_timeout 3s bounds any wait.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if to_regnamespace('mazer') is null then
    raise exception 'MAZER_BOARDS_PREIMAGE_MISSING_SCHEMA';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'MAZER_BOARDS_PREIMAGE_MISSING_AUTH_UID';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'mazer' and table_name = 'mazer_profiles' and column_name = 'leaderboard_hidden'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'mazer' and table_name = 'mazer_profiles' and column_name = 'username'
  ) then
    raise exception 'MAZER_BOARDS_PREIMAGE_HIDE_QA_NOT_APPLIED';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'mazer' and table_name = 'mazer_coin_events'
        and column_name in ('user_id', 'kind', 'amount')) <> 3 then
    raise exception 'MAZER_BOARDS_PREIMAGE_COIN_LEDGER_MISSING';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'mazer' and table_name = 'mazer_streak_states'
        and column_name in ('user_id', 'claimed_coins_total')) <> 2 then
    raise exception 'MAZER_BOARDS_PREIMAGE_STREAK_NOT_APPLIED';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'mazer' and table_name = 'mazer_daily_attempts'
        and column_name in ('user_id', 'day', 'status', 'streak', 'coins_finish', 'coins_streak', 'coins_rank')) <> 7 then
    raise exception 'MAZER_BOARDS_PREIMAGE_DAILY_NOT_APPLIED';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'mazer' and table_name = 'mazer_progression_states'
        and column_name in ('user_id', 'mode', 'player_level', 'level_reached_at')) <> 4 then
    raise exception 'MAZER_BOARDS_PREIMAGE_PROGRESSION_MISSING';
  end if;
  -- New objects only: never adopt an existing function of these names (any signature), never re-run.
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1')
  ) then
    raise exception 'MAZER_BOARDS_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. Lifetime coins earned -------------------------------------------------------------------------------------------

create function mazer.mazer_leaderboard_coins_v1(p_limit integer default 50)
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  with me as (
    select auth.uid() as user_id
  ),
  earned as (
    select e.user_id, e.amount::bigint as coins
    from mazer.mazer_coin_events e
    where e.kind = 'grant'
    union all
    select a.user_id, (a.coins_finish + a.coins_streak + a.coins_rank)::bigint
    from mazer.mazer_daily_attempts a
    union all
    select s.user_id, s.claimed_coins_total::bigint
    from mazer.mazer_streak_states s
  ),
  totals as (
    select x.user_id, pg_catalog.sum(x.coins)::bigint as total
    from earned x
    group by x.user_id
  ),
  ranked as (
    select
      t.user_id,
      p.username,
      t.total,
      pg_catalog.rank() over (order by t.total desc) as rank_value,
      pg_catalog.row_number() over (order by t.total desc, p.username collate "C", t.user_id) as row_pos
    from totals t
    join mazer.mazer_profiles p on p.user_id = t.user_id
    where p.username is not null
      and not p.leaderboard_hidden
      and t.total > 0
  )
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', r.rank_value,
          'username', r.username,
          'value', r.total,
          'isRequestingUser', coalesce(r.user_id = me.user_id, false)
        ) order by r.row_pos)
      from ranked r
      where r.row_pos <= least(greatest(coalesce(p_limit, 50), 1), 100)
    ), '[]'::jsonb),
    'self', case when me.user_id is null then null else pg_catalog.jsonb_build_object(
      'rank', (select r.rank_value from ranked r where r.user_id = me.user_id),
      'value', coalesce((select t.total from totals t where t.user_id = me.user_id), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

-- 2. Best-ever daily-maze streak (server-verified finishes only) ------------------------------------------------------

create function mazer.mazer_leaderboard_streak_v1(p_limit integer default 50)
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  with me as (
    select auth.uid() as user_id
  ),
  best as (
    select distinct on (a.user_id) a.user_id, a.streak as best_streak, a.day as reached_day
    from mazer.mazer_daily_attempts a
    where a.status = 'finished'
    order by a.user_id, a.streak desc, a.day asc
  ),
  ranked as (
    select
      b.user_id,
      p.username,
      b.best_streak,
      b.reached_day,
      pg_catalog.rank() over (order by b.best_streak desc) as rank_value,
      pg_catalog.row_number() over (order by b.best_streak desc, b.reached_day, b.user_id) as row_pos
    from best b
    join mazer.mazer_profiles p on p.user_id = b.user_id
    where p.username is not null
      and not p.leaderboard_hidden
      and b.best_streak > 0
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
      'value', coalesce((select b.best_streak from best b where b.user_id = me.user_id), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

-- 3. Highest Endless level (same number as the live board, shared ranks) ---------------------------------------------

create function mazer.mazer_leaderboard_level_v1(p_limit integer default 50)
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
      s.player_level,
      s.level_reached_at,
      pg_catalog.rank() over (order by s.player_level desc) as rank_value,
      pg_catalog.row_number() over (order by s.player_level desc, s.level_reached_at asc nulls last, s.user_id) as row_pos
    from mazer.mazer_progression_states s
    join mazer.mazer_profiles p on p.user_id = s.user_id
    where p.username is not null
      and not p.leaderboard_hidden
      and s.mode = 'endless'
  )
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', r.rank_value,
          'username', r.username,
          'value', r.player_level,
          'isRequestingUser', coalesce(r.user_id = me.user_id, false)
        ) order by r.row_pos)
      from ranked r
      where r.row_pos <= least(greatest(coalesce(p_limit, 50), 1), 100)
    ), '[]'::jsonb),
    'self', case when me.user_id is null then null else pg_catalog.jsonb_build_object(
      'rank', (select r.rank_value from ranked r where r.user_id = me.user_id),
      'value', coalesce((select s.player_level from mazer.mazer_progression_states s
                         where s.user_id = me.user_id and s.mode = 'endless'), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

-- Access ------------------------------------------------------------------------------------------------------------

revoke all on function mazer.mazer_leaderboard_coins_v1(integer) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_leaderboard_streak_v1(integer) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_leaderboard_level_v1(integer) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_leaderboard_coins_v1(integer) to authenticated;
grant execute on function mazer.mazer_leaderboard_streak_v1(integer) to authenticated;
grant execute on function mazer.mazer_leaderboard_level_v1(integer) to authenticated;

comment on function mazer.mazer_leaderboard_coins_v1(integer) is
  'Read-only lifetime-coins board: coins EARNED (grant rows + daily maze coins + streak claims, never reduced by spending), ranks shared on equal totals, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';
comment on function mazer.mazer_leaderboard_streak_v1(integer) is
  'Read-only best-streak board: best streak of server-verified daily-maze finishes, ranks shared on equal streaks, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';
comment on function mazer.mazer_leaderboard_level_v1(integer) is
  'Read-only Endless level board: highest endless level, ranks shared on equal levels, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected access --------------------------------

do $postcondition$
declare
  v_fn text;
begin
  foreach v_fn in array array['mazer.mazer_leaderboard_coins_v1(integer)', 'mazer.mazer_leaderboard_streak_v1(integer)',
                              'mazer.mazer_leaderboard_level_v1(integer)'] loop
    if not has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('service_role', v_fn, 'execute') then
      raise exception 'MAZER_BOARDS_POSTCONDITION_FUNCTION_ACL';
    end if;
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = v_fn::regprocedure and p.prosecdef and p.provolatile = 's'
        and p.proconfig = array['search_path=""']
    ) then
      raise exception 'MAZER_BOARDS_POSTCONDITION_FUNCTION_SHAPE';
    end if;
  end loop;
end;
$postcondition$;

commit;
