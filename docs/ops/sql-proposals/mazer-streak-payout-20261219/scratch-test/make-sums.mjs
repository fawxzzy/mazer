// Writes (or with --check verifies) SHA256SUMS.txt for this proposal folder, AND in the same run proves the body facts
// the guards depend on, so a hand-edited body or a stale md5 constant cannot slip through (MAZER-DATA-013 pattern):
//   * rollback.sql bodies are byte-equal to the bodies applied on 2026-12-12 (mazer-coin-seen-sync-20261211/apply.sql)
//     and their md5 equals the "before" constants in apply.sql and rollback.sql;
//   * each apply.sql body equals the 2026-12-12 body with exactly ONE change: the `'balance', ...` line gains the
//     claims term (BALANCE_OLD -> BALANCE_NEW below), nothing else;
//   * the "after" md5 constants in apply.sql and rollback.sql equal the md5 of the apply.sql bodies.
//   node make-sums.mjs           write ../SHA256SUMS.txt (refuses when a body fact fails)
//   node make-sums.mjs --check   verify it (exit 1 on any BAD)
// Hashes are over LF-normalised bytes = the committed blobs (.gitattributes forces eol=lf under docs/ops/sql-proposals).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = resolve(dir, '..', 'mazer-coin-seen-sync-20261211', 'apply.sql');
const lf = (buffer) => Buffer.from(buffer.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const text = (p) => lf(readFileSync(p)).toString('utf8');
const md5 = (s) => createHash('md5').update(s, 'utf8').digest('hex');
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

// Function bodies in file order: the text between "as $$" and the next "$$;" (what PostgreSQL stores as prosrc).
const bodiesOf = (sql) => {
  const out = new Map();
  for (let at = sql.indexOf('as $$'); at !== -1; at = sql.indexOf('as $$', at + 5)) {
    const head = sql.lastIndexOf('function mazer.', at);
    const name = sql.slice(head + 'function mazer.'.length, sql.indexOf('(', head));
    out.set(name, sql.slice(at + 5, sql.indexOf('$$;', at + 5)));
  }
  return out;
};
const constOf = (sql, name) => [...sql.matchAll(new RegExp(`${name} constant text := '([0-9a-f@A-Z_]+)'`, 'g'))].map((m) => m[1]);

const BALANCE_OLD = "    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id),\n";
const BALANCE_NEW = "    'balance', (select coalesce(pg_catalog.sum(e.amount), 0)::bigint from mazer.mazer_coin_events e where e.user_id = v_user_id)\n"
  + "      + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),\n";

const applySql = text(join(dir, 'apply.sql'));
const rollbackSql = text(join(dir, 'rollback.sql'));
const old = bodiesOf(text(base));
const next = bodiesOf(applySql);
const back = bodiesOf(rollbackSql);
const facts = [];
const fact = (ok, line) => { facts.push(ok); console.log(`${ok ? 'OK ' : 'BAD'} ${line}`); };
const short = { mazer_coin_state_v1: 'state', mazer_coin_sync_v1: 'sync' };
for (const fn of ['mazer_coin_sync_v1', 'mazer_coin_state_v1']) {
  const o = old.get(fn); const n = next.get(fn); const b = back.get(fn);
  const before = md5(o); const after = md5(n);
  console.log(`function body md5 ${fn}: before (2026-12-12, LF) ${before}  after (apply.sql, LF) ${after}`);
  fact(o.split(BALANCE_OLD).length === 2, `${fn}: the 2026-12-12 body holds the balance line exactly once`);
  fact(n === o.replace(BALANCE_OLD, BALANCE_NEW), `${fn}: apply.sql body = 2026-12-12 body with only the balance line changed`);
  fact(b === o, `${fn}: rollback.sql body is byte-equal to the 2026-12-12 body`);
  const k = short[fn];
  for (const [file, sql] of [['apply.sql', applySql], ['rollback.sql', rollbackSql]]) {
    const befores = constOf(sql, `c_${k}_before`); const afters = constOf(sql, `c_${k}_after`);
    fact(befores.length > 0 && befores.every((v) => v === before), `${file}: every c_${k}_before = ${before} (${befores.length}x)`);
    if (afters.length > 0 || file === 'apply.sql') {
      fact(afters.length > 0 && afters.every((v) => v === after), `${file}: every c_${k}_after = ${after} (${afters.length}x)`);
    }
  }
}
const bodyFactsOk = facts.every(Boolean);

const files = walk(dir).map((p) => relative(dir, p).split('\\').join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
const lines = files.map((f) => `${createHash('sha256').update(lf(readFileSync(join(dir, f)))).digest('hex')}  ${f}`);
const target = join(dir, 'SHA256SUMS.txt');
if (process.argv.includes('--check')) {
  const have = lf(readFileSync(target)).toString('utf8').trim().split('\n');
  let bad = bodyFactsOk ? 0 : 1;
  for (const line of lines) {
    const ok = have.includes(line);
    if (!ok) bad += 1;
    console.log(`${ok ? 'OK ' : 'BAD'} ${line.split('  ')[1]}`);
  }
  if (have.length !== lines.length) { bad += 1; console.log(`BAD file count: listed ${have.length}, present ${lines.length}`); }
  process.exit(bad === 0 ? 0 : 1);
}
if (!bodyFactsOk) { console.log('refusing to write SHA256SUMS.txt: a body fact failed'); process.exit(1); }
writeFileSync(target, `${lines.join('\n')}\n`);
console.log(`wrote ${lines.length} entries to SHA256SUMS.txt`);
