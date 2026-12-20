-- Test harness only (runs as the superuser): lets check.sql `set role authenticated` / `anon` to prove a client role can
-- call or not call the functions. On Supabase the postgres role is a member of anon, authenticated and service_role
-- (platform default); apply.sql never relies on these memberships.
grant anon, authenticated, service_role to postgres;
