-- Read-only POST-apply read-back and prod-vs-repo md5 check. ONE statement, one row per function, wrapper-safe.
-- Compare body_md5 with `node scratch-test/make-sums.mjs` (bodies between "as $$" and "$$;", LF, file order):
--   mazer_streak_login_v1 = the first md5 it prints, mazer_leaderboard_streak_v1 = bf9213b0460b29ebeadf4635dae05c15.
-- Expected: 2 rows; definer true; authenticated_exec true; anon_exec false; service_role_exec false;
-- board_reads_daily false; streak_rows equal to the preimage (the apply writes no row).
select
  p.proname as function_name,
  pg_catalog.md5(p.prosrc) as body_md5,
  p.prosecdef as definer,
  p.proconfig as config,
  pg_catalog.pg_get_userbyid(p.proowner) as owner,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
  has_function_privilege('anon', p.oid, 'execute') as anon_exec,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_exec,
  p.prosrc like '%mazer_daily_attempts%' as board_reads_daily,
  (select pg_catalog.count(*) from mazer.mazer_streak_states) as streak_rows
from pg_catalog.pg_proc p
where p.pronamespace = 'mazer'::regnamespace
  and p.proname in ('mazer_streak_login_v1', 'mazer_leaderboard_streak_v1')
order by case p.proname when 'mazer_streak_login_v1' then 1 else 2 end;