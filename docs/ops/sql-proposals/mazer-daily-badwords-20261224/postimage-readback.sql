-- Read-only POST-APPLY read-back, one statement, wrapper-safe (checked in CI by
-- tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs). Generated from badwords.txt. Expected after the apply,
-- one row:  rows 45 | list_md5 a5b37bb2a22c087d84ade0a3247f25b1 | client_privileges f | service_role_select t
-- list_md5 is md5 of the words sorted in C order joined by commas; the same value is pinned in apply.sql and printed by
-- `node scratch-test/make-apply.mjs --info`. Any difference: stop and report (the apply's own postcondition should
-- already have aborted it).
select
  count(*) as rows,
  md5(string_agg(w.word, ',' order by w.word)) as list_md5,
  (has_table_privilege('anon', 'mazer.mazer_daily_bad_words', 'select')
    or has_table_privilege('authenticated', 'mazer.mazer_daily_bad_words', 'select')) as client_privileges,
  has_table_privilege('service_role', 'mazer.mazer_daily_bad_words', 'select') as service_role_select
from mazer.mazer_daily_bad_words w;
