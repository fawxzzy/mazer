-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, passes the sb-query.ps1 screen).
-- Compare `body_md5` with the md5 printed by `node scripts/db-scratch/scratch-pg.mjs body-md5 apply.sql` (field md5Lf; the file is LF,
-- the stored body must equal it byte for byte) and with BODY_MD5 in scratch-test/pg17/run-pg17-extra.txt. A different md5 means the
-- live function is not the reviewed one: stop and report, do not "fix" it blind.
-- Expected: function_count 1, security_definer true, config {search_path="",lock_timeout=3s}, authenticated true, anon false,
-- service_role false, owner = the runner, table_rls true, policies 0, client_table_privs false, service_role_select true, rows 0 at apply time.
select
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'mazer' and p.proname = 'mazer_mail_state_sync_v1') as function_count,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'mazer.mazer_mail_state'::regclass) as table_rls,
  (select count(*) from pg_catalog.pg_policy x where x.polrelid = 'mazer.mazer_mail_state'::regclass) as policies,
  (has_table_privilege('anon', 'mazer.mazer_mail_state', 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('authenticated', 'mazer.mazer_mail_state', 'select,insert,update,delete,truncate,references,trigger')) as client_table_privs,
  has_table_privilege('service_role', 'mazer.mazer_mail_state', 'select') as service_role_select,
  (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_mail_state', false, true, '')))[1]::text::bigint as rows
from pg_catalog.pg_proc p
where p.oid = to_regprocedure('mazer.mazer_mail_state_sync_v1(uuid,jsonb)');
