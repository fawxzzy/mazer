#!/usr/bin/env node
// Re-runs the PG17 scratch evidence of this proposal on a NEW throwaway cluster and rewrites
// scratch-test/pg17/run-pg17-{pair,extra,concurrency,mutants}.txt, each headed by the sha256 of every file it ran, so a log
// can never claim a file it did not test. Scratch only: scripts/db-scratch/scratch-pg.mjs creates the cluster on
// 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never connects anywhere else.
//
//   node docs/ops/sql-proposals/mazer-signup-name-guard-20261224/scratch-test/run-evidence.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--only pair,extra,concurrency,mutants] [--keep]
//
// Run from the repo root. Without --keep the cluster is destroyed at the end. Exit 1 when any section fails.
// Template databases: "stub" = auth stub + live bodies + #903 apply.sql (this proposal's starting point);
// "stub_pre903" = the same without #903 (only the #903 + guard race uses it).
// Sections:
//   pair         scratch-pg.mjs pair (apply, check.sql, second apply refused, rollback, catalog equal)
//   extra        read-only files, the BEFORE half-made proof, apply, AFTER checks, auth-role check, counts before and after,
//                rollback, and #903 rolled back while the guard stays (sign-ups still work)
//   concurrency  apply/rollback vs sign-up (both lock orders), vs an account delete cascade, #903 apply + this apply in one
//                session vs a sign-up on a pre-#903 database; a control variant that also locks the profile table must deadlock
//   mutants      each edits a copy of apply.sql; every mutant must make the pair fail
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-signup-name-guard-20261224';
const DIR = join(ROOT, REL);
const P903 = join(ROOT, 'docs/ops/sql-proposals/mazer-minage-names-20261219');
const P903_SHA = '3801355722395a16a3323b01791494f21957762c7ca17e01a8200a89865ece0d';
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
const shaOf = (path) => createHash('sha256').update(lf(readFileSync(path))).digest('hex');
const sha = (rel) => shaOf(join(DIR, rel));
const tested = (files) => [`tested_file ../mazer-minage-names-20261219/apply.sql sha256 ${shaOf(join(P903, 'apply.sql'))}`,
  ...files.map((f) => `tested_file ${f} sha256 ${sha(f)}`)].join('\n');
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };
const clean = (s) => (s || '').replace(/\r/g, '').replace(/psql:[^\n]*?:(\d+): /g, 'psql:$1: ');
if (shaOf(join(P903, 'apply.sql')) !== P903_SHA) { console.error('#903 apply.sql sha256 differs from the one this proposal was tested against'); process.exit(2); }

function node(argv, cwd = DIR) {
  const r = spawnSync(process.execPath, [SCRATCH, ...argv], { cwd, env, encoding: 'utf8' });
  return { status: r.status, out: clean(`${r.stdout}${r.stderr}`).trim() };
}
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
function psql(db, role, extra) {
  const r = spawnSync(PSQL, [...base(db, role), ...extra], { cwd: DIR, env, encoding: 'utf8' });
  return { status: r.status, out: clean(`${r.stdout}${r.stderr}`).trim() };
}
function psqlAsync(db, role, extra) {
  return new Promise((done) => {
    const child = spawn(PSQL, [...base(db, role), ...extra], { cwd: DIR, env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => done({ status, out: clean(out).trim() }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let dbCount = 0;
const RUN = Date.now().toString(36);
function freshDb(label, template = 'stub') {
  dbCount += 1;
  const name = `ev_${label}_${dbCount}_${RUN}`;
  const r = psql('postgres', SUPER, ['-q', '-c', `create database ${name} template ${template} owner ${RUNNER}`]);
  if (r.status !== 0) throw new Error(`create database ${name}: ${r.out}`);
  return name;
}

let failed = 0;
if (!existsSync(dir)) {
  const init = node(['init', '--dir', dir, '--port', port]);
  if (init.status !== 0) throw new Error(init.out);
  const build = node(['build', '--dir', dir, '--extra-super', 'scratch-test/pg17/stub-super.sql', '--extra', 'scratch-test/pg17/app-stub.sql']);
  if (build.status !== 0) throw new Error(build.out);
  const mk = psql('postgres', SUPER, ['-q', '-c', 'alter database stub is_template false', '-c', `create database stub_pre903 template stub owner ${RUNNER}`,
    '-c', 'alter database stub_pre903 is_template true']);
  if (mk.status !== 0) throw new Error(mk.out);
  const a903 = psql('stub', RUNNER, ['-q', '-f', join(P903, 'apply.sql')]);
  if (a903.status !== 0) throw new Error(`#903 apply on the template: ${a903.out}`);
  const mk2 = psql('postgres', SUPER, ['-q', '-c', 'alter database stub is_template true']);
  if (mk2.status !== 0) throw new Error(mk2.out);
  console.log(`${init.out}\n${build.out}\n#903 apply.sql applied to template "stub" (sha256 ${P903_SHA}); "stub_pre903" kept without it`);
}

const pairArgs = (apply) => ['pair', '--dir', dir, '--apply', apply, '--rollback', 'rollback.sql', '--seed', 'scratch-test/pg17/seed.sql',
  '--check', 'scratch-test/pg17/check.sql', '--reapply', '--schemas', 'mazer,account_private'];
const T = 'scratch-test/pg17';

if (want('pair')) {
  const r = node(pairArgs('apply.sql'));
  const text = [
    '# PG17 pair run: scripts/db-scratch/scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed scratch-test/pg17/seed.sql --check scratch-test/pg17/check.sql --reapply --schemas mazer,account_private',
    '# scratch cluster PostgreSQL 17.9, 127.0.0.1 only, runner role postgres (not superuser), template "stub" = auth stub + stub-super.sql + app-stub.sql + #903 apply.sql',
    '# written by scratch-test/run-evidence.mjs --only pair',
    tested(['apply.sql', 'rollback.sql', `${T}/seed.sql`, `${T}/check.sql`, `${T}/app-stub.sql`, `${T}/stub-super.sql`]),
    r.out.split('\n').filter((l) => /^(PASS|FAIL)\s/.test(l)).join('\n'),
    `exit ${r.status}`,
    ''
  ].join('\n');
  writeFileSync(join(DIR, `${T}/run-pg17-pair.txt`), text);
  if (r.status !== 0) { failed += 1; console.log(r.out); }
  console.log(`pair: exit ${r.status}`);
}

if (want('extra')) {
  const db = freshDb('extra');
  const parts = ['# PG17 extra run (scratch cluster, runner role postgres, clone of template "stub" = #903 applied)',
    '# written by scratch-test/run-evidence.mjs --only extra',
    tested(['apply.sql', 'rollback.sql', `${T}/seed.sql`, `${T}/before.sql`, `${T}/check.sql`, `${T}/check-auth-admin.sql`, 'preimage-absence.sql',
      'postimage-readback.sql', 'readback-after-rollback.sql', 'unregistered-blocked-names-count.sql']), ''];
  let ok = true;
  const keep = (out) => out.split('\n').filter((l) => /CHECK_|ERROR|WARNING|MAZER_/.test(l)).join('\n');
  const step = (title, role, extra, { expectFail = false, filter = false, db: useDb = db } = {}) => {
    const r = psql(useDb, role, extra);
    const pass = expectFail ? r.status !== 0 : r.status === 0;
    ok &&= pass;
    parts.push(`## ${pass ? 'PASS' : 'FAIL'} ${title} (exit ${r.status}${expectFail ? ', refusal expected' : ''})`, filter ? keep(r.out) : r.out, '');
    return r;
  };
  step('seed: five real sign-ups incl. the half-made control (blocked typed name on the account site, before the guard)', RUNNER, ['-f', `${T}/seed.sql`], { filter: true });
  step('preimage-absence.sql before apply (read-only; sync_pinned is false here: the sign-in index trigger is a stand-in on scratch, must be true on production)', RUNNER, ['-A', '-x', '-f', 'preimage-absence.sql']);
  step('unregistered-blocked-names-count.sql BEFORE apply (read-only counts): the control is the one half-made account', RUNNER, ['-A', '-x', '-f', 'unregistered-blocked-names-count.sql']);
  step('before.sql: with #903 only, a blocked name on the account site keeps the account, no profile, a 22023 failure row; ensure_profile later raises; a taken name gets a generated handle', RUNNER, ['-f', `${T}/before.sql`], { filter: true });
  step('apply.sql', RUNNER, ['-f', 'apply.sql'], { filter: true });
  step('postimage-readback.sql after apply (read-only; compare body_md5 with make-sums.mjs)', RUNNER, ['-A', '-x', '-f', 'postimage-readback.sql']);
  step('unregistered-blocked-names-count.sql AFTER apply: must equal the BEFORE row', RUNNER, ['-A', '-x', '-f', 'unregistered-blocked-names-count.sql']);
  step('check.sql after apply: blocked sign-ups are refused with nothing left behind, good ones unchanged (real inserts)', RUNNER, ['-f', `${T}/check.sql`], { filter: true });
  step('check-auth-admin.sql as supabase_auth_admin (the role Auth uses)', 'supabase_auth_admin', ['-f', `${T}/check-auth-admin.sql`], { filter: true });
  step('rollback.sql', RUNNER, ['-f', 'rollback.sql'], { filter: true });
  step('readback-after-rollback.sql (read-only)', RUNNER, ['-A', '-x', '-f', 'readback-after-rollback.sql']);
  step('re-apply after the rollback works', RUNNER, ['-f', 'apply.sql'], { filter: true });

  // #903 rolled back while the guard stays: sign-ups keep working (fail-open warning) instead of every sign-up breaking.
  const db2 = freshDb('extra903');
  step('apply.sql in a second database (for the #903-rolled-back-first case)', RUNNER, ['-f', 'apply.sql'], { db: db2, filter: true });
  step('#903 rollback.sql', RUNNER, ['-f', join(P903, 'rollback.sql')], { db: db2, filter: true });
  const sg = step('a sign-up with a typed name still succeeds with the guard warning MAZER_SIGNUP_NAME_GUARD_NO_RULES', RUNNER,
    ['-c', "insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000e0001', '{\"username\":\"Still.Ok\",\"display_name\":\"Still.Ok\"}')"], { db: db2 });
  if (!/MAZER_SIGNUP_NAME_GUARD_NO_RULES/.test(sg.out)) { ok = false; parts.push('FAIL expected the NO_RULES warning', ''); }
  step('this proposal rollback.sql after #903 was rolled back', RUNNER, ['-f', 'rollback.sql'], { db: db2, filter: true });
  parts.push(`RESULT ${ok ? 'PASS' : 'FAIL'}`, '');
  writeFileSync(join(DIR, `${T}/run-pg17-extra.txt`), parts.join('\n'));
  if (!ok) failed += 1;
  console.log(`extra: ${ok ? 'PASS' : 'FAIL'}`);
}

function writeVariant(name, text) {
  const folder = join(dir, 'variants');
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  writeFileSync(path, text);
  return path;
}
const applyText = () => lf(readFileSync(join(DIR, 'apply.sql'))).toString('utf8');
// The control: the guard apply that also takes the profile table lock after creating the trigger (the order a profile
// writer holds the other way round), which must deadlock against a partner that holds a profile row then inserts a user.
function lockProfilesAfterTrigger(text) {
  const anchor = 'for each row execute function mazer.mazer_signup_name_guard();\n';
  if (!text.includes(anchor)) throw new Error('trigger block not found');
  return text.replace(anchor, `${anchor}lock table mazer.mazer_profiles in access exclusive mode;\n`);
}

if (want('concurrency')) {
  const A = (n) => `00000000-0000-0000-0000-0000000c${String(n).padStart(4, '0')}`;
  const good = (id, name) => `insert into auth.users (id, raw_user_meta_data) values ('${id}', '{"username":"${name}","display_name":"${name}"}')`;
  // P1: a sign-up (auth.users first, the trigger writes the profile), sleeps, then a second sign-up.
  const p1 = (n) => ['-c', `begin; ${good(A(n), `Race.A${n}`)}; select pg_sleep(1.5); ${good(A(n + 50), `Race.B${n}`)}; commit;`];
  // P2: the reverse order: a profile row first (for the half-made control), sleeps, then a sign-up.
  const p2 = (n) => ['-c', `begin; insert into mazer.mazer_profiles (user_id, username, username_origin) values ('00000000-0000-0000-0000-0000000000c1', 'Mazer-70000${n}', 'generated'); `
    + `select pg_sleep(1.5); ${good(A(n), `Race.C${n}`)}; commit;`];
  // D: an account delete (cascades through the profile and the age table), sleeps, then a second delete.
  const d = () => ['-c', "begin; delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1'; select pg_sleep(1.5); delete from auth.users where id = '00000000-0000-0000-0000-0000000000a2'; commit;"];
  const setup = (db, withGuard) => {
    let s = psql(db, RUNNER, ['-q', '-f', `${T}/seed.sql`]);
    if (s.status !== 0) throw new Error(`seed: ${s.out}`);
    s = psql(db, RUNNER, ['-q', '-c', "insert into mazer.mazer_age_confirmations (user_id, confirmed_minimum_age, policy_version) values ('00000000-0000-0000-0000-0000000000a1', 13, 1)"]);
    if (s.status !== 0) throw new Error(`age row: ${s.out}`);
    if (withGuard) {
      s = psql(db, RUNNER, ['-q', '-f', 'apply.sql']);
      if (s.status !== 0) throw new Error(`setup apply: ${s.out}`);
    }
  };
  const race = async ({ label, template = 'stub', withGuard, partner, file }) => {
    const db = freshDb(label, template);
    if (template === 'stub') setup(db, withGuard);
    else { const s = psql(db, RUNNER, ['-q', '-f', `${T}/seed-pre903.sql`]); if (s.status !== 0) throw new Error(`seed: ${s.out}`); }
    const a = psqlAsync(db, RUNNER, partner);
    await sleep(400);
    const b = psqlAsync(db, RUNNER, ['-f', file]);
    const [ra, rb] = await Promise.all([a, b]);
    const deadlock = /deadlock detected/.test(`${ra.out}\n${rb.out}`);
    const guarded = psql(db, RUNNER, ['-A', '-t', '-c', "select count(*) from pg_trigger where tgname = 'mazer_check_signup_name_after_insert'"]).out;
    return { ok: ra.status === 0 && rb.status === 0 && !deadlock, deadlock, ra, rb, guarded };
  };
  const applyFile = join(DIR, 'apply.sql');
  const rollbackFile = join(DIR, 'rollback.sql');
  const results = [];
  const add = (title, pass) => results.push([title, pass]);
  const dump = {};
  let r;
  r = await race({ label: 'c_apply_p1', withGuard: false, partner: p1(1), file: applyFile }); dump.apply_p1 = r;
  add('apply.sql while a sign-up transaction holds auth.users (then signs up a second user): both commit, no deadlock, trigger present', r.ok && r.guarded === '1');
  r = await race({ label: 'c_apply_p2', withGuard: false, partner: p2(2), file: applyFile }); dump.apply_p2 = r;
  add('apply.sql while a transaction holds a profile row then signs up: both commit, no deadlock, trigger present', r.ok && r.guarded === '1');
  r = await race({ label: 'c_rb_p1', withGuard: true, partner: p1(3), file: rollbackFile }); dump.rb_p1 = r;
  add('rollback.sql while a sign-up transaction runs: both commit, no deadlock, trigger gone', r.ok && r.guarded === '0');
  r = await race({ label: 'c_rb_p2', withGuard: true, partner: p2(4), file: rollbackFile }); dump.rb_p2 = r;
  add('rollback.sql while a profile-first transaction runs: both commit, no deadlock, trigger gone', r.ok && r.guarded === '0');
  r = await race({ label: 'c_apply_del', withGuard: false, partner: d(), file: applyFile }); dump.apply_del = r;
  add('apply.sql while an account delete cascades through mazer_profiles and the age table: both commit, no deadlock', r.ok && r.guarded === '1');
  r = await race({ label: 'c_rb_del', withGuard: true, partner: d(), file: rollbackFile }); dump.rb_del = r;
  add('rollback.sql while an account delete cascades: both commit, no deadlock', r.ok && r.guarded === '0');
  const both = join(dir, 'variants'); mkdirSync(both, { recursive: true });
  const bothFile = join(both, 'apply-903-then-guard.sql');
  writeFileSync(bothFile, `\\i ${join(P903, 'apply.sql').replace(/\\/g, '/')}\n\\i ${applyFile.replace(/\\/g, '/')}\n`);
  r = await race({ label: 'c_both', template: 'stub_pre903', partner: p1(5), file: bothFile }); dump.both = r;
  add('#903 apply.sql + this apply.sql in ONE session while a sign-up transaction runs on a pre-#903 database: both commit, no deadlock, trigger present', r.ok && r.guarded === '1');
  r = await race({ label: 'c_ctrl', withGuard: false, partner: p2(6), file: writeVariant('apply-locks-profiles.sql', lockProfilesAfterTrigger(applyText())) }); dump.ctrl = r;
  add('control: the guard apply that also locks mazer_profiles after the trigger deadlocks against a profile-first sign-up (the test bites)', r.deadlock);
  const lines = results.map(([t, pass]) => `${pass ? 'PASS' : 'FAIL'}  ${t}`);
  if (results.some(([, pass]) => !pass)) {
    failed += 1;
    console.log(JSON.stringify(dump, null, 2));
  }
  console.log(`concurrency:\n${lines.join('\n')}`);
  writeFileSync(join(DIR, `${T}/run-pg17-concurrency.txt`), [
    '# PG17 lock-order races (scratch cluster, runner role postgres). A partner transaction starts first, sleeps 1.5 s in the middle and',
    '# commits; the apply/rollback file starts 0.4 s after it. Partners: sign-up (auth.users first), profile-first then sign-up, account delete',
    '# cascade (profile + age row). Written by scratch-test/run-evidence.mjs --only concurrency',
    tested(['apply.sql', 'rollback.sql', `${T}/seed.sql`, `${T}/seed-pre903.sql`]), ...lines, ''].join('\n'));
}

if (want('mutants')) {
  const text = applyText();
  const sub = (from, to) => (t) => {
    if (!t.includes(from)) throw new Error(`mutant anchor missing: ${from}`);
    return t.replace(from, to);
  };
  const mutants = [
    ['guard skips the account site (only fires with an app namespace)', sub("  if coalesce(new.is_anonymous, false) then", "  if (new.raw_user_meta_data ->> 'app_namespace') is null then\n    return new;\n  end if;\n  if coalesce(new.is_anonymous, false) then")],
    ['guard only judges the mazer namespace', sub("  if coalesce(new.is_anonymous, false) then", "  if (new.raw_user_meta_data ->> 'app_namespace') is distinct from 'mazer' then\n    return new;\n  end if;\n  if coalesce(new.is_anonymous, false) then")],
    ['function swallows its own refusal (exception handler returns the row)', sub("  return new;\nend;\n$fn$;", "  return new;\nexception when others then\n  return new;\nend;\n$fn$;")],
    ['drops the handle-shape skip (Mazer-######)', sub("  if v_name ~* '^mazer-[0-9]{6}$' then\n    return new;\n  end if;\n", '')],
    ['drops the empty-name skip', sub("if v_name is null or v_name = '' then", 'if v_name is null then')],
    ['drops the taken check', sub('  if exists (select 1 from mazer.mazer_profiles p', '  if false and exists (select 1 from mazer.mazer_profiles p')],
    ['fires on update too', sub('after insert on auth.users', 'after insert or update on auth.users')],
    ['trigger name sorts last', sub('create trigger mazer_check_signup_name_after_insert', 'create trigger zz_check_signup_name_after_insert')],
    ['judges the untrimmed name', sub("pg_catalog.btrim(new.raw_user_meta_data ->> 'username')", "(new.raw_user_meta_data ->> 'username')")],
    ['drops the anonymous skip', sub("  if coalesce(new.is_anonymous, false) then\n    return new;\n  end if;\n", '')],
    ['search_path not empty', sub("set search_path = ''\nas $fn$", "set search_path = pg_catalog\nas $fn$")],
    ['wrong SQLSTATE for a blocked name', sub("errcode = '22023'", "errcode = '22000'")],
    ['execute left open to authenticated', sub('to supabase_auth_admin;', 'to supabase_auth_admin, authenticated;')]
  ];
  const lines = [];
  for (const [i, [label, mutate]] of mutants.entries()) {
    const path = writeVariant(`mutant-${i + 1}.sql`, mutate(text));
    const r = node(pairArgs(path));
    const killed = r.status !== 0;
    let detail = r.out;
    if (killed) {
      const db = freshDb(`mut${i + 1}`);
      for (const extra of [['-q', '-f', `${T}/seed.sql`], ['-q', '-f', path], ['-q', '-f', `${T}/check.sql`]]) {
        const s = psql(db, RUNNER, extra);
        if (s.status !== 0) { detail = `${s.out}\n${r.out}`; break; }
      }
    }
    const first = [/CHECK_FAILED[^\n]*/, /MAZER_SIGNUP_GUARD_[A-Z_]+/, /ERROR:[^\n]*/, /^FAIL\s[^\n]*/m].map((re) => detail.match(re)).find(Boolean);
    const where = (first ? first[0] : '(no check named)').slice(0, 150);
    lines.push(`${killed ? 'KILLED' : 'SURVIVED'}  ${i + 1} ${label}: ${where}`);
    if (!killed) failed += 1;
  }
  console.log(`mutants:\n${lines.join('\n')}`);
  writeFileSync(join(DIR, `${T}/run-pg17-mutants.txt`), [
    '# PG17 mutants: each line edits one copy of apply.sql and reruns the full pair; KILLED = the pair failed (the test bites).',
    '# Written by scratch-test/run-evidence.mjs --only mutants',
    tested(['apply.sql', 'rollback.sql', `${T}/seed.sql`, `${T}/check.sql`]), ...lines, ''].join('\n'));
}

if (!args.keep) {
  const dd = node(['destroy', '--dir', dir]);
  console.log(dd.out);
}
process.exit(failed === 0 ? 0 : 1);
