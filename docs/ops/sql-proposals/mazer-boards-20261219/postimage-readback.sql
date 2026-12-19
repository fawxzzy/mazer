-- Read-only POST-apply read-back and prod-vs-repo md5 check (one statement, one row per function).
-- Compare each `body_md5` with the md5s printed by `node scratch-test/make-sums.mjs` (function body between "as $$" and
-- "$$;", LF; the same order: coins, streak, level) and by scratch-test/pglite/run-pglite.cjs. A different md5 means the
-- live function is not the reviewed one: stop and report, do not "fix" it blind.
-- Expected: 3 rows. security_definer true, volatility s, config {search_path=""}, authenticated_exec true, anon_exec
-- false, service_role_exec false, public_exec false, owner = the runner.
select
  p.proname as function_name,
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
  and p.proname in ('mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1')
order by case p.proname when 'mazer_leaderboard_coins_v1' then 1 when 'mazer_leaderboard_streak_v1' then 2 else 3 end;
