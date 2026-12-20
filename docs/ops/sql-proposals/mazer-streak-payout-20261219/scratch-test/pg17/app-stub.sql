-- PG17 scratch stub for the streak-payout proposal. Runs as the runner role (postgres) via scratch-pg.mjs build --extra,
-- FIRST of three --extra files; the other two are the exact applied files, run unchanged, so the template database holds
-- the live pre-change state byte for byte:
--   1. this file: schema mazer (owned by the runner; usage for anon/authenticated/service_role) and the reduced
--      mazer_progression_states stand-in, copied from mazer-coin-seen-sync-20261211/scratch-test/pg17/app-stub.sql
--      (shape from that proposal's live preimage of 2026-12-11);
--   2. ../../../mazer-coin-seen-sync-20261211/apply.sql   (applied 2026-12-12, sha256 c44a6c53...): coin ledger + the two
--      coin functions whose bodies this proposal replaces;
--   3. ../../../mazer-streak-claim-20261219/apply.sql     (applied 2026-12-19, sha256 b315e9a5...): mazer_streak_states
--      and the streak functions.
-- STAND-INS: auth.users / auth.uid() are the harness templates; mazer_progression_states is reduced to the columns the
-- coin functions read. The live bodies are assumed LF (as committed and applied); preimage.sql must confirm the two md5
-- values (and cr_count 0) on production before the box.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;

create table mazer.mazer_progression_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  player_level bigint not null default 1 check (player_level >= 1),
  player_completed_cycles bigint not null default 0 check (player_completed_cycles >= 0),
  mode text not null default 'endless' check (mode ~ '^[a-z][a-z0-9_]{0,31}$'),
  revision bigint not null default 0 check (revision >= 0),
  constraint mazer_progression_states_completion_ordinal_check check ((player_level - 1) = player_completed_cycles)
);
alter table mazer.mazer_progression_states enable row level security;
alter table mazer.mazer_progression_states force row level security;
