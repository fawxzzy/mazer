-- Read-only check after rollback.sql (one statement).
-- Expected: functions 0, coin_ledger true, streak_table true, daily_table true, progression_table true (the rollback
-- never touches a source table).
select
  (select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1')) as functions,
  to_regclass('mazer.mazer_coin_events') is not null as coin_ledger,
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  to_regclass('mazer.mazer_daily_attempts') is not null as daily_table,
  to_regclass('mazer.mazer_progression_states') is not null as progression_table;
