-- Read-only: Zac's streak rows (the owner bug of 2026-12-27). ONE statement, wrapper-safe. Matches usernames containing
-- "fawx" (edit the pattern if his username differs). Prints no secret, only streak numbers and days.
--   badge_current / badge_best / last_login_day: the row the badge and (after apply) the board read.
--   old_board_value: what the live Streak board ranks him by today (best streak of finished Daily mazes).
--   proven_best / proven_current / proven_last: what backfill.sql would raise him to (login days the database can prove:
--   Daily attempt days of any status + the stored run).
select
  p.username,
  p.leaderboard_hidden,
  s.current_streak as badge_current,
  s.best_streak as badge_best,
  s.last_play_day as last_login_day,
  s.last_claim_day,
  (select pg_catalog.max(a.streak) from mazer.mazer_daily_attempts a where a.user_id = p.user_id and a.status = 'finished') as old_board_value,
  (select pg_catalog.count(*) from mazer.mazer_daily_attempts a where a.user_id = p.user_id) as daily_attempt_days,
  pr.best_len as proven_best,
  pr.latest_len as proven_current,
  pr.latest_day as proven_last,
  (pg_catalog.timezone('utc', pg_catalog.now()))::date as utc_today
from mazer.mazer_profiles p
left join mazer.mazer_streak_states s on s.user_id = p.user_id
left join lateral (
  with days as (
    select a.day from mazer.mazer_daily_attempts a
    where a.user_id = p.user_id and a.day <= (pg_catalog.timezone('utc', pg_catalog.now()))::date
    union
    select s.last_play_day - k.n from pg_catalog.generate_series(0, coalesce(s.current_streak, 0) - 1) as k(n)
  ),
  runs as (
    select pg_catalog.max(g.day) as last_day, pg_catalog.count(*)::integer as len
    from (select d.day, d.day - (pg_catalog.row_number() over (order by d.day))::integer as grp from days d) g
    group by g.grp
  )
  select pg_catalog.max(r.len) as best_len,
         (pg_catalog.array_agg(r.len order by r.last_day desc))[1] as latest_len,
         pg_catalog.max(r.last_day) as latest_day
  from runs r
) pr on true
where p.username ilike '%fawx%'
order by p.username;