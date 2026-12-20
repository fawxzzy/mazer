-- Seed run after the clone, before the apply (runner role). Four accounts, coin ledger rows written directly by the
-- runner (table owner; the client path is mazer_coin_sync_v1), NO streak rows (claims are made through the real
-- functions in check.sql).
--   A ..a1  level 10, ledger 4 coins          B ..b2  level 5, ledger 2 coins
--   C ..c3  no progression, no ledger          D ..d4  level 3, ledger 3 coins, never gets a streak row
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000d4');
insert into mazer.mazer_progression_states (user_id, player_level, player_completed_cycles) values
  ('00000000-0000-0000-0000-0000000000a1', 10, 9),
  ('00000000-0000-0000-0000-0000000000b2', 5, 4),
  ('00000000-0000-0000-0000-0000000000d4', 3, 2);
insert into mazer.mazer_coin_events (user_id, event_id, level) values
  ('00000000-0000-0000-0000-0000000000a1', 'L2:1:1', 2),
  ('00000000-0000-0000-0000-0000000000a1', 'L2:1:2', 2),
  ('00000000-0000-0000-0000-0000000000a1', 'L3:1:1', 3),
  ('00000000-0000-0000-0000-0000000000a1', 'L4:1:1', 4),
  ('00000000-0000-0000-0000-0000000000b2', 'L2:7:1', 2),
  ('00000000-0000-0000-0000-0000000000b2', 'L2:7:2', 2),
  ('00000000-0000-0000-0000-0000000000d4', 'L2:9:9', 2),
  ('00000000-0000-0000-0000-0000000000d4', 'L3:9:9', 3),
  ('00000000-0000-0000-0000-0000000000d4', 'L3:9:8', 3);
