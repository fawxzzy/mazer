-- Read-only, one statement, wrapper-safe (sb-query.ps1). Run right before the apply: the daily objects must be absent and
-- the objects apply.sql depends on present. Expected: t | t | t | t | t | 0
select
  to_regnamespace('mazer') is not null as schema_present,
  to_regclass('auth.users') is not null as auth_users_present,
  to_regprocedure('auth.uid()') is not null as auth_uid_present,
  to_regclass('mazer.mazer_profiles') is not null as profiles_present,
  (to_regclass('mazer.mazer_daily_salts') is null
    and to_regclass('mazer.mazer_daily_attempts') is null
    and to_regclass('mazer.mazer_daily_bad_words') is null) as daily_tables_absent,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and p.proname like 'mazer\_daily\_%') as daily_functions;
