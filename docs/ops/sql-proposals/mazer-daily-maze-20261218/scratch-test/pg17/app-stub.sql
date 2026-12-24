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
