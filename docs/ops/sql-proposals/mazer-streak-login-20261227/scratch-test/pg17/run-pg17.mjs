#!/usr/bin/env node
// PG17 scratch evidence for mazer-streak-login-20261227 (MAZER-SQL-CHANGE-PROCESS rule 1), adapted from
// mazer-boards-20261219/scratch-test/pg17/run-pg17.mjs. Scratch only: scripts/db-scratch/scratch-pg.mjs creates a
// throwaway cluster on 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never
// connects anywhere else. Applier = the non-superuser `postgres` role, as in production.
//
//   node docs/ops/sql-proposals/mazer-streak-login-20261227/scratch-test/pg17/run-pg17.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--keep]
//
// Run from the repo root. Each log starts with `### tested_file=<path> sha256=<hash> (LF-normalised)` for every file it ran.
// Sections:
//   pair          scratch-pg.mjs pair apply.sql / rollback.sql (+ seed, check.sql, second apply) -> catalog after rollback
//                 equals before; separate clone: preimage.sql, md5(prosrc) = file bodies, postimage-readback.sql.
//   backfill-pair scratch-pg.mjs pair backfill.sql / rollback-backfill.sql on seed + apply.sql -> catalog equal after
//                 rollback-backfill; separate clone: every streak row equal after backfill + rollback-backfill.
//   concurrency   two real sessions: (a) a sign-in transaction open when the backfill starts -> the backfill waits for it
//                 and counts it; (b) the backfill open (harness adds pg_sleep before its COMMIT) when a sign-in arrives ->
//                 the sign-in waits and lands on top. Both orders must end in the same row.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-streak-login-20261227';
const BOARDS = 'docs/ops/sql-proposals/mazer-boards-20261219';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'),
  rollback: P('rollback.sql'),
  backfill: P('backfill.sql'),
  rollbackBackfill: P('rollback-backfill.sql'),
  check: P('scratch-test/pg17/check.sql'),
  preimage: P('preimage.sql'),
  postimage: P('postimage-readback.sql'),
  runner: P('scratch-test/pg17/run-pg17.mjs'),
  seed: `${BOARDS}/scratch-test/pg17/seed.sql`,
  appStub: `${BOARDS}/scratch-test/pg17/app-stub.sql`,
  stubSuper: `${BOARDS}/scratch-test/pg17/stub-super.sql`,
};
// The live shape, in apply order: coin ledger, streak claim, streak payout, daily maze v3, boards (live 2026-12-24).
const PREREQ = [
  'docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-payout-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql',
  `${BOARDS}/apply.sql`,
];
const OLD_BOARD_MD5 = '667fe75d13acf24bf6de8eb89fc6ac9c';
const EXPECTED_PASSES = 8;
const OUT = (name) => join(ROOT, REL, 'scratch-test', 'pg17', name);
const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const SUPER = 'scratch_super';
const RUNNER = 'postgres';
const U = (t) => `00000000-0000-0000-0000-0000000000${t}`;

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) { console.error('usage: run-pg17.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n> [--keep]'); process.exit(2); }
const dir = resolve(args.dir);
const port = String(args.port);

const lfText = (rel) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const sha = (rel) => createHash('sha256').update(Buffer.from(lfText(rel), 'utf8')).digest('hex');
const header = (files) => files.map((f) => `### tested_file=${f} sha256=${sha(f)} (LF-normalised)`).join('\n') + '\n';
const psqlExe = join(PG_BIN, 'psql.exe');
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };
const clean = (s) => (s || '').replace(/\r/g, '');

function q(db, role, sql) {
  const r = spawnSync(psqlExe, [...base(db, role), '-q', '-A', '-t', '-c', sql], { env, encoding: 'utf8' });
  return { status: r.status, out: clean(r.stdout).trim(), err: clean(r.stderr).trim() };
}
function must(r, what) { if (r.status !== 0) throw new Error(`${what}: ${r.err || r.out}`); return r; }
function fileIn(db, role, rel) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', rel], { env, encoding: 'utf8' }); return { status: r.status, out: clean(r.stdout), err: clean(r.stderr) }; }
function sqlIn(db, role, sql) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', '-'], { env, encoding: 'utf8', input: sql }); return { status: r.status, out: clean(r.stdout), err: clean(r.stderr) }; }
function sqlAsync(db, role, sql) {
  return new Promise((done) => {
    const t0 = Date.now();
    const child = spawn(psqlExe, [...base(db, role), '-q', '-A', '-t', '-f', '-'], { env });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (status) => done({ status, out: clean(out).trim(), err: clean(err).trim(), ms: Date.now() - t0 }));
    child.stdin.end(sql);
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
function clone(tag) {
  const db = `${tag}_${Date.now()}_${n += 1}`;
  must(q('postgres', SUPER, `create database ${db} template stub owner ${RUNNER}`), `clone ${db}`);
  return db;
}
const drop = (db) => q('postgres', SUPER, `drop database if exists ${db} with (force)`);
function sh(cmd, a) { const r = spawnSync(process.execPath, [SCRATCH, cmd, ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr || r.stdout}`); return r.stdout; }
const rowsOf = (db) => q(db, RUNNER, "select string_agg(user_id::text || '=' || current_streak || '/' || best_streak || '/' || last_play_day, ' ' order by user_id) from mazer.mazer_streak_states").out;
const rowOf = (db, t) => q(db, RUNNER, `select current_streak || '/' || best_streak || '/' || last_play_day from mazer.mazer_streak_states where user_id = '${U(t)}'`).out;

const results = [];
async function section(name, files, fn) {
  const path = OUT(`run-pg17-${name}.txt`);
  const fd = openSync(path, 'w');
  writeFileSync(fd, header(files));
  const log = (s) => writeFileSync(fd, `${s}\n`);
  let ok = true;
  const step = (label, pass, detail = '') => { if (!pass) ok = false; log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`); };
  try { await fn({ log, step }); } catch (e) { ok = false; log(`FAIL  section crashed: ${e.message}`); }
  log(ok ? `SECTION ${name}: PASS` : `SECTION ${name}: FAIL`);
  closeSync(fd);
  results.push([name, ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${relative(ROOT, path)}`);
}
function pairLog(log, step, a) {
  const r = spawnSync(process.execPath, [SCRATCH, 'pair', '--dir', dir, ...a], { encoding: 'utf8' });
  for (const l of clean(r.stdout).trimEnd().split('\n')) log(l);
  step('pair exits 0 (apply clean, guard refuses a second run, rollback clean, catalog equal)', r.status === 0, r.status === 0 ? '' : clean(r.stderr).trim().split('\n')[0]);
}

// ------------------------------------------------------------------------------------------------- cluster
if (!existsSync(join(dir, 'scratch.json'))) {
  console.log(sh('init', ['--dir', dir, '--port', port]).trim());
  const extras = [F.appStub, ...PREREQ].flatMap((f) => ['--extra', f]);
  console.log(sh('build', ['--dir', dir, '--extra-super', F.stubSuper, ...extras]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}`);
const BUILD = [F.stubSuper, F.appStub, ...PREREQ];
const applySql = lfText(F.apply);
const fileBodies = [];
for (let at = applySql.indexOf('as $$'); at !== -1; at = applySql.indexOf('as $$', at + 5)) fileBodies.push(applySql.slice(at + 5, applySql.indexOf('$$;', at + 5)));
const fileMd5 = fileBodies.map((b) => createHash('md5').update(b, 'utf8').digest('hex'));

// ------------------------------------------------------------------------------------------------- 1. pair
await section('pair', [F.apply, F.rollback, F.seed, F.check, F.preimage, F.postimage, ...BUILD, F.runner], async ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole}); new dir, port ${port}`);
  step('applier postgres is not a superuser', runnerRole.startsWith('false'), runnerRole);
  log('## scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed <boards seed> --check check.sql --reapply --schemas mazer');
  pairLog(log, step, ['--apply', F.apply, '--rollback', F.rollback, '--seed', F.seed, '--check', F.check, '--reapply', '--schemas', 'mazer']);
  const db = clone('chk');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed');
    const live = q(db, RUNNER, "select md5(prosrc) from pg_proc where oid = 'mazer.mazer_leaderboard_streak_v1(integer)'::regprocedure").out;
    step('board body md5 before the apply = the guard value', live === OLD_BOARD_MD5, live);
    const pre = q(db, RUNNER, lfText(F.preimage));
    log(`preimage.sql: ${pre.out || pre.err}`);
    step('preimage.sql runs as postgres', pre.status === 0);
    must(fileIn(db, RUNNER, F.apply), 'apply');
    const c = fileIn(db, RUNNER, F.check);
    const passes = c.err.match(/CHECK_PASS[^\n]*/g) || [];
    for (const p of passes) log(`  ${p}`);
    step(`check.sql: CHECK_PASS=${passes.length} (expect ${EXPECTED_PASSES})`, c.status === 0 && passes.length === EXPECTED_PASSES, c.status === 0 ? '' : c.err.split('\n')[0]);
    const md5 = q(db, RUNNER, "select md5(prosrc) from pg_proc where oid = 'mazer.mazer_streak_login_v1(uuid)'::regprocedure union all select md5(prosrc) from pg_proc where oid = 'mazer.mazer_leaderboard_streak_v1(integer)'::regprocedure").out.split('\n');
    log(`md5(prosrc): ${md5.join(' ')}; file bodies: ${fileMd5.join(' ')}`);
    step('md5(prosrc) of login + board = the apply.sql bodies (LF)', fileBodies.length === 2 && md5.join(' ') === fileMd5.join(' '));
    const shape = fileIn(db, RUNNER, F.postimage);
    for (const l of shape.out.trimEnd().split('\n')) log(l);
    step('postimage-readback.sql runs and lists 2 rows', shape.status === 0 && /\(2 rows\)/.test(shape.out));
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 2. backfill pair
await section('backfill-pair', [F.backfill, F.rollbackBackfill, F.apply, F.seed, ...BUILD, F.runner], async ({ log, step }) => {
  const seedPlusApply = join(dir, 'seed-plus-apply.sql');
  writeFileSync(seedPlusApply, `${lfText(F.seed)}\n${applySql}\n`, 'utf8');
  log('## scratch-pg.mjs pair --apply backfill.sql --rollback rollback-backfill.sql --seed <boards seed + apply.sql> --reapply --schemas mazer');
  pairLog(log, step, ['--apply', F.backfill, '--rollback', F.rollbackBackfill, '--seed', seedPlusApply, '--reapply', '--schemas', 'mazer']);
  const db = clone('bf');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed');
    must(fileIn(db, RUNNER, F.apply), 'apply');
    const before = rowsOf(db);
    const b = fileIn(db, RUNNER, F.backfill);
    step('backfill.sql runs as postgres', b.status === 0, b.status === 0 ? '' : b.err.split('\n')[0]);
    log(`  ${(b.err.match(/MAZER_STREAK_LOGIN_BACKFILL[^\n]*/) || [''])[0]}`);
    const mid = rowsOf(db);
    step('backfill changed at least one row', mid !== before);
    const r = fileIn(db, RUNNER, F.rollbackBackfill);
    step('rollback-backfill.sql runs as postgres', r.status === 0, r.status === 0 ? '' : r.err.split('\n')[0]);
    log(`  ${(r.err.match(/MAZER_STREAK_LOGIN_BACKFILL_ROLLBACK[^\n]*/) || [''])[0]}`);
    step('every streak row equal after backfill + rollback-backfill', rowsOf(db) === before);
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 3. concurrency
await section('concurrency', [F.backfill, F.apply, F.seed, ...BUILD, F.runner], async ({ log, step }) => {
  const today = q('postgres', SUPER, "select (timezone('utc', now()))::date").out;
  const want = `1/6/${today}`;
  const loginSql = (hold) => `begin;\nselect set_config('request.jwt.claim.sub', '${U('c3')}', true);\nselect mazer.mazer_streak_login_v1('${U('c3')}')->>'currentStreak';\n${hold ? 'select pg_catalog.pg_sleep(1.5);\n' : ''}commit;\n`;
  const backfillText = lfText(F.backfill);
  const at = backfillText.lastIndexOf('commit;');
  const backfillHeld = `${backfillText.slice(0, at)}select pg_catalog.pg_sleep(1.5);\n${backfillText.slice(at)}`;
  log('## charlie (c3): Daily days 12-01..12-06, no streak row. Expected end state either way: 1 / 6 / today.');
  log('## harness edit for (b) only: `select pg_catalog.pg_sleep(1.5);` before the final COMMIT of backfill.sql');

  let db = clone('cc');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    const login = sqlAsync(db, RUNNER, loginSql(true));
    await wait(400);
    const bf = sqlAsync(db, RUNNER, backfillText);
    const [l, b] = await Promise.all([login, bf]);
    log(`(a) sign-in open first: login status=${l.status} ${l.ms} ms; backfill status=${b.status} ${b.ms} ms`);
    step('(a) both sessions succeed', l.status === 0 && b.status === 0, `${l.err.split('\n')[0]} ${b.err.split('\n').find((x) => /ERROR/.test(x)) ?? ''}`);
    step('(a) the backfill waited for the open sign-in (>= 900 ms)', b.ms >= 900, `${b.ms} ms`);
    const r = rowOf(db, 'c3');
    step(`(a) end state ${want} (sign-in counted, Daily run as best)`, r === want, r);
  } finally { drop(db); }

  db = clone('cc');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    const bf = sqlAsync(db, RUNNER, backfillHeld);
    await wait(400);
    const login = sqlAsync(db, RUNNER, loginSql(false));
    const [b, l] = await Promise.all([bf, login]);
    log(`(b) backfill open first: backfill status=${b.status} ${b.ms} ms; login status=${l.status} ${l.ms} ms`);
    step('(b) both sessions succeed', l.status === 0 && b.status === 0, `${l.err.split('\n')[0]} ${b.err.split('\n').find((x) => /ERROR/.test(x)) ?? ''}`);
    step('(b) the sign-in waited for the backfill lock (>= 900 ms)', l.ms >= 900, `${l.ms} ms`);
    const r = rowOf(db, 'c3');
    step(`(b) end state ${want} (sign-in lands on top of the backfilled run)`, r === want, r);
  } finally { drop(db); }
});

if (!args.keep) console.log(sh('destroy', ['--dir', dir]).trim());
const bad = results.filter(([, ok]) => !ok);
console.log(bad.length ? `run-pg17 FAILED: ${bad.map(([s]) => s).join(', ')}` : `run-pg17 PASSED (${results.length} sections)`);
process.exit(bad.length ? 1 : 0);
