-- Read-only cause readback for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- Lists usernames only (no emails, no ids) for signed-in or anonymous accounts with a cycle receipt since UTC 2026-12-26
-- that either have no streak row or sent a receipt with hazardScheduleVersion below 4 (an old cached build).
-- passes_board_filter is the mazer_leaderboard_streak_v1 filter (username not null and not leaderboard_hidden); the
-- board also needs a streak row. authenticated_config shows the client role's statement_timeout.
with recent as (
  select r.user_id,
         (pg_catalog.timezone('utc', r.created_at))::date as day,
         pg_catalog.jsonb_path_query_first(r.receipt, 'strict $.**.hazardScheduleVersion') #>> '{}' as hazard_version
  from mazer.mazer_cycle_receipts r
  where r.created_at >= timestamptz '2026-12-26 00:00:00+00'
)
select
  p.username,
  coalesce(u.is_anonymous, false) as anonymous,
  coalesce(p.username is not null and not p.leaderboard_hidden, false) as passes_board_filter,
  s.user_id is not null as has_streak_row,
  s.best_streak,
  s.last_play_day,
  count(*) as receipts,
  min(x.day) as first_day,
  max(x.day) as last_day,
  pg_catalog.string_agg(distinct coalesce(x.hazard_version, 'none'), ',') as hazard_versions,
  (select pg_catalog.array_to_string(r.rolconfig, ',') from pg_catalog.pg_roles r where r.rolname = 'authenticated') as authenticated_config
from recent x
join auth.users u on u.id = x.user_id
left join mazer.mazer_profiles p on p.user_id = x.user_id
left join mazer.mazer_streak_states s on s.user_id = x.user_id
group by p.username, u.is_anonymous, p.leaderboard_hidden, s.user_id, s.best_streak, s.last_play_day
having s.user_id is null
    or pg_catalog.bool_or(x.hazard_version ~ '^[0-9]+$' and x.hazard_version::int < 4)
order by min(x.day), p.username;
