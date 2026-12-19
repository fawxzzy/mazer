-- Rollback for apply.sql (leaderboard name rules + minimum-age confirmation). PROPOSED, NOT APPLIED.
--
-- Stops the name check first: drops the trigger on mazer.mazer_profiles, so renames and new profiles go back to the live
-- rules (2..15 characters, A-Z a-z 0-9 . _ -) at once. Then drops the five functions and the term list (the list is
-- configuration, not account data). The age-confirmation table is dropped ONLY when it holds no rows: a row is account
-- data and a rollback never deletes it. A table with rows stays (clients still have no privilege, RLS stays on) and
-- notice MAZER_NAMES_ROLLBACK_KEPT_AGE_TABLE is raised; deleting kept rows is a separate, deliberate owner decision.
-- No profile row is read or changed: names saved while the check ran stay as they are.
-- Locks: DROP TRIGGER takes ACCESS EXCLUSIVE on mazer.mazer_profiles and dropping the age table drops its foreign key to
-- auth.users (ACCESS EXCLUSIVE on the shared sign-in table) for milliseconds; lock_timeout 3s bounds the queue wait and a
-- blocked rollback fails and changes nothing. Run it in a low-traffic window after a fresh waiting-locks read.
-- Nothing outside the objects created by apply.sql is touched.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop trigger if exists mazer_check_username_before_write on mazer.mazer_profiles;
drop function if exists mazer.mazer_check_username_before_write();
drop function if exists mazer.mazer_username_precheck_v1(text);
drop function if exists mazer.mazer_username_check_v1(text);
drop table if exists mazer.mazer_name_terms;
drop function if exists mazer.mazer_age_confirm_v1(uuid, integer);
drop function if exists mazer.mazer_age_confirmation_state_v1(uuid);

do $rollback$
declare
  v_rows bigint;
begin
  if to_regclass('mazer.mazer_age_confirmations') is null then
    return;
  end if;
  -- Lock first so an insert cannot commit between the count and the drop.
  lock table mazer.mazer_age_confirmations in access exclusive mode;
  select count(*) into v_rows from mazer.mazer_age_confirmations;
  if v_rows = 0 then
    drop table mazer.mazer_age_confirmations;
  else
    -- The wrapper may not show NOTICEs: readback-after-rollback.sql counts the table and rows itself.
    raise notice 'MAZER_NAMES_ROLLBACK_KEPT_AGE_TABLE rows=%', v_rows;
  end if;
end;
$rollback$;

commit;
