-- Read-only PRE-apply check for THIS change (one statement). Run it through the wrapper right before the box, in addition
-- to the generic preimage pack (scripts/db-scratch/run-preimage-pack.ps1, with -IncludeVolatile for waiting locks and long
-- transactions) and AFTER the streak-claim (mazer-streak-claim-20261219) and daily-maze (mazer-daily-maze-20261220-v3)
-- proposals have been applied and read back.
-- Expected: schema_mazer true, auth_uid true, hide_qa_column true, coin_ledger true, coin_kinds {grant},
-- streak_table true, daily_table true, progression_level_columns 4, function_exists false, runner_superuser false,
-- client_default_acl 0.
-- coin_event_rows, streak_rows, daily_rows and progression_rows are informational (the coins and streak boards aggregate
-- their whole source tables per call: a count far above ~1e6 means the totals-table follow-up comes first). Any other
-- value stops the apply for re-review.
select
  to_regnamespace('mazer') is not null as schema_mazer,
  to_regprocedure('auth.uid()') is not null as auth_uid,
  exists (select 1 from information_schema.columns where table_schema = 'mazer' and table_name = 'mazer_profiles' and column_name = 'leaderboard_hidden') as hide_qa_column,
  to_regclass('mazer.mazer_coin_events') is not null as coin_ledger,
  (select pg_catalog.array_agg(distinct e.kind order by e.kind) from mazer.mazer_coin_events e) as coin_kinds,
  (select count(*) from mazer.mazer_coin_events) as coin_event_rows,
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  case when to_regclass('mazer.mazer_streak_states') is null then null else
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_streak_states', false, true, '')))[1]::text::bigint end as streak_rows,
  to_regclass('mazer.mazer_daily_attempts') is not null as daily_table,
  case when to_regclass('mazer.mazer_daily_attempts') is null then null else
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_daily_attempts', false, true, '')))[1]::text::bigint end as daily_rows,
  (select count(*) from information_schema.columns where table_schema = 'mazer' and table_name = 'mazer_progression_states'
     and column_name in ('user_id', 'mode', 'player_level', 'level_reached_at')) as progression_level_columns,
  (select count(*) from mazer.mazer_progression_states) as progression_rows,
  exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = to_regnamespace('mazer')
    and p.proname in ('mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1')) as function_exists,
  (select r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user) as runner_superuser,
  (select count(*) from pg_catalog.pg_default_acl d
    where d.defaclnamespace = to_regnamespace('mazer')
      and exists (select 1 from pg_catalog.aclexplode(d.defaclacl) a where a.grantee in (select oid from pg_catalog.pg_roles where rolname in ('anon', 'authenticated')))) as client_default_acl;
