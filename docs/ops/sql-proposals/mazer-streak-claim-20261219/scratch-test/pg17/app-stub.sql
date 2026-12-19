-- Scratch stub for the streak-claim proposal (copied from mazer-mail-state-20261217). The ONLY thing apply.sql needs from
-- the app is the schema `mazer` (owned by the runner, usage for anon/authenticated/service_role: shape taken from the
-- coin/seen sync live preimage of 2026-12-11) plus the harness's auth.users and auth.uid() stand-ins.
-- STAND-INS: auth.users / auth.uid() are the harness templates, not the live ones. A fresh live preimage must re-confirm
-- the schema, auth.uid() and the absence of the new objects before the apply.
create schema if not exists mazer;
grant usage on schema mazer to anon, authenticated, service_role;
