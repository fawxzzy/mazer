-- PG17 scratch stub for the Mail read-state proposal. Runs as the runner role (postgres) via scratch-pg.mjs build
-- --extra, so every object is owned by postgres like production. The ONLY thing apply.sql needs from the app is the
-- schema `mazer` (owned by the runner, usage for anon/authenticated/service_role: shape taken from the coin/seen sync
-- live preimage of 2026-12-11, docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/preimage/pack) plus the harness's
-- auth.users and auth.uid() stand-ins. STAND-INS: auth.users / auth.uid() are the harness templates, not the live ones.
-- A fresh live preimage must re-confirm the schema, auth.uid() and the absence of the new objects before the apply.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;
