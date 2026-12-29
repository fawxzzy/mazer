-- Read-only activity readback for mazer-streak-receipt-login-20261229 (wrapper-safe: one statement, no danger words).
-- Question: do current builds upload cycle receipts (remote progression on), or did nobody finish a level?
-- Per UTC day since 2026-12-01, counts only (no usernames, no ids), one row per source:
--   receipt_hz<N>     cycle receipts by hazardScheduleVersion found anywhere in the receipt json ('none' = absent)
--   coin_grant        coin events (one per collected coin in a finished level, synced by mazer_coin_sync_v1)
--   level_star        level star rows created or changed that day (one per finished level with a better result)
--   progression       progression rows changed that day
--   streak_touch      streak rows changed that day (sign-in, play or claim)
--   daily_finish      daily maze attempts finished that day
-- accounts = distinct accounts, signed_in = non-anonymous accounts, rows = rows.
with ev as (
  select r.user_id, r.created_at as at,
         'receipt_hz' || coalesce(pg_catalog.jsonb_path_query_first(r.receipt, 'strict $.**.hazardScheduleVersion') #>> '{}', 'none') as source
  from mazer.mazer_cycle_receipts r
  where r.created_at >= timestamptz '2026-12-01 00:00:00+00'
  union all
  select c.user_id, c.created_at, 'coin_grant' from mazer.mazer_coin_events c
  where c.created_at >= timestamptz '2026-12-01 00:00:00+00'
  union all
  select l.user_id, l.updated_at, 'level_star' from mazer.mazer_level_stars l
  where l.updated_at >= timestamptz '2026-12-01 00:00:00+00'
  union all
  select p.user_id, p.updated_at, 'progression' from mazer.mazer_progression_states p
  where p.updated_at >= timestamptz '2026-12-01 00:00:00+00'
  union all
  select s.user_id, s.updated_at, 'streak_touch' from mazer.mazer_streak_states s
  where s.updated_at >= timestamptz '2026-12-01 00:00:00+00'
  union all
  select a.user_id, a.finished_at, 'daily_finish' from mazer.mazer_daily_attempts a
  where a.finished_at >= timestamptz '2026-12-01 00:00:00+00'
)
select (pg_catalog.timezone('utc', ev.at))::date as day,
       ev.source,
       count(distinct ev.user_id) as accounts,
       count(distinct ev.user_id) filter (where not coalesce(u.is_anonymous, false)) as signed_in,
       count(*) as rows
from ev
left join auth.users u on u.id = ev.user_id
group by 1, 2
order by 1, 2;
