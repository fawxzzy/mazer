-- Rollback of backfill.sql (one transaction). Uses the audit table the backfill wrote, then removes it.
--   * A row the backfill INSERTED is deleted only if it is still exactly what the backfill wrote and no claim touched it.
--   * A row the backfill RAISED gets its old values back only if it is still exactly what the backfill wrote.
--   * A row that changed since (a sign-in on a later day, a claim) is KEPT as it is and counted in the notice: the
--     player's own later activity is never undone.

begin;

set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $rollback$
declare
  v_deleted integer;
  v_restored integer;
  v_kept integer;
begin
  if to_regclass('mazer.mazer_streak_login_backfill_20261227') is null then
    raise exception 'MAZER_STREAK_LOGIN_BACKFILL_ROLLBACK_NO_AUDIT_TABLE';
  end if;

  delete from mazer.mazer_streak_states s
  using mazer.mazer_streak_login_backfill_20261227 b
  where b.user_id = s.user_id
    and b.inserted
    and s.current_streak = b.new_current and s.best_streak = b.new_best and s.last_play_day = b.new_last
    and s.last_claim_day is null and s.claimed_coins_total = 0;
  get diagnostics v_deleted = row_count;

  -- An audit row with no old values (not inserted, yet no row in the snapshot: only possible if a sign-in created the
  -- row outside the backfill's lock) is KEPT: restoring it would write NULL into NOT NULL columns.
  update mazer.mazer_streak_states s
  set current_streak = b.old_current, best_streak = b.old_best, last_play_day = b.old_last, updated_at = pg_catalog.now()
  from mazer.mazer_streak_login_backfill_20261227 b
  where b.user_id = s.user_id
    and not b.inserted
    and b.old_current is not null and b.old_best is not null and b.old_last is not null
    and s.current_streak = b.new_current and s.best_streak = b.new_best and s.last_play_day = b.new_last;
  get diagnostics v_restored = row_count;

  select pg_catalog.count(*) - v_deleted - v_restored into v_kept from mazer.mazer_streak_login_backfill_20261227;
  raise notice 'MAZER_STREAK_LOGIN_BACKFILL_ROLLBACK deleted=% restored=% kept_changed_since=%', v_deleted, v_restored, v_kept;

  drop table mazer.mazer_streak_login_backfill_20261227;
end;
$rollback$;

commit;
