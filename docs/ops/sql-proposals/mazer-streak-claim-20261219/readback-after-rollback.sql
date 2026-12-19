-- Read-only post-rollback read-back (one statement). Run it after rollback.sql instead of relying on the
-- MAZER_STREAK_ROLLBACK_KEPT_TABLE notice, which the wrapper may not show.
-- Expected after a rollback of an empty table: f, null, 0. Table kept with rows: t, <rows>, 0.
select
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  case when to_regclass('mazer.mazer_streak_states') is not null then
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_streak_states', false, true, '')))[1]::text::bigint
  end as streak_rows,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and p.proname in ('mazer_streak_state_build_v1', 'mazer_streak_state_v1', 'mazer_streak_play_v1', 'mazer_streak_claim_v1')) as functions;
