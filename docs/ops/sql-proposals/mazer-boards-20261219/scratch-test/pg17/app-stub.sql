-- Scratch stub for the boards proposal. apply.sql reads three app tables:
--   * mazer.mazer_profiles (user_id, username, leaderboard_hidden): STAND-IN with only the columns the boards read, in
--     the live shape (username nullable, leaderboard_hidden boolean not null default false; migrations
--     20260822000100 / 20260828160000). The protect trigger is not modelled: the seed writes as the runner.
--   * mazer.mazer_progression_states: STAND-IN (only so the REAL coin-seen migration's preflight passes).
--   * mazer.mazer_coin_events and mazer.mazer_streak_states are NOT stubbed: the runner applies the REAL files
--     (supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql and
--     docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql) unchanged, before this proposal.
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
  player_level integer not null default 1,
  level_reached_at timestamptz,
  mode text not null default 'endless'
);
revoke all on table mazer.mazer_progression_states from public, anon, authenticated, service_role;
