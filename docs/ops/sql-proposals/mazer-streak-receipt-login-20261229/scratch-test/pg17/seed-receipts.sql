-- PG17 scratch seed for the repair pair (after the boards seed, BEFORE apply.sql, so these are "missed" receipt days).
--   c3 charlie: no streak row, receipts yesterday + today (UTC)      -> repair gives 2/2/today
--   a8 hotel:   row 50/50 last 2026-12-18, one receipt today          -> gap: 1/50/today (best kept)
--   d4:         marked anonymous, receipt today                       -> skipped, no row
--   e5:         receipt on 2026-12-20 (before the 2026-12-27 window)  -> not a candidate
update auth.users set is_anonymous = true where id = '00000000-0000-0000-0000-0000000000d4';
insert into mazer.mazer_cycle_receipts (user_id, created_at) values
  ('00000000-0000-0000-0000-0000000000c3', (timezone('utc', now())::date - 1)::timestamp at time zone 'utc' + interval '2 hours'),
  ('00000000-0000-0000-0000-0000000000c3', now()),
  ('00000000-0000-0000-0000-0000000000a8', now()),
  ('00000000-0000-0000-0000-0000000000d4', now()),
  ('00000000-0000-0000-0000-0000000000e5', timestamptz '2026-12-20 12:00:00+00');
