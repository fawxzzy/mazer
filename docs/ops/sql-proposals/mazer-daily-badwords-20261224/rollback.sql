-- Rollback of apply.sql (daily maze bad-word starter list, 45 rows). Generated from badwords.txt.
-- Deletes ONLY the 45 listed words; any other row someone added later stays. Idempotent: a second run deletes 0 rows.
-- If the table is gone (the daily maze proposal was rolled back first) there is nothing to do and it says so. Run THIS
-- rollback before the daily maze rollback: that one keeps a non-empty bad-word table.
begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $rollback$
declare
  v_deleted integer;
begin
  if pg_catalog.to_regclass('mazer.mazer_daily_bad_words') is null then
    raise notice 'MAZER_BADWORDS_ROLLBACK_TABLE_ABSENT: nothing to delete';
    return;
  end if;
  delete from mazer.mazer_daily_bad_words w where w.word in ('arsehole', 'asshole', 'bastard', 'beaner', 'bitch', 'blowjob', 'bollocks', 'chink', 'cocksuck', 'cunt', 'darkie', 'dickhead', 'dildo', 'douche', 'faggot', 'fck', 'fuck', 'gook', 'handjob', 'hentai', 'hitler', 'jigaboo', 'jizz', 'kike', 'killyourself', 'nigga', 'nigger', 'paedophile', 'pedophile', 'penis', 'phuck', 'piss', 'porn', 'pussy', 'raghead', 'retard', 'shit', 'slut', 'spastic', 'towelhead', 'tranny', 'vagina', 'wanker', 'wetback', 'whore');
  get diagnostics v_deleted = row_count;
  raise notice 'MAZER_BADWORDS_ROLLBACK_DELETED %', v_deleted;
end
$rollback$;

commit;
