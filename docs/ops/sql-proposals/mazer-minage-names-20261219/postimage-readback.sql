-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, one row per new function).
-- Compare each body_md5 with the values `node scratch-test/make-sums.mjs` prints (function body between "as $fn$" and
-- "$fn$;", LF, same order) and README.md. A different md5 means the live function is not the reviewed one: stop and
-- report, do not "fix" it blind.
-- Expected: 5 rows, security_definer true and owner = the runner on all; config contains search_path="" on all and
-- lock_timeout=3s on the two age functions; anon_exec true only on the precheck; authenticated_exec true on the
-- precheck and the two age functions; service_role_exec false on all; terms_count 108, terms_md5 as in README.md,
-- list_version 1, trigger_enabled 'O', age_rows 0 at apply time, client_table_privs false.
select
  p.proname as function_name,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  (select count(*) from mazer.mazer_name_terms) as terms_count,
  (select pg_catalog.md5(pg_catalog.string_agg(n.kind || ':' || n.term, ',' order by n.kind collate "C", n.term collate "C"))
     from mazer.mazer_name_terms n) as terms_md5,
  (select pg_catalog.max(n.list_version) from mazer.mazer_name_terms n) as list_version,
  (select t.tgenabled::text from pg_catalog.pg_trigger t
    where t.tgrelid = 'mazer.mazer_profiles'::regclass and t.tgname = 'mazer_check_username_before_write') as trigger_enabled,
  (select count(*) from mazer.mazer_age_confirmations) as age_rows,
  -- any table ACL entry for anon, authenticated or PUBLIC (grantee 0) on the two new tables, read from relacl so the
  -- file names no privilege keyword
  exists (select 1 from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a
           where c.oid in ('mazer.mazer_name_terms'::regclass, 'mazer.mazer_age_confirmations'::regclass)
             and (a.grantee = 0 or a.grantee in (select r.oid from pg_catalog.pg_roles r
                                                  where r.rolname in ('anon', 'authenticated')))) as client_table_privs
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and p.proname in ('mazer_username_check_v1', 'mazer_username_precheck_v1', 'mazer_check_username_before_write',
                    'mazer_age_confirmation_state_v1', 'mazer_age_confirm_v1')
order by case p.proname
  when 'mazer_username_check_v1' then 1 when 'mazer_username_precheck_v1' then 2
  when 'mazer_check_username_before_write' then 3 when 'mazer_age_confirmation_state_v1' then 4 else 5 end;
