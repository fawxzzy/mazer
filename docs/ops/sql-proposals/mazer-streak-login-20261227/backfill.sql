-- Backfill for mazer-streak-login-20261227 (OPTIONAL, separate transaction, run only AFTER apply.sql). PROPOSED, NOT APPLIED.
-- Why: before the login function, a day only counted when a level was finished, so existing accounts (Zac's too) hold a
-- lower streak than the days they actually signed in. This raises each account to the login days the database can PROVE:
--   * every day with a row in mazer.mazer_daily_attempts (any status: a Daily attempt needs a signed-in account), and
--   * every day of the run already stored in mazer.mazer_streak_states (last_play_day - current_streak + 1 .. last_play_day).
-- Sign-ins with no Daily attempt and no finished level left no trace: they cannot be recovered and are not invented.
-- Rule: RAISE ONLY. current = the run ending on the latest proven day; best = greatest(old best, longest proven run);
-- last_play_day = the latest proven day. No row is lowered; claims and coin totals are never touched.
-- Every changed row is recorded in mazer.mazer_streak_login_backfill_20261227 (old and new values) so
-- rollback-backfill.sql can put it back exactly; that table is closed to every client role.
-- Expected effect for Zac's account: run preimage-zac.sql first; his best/current after = the numbers its
-- `proven_*` columns show.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
begin
  if to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null then
    raise exception 'MAZER_STREAK_LOGIN_BACKFILL_NEEDS_APPLY';
  end if;
  if to_regclass('mazer.mazer_daily_attempts') is null then
    raise exception 'MAZER_STREAK_LOGIN_BACKFILL_MISSING_DAILY_ATTEMPTS';
  end if;
  if to_regclass('mazer.mazer_streak_login_backfill_20261227') is not null then
    raise exception 'MAZER_STREAK_LOGIN_BACKFILL_ALREADY_RUN';
  end if;
end;
$preflight$;

create table mazer.mazer_streak_login_backfill_20261227 (
  user_id uuid primary key,
  inserted boolean not null,
  old_current integer,
  old_best integer,
  old_last date,
  new_current integer not null,
  new_best integer not null,
  new_last date not null,
  created_at timestamptz not null default pg_catalog.now()
);
revoke all on table mazer.mazer_streak_login_backfill_20261227 from public, anon, authenticated, service_role;
alter table mazer.mazer_streak_login_backfill_20261227 enable row level security;

-- Block sign-ins (mazer_streak_login_v1 / mazer_streak_play_v1 upserts) until this transaction ends, so no login can
-- commit between the snapshot below and the upsert. A sign-in already in flight finishes first (the lock waits for it,
-- up to lock_timeout) and is then part of the snapshot; a sign-in that arrives later waits and lands on top.
lock table mazer.mazer_streak_states in share row exclusive mode;

-- One statement: every CTE reads the snapshot from before the upsert, so `old` holds the pre-backfill values.
with today as (
  select (pg_catalog.timezone('utc', pg_catalog.now()))::date as d
),
days as (
  select a.user_id, a.day
  from mazer.mazer_daily_attempts a, today
  where a.day <= today.d
  union
  select s.user_id, s.last_play_day - k.n
  from mazer.mazer_streak_states s
  cross join lateral pg_catalog.generate_series(0, s.current_streak - 1) as k(n)
),
islands as (
  select d.user_id, d.day, d.day - (pg_catalog.row_number() over (partition by d.user_id order by d.day))::integer as grp
  from days d
),
runs as (
  select i.user_id, pg_catalog.max(i.day) as last_day, pg_catalog.count(*)::integer as len
  from islands i
  group by i.user_id, i.grp
),
proven as (
  select
    r.user_id,
    pg_catalog.max(r.last_day) as latest_day,
    least((pg_catalog.array_agg(r.len order by r.last_day desc))[1], 100000) as latest_len,
    least(pg_catalog.max(r.len), 100000) as best_len
  from runs r
  group by r.user_id
),
old as (
  select s.user_id, s.current_streak, s.best_streak, s.last_play_day
  from mazer.mazer_streak_states s
),
up as (
  -- The stored run is part of `days`, so latest_day >= the stored last day and, on the same day, latest_len >= the
  -- stored current: taking the proven values never lowers anything.
  insert into mazer.mazer_streak_states as t (user_id, current_streak, best_streak, last_play_day)
  select p.user_id, p.latest_len, p.best_len, p.latest_day
  from proven p
  on conflict (user_id) do update set
    current_streak = excluded.current_streak,
    best_streak = greatest(t.best_streak, excluded.best_streak),
    last_play_day = excluded.last_play_day,
    updated_at = pg_catalog.now()
  where excluded.last_play_day >= t.last_play_day
    and (excluded.last_play_day > t.last_play_day
      or excluded.current_streak > t.current_streak
      or excluded.best_streak > t.best_streak)
  returning t.user_id, t.current_streak, t.best_streak, t.last_play_day, (t.xmax = 0) as inserted
)
insert into mazer.mazer_streak_login_backfill_20261227 (user_id, inserted, old_current, old_best, old_last, new_current, new_best, new_last)
select u.user_id, u.inserted, o.current_streak, o.best_streak, o.last_play_day, u.current_streak, u.best_streak, u.last_play_day
from up u
left join old o on o.user_id = u.user_id;

do $report$
declare
  v_inserted integer;
  v_updated integer;
begin
  select pg_catalog.count(*) filter (where b.inserted), pg_catalog.count(*) filter (where not b.inserted)
    into v_inserted, v_updated
  from mazer.mazer_streak_login_backfill_20261227 b;
  raise notice 'MAZER_STREAK_LOGIN_BACKFILL inserted=% raised=%', v_inserted, v_updated;
  if exists (select 1 from mazer.mazer_streak_login_backfill_20261227 b
             where not b.inserted and (b.new_best < b.old_best or b.new_last < b.old_last
               or (b.new_last = b.old_last and b.new_current < b.old_current))) then
    raise exception 'MAZER_STREAK_LOGIN_BACKFILL_LOWERED_A_ROW';
  end if;
end;
$report$;

commit;
