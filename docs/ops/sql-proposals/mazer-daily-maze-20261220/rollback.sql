-- Rollback of apply.sql (Daily maze, MAZER-CHAL-001). PROPOSED, NOT APPLIED.
-- Drops exactly the objects apply.sql created. The functions go first (the client then gets "function not found" and the
-- flag-off UI path stays hidden). Tables are dropped only while EMPTY: a table with player rows is kept and reported, so
-- a rollback can never delete results or coins without a verified export (the operator exports, then drops by hand).
-- Idempotent: every step is "if exists".
-- Client effect (README, "Rollback"): with mazer_daily_state_v1 gone the client can no longer read its daily coin total,
-- so daily coins vanish from the shown balance while the rows (and the coins) stay in the kept table. A re-apply of
-- apply.sql then refuses (MAZER_DAILY_PREIMAGE_TABLE_EXISTS): bringing the kept rows back needs its own proposal.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

drop function if exists mazer.mazer_daily_state_v1(uuid);
drop function if exists mazer.mazer_daily_leaderboard_v1(date);
drop function if exists mazer.mazer_daily_record_v1(uuid, date, text, text, integer, boolean, text, text);
drop function if exists mazer.mazer_daily_replay_context_v1(uuid, date);
drop function if exists mazer.mazer_daily_start_v1(uuid, date, integer);
drop function if exists mazer.mazer_daily_outcome_v1(uuid, date);
drop function if exists mazer.mazer_daily_ranked_v1(date);
drop function if exists mazer.mazer_daily_public_name_v1(uuid, text);
drop function if exists mazer.mazer_daily_today_v1();

do $rollback$
declare
  v_table text;
  v_rows bigint;
begin
  foreach v_table in array array['mazer.mazer_daily_attempts', 'mazer.mazer_daily_salts', 'mazer.mazer_daily_bad_words'] loop
    if to_regclass(v_table) is null then
      continue;
    end if;
    -- Lock first so an insert cannot commit between the count and the drop.
    execute format('lock table %s in access exclusive mode', v_table);
    execute format('select count(*) from %s', v_table) into v_rows;
    if v_rows = 0 then
      execute format('drop table %s', v_table);
    else
      raise notice 'MAZER_DAILY_ROLLBACK_KEPT_TABLE % rows=%', v_table, v_rows;
    end if;
  end loop;
end;
$rollback$;

commit;
