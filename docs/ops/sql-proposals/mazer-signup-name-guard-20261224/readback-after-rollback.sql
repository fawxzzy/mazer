-- Read-only read-back AFTER rollback.sql (one statement, NOT RUN against production).
-- Expected: function_exists false, trigger_exists false, rules_903_present true (this file does not touch #903),
-- users_triggers back to the preimage string
-- 'account_guard_username_claim,mazer_claim_signup_username_after_insert,mazer_register_user_after_insert,sync_username_signin_index'.
select
  to_regprocedure('mazer.mazer_signup_name_guard()') is not null as function_exists,
  exists (select 1 from pg_catalog.pg_trigger t
           where t.tgrelid = to_regclass('auth.users') and t.tgname = 'mazer_check_signup_name_after_insert') as trigger_exists,
  to_regprocedure('mazer.mazer_username_check_v1(text)') is not null as rules_903_present,
  (select pg_catalog.string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('auth.users') and not t.tgisinternal) as users_triggers
