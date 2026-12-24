-- Scratch stub for the boards proposal. apply.sql reads five app tables:
--   * mazer.mazer_profiles (user_id, username, leaderboard_hidden): STAND-IN with only the columns the boards read, in
--     the live shape (username nullable, leaderboard_hidden boolean not null default false; migrations
--     20260822000100 / 20260828160000). The protect trigger is not modelled: the seed writes as the runner.
--   * mazer.mazer_progression_states (user_id, player_level, level_reached_at, mode): STAND-IN with the columns the Level
--     board and the REAL coin-seen migration's preflight read. The live table has more columns and its own write path;
--     the live Endless board reads the same player_level / level_reached_at / mode. No check on mode is modelled.
--   * mazer.mazer_coin_events, mazer.mazer_streak_states and mazer.mazer_daily_attempts are NOT stubbed: the runner
--     applies the REAL files unchanged, before this proposal, in apply order:
--     supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql (live since 2026-12-12),
--     docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql and
--     docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql (both proposed, both must be applied first).
-- A fresh live preimage must re-confirm every one of these shapes before the apply.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;

create table mazer.mazer_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text unique,
  leaderboard_hidden boolean not null default false
);
revoke all on table mazer.mazer_profiles from public, anon, authenticated, service_role;
alter table mazer.mazer_profiles enable row level security;

create table mazer.mazer_progression_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  player_level bigint not null default 1 check (player_level >= 1),
  -- S10 (streak-payout) shape: completed cycles always equal level - 1, so a stand-in derives it.
  player_completed_cycles bigint generated always as (player_level - 1) stored,
  level_reached_at timestamptz,
  mode text not null default 'endless',
  revision bigint not null default 0
);
revoke all on table mazer.mazer_progression_states from public, anon, authenticated, service_role;
