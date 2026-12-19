-- Lifetime-coins board + best-streak board: two READ-ONLY ranking functions (leaderboard tabs, `?lab=boards`).
-- PROPOSED, NOT APPLIED. Draft of 2026-12-19. Needs Zac's box on this file's sha256 before any apply.
--
-- New objects only: two functions. No table, column, index, trigger or policy is created or changed, no live function
-- body is replaced, nothing is written by either function (language sql, STABLE, no DML), so no md5 guard is needed.
--
--   1. mazer.mazer_leaderboard_coins_v1(p_limit)    top N by LIFETIME coins + the caller's own row.
--   2. mazer.mazer_leaderboard_streak_v1(p_limit)   top N by BEST-EVER play streak + the caller's own row.
--
-- Sources (each is the only authoritative account-bound store for its number):
--   * coins:  mazer.mazer_coin_events (migration 20261212155959_mazer_coin_seen_sync_v1.sql, APPLIED live 2026-12-12,
--             docs/ops/MAZER-COIN-SEEN-SYNC-APPLIED-2026-12-12.md). Append-only grant ledger, one row per collected coin.
--             Lifetime = sum(amount) over kind = 'grant' rows. Spends do not exist yet (ECON-001 unsigned); when they
--             arrive as rows of another kind they are excluded by that filter, so spending never lowers a lifetime total.
--             The streak-claim coins (mazer_streak_states.claimed_coins_total) are NOT counted: they are not in the
--             spendable balance either (owner decision noted in the README).
--   * streak: mazer.mazer_streak_states.best_streak (proposal docs/ops/sql-proposals/mazer-streak-claim-20261219,
--             PROPOSED, NOT APPLIED). This file therefore applies only AFTER that one; its preflight refuses otherwise.
--
-- Ranked population = the live Endless board's (mazer_leaderboard_page): a username is set and the account is not
-- leaderboard_hidden (QA accounts, MAZER-ACCT-044, flag is operator-only behind mazer_protect_leaderboard_hidden). A
-- player with a zero total is not listed. Order (stable, total): value desc, then who reached it first, then user_id.
--   coins:  the time of the newest counted grant asc (the moment that total was reached).
--   streak: the streak row's created_at asc (first recorded play). The streak table keeps no "best reached on" day.
-- Rank is row_number over that order, so ranks are a dense 1..N with no shared places (same as the live board).
--
-- Answer (jsonb, one call per tab): {"rows": [{"rank", "username", "value", "isRequestingUser"}...] (top N, rank asc),
--   "self": null for no caller, else {"rank": int|null, "value": int, "hasUsername": bool}}. self.rank is null when the
--   caller is not listed (no username, hidden, or a zero total), exactly like mazer_leaderboard_self_rank.
-- N = least(greatest(coalesce(p_limit, 50), 1), 100).
--
-- Access: SECURITY DEFINER (the source tables have no client privilege and RLS with no policy), search_path ''. Execute
-- for authenticated only (the board is behind sign-in in the client); anon, public and service_role get nothing. Only
-- the username, a rank and the number leave the server: never a user id, an e-mail or a coin event.
-- Cost: the coins board sums the whole grant ledger on every call (seq scan + hash aggregate). Fine at today's size; the
-- preimage reads the row count, and a per-account totals table is the follow-up if it grows (README "Follow-ups").
-- Locks: CREATE FUNCTION + GRANT only; no table lock beyond catalog rows. lock_timeout 3s bounds any wait.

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
        and column_name in ('user_id', 'kind', 'amount', 'created_at')) <> 4 then
    raise exception 'MAZER_BOARDS_PREIMAGE_COIN_LEDGER_MISSING';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'mazer' and table_name = 'mazer_streak_states'
        and column_name in ('user_id', 'best_streak', 'created_at')) <> 3 then
    raise exception 'MAZER_BOARDS_PREIMAGE_STREAK_NOT_APPLIED';
  end if;
  -- New objects only: never adopt an existing function of these names (any signature), never re-run.
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1')
  ) then
    raise exception 'MAZER_BOARDS_PREIMAGE_FUNCTION_EXISTS';
  end if;
end;
$preflight$;

-- 1. Lifetime coins ---------------------------------------------------------------------------------------------------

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
  totals as (
    select e.user_id, pg_catalog.sum(e.amount)::bigint as total, pg_catalog.max(e.created_at) as reached_at
    from mazer.mazer_coin_events e
    where e.kind = 'grant'
    group by e.user_id
  ),
  ranked as (
    select
      t.user_id,
      p.username,
      t.total,
      pg_catalog.row_number() over (order by t.total desc, t.reached_at asc, t.user_id asc) as rank_value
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
        ) order by r.rank_value)
      from ranked r
      where r.rank_value <= least(greatest(coalesce(p_limit, 50), 1), 100)
    ), '[]'::jsonb),
    'self', case when me.user_id is null then null else pg_catalog.jsonb_build_object(
      'rank', (select r.rank_value from ranked r where r.user_id = me.user_id),
      'value', coalesce((select t.total from totals t where t.user_id = me.user_id), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

-- 2. Best-ever streak ---------------------------------------------------------------------------------------------------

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
  ranked as (
    select
      s.user_id,
      p.username,
      s.best_streak,
      pg_catalog.row_number() over (order by s.best_streak desc, s.created_at asc, s.user_id asc) as rank_value
    from mazer.mazer_streak_states s
    join mazer.mazer_profiles p on p.user_id = s.user_id
    where p.username is not null
      and not p.leaderboard_hidden
      and s.best_streak > 0
  )
  select pg_catalog.jsonb_build_object(
    'rows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', r.rank_value,
          'username', r.username,
          'value', r.best_streak,
          'isRequestingUser', coalesce(r.user_id = me.user_id, false)
        ) order by r.rank_value)
      from ranked r
      where r.rank_value <= least(greatest(coalesce(p_limit, 50), 1), 100)
    ), '[]'::jsonb),
    'self', case when me.user_id is null then null else pg_catalog.jsonb_build_object(
      'rank', (select r.rank_value from ranked r where r.user_id = me.user_id),
      'value', coalesce((select s.best_streak from mazer.mazer_streak_states s where s.user_id = me.user_id), 0),
      'hasUsername', exists (select 1 from mazer.mazer_profiles p where p.user_id = me.user_id and p.username is not null)
    ) end
  )
  from me;
$$;

-- Access ------------------------------------------------------------------------------------------------------------

revoke all on function mazer.mazer_leaderboard_coins_v1(integer) from public, anon, authenticated, service_role;
revoke all on function mazer.mazer_leaderboard_streak_v1(integer) from public, anon, authenticated, service_role;
grant execute on function mazer.mazer_leaderboard_coins_v1(integer) to authenticated;
grant execute on function mazer.mazer_leaderboard_streak_v1(integer) to authenticated;

comment on function mazer.mazer_leaderboard_coins_v1(integer) is
  'Read-only lifetime-coins board: top N (1..100) by sum of grant rows in mazer_coin_events, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';
comment on function mazer.mazer_leaderboard_streak_v1(integer) is
  'Read-only best-streak board: top N (1..100) by mazer_streak_states.best_streak, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';

-- Postcondition: abort the whole apply (nothing committed) on any unexpected access --------------------------------

do $postcondition$
declare
  v_fn text;
begin
  foreach v_fn in array array['mazer.mazer_leaderboard_coins_v1(integer)', 'mazer.mazer_leaderboard_streak_v1(integer)'] loop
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
