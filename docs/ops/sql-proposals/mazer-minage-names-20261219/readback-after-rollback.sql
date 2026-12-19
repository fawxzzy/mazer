-- Read-only read-back after rollback.sql (one statement, NOT RUN against production).
-- Expected: new_functions 0, new_trigger false, terms_table false; then EITHER age_table false and age_rows null
-- (empty table dropped) OR age_table true and age_rows > 0 (rows kept on purpose: notice
-- MAZER_NAMES_ROLLBACK_KEPT_AGE_TABLE); profile_triggers back to the three live names.
select
  (select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = 'mazer'::regnamespace
      and p.proname in ('mazer_username_check_v1', 'mazer_username_precheck_v1', 'mazer_check_username_before_write',
                        'mazer_age_confirmation_state_v1', 'mazer_age_confirm_v1')) as new_functions,
  exists (select 1 from pg_catalog.pg_trigger t
           where t.tgrelid = 'mazer.mazer_profiles'::regclass and t.tgname = 'mazer_check_username_before_write') as new_trigger,
  to_regclass('mazer.mazer_name_terms') is not null as terms_table,
  to_regclass('mazer.mazer_age_confirmations') is not null as age_table,
  case when to_regclass('mazer.mazer_age_confirmations') is null then null
       else (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml(
         'select count(*) as c from mazer.mazer_age_confirmations', false, true, '')))[1]::text::bigint end as age_rows,
  (select pg_catalog.string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_catalog.pg_trigger t
    where t.tgrelid = 'mazer.mazer_profiles'::regclass and not t.tgisinternal) as profile_triggers;
