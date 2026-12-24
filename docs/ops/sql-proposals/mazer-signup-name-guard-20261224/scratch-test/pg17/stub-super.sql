-- Scratch only, run by `scratch-pg.mjs build --extra-super` as the scratch superuser, after templates/10-auth-stub.sql.
--  * auth.users.is_anonymous: the live column (boolean not null default false) that mazer_register_new_user and the
--    guard read; the shared auth stub does not have it yet.
--  * supabase_auth_admin may log in on scratch, so run-evidence.mjs can insert sign-ups as the role Auth uses live
--    (check-auth-admin.sql). postgres is still NOT a member of supabase_auth_admin.
--  * Test harness only: postgres is a member of anon / authenticated / service_role (Supabase platform default), so a
--    check can `set role authenticated` to call mazer_ensure_profile the way a signed-in client does. apply.sql never
--    relies on these memberships.
alter table auth.users add column is_anonymous boolean not null default false;
alter role supabase_auth_admin login;
grant anon, authenticated, service_role to postgres;
