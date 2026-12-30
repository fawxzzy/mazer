-- PG17 scratch seed for the behaviour section (runner postgres, after the boards seed, BEFORE apply.sql).
-- Ids 00000000-0000-0000-0000-0000000000<xx>. "today" = the UTC day of the run.
--   11 old build, Mazer client sessions, progression row, NO streak row     -> sign-in gives 1/1/today
--   12 old build, session with no OAuth client, progression row, no row    -> counted (Mazer player marker)
--   13 session with no OAuth client, NO progression row                      -> skipped (not a Mazer player)
--   14 Finance OAuth client session, progression row                         -> skipped
--   15 anonymous account, Mazer client, progression row                      -> skipped
--   16 row 5/7 last yesterday                                                -> refresh gives 6/7
--   17 row 50/50 last 2026-12-18 (gap)                                       -> 1/50
--   18 row 3/3 today (same day)                                              -> no-op
--   19 new build: calls mazer_streak_login_v1 itself                         -> same day no-op either order
--   1a failing upsert (check constraint added by the test)                   -> sign-in still commits
--   1b streak row locked by another session                                  -> sign-in commits after the 1 s lock timeout
--   1c receipt negative control, no row;  1d receipt negative control, row 4/4 last yesterday
--   1e row 2/2 last yesterday, only updated_at changes                       -> unchanged
insert into auth.users (id, is_anonymous) values
  ('00000000-0000-0000-0000-000000000011', false), ('00000000-0000-0000-0000-000000000012', false),
  ('00000000-0000-0000-0000-000000000013', false), ('00000000-0000-0000-0000-000000000014', false),
  ('00000000-0000-0000-0000-000000000015', true),  ('00000000-0000-0000-0000-000000000016', false),
  ('00000000-0000-0000-0000-000000000017', false), ('00000000-0000-0000-0000-000000000018', false),
  ('00000000-0000-0000-0000-000000000019', false), ('00000000-0000-0000-0000-00000000001a', false),
  ('00000000-0000-0000-0000-00000000001b', false), ('00000000-0000-0000-0000-00000000001c', false),
  ('00000000-0000-0000-0000-00000000001d', false), ('00000000-0000-0000-0000-00000000001e', false);
insert into mazer.mazer_progression_states (user_id)
select u from (values ('11'),('12'),('14'),('15'),('16'),('17'),('18'),('19'),('1a'),('1b'),('1c'),('1d'),('1e')) v(x),
     lateral (select ('00000000-0000-0000-0000-0000000000' || x)::uuid as u) l;
insert into mazer.mazer_streak_states (user_id, current_streak, best_streak, last_play_day) values
  ('00000000-0000-0000-0000-000000000016', 5, 7, (timezone('utc', now()))::date - 1),
  ('00000000-0000-0000-0000-000000000017', 50, 50, date '2026-12-18'),
  ('00000000-0000-0000-0000-000000000018', 3, 3, (timezone('utc', now()))::date),
  ('00000000-0000-0000-0000-00000000001d', 4, 4, (timezone('utc', now()))::date - 1),
  ('00000000-0000-0000-0000-00000000001e', 2, 2, (timezone('utc', now()))::date - 1);
-- Existing sessions (created long ago, never refreshed) for the refresh-path tests.
insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, oauth_client_id) values
  ('10000000-0000-0000-0000-000000000016', '00000000-0000-0000-0000-000000000016', now() - interval '30 days', now() - interval '30 days', null, 'da286bbf-2a57-43b1-a5ea-364f72cf461d'),
  ('10000000-0000-0000-0000-00000000001e', '00000000-0000-0000-0000-00000000001e', now() - interval '30 days', now() - interval '30 days', null, 'da286bbf-2a57-43b1-a5ea-364f72cf461d'),
  ('10000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000011', now() - interval '30 days', now() - interval '30 days', null, 'da286bbf-2a57-43b1-a5ea-364f72cf461d');
-- A named player for the board check: the old-build account 11 must show on mazer_leaderboard_streak_v1 after its sign-in.
insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values
  ('00000000-0000-0000-0000-000000000011', 'oldbuild11', false);
