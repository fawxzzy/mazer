-- Read-only, one statement, wrapper-safe (sb-query.ps1). Run right before the apply. The daily maze objects this data
-- depends on must be present and the bad-word table must be EMPTY. Expected: t | t | t | t | 0
select
  to_regnamespace('mazer') is not null as schema_present,
  to_regclass('mazer.mazer_daily_bad_words') is not null as table_present,
  (select count(*) = 2 from pg_catalog.pg_attribute a
    where a.attrelid = to_regclass('mazer.mazer_daily_bad_words') and a.attnum > 0 and not a.attisdropped
      and a.attname in ('word', 'created_at')) as table_shape_ok,
  to_regprocedure('mazer.mazer_daily_public_name_v1(uuid,text)') is not null as name_function_present,
  case when to_regclass('mazer.mazer_daily_bad_words') is null then null
    else (xpath('/row/c/text()', query_to_xml('select count(*) as c from mazer.mazer_daily_bad_words', false, true, '')))[1]::text::integer
  end as existing_rows;
