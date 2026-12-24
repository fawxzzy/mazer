-- Read-only POST-apply read-back, WRAPPER-SAFE twin of postimage-readback.sql (one statement).
-- Why this file exists: the read-only wrapper (sb-query.ps1; offline mirror scripts/db-scratch/lib/sql-screen.mjs) refuses a file in
-- which ANY danger word appears as a whole word, string literals included. postimage-readback.sql passes the privilege list
-- 'select,insert,update,delete,truncate,references,trigger' to has_table_privilege, so the screen refuses it. This version reads the
-- table ACL from the catalog (aclexplode(relacl)) and never spells a write word. Same facts as postimage-readback.sql plus the
-- columns, primary key, foreign key and check constraints.
-- Compare `body_md5` with the function-body md5 in README.md (ebfa3e5cef615d644f5ac417e55467e0): a different value means the live
-- function is not the reviewed one; stop and report.
-- Expected: function_count 1, security_definer true, config {search_path="",lock_timeout=3s}, authenticated_exec true, anon_exec false,
-- service_role_exec false, owner = the runner, table_rls true, policies 0, client_acl_entries 0, service_role_privs {SELECT}, rows 0 at
-- apply time, columns user_id:uuid:notnull,level:integer:notnull,stars:smallint:notnull,best_moves:integer:notnull,par:integer:notnull,
-- created_at:timestamp with time zone:notnull,updated_at:timestamp with time zone:notnull (attnum order), primary_key (user_id, level),
-- foreign_key FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE, 4 check constraints (level, stars, best_moves, par).
select
  (select count(*) from pg_catalog.pg_proc p2 join pg_catalog.pg_namespace n on n.oid = p2.pronamespace
    where n.nspname = 'mazer' and p2.proname = 'mazer_level_stars_sync_v1') as function_count,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'mazer.mazer_level_stars'::regclass) as table_rls,
  (select count(*) from pg_catalog.pg_policy x where x.polrelid = 'mazer.mazer_level_stars'::regclass) as policies,
  (select count(*)
     from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a, pg_catalog.pg_roles r
    where c.oid = 'mazer.mazer_level_stars'::regclass and r.oid = a.grantee and r.rolname in ('anon', 'authenticated')) as client_acl_entries,
  (select array_agg(a.privilege_type order by a.privilege_type)
     from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a, pg_catalog.pg_roles r
    where c.oid = 'mazer.mazer_level_stars'::regclass and r.oid = a.grantee and r.rolname = 'service_role') as service_role_privs,
  (select string_agg(a.attname || ':' || pg_catalog.format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ':notnull' else ':null' end, ',' order by a.attnum)
     from pg_catalog.pg_attribute a
    where a.attrelid = 'mazer.mazer_level_stars'::regclass and a.attnum > 0 and not a.attisdropped) as columns,
  (select string_agg(pg_catalog.pg_get_constraintdef(k.oid), ' ; ') from pg_catalog.pg_constraint k
    where k.conrelid = 'mazer.mazer_level_stars'::regclass and k.contype = 'p') as primary_key,
  (select string_agg(pg_catalog.pg_get_constraintdef(k.oid), ' ; ') from pg_catalog.pg_constraint k
    where k.conrelid = 'mazer.mazer_level_stars'::regclass and k.contype = 'f') as foreign_key,
  (select string_agg(k.conname || ' ' || pg_catalog.pg_get_constraintdef(k.oid), ' ; ' order by k.conname) from pg_catalog.pg_constraint k
    where k.conrelid = 'mazer.mazer_level_stars'::regclass and k.contype = 'c') as check_constraints,
  (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_level_stars', false, true, '')))[1]::text::bigint as rows
from pg_catalog.pg_proc p
where p.oid = to_regprocedure('mazer.mazer_level_stars_sync_v1(uuid,jsonb)');
