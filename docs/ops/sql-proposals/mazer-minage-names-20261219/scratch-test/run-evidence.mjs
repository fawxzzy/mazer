#!/usr/bin/env node
// Re-runs the PG17 scratch evidence of this proposal on a NEW throwaway cluster and rewrites
// scratch-test/pg17/run-pg17-{pair,extra,concurrency,mutants}.txt, each headed by the sha256 of every file it ran, so a log
// can never claim a file it did not test. Scratch only: scripts/db-scratch/scratch-pg.mjs creates the cluster on
// 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never connects anywhere else.
//
//   node docs/ops/sql-proposals/mazer-minage-names-20261219/scratch-test/run-evidence.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--only pair,extra,concurrency,mutants] [--keep]
//
// Run from the repo root. Without --keep the cluster is destroyed at the end. Exit 1 when any section fails.
// Sections:
//   pair         scratch-pg.mjs pair (apply, check.sql, second apply refused, rollback, catalog equal)
//   extra        the read-only files in order, rollback with an age row kept, re-apply refused
//   concurrency  apply and rollback while a signup transaction holds auth.users and then inserts a profile: must not
//                deadlock; the old lock order (trigger before the age table) must deadlock (proves the test bites)
//   mutants      each edits a copy of apply.sql; every mutant must make the pair fail
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-minage-names-20261219';
const DIR = join(ROOT, REL);
const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const PSQL = join(PG_BIN, process.platform === 'win32' ? 'psql.exe' : 'psql');
const SUPER = 'scratch_super';
const RUNNER = 'postgres';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) {
  console.error('usage: run-evidence.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n> [--only a,b] [--keep]');
  process.exit(2);
}
const dir = resolve(args.dir);
const port = String(args.port);
const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const want = (s) => !only || only.has(s);

const lf = (buf) => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = (rel) => createHash('sha256').update(lf(readFileSync(join(DIR, rel)))).digest('hex');
const tested = (files) => files.map((f) => `tested_file ${f} sha256 ${sha(f)}`).join('\n');
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };
const clean = (s) => (s || '').replace(/\r/g, '').replace(/psql:[^\n]*?:(\d+): /g, 'psql:$1: ');

function node(argv, cwd = DIR) {
  const r = spawnSync(process.execPath, [SCRATCH, ...argv], { cwd, env, encoding: 'utf8' });
  return { status: r.status, out: clean(`${r.stdout}${r.stderr}`).trim() };
}
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
function psql(db, role, extra) {
  const r = spawnSync(PSQL, [...base(db, role), ...extra], { cwd: DIR, env, encoding: 'utf8' });
  return { status: r.status, out: clean(`${r.stdout}${r.stderr}`).trim() };
}
function psqlAsync(db, role, sql) {
  return new Promise((done) => {
    const child = spawn(PSQL, [...base(db, role), '-c', sql], { cwd: DIR, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => done({ status, out: clean(out).trim() }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let dbCount = 0;
function freshDb(label) {
  dbCount += 1;
  const name = `ev_${label}_${dbCount}`;
  const r = psql('postgres', SUPER, ['-q', '-c', `create database ${name} template stub owner ${RUNNER}`]);
  if (r.status !== 0) throw new Error(`create database ${name}: ${r.out}`);
  return name;
}

let failed = 0;
if (!existsSync(dir)) {
  const init = node(['init', '--dir', dir, '--port', port]);
  if (init.status !== 0) throw new Error(init.out);
  const build = node(['build', '--dir', dir, '--extra-super', 'scratch-test/pg17/stub-super.sql', '--extra', 'scratch-test/pg17/app-stub.sql']);
  if (build.status !== 0) throw new Error(build.out);
  console.log(`${init.out}\n${build.out}`);
}

const pairArgs = (apply) => ['pair', '--dir', dir, '--apply', apply, '--rollback', 'rollback.sql', '--seed', 'scratch-test/pg17/seed.sql',
  '--check', 'scratch-test/pg17/check.sql', '--reapply', '--schemas', 'mazer'];

if (want('pair')) {
  const r = node(pairArgs('apply.sql'));
  const text = [
    '# PG17 pair run: scripts/db-scratch/scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed scratch-test/pg17/seed.sql --check scratch-test/pg17/check.sql --reapply --schemas mazer',
    '# scratch cluster PostgreSQL 17.9, 127.0.0.1 only, runner role postgres (not superuser), template "stub" = auth stub + stub-super.sql + app-stub.sql',
    '# written by scratch-test/run-evidence.mjs --only pair',
    tested(['apply.sql', 'rollback.sql', 'scratch-test/pg17/seed.sql', 'scratch-test/pg17/check.sql', 'scratch-test/pg17/app-stub.sql', 'scratch-test/pg17/stub-super.sql']),
    r.out.split('\n').filter((l) => /^(PASS|FAIL)\s/.test(l)).join('\n'),
    `exit ${r.status}`,
    ''
  ].join('\n');
  writeFileSync(join(DIR, 'scratch-test/pg17/run-pg17-pair.txt'), text);
  if (r.status !== 0) { failed += 1; console.log(r.out); }
  console.log(`pair: exit ${r.status}`);
}

if (want('extra')) {
  const db = freshDb('extra');
  const parts = ['# PG17 extra run (scratch cluster, runner role postgres, clone of template "stub")',
    '# written by scratch-test/run-evidence.mjs --only extra',
    tested(['apply.sql', 'rollback.sql', 'scratch-test/pg17/seed.sql', 'preimage-absence.sql', 'existing-names-audit.sql',
      'postimage-readback.sql', 'readback-after-rollback.sql']), ''];
  let ok = true;
  const step = (title, extra, expectFail = false) => {
    const r = psql(db, RUNNER, extra);
    const pass = expectFail ? r.status !== 0 : r.status === 0;
    ok &&= pass;
    parts.push(`## ${pass ? 'PASS' : 'FAIL'} ${title} (exit ${r.status}${expectFail ? ', refusal expected' : ''})`, r.out, '');
  };
  step('seed (live-rule names, before apply)', ['-f', 'scratch-test/pg17/seed.sql']);
  step('preimage-absence.sql before apply (read-only; the two INSERT writers are stand-ins on scratch, so insert_writers_pinned is false here and must be true on production; claim_signup_username is not stubbed)', ['-A', '-x', '-f', 'preimage-absence.sql']);
  step('apply.sql', ['-f', 'apply.sql']);
  step('postimage-readback.sql after apply (read-only)', ['-A', '-f', 'postimage-readback.sql']);
  step('existing-names-audit.sql after apply (read-only)', ['-A', '-f', 'existing-names-audit.sql']);
  step('an age confirmation row exists (scratch only)', ['-c',
    "insert into mazer.mazer_age_confirmations (user_id, confirmed_minimum_age, policy_version) values ('00000000-0000-0000-0000-0000000000a1', 13, 1)"]);
  step('rollback.sql with an age row present', ['-f', 'rollback.sql']);
  step('readback-after-rollback.sql (read-only)', ['-A', '-f', 'readback-after-rollback.sql']);
  step('re-apply after a kept-age-table rollback is refused by the preflight', ['-f', 'apply.sql'], true);
  parts.push(`RESULT ${ok ? 'PASS' : 'FAIL'}`, '');
  writeFileSync(join(DIR, 'scratch-test/pg17/run-pg17-extra.txt'), parts.join('\n'));
  if (!ok) failed += 1;
  console.log(`extra: ${ok ? 'PASS' : 'FAIL'}`);
}

// Moves the trigger back in front of the age table: the lock order of the first draft.
function oldLockOrder(text) {
  const trigger = "create trigger mazer_check_username_before_write\nbefore insert or update of username on mazer.mazer_profiles\nfor each row execute function mazer.mazer_check_username_before_write();\n";
  if (!text.includes(trigger)) throw new Error('trigger block not found');
  const without = text.replace(trigger, '');
  const at = without.indexOf('-- 4. Minimum-age confirmation');
  return `${without.slice(0, at)}${trigger}\n${without.slice(at)}`;
}
function writeVariant(name, text) {
  const folder = join(dir, 'variants');
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  writeFileSync(path, text);
  return path;
}

if (want('concurrency')) {
  const applyText = lf(readFileSync(join(DIR, 'apply.sql'))).toString('utf8');
  const signup = (id) => `begin; insert into auth.users (id) values ('${id}'); select pg_sleep(1.5); `
    + `insert into mazer.mazer_profiles (user_id, username, username_origin) values ('${id}', 'Mazer-7${id.slice(-5).replace(/[^0-9]/g, '0')}', 'generated'); commit;`;
  const race = async (label, setup, file, id) => {
    const db = freshDb(label);
    if (setup) {
      const s = psql(db, RUNNER, ['-q', '-f', setup]);
      if (s.status !== 0) throw new Error(`${label} setup: ${s.out}`);
    }
    const a = psqlAsync(db, RUNNER, signup(id));
    await sleep(400);
    const b = psqlAsync(db, RUNNER, `\\i ${file.replace(/\\/g, '/')}`);
    const [ra, rb] = await Promise.all([a, b]);
    const deadlock = /deadlock detected/.test(`${ra.out}\n${rb.out}`);
    return { ok: ra.status === 0 && rb.status === 0 && !deadlock, deadlock, ra, rb };
  };
  const results = [];
  const r1 = await race('conc_apply', null, join(DIR, 'apply.sql'), '00000000-0000-0000-0000-0000000c0001');
  results.push(['apply.sql while a signup holds auth.users then inserts a profile: both commit, no deadlock', r1.ok]);
  const r2 = await race('conc_rollback', join(DIR, 'apply.sql'), join(DIR, 'rollback.sql'), '00000000-0000-0000-0000-0000000c0002');
  results.push(['rollback.sql (empty age table) during the same signup: both commit, no deadlock', r2.ok]);
  const r3 = await race('conc_old', null, writeVariant('apply-old-lock-order.sql', oldLockOrder(applyText)), '00000000-0000-0000-0000-0000000c0003');
  results.push(['control: the first-draft order (trigger before the age table) deadlocks in the same race', r3.deadlock]);
  const lines = results.map(([t, pass]) => `${pass ? 'PASS' : 'FAIL'}  ${t}`);
  if (results.some(([, pass]) => !pass)) {
    failed += 1;
    console.log(JSON.stringify({ r1, r2, r3 }, null, 2));
  }
  console.log(`concurrency:\n${lines.join('\n')}`);
  writeFileSync(join(DIR, 'scratch-test/pg17/run-pg17-concurrency.txt'), [
    '# PG17 lock-order race (scratch cluster, runner role postgres): a signup transaction inserts into auth.users, sleeps 1.5 s,',
    '# then inserts a profile; the apply/rollback file starts 0.4 s after it. Written by scratch-test/run-evidence.mjs --only concurrency',
    tested(['apply.sql', 'rollback.sql']), ...lines, ''].join('\n'));
}

if (want('mutants')) {
  const applyText = lf(readFileSync(join(DIR, 'apply.sql'))).toString('utf8');
  const sub = (from, to, all = false) => (t) => {
    if (!t.includes(from)) throw new Error(`mutant anchor missing: ${from}`);
    return all ? t.split(from).join(to) : t.replace(from, to);
  };
  const secondOnly = (from, to) => (t) => {
    const i = t.indexOf(from, t.indexOf(from) + 1);
    if (i < 0) throw new Error(`second anchor missing: ${from}`);
    return t.slice(0, i) + to + t.slice(i + from.length);
  };
  const mutants = [
    ['reserved rule returns ok', sub("return 'reserved';", 'return null;')],
    ['trigger skips every update', sub("if tg_op = 'UPDATE' and new.username is not distinct from old.username then", "if tg_op = 'UPDATE' then")],
    ['confirm stores age 12', secondOnly('v_minimum_age constant smallint := 13;', 'v_minimum_age constant smallint := 12;')],
    ['leet map loses 8->b', sub("'01345789', 'oieastbg'", "'0134579', 'oieastg'", true)],
    ['generated INSERT skip ignores the handle shape', sub("if tg_op = 'INSERT' and new.username_origin = 'generated' and new.username ~ '^Mazer-[0-9]{6}$' then", "if tg_op = 'INSERT' and new.username_origin = 'generated' then")],
    ['owner bypass ignores the flag', sub("     and pg_catalog.current_setting('mazer.username_owner_step', true) = 'rename_to_generated'\n", '')],
    ['owner bypass ignores the end-user session', sub('     and (select auth.uid()) is null\n', '')],
    ['owner bypass ignores the handle shape', sub("     and (select auth.uid()) is null\n     and new.username ~ '^Mazer-[0-9]{6}$' then", '     and (select auth.uid()) is null then')],
    ['owner bypass missing (data step refused)', sub("true) = 'rename_to_generated'", "true) = 'rename_to_generated_never'")]
  ];
  const lines = [];
  for (const [i, [label, mutate]] of mutants.entries()) {
    const path = writeVariant(`mutant-${i + 1}.sql`, mutate(applyText));
    const r = node(pairArgs(path));
    const killed = r.status !== 0;
    // scratch-pg.mjs prints one line per step, so name the failing check from a direct seed + apply + check run.
    let detail = r.out;
    if (killed) {
      const db = freshDb(`mut${i + 1}`);
      const steps = [['-q', '-f', 'scratch-test/pg17/seed.sql'], ['-q', '-f', path], ['-q', '-f', 'scratch-test/pg17/check.sql']];
      for (const extra of steps) {
        const s = psql(db, RUNNER, extra);
        if (s.status !== 0) { detail = `${s.out}\n${r.out}`; break; }
      }
    }
    const first = [/CHECK_FAILED[^\n]*/, /MAZER_NAMES_[A-Z_]+/, /ERROR:[^\n]*/, /^FAIL\s[^\n]*/m].map((re) => detail.match(re)).find(Boolean);
    const where = (first ? first[0] : '(no check named)').slice(0, 140);
    lines.push(`${killed ? 'KILLED' : 'SURVIVED'}  ${i + 1} ${label}: ${where}`);
    if (!killed) failed += 1;
  }
  console.log(`mutants:\n${lines.join('\n')}`);
  writeFileSync(join(DIR, 'scratch-test/pg17/run-pg17-mutants.txt'), [
    '# PG17 mutants: each line edits one copy of apply.sql and reruns the full pair; KILLED = the pair failed (the test bites).',
    '# Written by scratch-test/run-evidence.mjs --only mutants',
    tested(['apply.sql', 'rollback.sql', 'scratch-test/pg17/seed.sql', 'scratch-test/pg17/check.sql']), ...lines, ''].join('\n'));
}

if (!args.keep) {
  const d = node(['destroy', '--dir', dir]);
  console.log(d.out);
}
process.exit(failed === 0 ? 0 : 1);
