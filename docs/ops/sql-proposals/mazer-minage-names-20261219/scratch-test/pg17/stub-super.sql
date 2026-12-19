-- Test harness only (build --extra-super, runs as scratch_super): lets check.sql `set role authenticated` / `anon` to
-- prove what a client role can and cannot do. On Supabase the postgres role is a member of anon, authenticated and
-- service_role (platform default); preimage-absence.sql reads that membership as information only. apply.sql never
-- relies on these memberships.
grant anon, authenticated, service_role to postgres;
