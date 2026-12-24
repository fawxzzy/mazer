#!/usr/bin/env node
// Re-runs every PG17 scratch evidence log of the bad-word starter-list proposal on a NEW scratch cluster and writes each log
// with `### tested_file=<path> sha256=<hash> (LF-normalised)` headers for every file it ran. Scratch only:
// scripts/db-scratch/scratch-pg.mjs creates a throwaway cluster on 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script
// never reads an env file and never connects anywhere else. No log ever prints a word of the list (probes are booleans).
//
//   node docs/ops/sql-proposals/mazer-daily-badwords-20261224/scratch-test/run-evidence.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--only pair,check,aborts,mutants,rollback] [--keep]
//     [--base-ref origin/claude/daily-v2-retry-20261220]
//
// The table and mazer_daily_public_name_v1 come from the daily maze proposal. By default the base is the version on this
// branch (origin/main, the round-3 file); with --base-ref <git ref> the base apply.sql and its stub files are read with
// `git show <ref>:<path>` instead (PR 900: version 2 + paid retry; its coin prerequisites are applied first), and the logs
// get the suffix `-on900`. Run from the repo root. Without --keep the cluster is destroyed at the end. Exit 1 on any failure.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { listMd5, readWords } from './make-apply.mjs';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-daily-badwords-20261224';
const BASE_REL = 'docs/ops/sql-proposals/mazer-daily-maze-20261218';
const P = (f) => `${REL}/${f}`;
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) { console.error('usage: run-evidence.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n> [--only a,b] [--keep] [--base-ref <git ref>]'); process.exit(2); }
const dir = resolve(args.dir);
const port = String(args.port);
const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const baseRef = typeof args['base-ref'] === 'string' ? args['base-ref'] : null;
const SUFFIX = baseRef ? '-on900' : '';

const lf = (buf) => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const shaBuf = (buf) => createHash('sha256').update(lf(buf)).digest('hex');

// Base files: from the working tree, or from a git ref copied into <dir>-base (never into the repo).
const baseDir = `${dir}-base`;
function baseFile(rel) {
  if (!baseRef) return `${BASE_REL}/${rel}`;
  const out = join(baseDir, rel.replace(/\//g, '_'));
  if (!existsSync(out)) {
    mkdirSync(baseDir, { recursive: true });
    const r = spawnSync('git', ['show', `${baseRef}:${BASE_REL}/${rel}`], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git show ${baseRef}:${BASE_REL}/${rel} failed`);
    writeFileSync(out, r.stdout);
  }
  return out;
}
const F = {
  apply: P('apply.sql'), rollback: P('rollback.sql'), check: P('scratch-test/pg17/check.sql'),
  preimage: P('preimage.sql'), post: P('postimage-readback.sql'), after: P('readback-after-rollback.sql'),
  list: P('badwords.txt'), gen: P('scratch-test/make-apply.mjs'), runner: P('scratch-test/run-evidence.mjs'),
};
const B = {
  apply: baseFile('apply.sql'),
  appStub: baseFile('scratch-test/pg17/app-stub.sql'),
  stubSuper: baseFile('scratch-test/pg17/stub-super.sql'),
};
const PREREQ = baseRef ? [
  'docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-payout-20261219/apply.sql',
] : [];
const abs = (rel) => (resolve(rel) === rel || /^[A-Za-z]:/.test(rel) ? rel : join(ROOT, rel));
const label = (f) => (baseRef && f.startsWith(baseDir) ? `git:${baseRef}:${BASE_REL}/${relative(baseDir, f).replace(/_/g, '/')}` : f);
const header = (files) => files.map((f) => `### tested_file=${label(f)} sha256=${shaBuf(readFileSync(abs(f)))} (LF-normalised)`).join('\n') + '\n';

const words = readWords(readFileSync(join(ROOT, F.list), 'utf8'));
const N = words.length;
const MD5 = listMd5(words);

const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const SUPER = 'scratch_super';
const RUNNER = 'postgres';
const psqlExe = join(PG_BIN, 'psql.exe');
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };

function psqlLog(fd, db, role, extra, input) {
  const r = spawnSync(psqlExe, [...base(db, role), ...extra], { env, input, stdio: [input === undefined ? 'ignore' : 'pipe', fd, fd] });
  return r.status;
}
function q(db, role, sql) {
  const r = spawnSync(psqlExe, [...base(db, role), '-q', '-A', '-t', '-c', sql], { env, encoding: 'utf8' });
  return { status: r.status, out: (r.stdout || '').replace(/\r/g, '').trim(), err: (r.stderr || '').replace(/\r/g, '').trim() };
}
function must(r, what) { if (r.status !== 0) throw new Error(`${what}: ${r.err || r.out}`); return r; }
let n = 0;
function clone(tag) {
  const db = `${tag}_${Date.now()}_${n += 1}`;
  must(q('postgres', SUPER, `create database ${db} template stub owner ${RUNNER}`), `clone ${db}`);
  return db;
}
const drop = (db) => q('postgres', SUPER, `drop database if exists ${db} with (force)`);
function fileIn(db, role, f) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', abs(f)], { env, encoding: 'utf8' }); return { status: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }; }
function sqlIn(db, role, sql) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', '-'], { env, encoding: 'utf8', input: sql }); return { status: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }; }
const firstErr = (r) => (r.err.split('\n').find((l) => /ERROR|FATAL/.test(l)) || r.err.split('\n')[0] || '').trim();
const count = (db) => q(db, RUNNER, 'select count(*) from mazer.mazer_daily_bad_words').out;
// A masked-name probe that prints a boolean only: is the name built from the FIRST listed word masked?
const probeMasked = (db) => q(db, RUNNER, `select mazer.mazer_daily_public_name_v1('00000000-0000-0000-0000-0000000000a1'::uuid, 'xx' || (select min(word) from mazer.mazer_daily_bad_words)) like 'Player ____'`).out;
const probeWord = words[0];
const probeBefore = (db) => q(db, RUNNER, `select mazer.mazer_daily_public_name_v1('00000000-0000-0000-0000-0000000000a1'::uuid, 'xx${probeWord}') = 'xx${probeWord}'`).out;
const baseApply = (db) => must(fileIn(db, RUNNER, B.apply), 'base apply');

const results = [];
function section(name, files, fn) {
  if (only && !only.has(name)) return;
  const path = join(ROOT, REL, 'scratch-test', 'pg17', `run-pg17-${name}${SUFFIX}.txt`);
  const fd = openSync(path, 'w');
  writeFileSync(fd, header(files));
  const log = (s) => { writeFileSync(fd, `${s}\n`); };
  let ok = true;
  const step = (lbl, pass, detail = '') => { if (!pass) ok = false; log(`${pass ? 'PASS' : 'FAIL'}  ${lbl}${detail ? ` - ${detail}` : ''}`); };
  try { fn({ fd, log, step }); } catch (e) { ok = false; log(`FAIL  section crashed: ${e.message}`); }
  log(ok ? `SECTION ${name}: PASS` : `SECTION ${name}: FAIL`);
  closeSync(fd);
  results.push([name, ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${relative(ROOT, path)}`);
}
function sh(cmd, a) { const r = spawnSync(process.execPath, [SCRATCH, cmd, ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr || r.stdout}`); return r.stdout; }

// ------------------------------------------------------------------------------------------------- cluster
if (!existsSync(join(dir, 'scratch.json'))) {
  console.log(sh('init', ['--dir', dir, '--port', port]).trim());
  const extras = [B.appStub, ...PREREQ].flatMap((f) => ['--extra', abs(f)]);
  console.log(sh('build', ['--dir', dir, '--extra-super', abs(B.stubSuper), ...extras]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}; list ${N} words md5 ${MD5}; base ${baseRef ?? 'working tree (origin/main)'}`);
const BUILD = [B.stubSuper, B.appStub, ...PREREQ, B.apply];
const TOP = [F.apply, F.rollback, F.list, F.gen, F.runner];

// ------------------------------------------------------------------------------------------------- 1. pair
section('pair', [...TOP, F.preimage, F.post, F.after, ...BUILD], ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole}); list ${N} words, md5 ${MD5}`);
  const db = clone('prs');
  try {
    baseApply(db);
    const pre = fileIn(db, RUNNER, F.preimage);
    const preRow = q(db, RUNNER, readFileSync(abs(F.preimage), 'utf8').replace(/--.*$/gm, '').trim().replace(/;$/, '')).out;
    log(`preimage.sql row: ${preRow}`);
    step('preimage.sql runs and reads t|t|t|t|0', pre.status === 0 && preRow === 't|t|t|t|0', preRow);
    step('before the apply the list masks nothing (the table ships empty)', probeBefore(db) === 't' && count(db) === '0');
    const a = fileIn(db, RUNNER, F.apply);
    step('apply.sql runs clean as the runner role (postgres)', a.status === 0, firstErr(a));
    step(`apply inserts exactly ${N} rows`, count(db) === String(N), count(db));
    step('after the apply a name built from a listed word is masked', probeMasked(db) === 't');
    const post = q(db, RUNNER, readFileSync(abs(F.post), 'utf8').replace(/--.*$/gm, '').trim().replace(/;$/, '')).out;
    log(`postimage-readback.sql row: ${post}`);
    step('postimage-readback.sql reads the pinned count and list md5, no client privilege, service_role select', post === `${N}|${MD5}|f|t`, post);
    const again = fileIn(db, RUNNER, F.apply);
    log(`second apply: ${firstErr(again)}`);
    step('second apply is refused by its own guard and changes nothing', again.status !== 0 && /MAZER_BADWORDS_PREIMAGE_TABLE_NOT_EMPTY/.test(again.err) && count(db) === String(N));
    const rb = fileIn(db, RUNNER, F.rollback);
    log(`rollback: ${rb.err.split('\n').filter((l) => /NOTICE/.test(l)).join(' ').trim()}`);
    step('rollback.sql runs clean as the runner role and reports the deleted rows', rb.status === 0 && new RegExp(`MAZER_BADWORDS_ROLLBACK_DELETED ${N}\\b`).test(rb.err), firstErr(rb));
    const aft = q(db, RUNNER, readFileSync(abs(F.after), 'utf8').replace(/--.*$/gm, '').trim().replace(/;$/, '')).out;
    log(`readback-after-rollback.sql row: ${aft}`);
    step('after the rollback the table is empty again and the list masks nothing', aft === '0|0' && probeBefore(db) === 't', aft);
    const cat = q(db, RUNNER, "select (select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%')||'|'||(select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='mazer' and c.relkind in ('r','i','S','v') and c.relname like 'mazer_daily%')").out;
    const fresh = clone('prc'); baseApply(fresh);
    const catFresh = q(fresh, RUNNER, "select (select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%')||'|'||(select count(*) from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='mazer' and c.relkind in ('r','i','S','v') and c.relname like 'mazer_daily%')").out;
    drop(fresh);
    step('this proposal adds no function, table, index or sequence (object counts equal a database with only the daily maze applied)', cat === catFresh, `${cat} vs ${catFresh}`);
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 2. check (full output)
section('check', [...TOP, F.check, ...BUILD], ({ fd, log, step }) => {
  const db = clone('chk');
  try {
    log('## daily maze base + apply.sql as postgres, then check.sql as postgres (psql output, stdout and stderr in order)');
    baseApply(db); must(fileIn(db, RUNNER, F.apply), 'apply');
    const status = psqlLog(fd, db, RUNNER, ['-f', abs(F.check)]);
    step('check.sql exits 0 (every CHECK_PASS reached, rolled back at the end)', status === 0);
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 3. aborts
const PRE_CASES = [
  ['daily maze base NOT applied (table missing)', null, /MAZER_BADWORDS_PREIMAGE_TABLE_MISSING/, '-'],
  ['table already holds a hand-made row', "insert into mazer.mazer_daily_bad_words (word) values ('handmade');", /MAZER_BADWORDS_PREIMAGE_TABLE_NOT_EMPTY/, '1'],
  ['name function missing', 'drop function mazer.mazer_daily_public_name_v1(uuid, text);', /MAZER_BADWORDS_PREIMAGE_FUNCTION_MISSING/, '0'],
  ['table shape changed (created_at dropped)', 'alter table mazer.mazer_daily_bad_words drop column created_at;', /MAZER_BADWORDS_PREIMAGE_TABLE_SHAPE/, '0'],
];
const POST_CASES = [
  ['select granted to authenticated', 'grant select on mazer.mazer_daily_bad_words to authenticated;', /MAZER_BADWORDS_POSTCONDITION_PRIVILEGE/],
  ['select granted to anon', 'grant select on mazer.mazer_daily_bad_words to anon;', /MAZER_BADWORDS_POSTCONDITION_PRIVILEGE/],
  ['insert granted to service_role', 'grant insert on mazer.mazer_daily_bad_words to service_role;', /MAZER_BADWORDS_POSTCONDITION_PRIVILEGE/],
  ['a policy on the table', 'create policy p on mazer.mazer_daily_bad_words for select to authenticated using (true);', /MAZER_BADWORDS_POSTCONDITION_POLICY/],
  ['one extra row slipped in', "insert into mazer.mazer_daily_bad_words (word) values ('extraword');", /MAZER_BADWORDS_POSTCONDITION_LIST/],
  ['one listed row missing', 'delete from mazer.mazer_daily_bad_words where word = (select min(word) from mazer.mazer_daily_bad_words);', /MAZER_BADWORDS_POSTCONDITION_LIST/],
  ['one row changed (same count)', "update mazer.mazer_daily_bad_words set word = 'changedword' where word = (select min(word) from mazer.mazer_daily_bad_words);", /MAZER_BADWORDS_POSTCONDITION_LIST/],
];
section('aborts', [...TOP, ...BUILD], ({ log, step }) => {
  const applySql = lf(readFileSync(join(ROOT, F.apply))).toString('utf8');
  for (const [lbl, pre, want, left] of PRE_CASES) {
    const db = clone('abt');
    try {
      if (pre !== null) { baseApply(db); must(sqlIn(db, RUNNER, pre), `pre ${lbl}`); }
      const r = fileIn(db, RUNNER, F.apply);
      const rows = pre === null ? '-' : q(db, RUNNER, "select case when to_regclass('mazer.mazer_daily_bad_words') is null then '-' else (select count(*) from mazer.mazer_daily_bad_words)::text end").out;
      step(`preflight aborts: ${lbl}`, r.status !== 0 && want.test(r.err), firstErr(r));
      step('  ... and writes nothing', rows === left, `rows after: ${rows}`);
    } finally { drop(db); }
  }
  const marker = applySql.indexOf('do $postcondition$');
  if (marker === -1) throw new Error('apply.sql has no postcondition block');
  for (const [lbl, extra, want] of POST_CASES) {
    const db = clone('pst');
    try {
      baseApply(db);
      const r = sqlIn(db, RUNNER, `${applySql.slice(0, marker)}${extra}\n${applySql.slice(marker)}`);
      step(`postcondition refuses: ${lbl}`, r.status !== 0 && want.test(r.err) && count(db) === '0', `${firstErr(r)} (rows after: ${count(db)})`);
    } finally { drop(db); }
  }
});

// ------------------------------------------------------------------------------------------------- 4. mutants (check.sql must catch)
// Over-broad fragments a careless list would add; each is inserted AFTER the real apply (the postcondition would refuse it
// inside apply.sql), then check.sql must fail on the ordinary-name corpus. The first four are listed fragments dropped.
const BROAD = ['ass', 'cum', 'coon', 'nazi', 'paki', 'dick', 'cock', 'rape', 'hell', 'sex', 'gay', 'kill', 'pass', 'ho'];
section('mutants', [...TOP, F.check, F.post, ...BUILD], ({ log, step }) => {
  for (const frag of BROAD) {
    const db = clone('mut');
    try {
      baseApply(db); must(fileIn(db, RUNNER, F.apply), 'apply');
      must(sqlIn(db, RUNNER, `insert into mazer.mazer_daily_bad_words (word) values ('${frag}');`), 'mutant row');
      const c = fileIn(db, RUNNER, F.check);
      const failed = (c.err.match(/CHECK_FAILED ordinary names masked \(\d+\)/) || [''])[0];
      // a fragment that happens to hit no corpus name would be reported as not caught: that is a corpus gap, not a pass
      step(`check.sql catches an over-broad fragment of ${frag.length} letters (${frag.length <= 3 ? 'short' : 'longer'})`, c.status !== 0 && failed !== '', failed || firstErr(c));
    } finally { drop(db); }
  }
  const dropMutants = [
    ['table emptied after the apply', 'delete from mazer.mazer_daily_bad_words;', /CHECK_FAILED the list is in the table/],
    ['client select granted after the apply', 'grant select on mazer.mazer_daily_bad_words to anon;', /CHECK_FAILED bad-word table privileges/],
  ];
  // check.sql holds no word of the list, so it cannot see ONE listed row missing; the pinned count and md5 in
  // postimage-readback.sql (and the apply postcondition, section aborts) do.
  {
    const db = clone('mdw');
    try {
      baseApply(db); must(fileIn(db, RUNNER, F.apply), 'apply');
      must(sqlIn(db, RUNNER, 'delete from mazer.mazer_daily_bad_words where word = (select min(word) from mazer.mazer_daily_bad_words);'), 'mutant');
      const post = q(db, RUNNER, readFileSync(abs(F.post), 'utf8').replace(/--.*$/gm, '').trim().replace(/;$/, '')).out;
      step('postimage-readback.sql catches a listed row deleted after the apply (count and md5 differ)', post !== `${N}|${MD5}|f|t` && post.startsWith(`${N - 1}|`), post.split('|')[0] + ' rows');
    } finally { drop(db); }
  }
  for (const [lbl, sql, want] of dropMutants) {
    const db = clone('mud');
    try {
      baseApply(db); must(fileIn(db, RUNNER, F.apply), 'apply'); must(sqlIn(db, RUNNER, sql), 'mutant');
      const c = fileIn(db, RUNNER, F.check);
      step(`check.sql catches: ${lbl}`, c.status !== 0 && want.test(c.err), (c.err.match(/CHECK_FAILED[^\n]*/) || [''])[0]);
    } finally { drop(db); }
  }
});

// ------------------------------------------------------------------------------------------------- 5. rollback
section('rollback', [...TOP, F.after, ...BUILD], ({ log, step }) => {
  const db = clone('rbk');
  try {
    baseApply(db); must(fileIn(db, RUNNER, F.apply), 'apply');
    must(sqlIn(db, RUNNER, "insert into mazer.mazer_daily_bad_words (word) values ('ownerword');"), 'owner row');
    const rb = fileIn(db, RUNNER, F.rollback);
    step(`rollback deletes exactly the ${N} listed rows`, rb.status === 0 && new RegExp(`MAZER_BADWORDS_ROLLBACK_DELETED ${N}\\b`).test(rb.err), firstErr(rb));
    step('a row someone added later survives', q(db, RUNNER, 'select string_agg(word, \',\') from mazer.mazer_daily_bad_words').out === 'ownerword');
    const rb2 = fileIn(db, RUNNER, F.rollback);
    step('a second rollback is idempotent (deletes 0)', rb2.status === 0 && /MAZER_BADWORDS_ROLLBACK_DELETED 0\b/.test(rb2.err));
    step('the listed word no longer masks', probeBefore(db) === 't');
    const aft = q(db, RUNNER, readFileSync(abs(F.after), 'utf8').replace(/--.*$/gm, '').trim().replace(/;$/, '')).out;
    step('readback-after-rollback.sql: 1 total row, 0 listed rows left', aft === '1|0', aft);
    must(sqlIn(db, RUNNER, 'drop table mazer.mazer_daily_bad_words;'), 'drop table');
    const rb3 = fileIn(db, RUNNER, F.rollback);
    step('rollback with the table already gone (daily maze rolled back first) is a clean no-op', rb3.status === 0 && /MAZER_BADWORDS_ROLLBACK_TABLE_ABSENT/.test(rb3.err));
  } finally { drop(db); }
});

if (!args.keep) { try { sh('destroy', ['--dir', dir]); console.log('cluster destroyed'); } catch (e) { console.log(`destroy failed: ${e.message}`); } }
const failed = results.filter(([, ok]) => !ok);
console.log(failed.length ? `FAILED sections: ${failed.map(([nm]) => nm).join(', ')}` : `ALL ${results.length} SECTIONS PASS`);
process.exit(failed.length ? 1 : 0);
