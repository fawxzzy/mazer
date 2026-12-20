-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, one row per function).
-- Compare each `body_md5` with the md5s printed by `node scratch-test/make-sums.mjs` (function body between "as $$" and
-- "$$;", LF; the same order) and by scratch-test/pglite/run-pglite.cjs. A different md5 means the live function is not the
-- reviewed one: stop and report, do not "fix" it blind.
-- Expected: 4 rows. security_definer true on all; config {search_path=""} on the helper and
-- {search_path="",lock_timeout=3s} on the three client functions; authenticated_exec true on the three client functions
-- and false on the helper; anon_exec false and service_role_exec false on all; owner = the runner; table_rls true,
-- policies 0, client_table_privs false, service_role_select true, rows 0 at apply time.
select
  p.proname as function_name,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'mazer.mazer_streak_states'::regclass) as table_rls,
  (select count(*) from pg_catalog.pg_policy x where x.polrelid = 'mazer.mazer_streak_states'::regclass) as policies,
  (has_table_privilege('anon', 'mazer.mazer_streak_states', 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('authenticated', 'mazer.mazer_streak_states', 'select,insert,update,delete,truncate,references,trigger')) as client_table_privs,
  has_table_privilege('service_role', 'mazer.mazer_streak_states', 'select') as service_role_select,
  (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_streak_states', false, true, '')))[1]::text::bigint as rows
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and p.proname in ('mazer_streak_state_build_v1', 'mazer_streak_state_v1', 'mazer_streak_play_v1', 'mazer_streak_claim_v1')
order by case p.proname when 'mazer_streak_state_build_v1' then 1 when 'mazer_streak_state_v1' then 2 when 'mazer_streak_play_v1' then 3 else 4 end;

-- Second read-only statement (one row): table shape, cascade FK to auth.users, authenticated USAGE on schema mazer.
-- Expected: columns = the table's column list in ordinal order (compare with apply.sql), fk_cascade true,
-- authenticated_schema_usage true (the client functions are unreachable without it).
select
  (select string_agg(a.attname, ',' order by a.attnum) from pg_catalog.pg_attribute a
    where a.attrelid = 'mazer.mazer_streak_states'::regclass and a.attnum > 0 and not a.attisdropped) as columns,
  exists (select 1 from pg_catalog.pg_constraint k
    where k.conrelid = 'mazer.mazer_streak_states'::regclass and k.contype = 'f'
      and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c') as fk_cascade,
  has_schema_privilege('authenticated', 'mazer', 'usage') as authenticated_schema_usage;
