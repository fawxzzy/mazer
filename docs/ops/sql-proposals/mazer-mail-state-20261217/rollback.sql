-- Rollback for apply.sql (Mail read state account sync, MAZER-DATA-013). PROPOSED, NOT APPLIED.
--
-- Stops sync first: drops the function, so no client can push or pull (a client treats "function does not exist" as
-- "sync unavailable" and keeps its device copy of the markers; nothing the player sees changes). The table is dropped
-- ONLY when it holds no rows: a row is account data and a rollback never deletes it. A table with rows is left in place
-- (clients still have no privilege and RLS stays on, so nothing can reach it) and notice
-- MAZER_MAILSTATE_ROLLBACK_KEPT_TABLE is raised; deleting kept rows is a separate, deliberate owner decision. (The rows
-- are only read markers: every device keeps its own copy, so even a deliberate drop loses no mail.)
-- Dropping the table drops its foreign key to auth.users, which takes ACCESS EXCLUSIVE on auth.users: every sign-in /
-- sign-up read of auth.users (shared with Fitness and Web) waits while the lock is queued or held. The drop itself is
-- milliseconds; lock_timeout 3s bounds the queue wait and a blocked rollback fails and changes nothing. Run it in a
-- low-traffic window after a fresh waiting-locks read.
-- Nothing outside the objects created by apply.sql is touched.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_mail_state_sync_v1(uuid, jsonb);

do $rollback$
declare
  v_rows bigint;
begin
  if to_regclass('mazer.mazer_mail_state') is null then
    return;
  end if;
  -- Lock first so an insert cannot commit between the count and the drop.
  lock table mazer.mazer_mail_state in access exclusive mode;
  select count(*) into v_rows from mazer.mazer_mail_state;
  if v_rows = 0 then
    drop table mazer.mazer_mail_state;
  else
    -- The wrapper may not show NOTICEs: readback-after-rollback.sql counts the table and rows itself.
    raise notice 'MAZER_MAILSTATE_ROLLBACK_KEPT_TABLE rows=%', v_rows;
  end if;
end;
$rollback$;

commit;
