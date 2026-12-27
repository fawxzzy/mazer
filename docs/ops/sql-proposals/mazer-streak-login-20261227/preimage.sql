-- Read-only preimage, right before apply.sql. ONE statement, wrapper-safe (no danger word, even in literals).
-- Expected: board_md5 = 667fe75d13acf24bf6de8eb89fc6ac9c (else STOP: the live board is not the 2026-12-24 body);
-- login_absent true; play_present true; streak_table true; profiles_table true; audit_absent true;
-- board_authenticated_exec true; board_anon_exec false. streak_rows / named_unhidden_rows / daily_attempt_users are
-- counts to compare with postimage-readback.sql (the apply writes no row).
select
  (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)')) as board_md5,
  to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null as login_absent,
  to_regprocedure('mazer.mazer_streak_play_v1(uuid)') is not null as play_present,
  to_regclass('mazer.mazer_streak_states') is not null as streak_table,
  to_regclass('mazer.mazer_profiles') is not null as profiles_table,
  to_regclass('mazer.mazer_streak_login_backfill_20261227') is null as audit_absent,
  has_function_privilege('authenticated', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute') as board_authenticated_exec,
  has_function_privilege('anon', 'mazer.mazer_leaderboard_streak_v1(integer)', 'execute') as board_anon_exec,
  (select pg_catalog.count(*) from mazer.mazer_streak_states) as streak_rows,
  (select pg_catalog.count(*) from mazer.mazer_streak_states s join mazer.mazer_profiles p on p.user_id = s.user_id
    where p.username is not null and not p.leaderboard_hidden) as named_unhidden_rows,
  (select pg_catalog.count(distinct a.user_id) from mazer.mazer_daily_attempts a) as daily_attempt_users;