-- Read-only, after rollback.sql. ONE statement, wrapper-safe.
-- Expected: login_absent true; board_md5 = 667fe75d13acf24bf6de8eb89fc6ac9c (the 2026-12-24 body is back);
-- board_authenticated_exec true; board_anon_exec false; audit_absent true once rollback-backfill.sql ran (or no backfill).
select
  to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null as login_absent,
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)')) as board_md5,
  has_function_privilege('authenticated', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute') as board_authenticated_exec,
  has_function_privilege('anon', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute') as board_anon_exec,
  to_regclass('mazer.mazer_streak_login_backfill_20261227') is null as audit_absent;