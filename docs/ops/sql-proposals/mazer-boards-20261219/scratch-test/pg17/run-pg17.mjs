#!/usr/bin/env node
// Re-runs the PG17 scratch evidence of the boards proposal on a NEW scratch cluster and writes each log with
// `### tested_file=<path> sha256=<hash> (LF-normalised)` headers for every file it ran, so a log can never claim a file it
// did not test. Scratch only: scripts/db-scratch/scratch-pg.mjs creates a throwaway cluster on 127.0.0.1 with trust auth
// under C:\ATLAS\tmp; this script never reads an env file and never connects anywhere else.
//
//   node docs/ops/sql-proposals/mazer-boards-20261219/scratch-test/pg17/run-pg17.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--keep]
//
// Run from the repo root. Without --keep the cluster is stopped and destroyed at the end. Exit 1 when a section fails.
// Sections: pair (scratch-pg.mjs pair + a separate clone counting CHECK_PASS + md5(prosrc) vs the file bodies) and
// mutants (each edit of apply.sql must make check.sql FAIL).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-boards-20261219';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'),
  rollback: P('rollback.sql'),
  seed: P('scratch-test/pg17/seed.sql'),
  check: P('scratch-test/pg17/check.sql'),
  appStub: P('scratch-test/pg17/app-stub.sql'),
  stubSuper: P('scratch-test/pg17/stub-super.sql'),
  postimage: P('postimage-readback.sql'),
  preimage: P('preimage-absence.sql'),
  runner: P('scratch-test/pg17/run-pg17.mjs'),
};
// Prerequisites, in apply order: the live coin ledger migration, then the two proposals this one reads from.
const PREREQ = [
  'docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-payout-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql',
];
const EXPECTED_PASSES = 16;
const NAMES = ['mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1'];
const OUT = (name) => join(ROOT, REL, 'scratch-test', 'pg17', name);
const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const SUPER = 'scratch_super';
const RUNNER = 'postgres';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) { console.error('usage: run-pg17.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n> [--keep]'); process.exit(2); }
const dir = resolve(args.dir);
const port = String(args.port);

const lf = (buf) => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = (rel) => createHash('sha256').update(lf(readFileSync(join(ROOT, rel)))).digest('hex');
const header = (files) => files.map((f) => `### tested_file=${f} sha256=${sha(f)} (LF-normalised)`).join('\n') + '\n';
const psqlExe = join(PG_BIN, 'psql.exe');
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };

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
function fileIn(db, role, rel) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', rel], { env, encoding: 'utf8' }); return { status: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }; }
function sqlIn(db, role, sql) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', '-'], { env, encoding: 'utf8', input: sql }); return { status: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }; }
const firstErr = (r) => (r.err.split('\n').find((l) => /ERROR|FATAL/.test(l)) || r.err.split('\n')[0] || '').trim();
function sh(cmd, a) { const r = spawnSync(process.execPath, [SCRATCH, cmd, ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr || r.stdout}`); return r.stdout; }

const results = [];
function section(name, files, fn) {
  const path = OUT(`run-pg17-${name}.txt`);
  const fd = openSync(path, 'w');
  writeFileSync(fd, header(files));
  const log = (s) => writeFileSync(fd, `${s}\n`);
  let ok = true;
  const step = (label, pass, detail = '') => { if (!pass) ok = false; log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`); };
  try { fn({ log, step }); } catch (e) { ok = false; log(`FAIL  section crashed: ${e.message}`); }
  log(ok ? `SECTION ${name}: PASS` : `SECTION ${name}: FAIL`);
  closeSync(fd);
  results.push([name, ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${relative(ROOT, path)}`);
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

const applySql = lf(readFileSync(join(ROOT, F.apply))).toString('utf8');
const fileBodies = [];
for (let at = applySql.indexOf('as $$'); at !== -1; at = applySql.indexOf('as $$', at + 5)) {
  fileBodies.push(applySql.slice(at + 5, applySql.indexOf('$$;', at + 5)));
}
const fileMd5 = fileBodies.map((b) => createHash('md5').update(b, 'utf8').digest('hex'));

// ------------------------------------------------------------------------------------------------- 1. pair
section('pair', [F.apply, F.rollback, F.seed, F.check, F.preimage, F.postimage, ...BUILD, F.runner], ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole}); new dir, port ${port}`);
  log(`## build: --extra-super ${F.stubSuper} ${[F.appStub, ...PREREQ].map((f) => `--extra ${f}`).join(' ')}`);
  log('## scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed seed --check check --reapply --schemas mazer');
  const r = spawnSync(process.execPath, [SCRATCH, 'pair', '--dir', dir, '--apply', F.apply, '--rollback', F.rollback,
    '--seed', F.seed, '--check', F.check, '--reapply', '--schemas', 'mazer'], { encoding: 'utf8' });
  for (const l of (r.stdout || '').trimEnd().split('\n')) log(l);
  step('pair exits 0', r.status === 0, r.status === 0 ? '' : (r.stderr || '').trim().split('\n')[0]);

  const db = clone('chk');
  try {
    log('## separate clone: seed + apply + check.sql as postgres');
    must(fileIn(db, RUNNER, F.seed), 'seed');
    const pre = q(db, RUNNER, readFileSync(join(ROOT, F.preimage), 'utf8'));
    log(`preimage-absence.sql before the apply: ${pre.out || pre.err}`);
    step('preimage-absence.sql: t|t|t|t|{grant}|..|t|..|t|..|4|..|f|f|0 (the expected values in its header)',
      pre.status === 0 && /^t\|t\|t\|t\|\{grant\}\|\d+\|t\|\d+\|t\|\d+\|4\|\d+\|f\|f\|0$/.test(pre.out), pre.out);
    must(fileIn(db, RUNNER, F.apply), 'apply');
    const c = fileIn(db, RUNNER, F.check);
    const passes = (c.err.match(/CHECK_PASS[^\n]*/g) || []);
    const fails = (c.err.match(/CHECK_FAILED[^\n]*/g) || []);
    for (const p of passes) log(`  ${p}`);
    for (const f of fails) log(`  ${f}`);
    step(`check.sql: CHECK_PASS=${passes.length} (expect ${EXPECTED_PASSES}) CHECK_FAILED=${fails.length}`,
      c.status === 0 && passes.length === EXPECTED_PASSES && fails.length === 0);
    const post = q(db, RUNNER, `select string_agg(f.function_name || '=' || f.body_md5, ' ' order by f.ord) from (
      select p.proname as function_name, pg_catalog.md5(p.prosrc) as body_md5,
        case p.proname when 'mazer_leaderboard_coins_v1' then 1 when 'mazer_leaderboard_streak_v1' then 2 else 3 end as ord
      from pg_catalog.pg_proc p where p.pronamespace = 'mazer'::regnamespace and p.proname in ('${NAMES.join("','")}')) f`);
    const want = NAMES.map((nm, i) => `${nm}=${fileMd5[i]}`).join(' ');
    log(`md5(prosrc): ${post.out}`);
    log(`file bodies: ${want}`);
    step('md5(prosrc) of all three functions equals the apply.sql bodies (LF)', fileBodies.length === 3 && post.out === want);
    const shape = fileIn(db, RUNNER, F.postimage);
    log('## postimage-readback.sql');
    for (const l of shape.out.trimEnd().split('\n')) log(l);
    step('postimage-readback.sql runs and lists 3 rows', shape.status === 0 && /\(3 rows\)/.test(shape.out));
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 2. mutants
const MUTANTS = [
  ['ties split by row_number (coins rank)', /pg_catalog\.rank\(\) over \(order by t\.total desc\)/,
    () => 'pg_catalog.row_number() over (order by t.total desc, p.username collate "C", t.user_id)'],
  ['ties split by row_number (streak rank)', /pg_catalog\.rank\(\) over \(order by b\.best_streak desc\)/,
    () => 'pg_catalog.row_number() over (order by b.best_streak desc, b.reached_day, b.user_id)'],
  ['ties split by row_number (level rank)', /pg_catalog\.rank\(\) over \(order by s\.player_level desc\)/,
    () => 'pg_catalog.row_number() over (order by s.player_level desc, s.level_reached_at asc nulls last, s.user_id)'],
  ['coins: daily-maze store dropped', /union all\s*select a\.user_id, \(a\.coins_finish \+ a\.coins_streak \+ a\.coins_rank\)::bigint\s*from mazer\.mazer_daily_attempts a/,
    () => ''],
  ['coins: streak-claim store dropped', /union all\s*select s\.user_id, s\.claimed_coins_total::bigint\s*from mazer\.mazer_streak_states s/,
    () => ''],
  ['coins: non-grant rows counted (spend would count)', /where e\.kind = 'grant'/, () => 'where true'],
  ['streak: status filter removed (rejected attempts count)', /where a\.status = 'finished'/, () => 'where true'],
  ['streak: read from the client play streak table', /select distinct on \(a\.user_id\) a\.user_id, a\.streak as best_streak, a\.day as reached_day\s*from mazer\.mazer_daily_attempts a\s*where a\.status = 'finished'\s*order by a\.user_id, a\.streak desc, a\.day asc/,
    () => 'select s.user_id, s.best_streak, current_date as reached_day from mazer.mazer_streak_states s'],
  ['streak: secondary order reversed (latest day first)', /order by a\.user_id, a\.streak desc, a\.day asc/,
    () => 'order by a.user_id, a.streak desc, a.day desc'],
  ['coins: order inside a tie reversed (username desc)', /p\.username collate "C", t\.user_id\) as row_pos/,
    () => 'p.username collate "C" desc, t.user_id) as row_pos'],
  ['level: no-time rows first inside a tie (nulls first)', /s\.level_reached_at asc nulls last, s\.user_id\) as row_pos/,
    () => 's.level_reached_at asc nulls first, s.user_id) as row_pos'],
  ['level: endless mode filter removed', /and s\.mode = 'endless'\n  \)/, () => '\n  )'],
  ['row cap removed (rows not cut at N)', /where r\.row_pos <= least\(greatest\(coalesce\(p_limit, 50\), 1\), 100\)/g, () => 'where true'],
  ['QA hidden accounts listed', /and not p\.leaderboard_hidden/g, () => ''],
];
section('mutants', [F.apply, F.seed, F.check, ...BUILD, F.runner], ({ log, step }) => {
  log('## each mutant = apply.sql with one edit; seed + mutated apply + check.sql on a fresh clone; check must FAIL');
  for (const [label, pattern, edit] of MUTANTS) {
    const m = applySql.match(pattern);
    if (!m) { step(`mutant applies: ${label}`, false, `pattern ${pattern} not found in apply.sql`); continue; }
    const mutated = applySql.replace(pattern, edit(m[0]));
    if (mutated === applySql) { step(`mutant changes the file: ${label}`, false); continue; }
    const db = clone('mut');
    try {
      must(fileIn(db, RUNNER, F.seed), 'seed');
      const a = sqlIn(db, RUNNER, mutated);
      if (a.status !== 0) { step(`mutant applies: ${label}`, false, firstErr(a)); continue; }
      const c = fileIn(db, RUNNER, F.check);
      const failed = (c.err.match(/CHECK_FAILED[^\n]*/) || [''])[0];
      step(`check.sql catches mutant: ${label}`, c.status !== 0 && /CHECK_FAILED/.test(c.err), failed);
    } finally { drop(db); }
  }
});

if (!args.keep) console.log(sh('destroy', ['--dir', dir]).trim());
const bad = results.filter(([, ok]) => !ok);
console.log(bad.length ? `run-pg17 FAILED: ${bad.map(([s]) => s).join(', ')}` : `run-pg17 PASSED (${results.length} sections)`);
process.exit(bad.length ? 1 : 0);
