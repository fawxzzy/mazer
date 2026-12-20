-- Read-only check after rollback.sql (one statement, wrapper-safe).
-- Expected on a day with no player rows: functions 0, daily_tables 0, coin_ledger true, streak_table true,
-- coin_balance_s10 true (the rollback never touches the coin ledger, the streak states or S10's balance body).
-- A non-zero daily_tables means a table with rows was kept on purpose (see the rollback NOTICE): export, then decide.
select
  (select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and (p.proname like 'mazer\_daily\_%' or p.proname = 'mazer_coin_spendable_v1')) as functions,
  ((to_regclass('mazer.mazer_daily_salts') is not null)::integer
    + (to_regclass('mazer.mazer_daily_attempts') is not null)::integer
    + (to_regclass('mazer.mazer_daily_tries') is not null)::integer
    + (to_regclass('mazer.mazer_coin_spends') is not null)::integer
    + (to_regclass('mazer.mazer_daily_bad_words') is not null)::integer) as daily_tables,
  to_regclass('mazer.mazer_coin_events') is not null as coin_ledger,
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  coalesce((select pg_catalog.md5(p.prosrc) = '9057c7abd86dd980f8db257229df6ccc' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)')), false) as coin_balance_s10;
