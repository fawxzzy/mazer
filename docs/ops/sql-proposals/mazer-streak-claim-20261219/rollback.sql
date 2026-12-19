-- Rollback for apply.sql (play streak + daily claim). PROPOSED, NOT APPLIED.
--
-- Stops use first: drops the four functions, so no client can read, play or claim (the client treats "function does not exist"
-- (PGRST202 / 42883) as "sync unavailable" and keeps its device copy; nothing the player sees changes). The table is
-- dropped ONLY when it holds no rows: a row is account data and a rollback never deletes it. A table with rows is left
-- in place (clients still have no privilege and RLS stays on) and notice MAZER_STREAK_ROLLBACK_KEPT_TABLE is raised;
-- deleting kept rows is a separate, deliberate owner decision.
-- Dropping the table drops its foreign key to auth.users, which takes ACCESS EXCLUSIVE on auth.users (shared with
-- Fitness and Web sign-in) for milliseconds; lock_timeout 3s bounds the queue wait and a blocked rollback fails and
-- changes nothing. Run it in a low-traffic window after a fresh waiting-locks read.
-- Nothing outside the objects created by apply.sql is touched.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_streak_claim_v1(uuid);
drop function if exists mazer.mazer_streak_play_v1(uuid);
drop function if exists mazer.mazer_streak_state_v1(uuid);
drop function if exists mazer.mazer_streak_state_build_v1(uuid, date);

do $rollback$
declare
  v_rows bigint;
begin
  if to_regclass('mazer.mazer_streak_states') is null then
    return;
  end if;
  -- Lock first so an insert cannot commit between the count and the drop.
  lock table mazer.mazer_streak_states in access exclusive mode;
  select count(*) into v_rows from mazer.mazer_streak_states;
  if v_rows = 0 then
    drop table mazer.mazer_streak_states;
  else
    -- The wrapper may not show NOTICEs: readback-after-rollback.sql counts the table and rows itself.
    raise notice 'MAZER_STREAK_ROLLBACK_KEPT_TABLE rows=%', v_rows;
  end if;
end;
$rollback$;

commit;
