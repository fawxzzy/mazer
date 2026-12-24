-- Seed run after the clone, BEFORE the apply, as the runner. Names here are saved under the live rules only, so the
-- three refused ones stand for existing names the new trigger never re-checks (the audit lists them).
-- Refused names are written rot13-encoded and decoded on insert, like every list in this proposal.
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-0000000000a3'),
  ('00000000-0000-0000-0000-0000000000a4'),
  ('00000000-0000-0000-0000-0000000000a5'),
  ('00000000-0000-0000-0000-0000000000a6'),
  ('00000000-0000-0000-0000-0000000000b7'),
  ('00000000-0000-0000-0000-0000000000b8');

insert into mazer.mazer_profiles (user_id, username, username_origin)
select v.id::uuid,
  pg_catalog.translate(v.encoded, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    'NOPQRSTUVWXYZABCDEFGHIJKLMnopqrstuvwxyzabcdefghijklm'),
  v.origin
from (values
  ('00000000-0000-0000-0000-0000000000a1', 'Fjvsg.Sbk', 'claimed'),      -- good, claimed
  ('00000000-0000-0000-0000-0000000000a2', 'Znmre-123456', 'generated'), -- generated handle
  ('00000000-0000-0000-0000-0000000000a3', 'Ovt_Nff', 'claimed'),        -- existing, blocked
  ('00000000-0000-0000-0000-0000000000a4', 'snjkmml', 'claimed'),        -- existing, reserved (brand)
  ('00000000-0000-0000-0000-0000000000a5', 'Fphagubecr', 'claimed'),     -- good (allowed word)
  ('00000000-0000-0000-0000-0000000000a6', 'Nqzva', 'claimed')           -- existing, reserved
) as v (id, encoded, origin);
-- b7 and b8 have no profile: check.sql inserts theirs after the apply.
