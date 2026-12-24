-- Users: A ..a1 (username), B ..b2 (username), C ..c3 (no username), D ..d4 (hidden QA account), E ..e5 (username
-- that the check adds to the bad-word list), F ..f6 (username, used for the late / implausible cases).
-- Round 4 (owner pick Q1): a7 is confirmed but only 1 day old, a8 is 30 days old but its address is NOT confirmed. Every
-- other user is confirmed and 30 days old, so it clears the 7 day gate.
insert into auth.users (id, email_confirmed_at, created_at) values
  ('00000000-0000-0000-0000-0000000000a1', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000b2', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000c3', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000d4', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000e5', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000f6', now() - interval '30 days', now() - interval '30 days'),
  ('00000000-0000-0000-0000-0000000000a7', now() - interval '1 day', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000a8', null, now() - interval '30 days');
insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values
  ('00000000-0000-0000-0000-0000000000a1', 'Alpha', false),
  ('00000000-0000-0000-0000-0000000000b2', 'Bravo', false),
  ('00000000-0000-0000-0000-0000000000c3', null, false),
  ('00000000-0000-0000-0000-0000000000d4', 'QaDelta', true),
  ('00000000-0000-0000-0000-0000000000e5', 'B4d_W0rd_Guy', false),
  ('00000000-0000-0000-0000-0000000000f6', 'Foxtrot', false),
  ('00000000-0000-0000-0000-0000000000a7', 'Young', false),
  ('00000000-0000-0000-0000-0000000000a8', 'Unconfirmed', false);
