-- Read-only PRE-apply check for THIS change (one statement, NOT RUN against production). Run it through the read-only
-- wrapper right before the box, after #903 was applied, together with the generic preimage pack
-- (scripts/db-scratch/run-preimage-pack.ps1 -IncludeVolatile for waiting locks and long transactions) and
-- unregistered-blocked-names-count.sql.
-- Expected: rules_903 true (the name rules, the anon precheck and the profile trigger are present), new_function false,
-- new_trigger false, runner_superuser false, is_anonymous_column true, users_triggers exactly
-- 'account_guard_username_claim,mazer_claim_signup_username_after_insert,mazer_register_user_after_insert,sync_username_signin_index'
-- (a new trigger that sorts before mazer_check_signup_name_after_insert changes the firing order: re-review),
-- all pinned flags true except sync_pinned, which is true on production and false on the scratch stand-in.
-- The pins are md5(prosrc) of the LIVE bodies read 2026-12-24 (read-only wrapper). The guard calls NONE of them; the reasoning
-- in apply.sql (the account site swallows the profile refusal, the Mazer path raises it) relies on these exact bodies, so a
-- different md5 means: read the new body, redo the reasoning, re-review before the apply. The hook lives in schema mazer.
--   mazer_register_new_user()                    81a17b13a9f322956619185aa5455561
--   mazer_register_profile_for(uuid,text,text)   07ded06f39b3bcfc1869906fd518acf9
--   mazer_claim_signup_username()                fa185d0ae994be1cca833b49e9bef5d3
--   mazer_ensure_profile(uuid,text)              d5f3f7b517da6192cc9bc23086ca1ea3
--   mazer_before_user_created(jsonb)             10631610b3b047cfc3d775cb0c667a1a
--   account_private.guard_username_claim()       3bc03705031accae0f181298195d6b3b
--   account_private.username_claim_normalize     d65a56f23677c3904dd55199d330c591
--   account_private.sync_username_signin_index() b9b39b13b97ce3ac15daabe487600ff7
-- Any other value stops the apply for re-review.
select
  to_regprocedure('mazer.mazer_username_check_v1(text)') is not null
    and to_regprocedure('mazer.mazer_username_precheck_v1(text)') is not null
    and exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = to_regclass('mazer.mazer_profiles') and t.tgname = 'mazer_check_username_before_write'
                   and t.tgenabled = 'O') as rules_903,
  to_regprocedure('mazer.mazer_signup_name_guard()') is not null as new_function,
  exists (select 1 from pg_catalog.pg_trigger t
           where t.tgrelid = to_regclass('auth.users') and t.tgname = 'mazer_check_signup_name_after_insert') as new_trigger,
  (select r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user) as runner_superuser,
  exists (select 1 from information_schema.columns c
           where c.table_schema = 'auth' and c.table_name = 'users' and c.column_name = 'is_anonymous') as is_anonymous_column,
  (select pg_catalog.string_agg(t.tgname, ',' order by t.tgname collate "C") from pg_catalog.pg_trigger t
    where t.tgrelid = to_regclass('auth.users') and not t.tgisinternal) as users_triggers,
  (select pg_catalog.md5(p.prosrc) = '81a17b13a9f322956619185aa5455561' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_register_new_user()')) as register_new_user_pinned,
  (select pg_catalog.md5(p.prosrc) = '07ded06f39b3bcfc1869906fd518acf9' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_register_profile_for(uuid,text,text)')) as register_profile_for_pinned,
  (select pg_catalog.md5(p.prosrc) = 'fa185d0ae994be1cca833b49e9bef5d3' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_claim_signup_username()')) as claim_signup_username_pinned,
  (select pg_catalog.md5(p.prosrc) = 'd5f3f7b517da6192cc9bc23086ca1ea3' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_ensure_profile(uuid,text)')) as ensure_profile_pinned,
  (select pg_catalog.md5(p.prosrc) = '10631610b3b047cfc3d775cb0c667a1a' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('mazer.mazer_before_user_created(jsonb)')) as hook_pinned,
  (select pg_catalog.md5(p.prosrc) = '3bc03705031accae0f181298195d6b3b' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('account_private.guard_username_claim()')) as account_guard_pinned,
  (select pg_catalog.md5(p.prosrc) = 'd65a56f23677c3904dd55199d330c591' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('account_private.username_claim_normalize(text)')) as normalize_pinned,
  (select pg_catalog.md5(p.prosrc) = 'b9b39b13b97ce3ac15daabe487600ff7' from pg_catalog.pg_proc p
    where p.oid = to_regprocedure('account_private.sync_username_signin_index()')) as sync_pinned
