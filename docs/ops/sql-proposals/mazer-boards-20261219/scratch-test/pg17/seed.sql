-- Seed run after the source tables exist (REAL coin-seen migration + REAL streak-claim apply + REAL daily-maze apply),
-- before this apply. Rows are written as the runner (the table owner), the way the server functions would leave them.
-- Coins EARNED = grant rows + daily coins (finish + streak + rank) + claimed_coins_total; streak = best server-verified
-- daily finish streak; level = endless player_level.
--
--   user        coins (grants + daily + claims)   daily finishes (best streak, first day)   endless level (reached at)
--   c3 charlie  20 + 0 + 0       = 20  (rank 1)   streaks 1..5, best 5 (rank 1); a REJECTED  30 (null reached_at)
--                                                  row carries streak 9: never counted
--   a1 alpha     5 + 4 + 3       = 12  (rank 2)   streaks 1,2,3, best 3 on 12-08 (rank 2)    30 (10:00)
--   b2 bravo     9 + 0 + 3       = 12  (rank 2)   streaks 1,2,3 then 1,2,3, best 3 first on  30 (09:00, first)
--                                                  12-03, again 12-12 (rank 2, listed first:
--                                                  first day counts, not latest); CLIENT row
--                                                  says 7: never counted
--   g7 golf      0 + 12 + 0      = 12  (rank 2)   streak 1 on 12-18 (rank 4); a rejected row 40 (rank 1)
--   h8 hotel     7 + 0 + 0       =  7  (rank 5)   none; CLIENT streak row says 50: not listed 12 (rank 5)
--   d4 qa_delta 100 + 0 + 0      = 100 hidden     streak 1, hidden                          99 hidden
--   e5 (no username) 20 + 2 + 0  = 22  unnamed    streak 2, unnamed                         50 unnamed
--   f6 foxtrot   0                = 0  not listed  none                                      mode 'daily' 80: not listed
--   99 has no profile and no rows at all.
-- Ties: coins 12 x3 (inside the tie by username: alpha, bravo, golf), streak 3 x2 (first day reached: bravo, alpha),
-- level 30 x3 (level_reached_at asc nulls last: bravo, alpha, charlie). Next rank after a tie skips (1,2,2,2,5).
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000d4'),
  ('00000000-0000-0000-0000-0000000000e5'),
  ('00000000-0000-0000-0000-0000000000f6'),
  ('00000000-0000-0000-0000-0000000000a7'),
  ('00000000-0000-0000-0000-0000000000a8'),
  ('00000000-0000-0000-0000-000000000099');

insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values
  ('00000000-0000-0000-0000-0000000000a1', 'alpha', false),
  ('00000000-0000-0000-0000-0000000000b2', 'bravo', false),
  ('00000000-0000-0000-0000-0000000000c3', 'charlie', false),
  ('00000000-0000-0000-0000-0000000000d4', 'qa_delta', true),
  ('00000000-0000-0000-0000-0000000000e5', null, false),
  ('00000000-0000-0000-0000-0000000000f6', 'foxtrot', false),
  ('00000000-0000-0000-0000-0000000000a7', 'golf', false),
  ('00000000-0000-0000-0000-0000000000a8', 'hotel', false);

-- Board coins: grant rows (amount 1 each, one per coin id).
insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level, created_at)
select u.id::uuid, 'L2:' || u.seed || ':' || g, 'grant', 1, 2, timestamptz '2026-12-01 10:00:00+00' + (g || ' minutes')::interval
from (values
  ('00000000-0000-0000-0000-0000000000a1', 1, 5),
  ('00000000-0000-0000-0000-0000000000b2', 2, 9),
  ('00000000-0000-0000-0000-0000000000c3', 3, 20),
  ('00000000-0000-0000-0000-0000000000d4', 4, 100),
  ('00000000-0000-0000-0000-0000000000e5', 5, 20),
  ('00000000-0000-0000-0000-0000000000a8', 8, 7)
) as u(id, seed, n)
cross join lateral pg_catalog.generate_series(1, u.n) as g;

-- Daily maze rows as mazer_daily_record_v1 / _state_v1 leave them (finished = replay-verified; rejected = refused).
insert into mazer.mazer_daily_attempts
  (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves, move_list, reject_reason,
   streak, coins_finish, coins_streak, coins_rank, rank_settled, best_try)
select d.id::uuid, d.day, 1, d.status, d.day + time '12:00', d.day + time '12:01',
       case when d.status = 'finished' then 60000 end,
       case when d.status = 'finished' then 20 end,
       case when d.status = 'finished' then pg_catalog.repeat('R', 20) end,
       case when d.status = 'rejected' then 'replay-mismatch' end,
       d.streak, d.cf, d.cs, d.cr, d.status = 'finished',
       case when d.status = 'finished' then 1 end
from (values
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-01', 'finished', 1, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-02', 'finished', 2, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-03', 'finished', 3, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-04', 'finished', 4, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-05', 'finished', 5, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000c3', date '2026-12-06', 'rejected', 9, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000a1', date '2026-12-06', 'finished', 1, 1, 0, 0),
  ('00000000-0000-0000-0000-0000000000a1', date '2026-12-07', 'finished', 2, 1, 1, 0),
  ('00000000-0000-0000-0000-0000000000a1', date '2026-12-08', 'finished', 3, 1, 0, 0),
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-01', 'finished', 1, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-02', 'finished', 2, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-03', 'finished', 3, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-10', 'finished', 1, 0, 0, 0),
  -- bravo climbs to 3 AGAIN on 12-12 (after alpha's 12-08): only "the FIRST day the best was reached" keeps bravo first
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-11', 'finished', 2, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000b2', date '2026-12-12', 'finished', 3, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000a7', date '2026-12-17', 'rejected', 0, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000a7', date '2026-12-18', 'finished', 1, 2, 0, 10),
  ('00000000-0000-0000-0000-0000000000d4', date '2026-12-18', 'finished', 1, 0, 0, 0),
  ('00000000-0000-0000-0000-0000000000e5', date '2026-12-17', 'finished', 1, 1, 0, 0),
  ('00000000-0000-0000-0000-0000000000e5', date '2026-12-18', 'finished', 2, 1, 0, 0)
) as d(id, day, status, streak, cf, cs, cr);

-- Client-attested play streak + server daily claim (streak-claim proposal). Only claimed_coins_total is read (coins).
insert into mazer.mazer_streak_states (user_id, current_streak, best_streak, last_play_day, last_claim_day, claimed_coins_total) values
  ('00000000-0000-0000-0000-0000000000a1', 1, 1, date '2026-12-18', date '2026-12-18', 3),
  ('00000000-0000-0000-0000-0000000000b2', 7, 7, date '2026-12-18', date '2026-12-18', 3),
  ('00000000-0000-0000-0000-0000000000a8', 50, 50, date '2026-12-18', null, 0);

insert into mazer.mazer_progression_states (user_id, player_level, level_reached_at, mode) values
  ('00000000-0000-0000-0000-0000000000c3', 30, null, 'endless'),
  ('00000000-0000-0000-0000-0000000000a1', 30, timestamptz '2026-12-10 10:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000b2', 30, timestamptz '2026-12-10 09:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000a7', 40, timestamptz '2026-12-11 09:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000a8', 12, timestamptz '2026-12-11 09:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000d4', 99, timestamptz '2026-12-01 09:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000e5', 50, timestamptz '2026-12-01 09:00:00+00', 'endless'),
  ('00000000-0000-0000-0000-0000000000f6', 80, timestamptz '2026-12-01 09:00:00+00', 'daily');
