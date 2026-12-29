-- Rollback of mazer-streak-receipt-login-20261229 (one transaction). Drops the receipt trigger and its function; the
-- login function, the board and every other object are untouched. Rows the trigger wrote stay in
-- mazer.mazer_streak_states: they have the shape a sign-in writes and the login rule keeps counting from them.
-- To undo a repair, run rollback-repair.sql FIRST (it needs the audit table).

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop trigger if exists mazer_streak_receipt_login_after_insert on mazer.mazer_cycle_receipts;
drop function if exists mazer.mazer_streak_receipt_login_v1();

do $postcondition$
begin
  if exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'mazer.mazer_cycle_receipts'::regclass
             and t.tgname = 'mazer_streak_receipt_login_after_insert')
     or to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is not null then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_ROLLBACK_LEFT_OBJECTS';
  end if;
  if to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null then
    raise exception 'MAZER_STREAK_RECEIPT_LOGIN_ROLLBACK_LOGIN_MISSING';
  end if;
end;
$postcondition$;

commit;
