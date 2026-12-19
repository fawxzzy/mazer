-- Read-only PRE-apply check for THIS change (one statement, NOT RUN against production). Run it through the wrapper
-- right before the box, together with the generic preimage pack (scripts/db-scratch/run-preimage-pack.ps1 with
-- -IncludeVolatile for waiting locks and long transactions) and existing-names-audit.sql.
-- Expected: schema_mazer true, auth_users true, auth_uid true, profile_columns 3, profiles_owner postgres,
-- new_tables 0, new_functions 0, new_trigger false, runner_superuser false,
-- profile_triggers 'mazer_enforce_username_origin_before_update,mazer_protect_leaderboard_hidden_before_write,
-- mazer_throttle_username_change_before_update' (any other non-internal trigger, or one sorting before
-- mazer_check_username_before_write, changes the firing order and needs re-review), set_username_exists true,
-- client_default_acl 0. postgres_member_of_authenticated is information only (the scratch harness grants it).
-- Any other value stops the apply for re-review.
select
  to_regnamespace('mazer') is not null as schema_mazer,
  to_regclass('auth.users') is not null as auth_users,
  to_regprocedure('auth.uid()') is not null as auth_uid,
  (select count(*) from information_schema.columns c
    where c.table_schema = 'mazer' and c.table_name = 'mazer_profiles'
      and c.column_name in ('user_id', 'username', 'username_origin')) as profile_columns,
  (select pg_catalog.pg_get_userbyid(k.relowner) from pg_catalog.pg_class k where k.oid = to_regclass('mazer.mazer_profiles')) as profiles_owner,
  (select count(*) from pg_catalog.pg_class k
    where k.relnamespace = to_regnamespace('mazer') and k.relname in ('mazer_name_terms', 'mazer_age_confirmations')) as new_tables,
  (select count(*) from pg_catalog.pg_proc p
    where p.pronamespace = to_regnamespace('mazer')
      and p.proname in ('mazer_username_check_v1', 'mazer_username_precheck_v1', 'mazer_check_username_before_write',
                        'mazer_age_confirmation_state_v1', 'mazer_age_confirm_v1')) as new_functions,
  exists (select 1 from pg_catalog.pg_trigger t
           where t.tgrelid = to_regclass('mazer.mazer_profiles') and t.tgname = 'mazer_check_username_before_write') as new_trigger,
  (select pg_catalog.string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('mazer.mazer_profiles') and not t.tgisinternal) as profile_triggers,
  to_regprocedure('mazer.mazer_set_username(uuid,text)') is not null as set_username_exists,
  (select r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user) as runner_superuser,
  pg_catalog.pg_has_role(current_user, 'authenticated', 'member') as postgres_member_of_authenticated,
  (select count(*) from pg_catalog.pg_default_acl d
    where d.defaclnamespace = to_regnamespace('mazer')
      and exists (select 1 from pg_catalog.aclexplode(d.defaclacl) a
                   where a.grantee in (select r.oid from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated')))) as client_default_acl;
