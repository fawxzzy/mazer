-- Seed run after the source tables exist (REAL coin-seen migration + REAL streak-claim apply), before this apply.
-- Rows are written as the runner (the table owner), the way the sync functions would have left them.
--   a1 alpha    5 coins (newest grant 10:05)  best streak 3
--   b2 bravo    5 coins (newest grant 11:00)  best streak 7 (row created day 1)
--   c3 charlie  9 coins                       best streak 7 (row created day 2: ties bravo, ranks after)
--   d4 qa_delta 100 coins, best streak 50, leaderboard_hidden (QA): never listed
--   e5 (no username) 20 coins, best streak 10: never listed, own row says hasUsername false
--   f6 foxtrot  0 coins, no streak row: never listed, own value 0
--   99 (no auth row in profiles) is the caller with no profile at all.
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000d4'),
  ('00000000-0000-0000-0000-0000000000e5'),
  ('00000000-0000-0000-0000-0000000000f6'),
  ('00000000-0000-0000-0000-000000000099');

insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values
  ('00000000-0000-0000-0000-0000000000a1', 'alpha', false),
  ('00000000-0000-0000-0000-0000000000b2', 'bravo', false),
  ('00000000-0000-0000-0000-0000000000c3', 'charlie', false),
  ('00000000-0000-0000-0000-0000000000d4', 'qa_delta', true),
  ('00000000-0000-0000-0000-0000000000e5', null, false),
  ('00000000-0000-0000-0000-0000000000f6', 'foxtrot', false);

insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level, created_at)
select u.id::uuid, 'L2:' || u.seed || ':' || g, 'grant', 1, 2, u.base + (g || ' minutes')::interval
from (values
  ('00000000-0000-0000-0000-0000000000a1', 1, 5, timestamptz '2026-12-01 10:00:00+00'),
  ('00000000-0000-0000-0000-0000000000b2', 2, 5, timestamptz '2026-12-01 10:55:00+00'),
  ('00000000-0000-0000-0000-0000000000c3', 3, 9, timestamptz '2026-12-01 12:00:00+00'),
  ('00000000-0000-0000-0000-0000000000d4', 4, 100, timestamptz '2026-12-01 09:00:00+00'),
  ('00000000-0000-0000-0000-0000000000e5', 5, 20, timestamptz '2026-12-01 09:00:00+00')
) as u(id, seed, n, base)
cross join lateral pg_catalog.generate_series(1, u.n) as g;

insert into mazer.mazer_streak_states (user_id, current_streak, best_streak, last_play_day, created_at) values
  ('00000000-0000-0000-0000-0000000000a1', 1, 3, date '2026-12-18', timestamptz '2026-12-01 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000000b2', 2, 7, date '2026-12-18', timestamptz '2026-12-01 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000000c3', 7, 7, date '2026-12-18', timestamptz '2026-12-02 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000000d4', 50, 50, date '2026-12-18', timestamptz '2026-11-01 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000000e5', 10, 10, date '2026-12-18', timestamptz '2026-11-01 00:00:00+00');
