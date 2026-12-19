-- Rollback for apply.sql (coins, streak and level boards). PROPOSED, NOT APPLIED.
-- Round 3 (2026-12-19): CHANGED from round 2, which dropped two functions; it now also drops mazer_leaderboard_level_v1.
--
-- Drops the three read-only functions. They own no data, so nothing is lost: the coin ledger, the daily-maze attempts,
-- the streak table and the progression table are not touched. A client that calls a dropped function gets "function does
-- not exist" (PGRST202 / 42883) and the tab shows the board's "not set up yet" notice; the live Endless board
-- (mazer_leaderboard_page / _self_rank) and everything else are unaffected. Re-running is a no-op.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_leaderboard_coins_v1(integer);
drop function if exists mazer.mazer_leaderboard_streak_v1(integer);
drop function if exists mazer.mazer_leaderboard_level_v1(integer);

commit;
