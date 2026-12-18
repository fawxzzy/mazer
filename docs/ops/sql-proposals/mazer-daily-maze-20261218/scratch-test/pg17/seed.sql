-- Users: A ..a1 (username), B ..b2 (username), C ..c3 (no username), D ..d4 (hidden QA account), E ..e5 (username
-- that the check adds to the bad-word list), F ..f6 (username, used for the late / implausible cases).
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000d4'),
  ('00000000-0000-0000-0000-0000000000e5'),
  ('00000000-0000-0000-0000-0000000000f6');
insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values
  ('00000000-0000-0000-0000-0000000000a1', 'Alpha', false),
  ('00000000-0000-0000-0000-0000000000b2', 'Bravo', false),
  ('00000000-0000-0000-0000-0000000000c3', null, false),
  ('00000000-0000-0000-0000-0000000000d4', 'QaDelta', true),
  ('00000000-0000-0000-0000-0000000000e5', 'B4d_W0rd_Guy', false),
  ('00000000-0000-0000-0000-0000000000f6', 'Foxtrot', false);
