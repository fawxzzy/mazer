-- Read-only post-rollback read-back (one statement, passes the sb-query.ps1 screen). Run it after rollback.sql
-- instead of relying on the MAZER_MAILSTATE_ROLLBACK_KEPT_TABLE notice, which the wrapper may not show.
-- Expected after a rollback of an empty table: f, null, 0. Table kept with rows: t, <rows>, 0.
select
  to_regclass('mazer.mazer_mail_state') is not null as mail_table,
  case when to_regclass('mazer.mazer_mail_state') is not null then
    (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_mail_state', false, true, '')))[1]::text::bigint
  end as mail_rows,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and p.proname = 'mazer_mail_state_sync_v1') as functions;
