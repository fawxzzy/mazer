-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, one row for the new function).
-- Compare body_md5 with the value `node scratch-test/make-sums.mjs` prints (function body between "as $fn$" and "$fn$;", LF)
-- and README.md. A different md5 means the live function is not the reviewed one: stop and report, do not "fix" it blind.
-- Expected: security_definer true, owner postgres, config {"search_path=\"\""}, anon_exec false, authenticated_exec false,
-- service_role_exec false, auth_admin_exec true, trigger_enabled 'O', trigger_type 5 (row + insert, after),
-- trigger_function mazer_signup_name_guard, first_after_insert_trigger mazer_check_signup_name_after_insert.
select
  p.proname as function_name,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  p.proconfig as config,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  has_function_privilege('supabase_auth_admin', p.oid, 'execute') as auth_admin_exec,
  (select t.tgenabled::text from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('auth.users') and t.tgname = 'mazer_check_signup_name_after_insert') as trigger_enabled,
  (select t.tgtype from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('auth.users') and t.tgname = 'mazer_check_signup_name_after_insert') as trigger_type,
  (select f.proname from pg_catalog.pg_trigger t join pg_catalog.pg_proc f on f.oid = t.tgfoid
    where t.tgrelid = to_regclass('auth.users') and t.tgname = 'mazer_check_signup_name_after_insert') as trigger_function,
  (select t.tgname from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('auth.users') and not t.tgisinternal
      and (t.tgtype & 2) = 0 and (t.tgtype & 4) = 4 and (t.tgtype & 1) = 1
    order by t.tgname collate "C" limit 1) as first_after_insert_trigger
from pg_catalog.pg_proc p
where p.oid = to_regprocedure('mazer.mazer_signup_name_guard()')
