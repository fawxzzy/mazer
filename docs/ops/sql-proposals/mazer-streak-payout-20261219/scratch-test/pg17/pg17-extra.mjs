#!/usr/bin/env node
// PG17 lifecycle, refusal, rollback and mutant driver for the streak-payout proposal. TEST EVIDENCE ONLY: it never edits
// apply.sql / rollback.sql; mutants are written to a temp file or installed in a throwaway clone. Needs a scratch cluster
// from scripts/db-scratch/scratch-pg.mjs (init + build with this folder's stub-super.sql and app-stub.sql, then the two
// applied files, see ../../README.md). Talks to 127.0.0.1 only, as the non-superuser runner `postgres` (and scratch_super
// only to clone/drop the throwaway databases).
//   node pg17-extra.mjs --port 55481
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROPOSAL = resolve(HERE, '..', '..');
const REPO = resolve(PROPOSAL, '..', '..', '..', '..');
const PSQL = join(process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin', 'psql.exe');
const portArg = process.argv.indexOf('--port');
const PORT = portArg > 0 ? process.argv[portArg + 1] : '55481';
if (['5432', '5433', '6543', '54321', '54322', '54323', '54324'].includes(PORT)) throw new Error('refusing a live/local-supabase port');

const MD5 = {
  stateBefore: 'ba14f2c1aefaa2ec70552ef689168b51', syncBefore: 'aa0722f22f292c156c3f09e04e3dab77',
  stateAfter: '9057c7abd86dd980f8db257229df6ccc', syncAfter: '0858cba14f09780c064bec27e27c7b5f',
};
const A = '00000000-0000-0000-0000-0000000000a1';
const B = '00000000-0000-0000-0000-0000000000b2';
const D = '00000000-0000-0000-0000-0000000000d4';
const lf = (b) => Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = (p) => createHash('sha256').update(lf(readFileSync(p))).digest('hex');
let failures = 0;
const say = (s = '') => console.log(s);
const check = (name, ok, detail = '') => { if (!ok) failures += 1; say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`); return ok; };

function psql(db, role, { file, sql } = {}) {
  const args = ['-X', '-h', '127.0.0.1', '-p', PORT, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
  if (file) args.push('-q', '-A', '-t', '-F', '|', '-f', file);
  if (sql) args.push('-q', '-A', '-t', '-F', '|', '-c', sql);
  const r = spawnSync(PSQL, args, { encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' } });
  return { status: r.status, out: (r.stdout ?? '').replace(/\r\n/g, '\n').trim(), err: (r.stderr ?? '').replace(/\r\n/g, '\n').trim() };
}
const q = (db, sql) => { const r = psql(db, 'postgres', { sql }); if (r.status !== 0) throw new Error(`${sql}\n${r.err}`); return r.out; };
const sup = (sql) => { const r = psql('postgres', 'scratch_super', { sql }); if (r.status !== 0) throw new Error(r.err); return r.out; };
const file = (name) => join(PROPOSAL, name);
const run = (db, name) => psql(db, 'postgres', { file: file(name) });
let n = 0;
const clone = (label) => { n += 1; const db = `${label}_${n}`; sup(`drop database if exists ${db} with (force)`); sup(`create database ${db} template stub owner postgres`); const s = psql(db, 'postgres', { file: file('scratch-test/pg17/seed.sql') }); if (s.status !== 0) throw new Error(s.err); return db; };
const drop = (db) => sup(`drop database if exists ${db} with (force)`);
const md5s = (db) => q(db, "select (select md5(prosrc) from pg_proc where oid = to_regprocedure('mazer.mazer_coin_state_v1(uuid)')) || '|' || (select md5(prosrc) from pg_proc where oid = to_regprocedure('mazer.mazer_coin_sync_v1(uuid,jsonb)'))");
const asUser = (uid, call) => `select set_config('request.jwt.claim.sub', '${uid}', false); select ${call};`;
const lastLine = (s) => s.split('\n').filter(Boolean).pop();
const balance = (db, uid) => JSON.parse(lastLine(q(db, asUser(uid, `mazer.mazer_coin_state_v1('${uid}')::text`)))).balance;
const pushBalance = (db, uid, events) => JSON.parse(lastLine(q(db, asUser(uid, `mazer.mazer_coin_sync_v1('${uid}', '${events}'::jsonb)::text`)))).balance;
const streak = (db, uid, fn) => JSON.parse(lastLine(q(db, asUser(uid, `mazer.${fn}('${uid}')::text`))));
const errLine = (r) => (r.err.match(/ERROR:\s+(.*)/) ?? [])[1] ?? r.err.split('\n')[0];
// Replace a live body in a clone (drift / mutant): rebuild from pg_get_functiondef with a text replacement.
const drift = (db, sig, from, to) => q(db, `do $x$ begin execute replace(pg_get_functiondef('${sig}'::regprocedure), ${lit(from)}, ${lit(to)}); end $x$`);
const lit = (s) => (s.includes('\n') || s.includes('\r')) ? `E'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'` : `'${s.replace(/'/g, "''")}'`;

say('# PG17 lifecycle, refusals, rollback and mutants for mazer-streak-payout-20261219');
say(`# server: ${sup('select version()')}`);
say(`# port ${PORT} (127.0.0.1 only, throwaway cluster, no env/credential/Supabase involvement)`);
for (const p of ['apply.sql', 'rollback.sql', 'preimage.sql', 'postimage-readback.sql', 'readback-after-rollback.sql',
  'scratch-test/pg17/app-stub.sql', 'scratch-test/pg17/stub-super.sql', 'scratch-test/pg17/seed.sql', 'scratch-test/pg17/check.sql',
  '../mazer-coin-seen-sync-20261211/apply.sql', '../mazer-streak-claim-20261219/apply.sql']) {
  say(`### tested_file=${relative(REPO, file(p)).split('\\').join('/')} sha256=${sha(file(p))}`);
}
check('runner role is a non-superuser', q('postgres', "select rolsuper::text from pg_roles where rolname = current_user") === 'false');

// A. Lifecycle on a clean seeded clone ---------------------------------------------------------------------------
say('\n## A. lifecycle as the runner (seed: A ledger 4, B 2, C 0, D 3; no streak rows)');
{
  const db = clone('life');
  const pre = run(db, 'preimage.sql');
  say(`preimage rows (function|body_md5|cr_count|secdef|volatility|config|owner|auth_exec|anon_exec|svc_exec|coin_ledger|streak_table|streak_columns_ok|comment_spendable|claim_accounts|claim_coins):\n${pre.out}`);
  check('preimage: old md5 on both, cr 0, secdef, config, authenticated-only, streak table ok, comment f, 0 claims',
    pre.out === `mazer_coin_state_v1|${MD5.stateBefore}|0|t|s|{"search_path=\\"\\""}|postgres|t|f|f|t|t|t|f|0|0\n`
      + `mazer_coin_sync_v1|${MD5.syncBefore}|0|t|v|{"search_path=\\"\\"",lock_timeout=3s}|postgres|t|f|f|t|t|t|f|0|0`);
  const ap = run(db, 'apply.sql');
  check('apply.sql runs clean', ap.status === 0, errLine(ap));
  const post = run(db, 'postimage-readback.sql');
  say(`postimage rows:\n${post.out}`);
  check('postimage: new md5 on both, same attributes and ACL, comment t',
    post.out === `mazer_coin_state_v1|${MD5.stateAfter}|0|t|s|{"search_path=\\"\\""}|postgres|t|f|f|t|t|t|t|0|0\n`
      + `mazer_coin_sync_v1|${MD5.syncAfter}|0|t|v|{"search_path=\\"\\"",lock_timeout=3s}|postgres|t|f|f|t|t|t|t|0|0`);
  const ck = psql(db, 'postgres', { file: file('scratch-test/pg17/check.sql') });
  const passes = (ck.err.match(/CHECK_PASS [^\n]*/g) ?? []);
  check('check.sql: exit 0 and 11 CHECK_PASS', ck.status === 0 && passes.length === 11, `exit=${ck.status} passes=${passes.length} ${ck.status ? errLine(ck) : ''}`);
  for (const p of passes) say(`   ${p}`);
  const again = run(db, 'apply.sql');
  check('second apply refused by its own guard (MAZER_STREAKPAY_ALREADY_APPLIED)', again.status !== 0 && /MAZER_STREAKPAY_ALREADY_APPLIED/.test(again.err), errLine(again));
  const rb = run(db, 'rollback.sql');
  check('rollback.sql runs clean', rb.status === 0, errLine(rb));
  const after = run(db, 'readback-after-rollback.sql');
  say(`readback-after-rollback rows:\n${after.out}`);
  check('readback-after-rollback equals the preimage byte for byte', after.out === pre.out);
  const rb2 = run(db, 'rollback.sql');
  check('second rollback is a clean no-op (bodies already old)', rb2.status === 0 && md5s(db) === `${MD5.stateBefore}|${MD5.syncBefore}`, errLine(rb2));
  const re = run(db, 'apply.sql');
  check('re-apply after the rollback runs clean', re.status === 0 && md5s(db) === `${MD5.stateAfter}|${MD5.syncAfter}`, errLine(re));
  drop(db);
}

// B. Balance story: claims made BEFORE the apply become spendable at the apply; rollback restores the old balance ---
say('\n## B. balance before apply, after apply, after rollback (claims recorded under the live 2026-12-19 functions)');
{
  const db = clone('story');
  streak(db, A, 'mazer_streak_play_v1');
  const c = streak(db, A, 'mazer_streak_claim_v1');
  check('pre-apply claim recorded (status claimed, claimedCoinsTotal 3)', c.status === 'claimed' && c.claimedCoinsTotal === 3);
  check('pre-apply balance ignores the claim: A 4, push answer 4', balance(db, A) === 4 && pushBalance(db, A, '[]') === 4);
  const pre = run(db, 'preimage.sql');
  check('preimage counts what the apply makes spendable: claim_accounts 1, claim_coins 3', pre.out.split('\n').every((l) => l.endsWith('|1|3')), pre.out.split('\n')[0]);
  run(db, 'apply.sql');
  check('after apply: A 7 on pull and push, B 2, D 3 (no streak row) unchanged', balance(db, A) === 7 && pushBalance(db, A, '[]') === 7 && balance(db, B) === 2 && balance(db, D) === 3);
  const again = streak(db, A, 'mazer_streak_claim_v1');
  check('after apply: same-day claim already_claimed, balance stays 7', again.status === 'already_claimed' && balance(db, A) === 7);
  const rb = run(db, 'rollback.sql');
  check('rollback: clean; A back to 4 (ledger only) on pull and push; claimed_coins_total still 3 (no row touched)',
    rb.status === 0 && balance(db, A) === 4 && pushBalance(db, A, '[]') === 4
      && q(db, `select claimed_coins_total from mazer.mazer_streak_states where user_id = '${A}'`) === '3', errLine(rb));
  const after = run(db, 'readback-after-rollback.sql');
  check('readback-after-rollback: old md5s, comment f, claims still 1 account / 3 coins', after.out === pre.out);
  drop(db);
}

// C. Refusals: each on a fresh clone; nothing changes ---------------------------------------------------------------
say('\n## C. preflight refusals (nothing changed after each)');
const refuse = (label, prepare, code, expectMd5) => {
  const db = clone('refuse');
  prepare(db);
  const before = md5s(db);
  const r = run(db, 'apply.sql');
  const now = md5s(db);
  check(`apply refused: ${label}`, r.status !== 0 && r.err.includes(code) && now === before && (expectMd5 === undefined || now === expectMd5), `${errLine(r)} | md5s ${now}`);
  drop(db);
};
refuse('live state body differs (one character)', (db) => drift(db, 'mazer.mazer_coin_state_v1(uuid)', 'account mismatch', 'account  mismatch'), 'MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH');
refuse('live sync body differs (one character)', (db) => drift(db, 'mazer.mazer_coin_sync_v1(uuid,jsonb)', 'account mismatch', 'account  mismatch'), 'MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH');
refuse('live state body is the same text with CRLF line ends (rule 2 trap)', (db) => drift(db, 'mazer.mazer_coin_state_v1(uuid)', '\n', '\r\n'), 'MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH');
refuse('mazer_streak_states missing', (db) => q(db, 'drop table mazer.mazer_streak_states'), 'MAZER_STREAKPAY_PREIMAGE_MISSING_STREAK_STATES', `${MD5.stateBefore}|${MD5.syncBefore}`);
refuse('mazer_streak_states without its primary key', (db) => q(db, 'alter table mazer.mazer_streak_states drop constraint mazer_streak_states_pkey'), 'MAZER_STREAKPAY_PREIMAGE_MISSING_STREAK_STATES', `${MD5.stateBefore}|${MD5.syncBefore}`);
refuse('claimed_coins_total is not integer', (db) => q(db, 'alter table mazer.mazer_streak_states alter column claimed_coins_total type bigint'), 'MAZER_STREAKPAY_PREIMAGE_MISSING_STREAK_STATES', `${MD5.stateBefore}|${MD5.syncBefore}`);
refuse('coin state function missing', (db) => q(db, 'drop function mazer.mazer_coin_state_v1(uuid)'), 'MAZER_STREAKPAY_PREIMAGE_MISSING_FUNCTION');
refuse('coin ledger missing', (db) => q(db, 'drop table mazer.mazer_coin_events'), 'MAZER_STREAKPAY_PREIMAGE_MISSING_COIN_LEDGER');
{
  const db = clone('rbguard');
  run(db, 'apply.sql');
  drift(db, 'mazer.mazer_coin_state_v1(uuid)', 'account mismatch', 'account  mismatch');
  const before = md5s(db);
  const r = run(db, 'rollback.sql');
  check('rollback refused on a third (unknown) body, nothing overwritten', r.status !== 0 && r.err.includes('MAZER_STREAKPAY_ROLLBACK_UNEXPECTED_BODY') && md5s(db) === before, errLine(r));
  drop(db);
}
{
  const db = clone('rbmissing');
  run(db, 'apply.sql');
  q(db, 'drop function mazer.mazer_coin_sync_v1(uuid,jsonb)');
  const before = md5s(db);
  const r = run(db, 'rollback.sql');
  check('rollback refused when a function is missing, nothing created', r.status !== 0 && r.err.includes('MAZER_STREAKPAY_ROLLBACK_MISSING_FUNCTION') && md5s(db) === before, errLine(r));
  drop(db);
}
{
  // Review P3 (2026-12-19): the rollback postcondition re-checks the ACL like the apply postcondition, including
  // service_role. CREATE OR REPLACE keeps grants, so a stray service_role EXECUTE must abort the whole rollback.
  const db = clone('rbacl');
  run(db, 'apply.sql');
  q(db, 'grant execute on function mazer.mazer_coin_state_v1(uuid) to service_role');
  const before = md5s(db);
  const r = run(db, 'rollback.sql');
  check('rollback refused by its postcondition when service_role can EXECUTE, whole rollback undone',
    r.status !== 0 && r.err.includes('MAZER_STREAKPAY_ROLLBACK_POSTCONDITION_FUNCTION_ACL') && md5s(db) === before
      && before === `${MD5.stateAfter}|${MD5.syncAfter}`, errLine(r));
  drop(db);
}

// D. Rollback order: why this rollback runs BEFORE the streak-claim rollback --------------------------------------
say('\n## D. rollback order with the streak-claim proposal');
{
  const db = clone('order');
  run(db, 'apply.sql');
  const sr = run(db, '../mazer-streak-claim-20261219/rollback.sql');
  check('streak-claim rollback run first (empty table) drops mazer_streak_states', sr.status === 0 && q(db, "select to_regclass('mazer.mazer_streak_states') is null") === 't', errLine(sr));
  const broken = psql(db, 'postgres', { sql: asUser(A, `mazer.mazer_coin_state_v1('${A}')::text`) });
  check('then every coin pull fails with 42P01 (relation missing): the wrong order breaks coin sync', broken.status !== 0 && /does not exist/.test(broken.err), errLine(broken));
  const rb = run(db, 'rollback.sql');
  check('this rollback still runs clean without the streak table and coin pulls work again (A 4)', rb.status === 0 && balance(db, A) === 4 && md5s(db) === `${MD5.stateBefore}|${MD5.syncBefore}`, errLine(rb));
  drop(db);
}

// E. Mutants -------------------------------------------------------------------------------------------------------
say('\n## E. mutants (each must be caught)');
{
  const tmp = mkdtempSync(join(tmpdir(), 'streakpay-mutant-'));
  try {
    const src = readFileSync(file('apply.sql'), 'utf8');
    const mutated = src.replace("+ coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),\n    'levels', (\n      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)\n      from (\n        select ce.level, pg_catalog.count(*) as n\n        from mazer.mazer_coin_events ce\n        where ce.user_id = v_user_id\n",
      "+ coalesce((select 2 * s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),\n    'levels', (\n      select coalesce(pg_catalog.jsonb_object_agg(e.level::text, e.n), '{}'::jsonb)\n      from (\n        select ce.level, pg_catalog.count(*) as n\n        from mazer.mazer_coin_events ce\n        where ce.user_id = v_user_id\n");
    check('mutant file differs from apply.sql', mutated !== src);
    const mf = join(tmp, 'apply-mutant.sql');
    writeFileSync(mf, mutated);
    const db = clone('mutfile');
    const r = psql(db, 'postgres', { file: mf });
    check('M0 apply with an edited state body (claims x2) aborts on its own postcondition, nothing committed',
      r.status !== 0 && r.err.includes('MAZER_STREAKPAY_POSTCONDITION_BODY_MD5') && md5s(db) === `${MD5.stateBefore}|${MD5.syncBefore}`, errLine(r));
    drop(db);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const claimTerm = '\n      + coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0)';
  const mutants = [
    ['M1 state: claims term without coalesce (no-row accounts get null)', 'mazer.mazer_coin_state_v1(uuid)', claimTerm, '\n      + (select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id)'],
    ['M2 sync: push answer still ledger-only', 'mazer.mazer_coin_sync_v1(uuid,jsonb)', claimTerm, ''],
    ['M3 state: claims counted twice', 'mazer.mazer_coin_state_v1(uuid)', 'select s.claimed_coins_total::bigint', 'select 2 * s.claimed_coins_total::bigint'],
    ['M4 state: reads another account\'s claims (user filter lost)', 'mazer.mazer_coin_state_v1(uuid)', 'from mazer.mazer_streak_states s where s.user_id = v_user_id', 'from mazer.mazer_streak_states s order by s.claimed_coins_total desc limit 1'],
  ];
  for (const [label, sig, from, to] of mutants) {
    const db = clone('mut');
    run(db, 'apply.sql');
    drift(db, sig, from, to);
    // check 1 pins the md5, which would catch every mutant on its own; strip it so the behaviour checks have to.
    const body = readFileSync(file('scratch-test/pg17/check.sql'), 'utf8').replace(/-- 1\. Catalog[\s\S]*?end \$\$;\n/, '');
    const tmp = mkdtempSync(join(tmpdir(), 'streakpay-check-'));
    const cf = join(tmp, 'check-no-md5.sql');
    writeFileSync(cf, body);
    const r = psql(db, 'postgres', { file: cf });
    check(`${label}: caught by a behaviour check`, r.status !== 0 && /CHECK_FAILED/.test(r.err), errLine(r));
    rmSync(tmp, { recursive: true, force: true });
    drop(db);
  }
}

// F. Locks taken by the apply (pg_locks inside the open transaction, before commit) ------------------------------
say('\n## F. locks held by the apply transaction');
{
  const db = clone('locks');
  const src = readFileSync(file('apply.sql'), 'utf8').replace(/\ncommit;\n$/, `
select string_agg(coalesce(c.relname, l.locktype) || ':' || l.mode, ', ' order by coalesce(c.relname, l.locktype), l.mode)
  from pg_locks l left join pg_class c on c.oid = l.relation
 where l.pid = pg_backend_pid() and l.locktype = 'relation' and c.relnamespace not in ('pg_catalog'::regnamespace, 'pg_toast'::regnamespace);
rollback;
`);
  const tmp = mkdtempSync(join(tmpdir(), 'streakpay-locks-'));
  const lf2 = join(tmp, 'apply-locks.sql');
  writeFileSync(lf2, src);
  const r = psql(db, 'postgres', { file: lf2 });
  say(`non-catalog relation locks held until commit: ${r.out || '(none)'}`);
  check('apply holds no lock on auth.users, mazer_coin_events or any player table except the comment lock on mazer_streak_states',
    r.status === 0 && !/users|coin_events|progression/.test(r.out) && r.out.split(', ').filter(Boolean).every((x) => x.startsWith('mazer_streak_states:')), r.out);
  rmSync(tmp, { recursive: true, force: true });
  drop(db);
}

say(`\n## RESULT: ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
