-- Rollback of the mazer-streak-receipt-login-20261229 repair (one transaction). Run BEFORE rollback.sql.
-- The repair only created rows, so the undo only deletes: a row still exactly as the repair left it and never
-- claimed (no claim day, 0 claimed coins) is deleted. A row that moved on after the repair (a later sign-in or a
-- claim) is KEPT and counted. Then the audit table is dropped.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $preflight$
begin
  if to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null then
    raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ROLLBACK_NO_AUDIT';
  end if;
end;
$preflight$;

do $undo$
declare
  v_deleted integer;
  v_kept integer;
begin
  delete from mazer.mazer_streak_states s
  using mazer.mazer_streak_receipt_repair_20261229 a
  where s.user_id = a.user_id
    and s.current_streak = a.new_current and s.best_streak = a.new_best and s.last_play_day = a.new_last
    and s.last_claim_day is null and s.claimed_coins_total = 0;
  get diagnostics v_deleted = row_count;
  select count(*) - v_deleted into v_kept from mazer.mazer_streak_receipt_repair_20261229;
  raise notice 'MAZER_STREAK_RECEIPT_REPAIR_ROLLBACK deleted=% kept=%', v_deleted, v_kept;
end;
$undo$;

drop table mazer.mazer_streak_receipt_repair_20261229;

commit;
