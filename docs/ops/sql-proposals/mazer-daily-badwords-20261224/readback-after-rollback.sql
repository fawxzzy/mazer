-- Read-only read-back AFTER rollback.sql, one statement, wrapper-safe. Generated from badwords.txt. Expected one row:
-- listed_rows_left 0 (total_rows is 0 too unless somebody added rows of their own; rollback.sql leaves those alone).
select
  count(*) as total_rows,
  count(*) filter (where w.word in ('arsehole', 'asshole', 'bastard', 'beaner', 'bitch', 'blowjob', 'bollocks', 'chink', 'cocksuck', 'cunt', 'darkie', 'dickhead', 'dildo', 'douche', 'faggot', 'fck', 'fuck', 'gook', 'handjob', 'hentai', 'hitler', 'jigaboo', 'jizz', 'kike', 'killyourself', 'nigga', 'nigger', 'paedophile', 'pedophile', 'penis', 'phuck', 'piss', 'porn', 'pussy', 'raghead', 'retard', 'shit', 'slut', 'spastic', 'towelhead', 'tranny', 'vagina', 'wanker', 'wetback', 'whore')) as listed_rows_left
from mazer.mazer_daily_bad_words w;
