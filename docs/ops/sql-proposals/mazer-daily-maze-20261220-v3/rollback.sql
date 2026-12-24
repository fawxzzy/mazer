-- Rollback of apply.sql (Daily maze v2 + paid retry, MAZER-CHAL-001). PROPOSED, NOT APPLIED.
-- Drops exactly the objects apply.sql created. The functions go first (the client then gets "function not found" and the
-- flag-off UI path stays hidden). Tables are dropped only while EMPTY: a table with player rows is kept and reported, so
-- a rollback can never delete results, coins or spends without a verified export (the operator exports, then drops by
-- hand). A table that another kept table still references (mazer_coin_spends while mazer_daily_tries is kept) is kept
-- and reported the same way. Idempotent: every step is "if exists".
-- Order (README, "Rollback"): roll back the boards proposal FIRST (it reads these tables), then this file, then S10.
-- Client effect (README, "Rollback"): with mazer_daily_state_v1 gone the client can no longer read its daily coin total
-- or its spendable balance, so daily coins vanish from the shown balance while the rows (and the coins and spends) stay
-- in the kept tables. A re-apply of apply.sql then refuses (MAZER_DAILY_PREIMAGE_TABLE_EXISTS): bringing the kept rows
-- back needs its own proposal.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Guard: this file removes the v3 function set, so it only runs against the v3 state. When any mazer_daily_* function
-- exists but the 9-argument record_v1 / the retry function of v3 do not (an older r4 or v2 apply is live), it refuses
-- instead of dropping a different version by name. No daily function at all (a rollback already done) passes: idempotent.
do $guard$
begin
  if exists (
       select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'mazer' and p.proname like 'mazer\_daily\_%'
     )
     and (to_regprocedure('mazer.mazer_daily_record_v1(uuid, date, integer, text, text, integer, boolean, text, text)') is null
          or to_regprocedure('mazer.mazer_daily_retry_v1(uuid, date, integer, uuid)') is null) then
    raise exception 'MAZER_DAILY_ROLLBACK_STATE_MISMATCH: a mazer_daily_* function exists but the v3 record_v1 (9 arguments) or retry_v1 is missing; this rollback is only valid for the v3 apply.sql state';
  end if;
end;
$guard$;

drop function if exists mazer.mazer_daily_state_v1(uuid);
drop function if exists mazer.mazer_daily_leaderboard_v1(date);
drop function if exists mazer.mazer_daily_record_v1(uuid, date, integer, text, text, integer, boolean, text, text);
drop function if exists mazer.mazer_daily_replay_context_v1(uuid, date);
drop function if exists mazer.mazer_daily_retry_v1(uuid, date, integer, uuid);
drop function if exists mazer.mazer_daily_start_v1(uuid, date, integer);
drop function if exists mazer.mazer_daily_outcome_v1(uuid, date, integer);
drop function if exists mazer.mazer_daily_ranked_v1(date);
drop function if exists mazer.mazer_coin_spendable_v1(uuid);
drop function if exists mazer.mazer_daily_public_name_v1(uuid, text);
drop function if exists mazer.mazer_daily_today_v1();

do $rollback$
declare
  v_table text;
  v_rows bigint;
begin
  -- Children before parents: tries -> attempts (day rows) and tries -> spends.
  foreach v_table in array array['mazer.mazer_daily_tries', 'mazer.mazer_daily_attempts', 'mazer.mazer_daily_salts',
                                 'mazer.mazer_daily_bad_words', 'mazer.mazer_coin_spends'] loop
    if to_regclass(v_table) is null then
      continue;
    end if;
    -- Lock first so an insert cannot commit between the count and the drop.
    execute format('lock table %s in access exclusive mode', v_table);
    execute format('select count(*) from %s', v_table) into v_rows;
    if v_rows = 0 then
      begin
        execute format('drop table %s', v_table);
      exception when dependent_objects_still_exist then
        raise notice 'MAZER_DAILY_ROLLBACK_KEPT_TABLE % rows=0 (still referenced by a kept table)', v_table;
      end;
    else
      raise notice 'MAZER_DAILY_ROLLBACK_KEPT_TABLE % rows=%', v_table, v_rows;
    end if;
  end loop;
end;
$rollback$;

commit;
