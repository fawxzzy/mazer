-- Rollback of the mazer-streak-receipt-login-20261229 repair (one transaction). Run BEFORE rollback.sql.
-- Rows still exactly as the repair left them go back: an account the repair created (old values null) is deleted if
-- it was never claimed; an existing account gets its old values back if its claim day is unchanged. A row that moved
-- on after the repair (a later sign-in or claim) is KEPT and counted. Then the audit table is dropped.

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

lock table mazer.mazer_streak_states in share row exclusive mode;

do $undo$
declare
  v_deleted integer;
  v_restored integer;
  v_kept integer;
begin
  delete from mazer.mazer_streak_states s
  using mazer.mazer_streak_receipt_repair_20261229 a
  where s.user_id = a.user_id and a.old_last is null
    and s.current_streak = a.new_current and s.best_streak = a.new_best and s.last_play_day = a.new_last
    and s.last_claim_day is null and s.claimed_coins_total = 0;
  get diagnostics v_deleted = row_count;

  update mazer.mazer_streak_states s
  set current_streak = a.old_current, best_streak = a.old_best, last_play_day = a.old_last, updated_at = pg_catalog.now()
  from mazer.mazer_streak_receipt_repair_20261229 a
  where s.user_id = a.user_id
    and a.old_current is not null and a.old_best is not null and a.old_last is not null
    and s.current_streak = a.new_current and s.best_streak = a.new_best and s.last_play_day = a.new_last
    and s.last_claim_day is not distinct from a.old_claim;
  get diagnostics v_restored = row_count;

  select count(*) - v_deleted - v_restored into v_kept from mazer.mazer_streak_receipt_repair_20261229;
  raise notice 'MAZER_STREAK_RECEIPT_REPAIR_ROLLBACK deleted=% restored=% kept=%', v_deleted, v_restored, v_kept;
end;
$undo$;

drop table mazer.mazer_streak_receipt_repair_20261229;

commit;
