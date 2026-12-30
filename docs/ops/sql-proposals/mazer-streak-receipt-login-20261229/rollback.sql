-- Rollback of mazer-streak-receipt-login-20261229 (one transaction). Removes the auth.sessions log-on hook.
-- Why DROP FUNCTION .. CASCADE and not DROP TRIGGER: auth.sessions is owned by supabase_auth_admin and the runner
-- (postgres) is not a member of that role, so DROP TRIGGER / DISABLE TRIGGER on it fail with "must be owner of
-- relation sessions" (preimage.sql: sessions_owner). The CASCADE drops both triggers because postgres owns the
-- function. This is also the emergency stop: run only this file if sign-ins ever misbehave.
-- Rows the trigger wrote stay in mazer.mazer_streak_states: they have the shape a sign-in writes and the login rule
-- keeps counting from them. To undo a repair, run rollback-repair.sql FIRST (it needs the audit table).

begin;

set local lock_timeout = '2s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_streak_session_login_v1() cascade;

do $postcondition$
begin
  if to_regprocedure('mazer.mazer_streak_session_login_v1()') is not null
     or exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'auth.sessions'::regclass
                and t.tgname like 'mazer_streak_session_login_%') then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_ROLLBACK_LEFT_OBJECTS';
  end if;
  if to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null then
    raise exception 'MAZER_STREAK_SESSION_LOGIN_ROLLBACK_LOGIN_MISSING';
  end if;
end;
$postcondition$;

commit;
