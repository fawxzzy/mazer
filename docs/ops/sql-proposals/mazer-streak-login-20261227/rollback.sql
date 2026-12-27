-- Rollback of mazer-streak-login-20261227 (one transaction). Restores the state the 2026-12-24 boards apply left:
--   * drops mazer.mazer_streak_login_v1(uuid) (the client then falls back to the state read + play call by itself,
--     PGRST202/42883 = "login function missing", no stop);
--   * puts back the EXACT 2026-12-24 body of mazer.mazer_leaderboard_streak_v1 (copied byte for byte from
--     docs/ops/sql-proposals/mazer-boards-20261219/apply.sql) and its comment; owner and ACL are kept by
--     create or replace. The postcondition re-checks md5(prosrc) = 667fe75d13acf24bf6de8eb89fc6ac9c.
-- Rows the login function wrote stay in mazer.mazer_streak_states: they have the same shape a play wrote, the play
-- path keeps counting from them. To undo a backfill, run rollback-backfill.sql FIRST (it needs the audit table).
-- Guard: refuses unless the live board body is this proposal's body or already the 2026-12-24 one.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
declare
  v_md5 text;
begin
  select pg_catalog.md5(p.prosrc) into v_md5
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)');
  if v_md5 is null then
    raise exception 'MAZER_STREAK_LOGIN_ROLLBACK_MISSING_BOARD';
  end if;
  if v_md5 not in ('667fe75d13acf24bf6de8eb89fc6ac9c', 'bf9213b0460b29ebeadf4635dae05c15') then
    raise exception 'MAZER_STREAK_LOGIN_ROLLBACK_BOARD_MD5 live=%', v_md5;
  end if;
end;
$preflight$;

drop function if exists mazer.mazer_streak_login_v1(uuid);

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

comment on function mazer.mazer_leaderboard_streak_v1(integer) is
  'Read-only best-streak board: best streak of server-verified daily-maze finishes, ranks shared on equal streaks, plus the caller''s own row. QA (leaderboard_hidden) and unnamed accounts are not ranked.';

do $postcondition$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)')) <> '667fe75d13acf24bf6de8eb89fc6ac9c' then
    raise exception 'MAZER_STREAK_LOGIN_ROLLBACK_POSTCONDITION_BOARD_MD5';
  end if;
  if not has_function_privilege('authenticated', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute')
     or has_function_privilege('anon', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute') then
    raise exception 'MAZER_STREAK_LOGIN_ROLLBACK_POSTCONDITION_BOARD_ACL';
  end if;
  if to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is not null then
    raise exception 'MAZER_STREAK_LOGIN_ROLLBACK_POSTCONDITION_LOGIN_STILL_THERE';
  end if;
end;
$postcondition$;

commit;
