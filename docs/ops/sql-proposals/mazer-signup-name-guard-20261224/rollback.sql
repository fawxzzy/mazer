-- Rollback for apply.sql (sign-up name guard). PROPOSED, NOT APPLIED.
--
-- Drops the trigger mazer_check_signup_name_after_insert on auth.users together with its function, so sign-ups go
-- back to the behaviour before the apply at COMMIT (with #903 still applied: a blocked typed name on the account site
-- or Fitness again leaves an account without a Mazer profile, see README). No account, profile or other row is read
-- or changed.
-- The runner role postgres does not own auth.users, so DROP TRIGGER on it fails ("must be owner of relation users").
-- The path that works is DROP FUNCTION ... CASCADE on the function postgres owns (MAZER-SQL-CHANGE-PROCESS.md). The
-- guard below first proves that the trigger is the function's ONLY dependent, so the cascade cannot drop anything else.
-- Locks: ACCESS EXCLUSIVE on auth.users only, held until COMMIT (milliseconds); lock_timeout 3s bounds the wait.
-- Order with #903: run this file BEFORE #903's rollback.sql (the guard reads #903's rule function).

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $rollback_guard$
declare
  v_fn oid := to_regprocedure('mazer.mazer_signup_name_guard()');
  v_others integer;
begin
  if v_fn is null then
    raise notice 'MAZER_SIGNUP_GUARD_ROLLBACK_NOTHING_TO_DROP';
    return;
  end if;
  select count(*) into v_others
    from pg_catalog.pg_depend d
   where d.refclassid = 'pg_catalog.pg_proc'::regclass
     and d.refobjid = v_fn
     and d.deptype = 'n'
     and not (d.classid = 'pg_catalog.pg_trigger'::regclass
              and d.objid = (select t.oid from pg_catalog.pg_trigger t
                              where t.tgrelid = 'auth.users'::regclass
                                and t.tgname = 'mazer_check_signup_name_after_insert'));
  if v_others <> 0 then
    raise exception 'MAZER_SIGNUP_GUARD_ROLLBACK_OTHER_DEPENDENTS' using detail = 'dependents=' || v_others;
  end if;
end;
$rollback_guard$;

drop function if exists mazer.mazer_signup_name_guard() cascade;

do $rollback_post$
begin
  if to_regprocedure('mazer.mazer_signup_name_guard()') is not null
     or exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = 'auth.users'::regclass
                   and t.tgname = 'mazer_check_signup_name_after_insert') then
    raise exception 'MAZER_SIGNUP_GUARD_ROLLBACK_POSTCONDITION';
  end if;
end;
$rollback_post$;

commit;
