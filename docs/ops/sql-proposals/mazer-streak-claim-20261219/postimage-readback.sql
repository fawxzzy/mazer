-- Read-only POST-apply read-back and prod-vs-repo md5 check. ONE statement, one row per function (4 rows), wrapper-safe:
-- the read-only wrapper (sb-query.ps1; offline mirror scripts/db-scratch/lib/sql-screen.mjs) refuses a file in which any
-- danger word appears as a whole word, string literals included, and returns only the LAST statement's rows. So this file
-- reads the table ACL with aclexplode(relacl) instead of spelling write privileges, and holds everything in one select.
-- Compare each `body_md5` with the md5s printed by `node scratch-test/make-sums.mjs` (function body between "as $$" and
-- "$$;", LF; the same order) and in README.md. A different md5 means the live function is not the reviewed one: stop and
-- report, do not "fix" it blind.
-- Expected: 4 rows. security_definer true on all; config {search_path=""} on the helper and
-- {search_path="",lock_timeout=3s} on the three client functions; authenticated_exec true on the three client functions
-- and false on the helper; anon_exec false and service_role_exec false on all; owner = the runner; table_rls true,
-- policies 0, client_acl_entries 0, service_role_privs {SELECT}, rows 0 at apply time; columns (attnum order)
-- user_id:uuid:notnull,current_streak:integer:notnull,best_streak:integer:notnull,last_play_day:date:notnull,
-- last_claim_day:date:null,claimed_coins_total:integer:notnull,created_at:timestamp with time zone:notnull,
-- updated_at:timestamp with time zone:notnull; foreign_key FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE
-- CASCADE; authenticated_schema_usage true (the client functions are unreachable without it).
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
  (select count(*)
     from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a, pg_catalog.pg_roles r
    where c.oid = 'mazer.mazer_streak_states'::regclass and r.oid = a.grantee and r.rolname in ('anon', 'authenticated')) as client_acl_entries,
  (select array_agg(a.privilege_type order by a.privilege_type)
     from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a, pg_catalog.pg_roles r
    where c.oid = 'mazer.mazer_streak_states'::regclass and r.oid = a.grantee and r.rolname = 'service_role') as service_role_privs,
  (pg_catalog.xpath('/row/c/text()', pg_catalog.query_to_xml('select count(*) as c from mazer.mazer_streak_states', false, true, '')))[1]::text::bigint as rows,
  (select string_agg(a.attname || ':' || pg_catalog.format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ':notnull' else ':null' end, ',' order by a.attnum)
     from pg_catalog.pg_attribute a
    where a.attrelid = 'mazer.mazer_streak_states'::regclass and a.attnum > 0 and not a.attisdropped) as columns,
  (select string_agg(pg_catalog.pg_get_constraintdef(k.oid), ' ; ') from pg_catalog.pg_constraint k
    where k.conrelid = 'mazer.mazer_streak_states'::regclass and k.contype = 'f') as foreign_key,
  has_schema_privilege('authenticated', 'mazer', 'usage') as authenticated_schema_usage
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and p.proname in ('mazer_streak_state_build_v1', 'mazer_streak_state_v1', 'mazer_streak_play_v1', 'mazer_streak_claim_v1')
order by case p.proname when 'mazer_streak_state_build_v1' then 1 when 'mazer_streak_state_v1' then 2 when 'mazer_streak_play_v1' then 3 else 4 end;
