-- Read-only, one statement, wrapper-safe (sb-query.ps1). Run right before the apply: the daily objects must be absent and
-- the objects apply.sql depends on present (coin ledger, streak states, S10's coin balance body).
-- Expected: t | t | t | t | t | t | t | 0
select
  to_regnamespace('mazer') is not null as schema_present,
  to_regclass('auth.users') is not null as auth_users_present,
  to_regprocedure('auth.uid()') is not null as auth_uid_present,
  to_regclass('mazer.mazer_profiles') is not null as profiles_present,
  (to_regclass('mazer.mazer_coin_events') is not null
    and to_regclass('mazer.mazer_streak_states') is not null) as coin_ledger_present,
  coalesce((select pg_catalog.md5(p.prosrc) = '9057c7abd86dd980f8db257229df6ccc' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)')), false) as s10_balance_applied,
  (to_regclass('mazer.mazer_daily_salts') is null
    and to_regclass('mazer.mazer_daily_attempts') is null
    and to_regclass('mazer.mazer_daily_tries') is null
    and to_regclass('mazer.mazer_coin_spends') is null
    and to_regclass('mazer.mazer_daily_bad_words') is null) as daily_tables_absent,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and (p.proname like 'mazer\_daily\_%' or p.proname = 'mazer_coin_spendable_v1'))
    as daily_functions;
