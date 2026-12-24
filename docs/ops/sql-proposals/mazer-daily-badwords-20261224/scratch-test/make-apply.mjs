// Generates apply.sql and rollback.sql of this proposal from ../badwords.txt (the one reviewable source).
//   node make-apply.mjs            write ../apply.sql and ../rollback.sql
//   node make-apply.mjs --check    exit 1 when either file differs from what badwords.txt generates
//   node make-apply.mjs --info     print count and list md5 (the value pinned in the apply postcondition)
// The list md5 is md5(word1,word2,...) over the words sorted in C order, the same string_agg the apply postcondition and
// postimage-readback.sql compute inside the database (column `word` is collate "C").
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lf = (s) => s.replace(/\r\n/g, '\n');

export function readWords(text) {
  const words = lf(text).split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  for (const w of words) if (!/^[a-z0-9]{2,32}$/.test(w)) throw new Error(`bad entry (table check is ^[a-z0-9]{2,32}$): ${w}`);
  if (new Set(words).size !== words.length) throw new Error('duplicate entry in badwords.txt');
  return [...words].sort();
}
export const listMd5 = (words) => createHash('md5').update(words.join(',')).digest('hex');

export function render(words) {
  const md5 = listMd5(words);
  const n = words.length;
  const rows = words.map((w, i) => `  ('${w}')${i === n - 1 ? ';' : ','}`).join('\n');
  const inList = words.map((w) => `'${w}'`).join(', ');
  const apply = `-- Daily maze public-name filter: STARTER bad-word list (MAZER-CHAL-001). PROPOSED, NOT APPLIED. DATA ONLY.
-- Generated from badwords.txt by scratch-test/make-apply.mjs (do not edit by hand; run make-apply.mjs --check).
-- The list content is Zac's decision (see README, "Needs Zac"). ${n} rows; md5 of the sorted list ${md5}.
--
-- One transaction, lock_timeout 3s. Inserts rows into mazer.mazer_daily_bad_words and nothing else: no table, function,
-- grant or policy changes. The table and the function mazer.mazer_daily_public_name_v1 come from the daily maze proposal
-- (PR 900 / mazer-daily-maze-20261218), which must be applied FIRST. The preflight refuses unless that table and function
-- exist, and refuses when the table already holds ANY row (so this apply never merges into hand-made rows, a second
-- apply is refused, and rollback.sql can delete exactly the rows listed here).
-- The postcondition aborts before commit unless the table holds exactly this list and no client role gained a privilege.
begin;

set local lock_timeout = '3s';
set local statement_timeout = '15s';

do $preflight$
begin
  if pg_catalog.to_regnamespace('mazer') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_MISSING_SCHEMA';
  end if;
  if pg_catalog.to_regclass('mazer.mazer_daily_bad_words') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_MISSING: apply the daily maze proposal (PR 900) first';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_attribute a
      where a.attrelid = 'mazer.mazer_daily_bad_words'::pg_catalog.regclass and a.attnum > 0 and not a.attisdropped
        and ((a.attname = 'word' and a.atttypid = 'text'::pg_catalog.regtype)
          or (a.attname = 'created_at' and a.atttypid = 'timestamptz'::pg_catalog.regtype))) <> 2 then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_SHAPE';
  end if;
  if pg_catalog.to_regprocedure('mazer.mazer_daily_public_name_v1(uuid,text)') is null then
    raise exception 'MAZER_BADWORDS_PREIMAGE_FUNCTION_MISSING';
  end if;
  if exists (select 1 from mazer.mazer_daily_bad_words) then
    raise exception 'MAZER_BADWORDS_PREIMAGE_TABLE_NOT_EMPTY: already applied or hand-made rows exist';
  end if;
end
$preflight$;

insert into mazer.mazer_daily_bad_words (word) values
${rows}

do $postcondition$
declare
  v_count integer;
  v_md5 text;
  v_leak text;
begin
  select pg_catalog.count(*), pg_catalog.md5(pg_catalog.string_agg(w.word, ',' order by w.word))
    into v_count, v_md5
  from mazer.mazer_daily_bad_words w;
  if v_count <> ${n} or v_md5 is distinct from '${md5}' then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_LIST: % rows, md5 %', v_count, v_md5;
  end if;
  select pg_catalog.string_agg(r, ', ') into v_leak
  from (select 'anon' as r union all select 'authenticated' union all select 'public') x
  where pg_catalog.has_table_privilege(x.r,
                                       'mazer.mazer_daily_bad_words', 'select,insert,update,delete,truncate,references,trigger');
  if v_leak is not null then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_PRIVILEGE: %', v_leak;
  end if;
  if pg_catalog.has_table_privilege('service_role', 'mazer.mazer_daily_bad_words', 'insert,update,delete,truncate,references,trigger') then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_PRIVILEGE: service_role write';
  end if;
  if exists (select 1 from pg_catalog.pg_policy p where p.polrelid = 'mazer.mazer_daily_bad_words'::pg_catalog.regclass) then
    raise exception 'MAZER_BADWORDS_POSTCONDITION_POLICY';
  end if;
end
$postcondition$;

commit;
`;
  const rollback = `-- Rollback of apply.sql (daily maze bad-word starter list, ${n} rows). Generated from badwords.txt.
-- Deletes ONLY the ${n} listed words; any other row someone added later stays. Idempotent: a second run deletes 0 rows.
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
  delete from mazer.mazer_daily_bad_words w where w.word in (${inList});
  get diagnostics v_deleted = row_count;
  raise notice 'MAZER_BADWORDS_ROLLBACK_DELETED %', v_deleted;
end
$rollback$;

commit;
`;
  const postimage = `-- Read-only POST-APPLY read-back, one statement, wrapper-safe (checked in CI by
-- tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs). Generated from badwords.txt. Expected after the apply,
-- one row:  rows ${n} | list_md5 ${md5} | client_privileges f | service_role_select t
-- list_md5 is md5 of the words sorted in C order joined by commas; the same value is pinned in apply.sql and printed by
-- \`node scratch-test/make-apply.mjs --info\`. Any difference: stop and report (the apply's own postcondition should
-- already have aborted it).
select
  count(*) as rows,
  md5(string_agg(w.word, ',' order by w.word)) as list_md5,
  (has_table_privilege('anon', 'mazer.mazer_daily_bad_words', 'select')
    or has_table_privilege('authenticated', 'mazer.mazer_daily_bad_words', 'select')) as client_privileges,
  has_table_privilege('service_role', 'mazer.mazer_daily_bad_words', 'select') as service_role_select
from mazer.mazer_daily_bad_words w;
`;
  const after = `-- Read-only read-back AFTER rollback.sql, one statement, wrapper-safe. Generated from badwords.txt. Expected one row:
-- listed_rows_left 0 (total_rows is 0 too unless somebody added rows of their own; rollback.sql leaves those alone).
select
  count(*) as total_rows,
  count(*) filter (where w.word in (${inList})) as listed_rows_left
from mazer.mazer_daily_bad_words w;
`;
  return { apply, rollback, postimage, after, md5, n };
}
const FILES = [['apply.sql', 'apply'], ['rollback.sql', 'rollback'], ['postimage-readback.sql', 'postimage'], ['readback-after-rollback.sql', 'after']];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const words = readWords(readFileSync(join(dir, 'badwords.txt'), 'utf8'));
  const out = render(words);
  if (process.argv.includes('--info')) {
    console.log(`count=${out.n} md5=${out.md5}`);
  } else if (process.argv.includes('--check')) {
    let bad = 0;
    for (const [name, want] of FILES.map(([n, k]) => [n, out[k]])) {
      const have = lf(readFileSync(join(dir, name), 'utf8'));
      const ok = have === want;
      if (!ok) bad += 1;
      console.log(`${ok ? 'OK ' : 'BAD'} ${name}`);
    }
    process.exit(bad === 0 ? 0 : 1);
  } else {
    for (const [name, key] of FILES) writeFileSync(join(dir, name), out[key]);
    console.log(`wrote ${FILES.map(([n]) => n).join(', ')}: ${out.n} words, md5 ${out.md5}`);
  }
}
