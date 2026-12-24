-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, one row per function, wrapper-safe).
-- Compare each body_md5 with the md5s printed by `node scratch-test/make-sums.mjs` (function body between "as $$" and
-- "$$;", LF). A different md5 means the live function is not the reviewed one: stop and report, do not "fix" it blind.
-- Expected: 11 rows, owner = the runner, config {search_path=""} (plus lock_timeout on the definer functions).
--   helpers (today, public_name, spendable, ranked, outcome): security_definer false, every *_exec false.
--   start, retry, state: security_definer true, authenticated_exec true, anon/service_role/public false.
--   leaderboard: security_definer true, anon_exec true, authenticated_exec true, service_role/public false.
--   replay_context, record: security_definer true, service_role_exec true, anon/authenticated/public false.
select
  p.oid::regprocedure::text as function_signature,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as security_definer,
  p.provolatile as volatility,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  exists (select 1 from pg_catalog.aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and (p.proname like 'mazer\_daily\_%' or p.proname = 'mazer_coin_spendable_v1')
order by p.proname;
