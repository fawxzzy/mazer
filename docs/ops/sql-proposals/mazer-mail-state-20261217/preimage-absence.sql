-- Read-only PRE-apply check for THIS change (one statement, passes the sb-query.ps1 screen). Run it through the wrapper right
-- before the box, in addition to the generic preimage pack (scripts/db-scratch/run-preimage-pack.ps1, with -IncludeVolatile for
-- waiting locks and long transactions) and docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/preimage-extra-acl-members.sql
-- (pg_default_acl for schema mazer + role memberships).
-- Expected: schema_mazer true, auth_users true, auth_uid true, table_exists false, function_exists false, runner_superuser false,
-- postgres_member_of_authenticated true or false is only informational (apply.sql never relies on it), client_default_acl 0.
-- Any other value stops the apply for re-review.
select
  to_regnamespace('mazer') is not null as schema_mazer,
  to_regclass('auth.users') is not null as auth_users,
  to_regprocedure('auth.uid()') is not null as auth_uid,
  to_regclass('mazer.mazer_mail_state') is not null as table_exists,
  exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = to_regnamespace('mazer') and p.proname = 'mazer_mail_state_sync_v1') as function_exists,
  (select r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user) as runner_superuser,
  pg_catalog.pg_has_role(current_user, 'authenticated', 'member') as postgres_member_of_authenticated,
  (select count(*) from pg_catalog.pg_default_acl d
    where d.defaclnamespace = to_regnamespace('mazer')
      and exists (select 1 from pg_catalog.aclexplode(d.defaclacl) a where a.grantee in (select oid from pg_catalog.pg_roles where rolname in ('anon', 'authenticated')))) as client_default_acl;
