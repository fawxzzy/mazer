-- Scratch stub for the Daily maze proposal (runs as postgres, like production ownership).
-- mazer.mazer_profiles reduced to the columns the daily functions read (live shape: supabase/migrations
-- 20260709011209_mazer_account_storage_contracts.sql + 20260821000000_mazer_profile_username.sql +
-- 20260828160000_mazer_leaderboard_hide_qa_accounts.sql). Live capture N/A: this lane may not read production.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;

create table mazer.mazer_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text,
  leaderboard_hidden boolean not null default false
);
alter table mazer.mazer_profiles enable row level security;

-- v2 (paid retry): apply.sql now requires the coin ledger (mazer-coin-seen-sync-20261211/apply.sql, applied 2026-12-12),
-- the streak-claim proposal and the S10 streak-payout proposal applied first. The runner applies those REAL files after
-- this stub, in that order, unchanged (S10's preflight pins the md5 of the two coin bodies the coin-seen file creates).
-- The coin functions read mazer.mazer_progression_states, so a STAND-IN reduced to the columns they read is added here,
-- copied from docs/ops/sql-proposals/mazer-streak-payout-20261219/scratch-test/pg17/app-stub.sql.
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
