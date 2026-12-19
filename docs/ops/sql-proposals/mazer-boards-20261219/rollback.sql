-- Rollback for apply.sql (lifetime-coins + best-streak boards). PROPOSED, NOT APPLIED.
--
-- Drops the two read-only functions. They own no data, so nothing is lost: the coin ledger and the streak table are not
-- touched. A client that calls a dropped function gets "function does not exist" (PGRST202 / 42883) and the two tabs
-- show the board's "not set up yet" notice; the Level tab and everything else are unaffected. Re-running is a no-op.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_leaderboard_coins_v1(integer);
drop function if exists mazer.mazer_leaderboard_streak_v1(integer);

commit;
