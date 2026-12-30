#!/usr/bin/env node
// PG17 scratch evidence for mazer-streak-receipt-login-20261229 (MAZER-SQL-CHANGE-PROCESS rule 1). Scratch only:
// scripts/db-scratch/scratch-pg.mjs creates a throwaway cluster on 127.0.0.1 with trust auth under C:\ATLAS\tmp; this
// script never reads an env file and never connects anywhere else. Applier = the non-superuser `postgres` role, as in
// production; the "GoTrue" writes run as supabase_auth_admin, the owner of the stand-in auth.sessions, with NO grant on the
// trigger function and no usage on schema mazer (as live).
//
//   node docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/scratch-test/pg17/run-pg17.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port>
//
// Run from the repo root. Each log starts with `### tested_file=<path> sha256=<hash> (LF-normalised)`.
// Sections: pair (apply/rollback pair, guards, behaviour), failure (the hook can never fail a sign-in or a token
// refresh: error, missing table, lock timeout, locked row), repair-pair (repair.sql / rollback-repair.sql), cost.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-streak-receipt-login-20261229';
const BOARDS = 'docs/ops/sql-proposals/mazer-boards-20261219';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'), rollback: P('rollback.sql'), repair: P('repair.sql'), rollbackRepair: P('rollback-repair.sql'),
  preimage: P('preimage.sql'), postimage: P('postimage-readback.sql'),
  standinSuper: P('scratch-test/pg17/standin-auth-super.sql'), standinReceipts: P('scratch-test/pg17/standin-receipts.sql'),
  seedLogin: P('scratch-test/pg17/seed-login.sql'), seedRepair: P('scratch-test/pg17/seed-repair.sql'),
  runner: P('scratch-test/pg17/run-pg17.mjs'),
  seed: `${BOARDS}/scratch-test/pg17/seed.sql`, appStub: `${BOARDS}/scratch-test/pg17/app-stub.sql`, stubSuper: `${BOARDS}/scratch-test/pg17/stub-super.sql`,
};
// The live shape, in apply order: coin ledger, streak claim, streak payout, daily maze v3, boards, login (live 12-27).
const PREREQ = [
  'docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-payout-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql',
  `${BOARDS}/apply.sql`,
  'docs/ops/sql-proposals/mazer-streak-login-20261227/apply.sql',
];
const LOGIN_MD5 = 'ea47cde1e9689ef709d69c998f3943f5';
const MAZER_CLIENT = 'da286bbf-2a57-43b1-a5ea-364f72cf461d';
const FINANCE_CLIENT = '0b4c11cc-5445-40ec-a9ed-33d5a6c4e28e';
const OUT = (name) => join(ROOT, REL, 'scratch-test', 'pg17', name);
const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const SUPER = 'scratch_super';
const RUNNER = 'postgres';
const AUTH = 'supabase_auth_admin';
const U = (t) => `00000000-0000-0000-0000-0000000000${t}`;

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) { console.error('usage: run-pg17.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n>'); process.exit(2); }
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
let n = 0;
function clone(tag) {
  const db = `${tag}_${Date.now()}_${n += 1}`;
  must(q('postgres', SUPER, `create database ${db} template stub owner ${RUNNER}`), `clone ${db}`);
  return db;
}
const drop = (db) => q('postgres', SUPER, `drop database if exists ${db} with (force)`);
function sh(cmd, a) { const r = spawnSync(process.execPath, [SCRATCH, cmd, ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr || r.stdout}`); return r.stdout; }
const rowOf = (db, t) => q(db, RUNNER, `select current_streak || '/' || best_streak || '/' || last_play_day from mazer.mazer_streak_states where user_id = '${U(t)}'`).out;
const rowsOf = (db) => q(db, RUNNER, "select coalesce(string_agg(right(user_id::text, 2) || '=' || current_streak || '/' || best_streak || '/' || last_play_day || '/' || coalesce(last_claim_day::text, '-') || '/' || claimed_coins_total, ' ' order by user_id), '') from mazer.mazer_streak_states").out;
const insSession = (t, client) => `insert into auth.sessions (id, user_id, created_at, updated_at, oauth_client_id) values (gen_random_uuid(), '${U(t)}', now(), now(), ${client ? `'${client}'` : 'null'})`;
// "GoTrue" sign-in: a session insert written by the auth owner role.
const signIn = (db, t, client = MAZER_CLIENT) => q(db, AUTH, insSession(t, client));
// "GoTrue" token refresh: refreshed_at moves on the session row.
const refresh = (db, sessionId) => q(db, AUTH, `update auth.sessions set refreshed_at = (now() at time zone 'utc'), updated_at = now() where id = '${sessionId}'`);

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
  step('pair exits 0 (apply clean, second run refused, rollback clean, catalog equal)', r.status === 0, r.status === 0 ? '' : clean(r.stderr).trim().split('\n')[0]);
}

// ------------------------------------------------------------------------------------------------- cluster
const BUILD = [F.stubSuper, F.standinSuper, F.appStub, ...PREREQ, F.standinReceipts];
if (!existsSync(join(dir, 'scratch.json'))) {
  console.log(sh('init', ['--dir', dir, '--port', port]).trim());
  const extras = [F.appStub, ...PREREQ, F.standinReceipts].flatMap((f) => ['--extra', f]);
  console.log(sh('build', ['--dir', dir, '--extra-super', F.stubSuper, '--extra-super', F.standinSuper, ...extras]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}`);
const today = q('postgres', SUPER, "select (timezone('utc', now()))::date::text").out;
const yesterday = q('postgres', SUPER, "select ((timezone('utc', now()))::date - 1)::text").out;
const applySql = lfText(F.apply);
const bodyAt = applySql.indexOf('as $$') + 5;
const fileMd5 = createHash('md5').update(applySql.slice(bodyAt, applySql.indexOf('$$;', bodyAt)), 'utf8').digest('hex');
const POST = ['session_fn_present', 'hooks_enabled', 'definer', 'fn_md5', 'fn_config', 'client_exec', 'login_md5', 'receipt_fn_absent', 'audit_present', 'repair_candidates', 'missed_today', 'logons_today'];
const PRE = ['login_md5', 'session_fn_absent', 'receipt_fn_absent', 'session_hooks_absent', 'sessions_user_triggers', 'audit_absent', 'sessions_owner', 'runner_can_trigger', 'streak_rows', 'repair_candidates', 'session_rows', 'db_now_utc', 'lock_bodies_match'];
const col = (names) => (out, name) => out.split('|')[names.indexOf(name)];
const postCol = col(POST); const preCol = col(PRE);
const hooks = (db) => q(db, SUPER, "select count(*) from pg_trigger where tgrelid = 'auth.sessions'::regclass and tgname like 'mazer_streak_session_login_%'").out;
const seedBoth = join(dir, 'seed-boards-plus-login.sql');
writeFileSync(seedBoth, `${lfText(F.seed)}\n${lfText(F.seedLogin)}\n`);

// ------------------------------------------------------------------------------------------------- 1. pair + behaviour
await section('pair', [F.apply, F.rollback, F.seed, F.seedLogin, F.preimage, F.postimage, ...BUILD, F.runner], async ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole}); UTC today ${today}`);
  step('applier postgres is not a superuser', runnerRole.startsWith('false'), runnerRole);
  step('stand-in auth.sessions is owned by supabase_auth_admin; postgres holds TRIGGER but is not the owner',
    q('stub', SUPER, "select pg_get_userbyid(relowner) from pg_class where oid = 'auth.sessions'::regclass").out === AUTH);
  log('## scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed <boards seed + login seed> --reapply --schemas mazer');
  pairLog(log, step, ['--apply', F.apply, '--rollback', F.rollback, '--seed', seedBoth, '--reapply', '--schemas', 'mazer']);
  const db = clone('chk');
  try {
    must(fileIn(db, RUNNER, seedBoth), 'seed');
    const pre = q(db, RUNNER, lfText(F.preimage));
    log(`preimage.sql: ${pre.out || pre.err}`);
    step('preimage.sql runs as postgres: login md5 = guard; session/receipt fn absent; no hooks; 0 user triggers on auth.sessions; owner supabase_auth_admin; runner may trigger',
      pre.status === 0 && ['login_md5', 'session_fn_absent', 'receipt_fn_absent', 'session_hooks_absent', 'sessions_user_triggers', 'sessions_owner', 'runner_can_trigger']
        .map((c) => preCol(pre.out, c)).join('|') === `${LOGIN_MD5}|t|t|t|0|${AUTH}|t`, pre.out);
    step('preimage.sql lock_bodies_match = 2 (play, claim)', preCol(pre.out, 'lock_bodies_match') === '2');
    const ap = fileIn(db, RUNNER, F.apply);
    step('apply.sql runs as postgres (not owner of auth.sessions)', ap.status === 0, ap.err.trim().split('\n')[0]);
    const md5 = q(db, RUNNER, "select md5(prosrc) from pg_proc where oid = 'mazer.mazer_streak_session_login_v1()'::regprocedure").out;
    step('md5(prosrc) = the apply.sql body (LF)', md5 === fileMd5, `${md5} vs ${fileMd5}`);
    step('function owner is postgres; two triggers on auth.sessions', q(db, RUNNER, "select r.rolname from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = 'mazer.mazer_streak_session_login_v1()'::regprocedure").out === 'postgres' && hooks(db) === '2');
    step('postgres cannot DROP TRIGGER on auth.sessions (why rollback uses DROP FUNCTION CASCADE)',
      q(db, RUNNER, 'drop trigger mazer_streak_session_login_after_insert on auth.sessions').err.includes('must be owner'));

    // (a) OLD build: only a sign-in; calls no RPC.
    let r = signIn(db, '11');
    step('(a) old build sign-in (session insert by the auth role, no RPC call) -> 1/1/today', r.status === 0 && rowOf(db, '11') === `1/1/${today}`, r.err || rowOf(db, '11'));
    r = signIn(db, '11');
    step('(a) a second sign-in the same UTC day changes nothing', r.status === 0 && rowOf(db, '11') === `1/1/${today}`);
    r = refresh(db, '10000000-0000-0000-0000-000000000011');
    step('(a) a token refresh the same UTC day changes nothing', r.status === 0 && rowOf(db, '11') === `1/1/${today}`);
    r = signIn(db, '12', null);
    step('(a) a session with no OAuth client of a Mazer player (progression row) counts -> 1/1/today', r.status === 0 && rowOf(db, '12') === `1/1/${today}`, r.err || rowOf(db, '12'));
    // (d) long-lived session: the token refresh counts.
    r = refresh(db, '10000000-0000-0000-0000-000000000016');
    step('(d) long-lived session, no sign-in: a token refresh on a new UTC day -> yesterday 5/7 becomes 6/7', r.status === 0 && rowOf(db, '16') === `6/7/${today}`, r.err || rowOf(db, '16'));
    r = q(db, AUTH, "update auth.sessions set updated_at = now() where id = '10000000-0000-0000-0000-00000000001e'");
    step('(d) a session update that does not move refreshed_at changes nothing (2/2 stays yesterday)', r.status === 0 && rowOf(db, '1e') === `2/2/${yesterday}`, rowOf(db, '1e'));
    r = refresh(db, '10000000-0000-0000-0000-00000000001e');
    step('(d) its token refresh -> 3/3/today', r.status === 0 && rowOf(db, '1e') === `3/3/${today}`, rowOf(db, '1e'));
    r = signIn(db, '17');
    step('gap: 50/50 last 2026-12-18 -> 1/50/today (best kept)', r.status === 0 && rowOf(db, '17') === `1/50/${today}`, rowOf(db, '17'));
    r = signIn(db, '18');
    step('same day: 3/3/today stays', r.status === 0 && rowOf(db, '18') === `3/3/${today}`);
    // (b) NEW build: login_v1 and the hook agree.
    q(db, SUPER, `select set_config('request.jwt.claim.sub', '${U('19')}', true); select mazer.mazer_streak_login_v1('${U('19')}')`);
    const afterLogin = rowOf(db, '19');
    r = signIn(db, '19');
    step('(b) new build: login_v1 first (1/1/today), then the hook (sign-in) is a same-day no-op', r.status === 0 && afterLogin === `1/1/${today}` && rowOf(db, '19') === `1/1/${today}`, `${afterLogin} -> ${rowOf(db, '19')}`);
    signIn(db, '1c');
    const hookFirst = rowOf(db, '1c');
    q(db, SUPER, `select set_config('request.jwt.claim.sub', '${U('1c')}', false); select mazer.mazer_streak_login_v1('${U('1c')}')`);
    step('(b) hook first (1/1/today), then login_v1 is a same-day no-op (no double count)', hookFirst === `1/1/${today}` && rowOf(db, '1c') === `1/1/${today}`, `${hookFirst} -> ${rowOf(db, '1c')}`);
    // (c) skipped accounts.
    r = signIn(db, '13', null);
    step('(c) no OAuth client and NO progression row (not a Mazer player) -> no row', r.status === 0 && rowOf(db, '13') === '', rowOf(db, '13'));
    r = signIn(db, '14', FINANCE_CLIENT);
    step('(c) Finance OAuth client session -> no row', r.status === 0 && rowOf(db, '14') === '', rowOf(db, '14'));
    r = signIn(db, '15');
    step('(c) anonymous account (Mazer client) -> no row', r.status === 0 && rowOf(db, '15') === '', rowOf(db, '15'));
    // negative control: finishing a level / receipt changes nothing.
    const beforeRows = rowsOf(db);
    const r1 = q(db, SUPER, `set role authenticated; insert into mazer.mazer_cycle_receipts (user_id) values ('${U('1a')}');`);
    const r2 = q(db, SUPER, `set role authenticated; insert into mazer.mazer_cycle_receipts (user_id) values ('${U('1d')}');`);
    step('negative control: receipts for an account with no row and for one with a yesterday row change no streak row',
      r1.status === 0 && r2.status === 0 && rowsOf(db) === beforeRows && rowOf(db, '1a') === '' && rowOf(db, '1d') === `4/4/${yesterday}`, `${rowOf(db, '1a')} | ${rowOf(db, '1d')}`);
    step('the only user trigger on the receipts table is the stand-in typed-columns hook (nothing from this proposal)',
      q(db, SUPER, "select string_agg(tgname, ',') from pg_trigger where tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not tgisinternal").out === 'mazer_receipt_typed_columns_before_insert');
    r = q(db, SUPER, 'set role authenticated; select mazer.mazer_streak_session_login_v1()');
    step('authenticated cannot call the trigger function', r.status !== 0 && /permission denied/.test(r.err), r.err.split('\n')[0]);
    const board = q(db, SUPER, 'set role authenticated; select mazer.mazer_leaderboard_streak_v1(50)::text');
    step('board: mazer_leaderboard_streak_v1 shows the old-build player (oldbuild11, value 1) after the sign-in alone', /"username": "oldbuild11"/.test(board.out) && /"value": 1/.test(board.out), board.out.slice(0, 160) || board.err);
    const post = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql: ${post.out || post.err}`);
    step('postimage-readback.sql: fn present, 2 hooks enabled, definer, md5 = file, search_path + lock_timeout config, no client exec, login unchanged, receipt fn absent',
      post.status === 0 && postCol(post.out, 'session_fn_present') === 't' && postCol(post.out, 'hooks_enabled') === '2' && postCol(post.out, 'definer') === 't'
      && postCol(post.out, 'fn_md5') === fileMd5 && /search_path=/.test(postCol(post.out, 'fn_config')) && /lock_timeout=1s/.test(postCol(post.out, 'fn_config'))
      && postCol(post.out, 'client_exec') === 'f' && postCol(post.out, 'login_md5') === LOGIN_MD5 && postCol(post.out, 'receipt_fn_absent') === 't', post.out);
    step('postimage missed_today = 0 with logons_today > 0 (every Mazer log-on today has its streak day)', postCol(post.out, 'missed_today') === '0' && Number(postCol(post.out, 'logons_today')) > 0, `missed=${postCol(post.out, 'missed_today')} logons=${postCol(post.out, 'logons_today')}`);
    // rollback: sign-ins stop counting, objects gone.
    const rb = fileIn(db, RUNNER, F.rollback);
    step('rollback.sql runs as postgres; function and both triggers gone', rb.status === 0 && hooks(db) === '0'
      && q(db, RUNNER, "select to_regprocedure('mazer.mazer_streak_session_login_v1()') is null").out === 't', rb.err.trim().split('\n')[0]);
    signIn(db, '1b');
    step('after rollback a sign-in changes nothing (no row)', rowOf(db, '1b') === '');
    step('rollback kept the rows written (same shape as login rows)', rowOf(db, '11') === `1/1/${today}`);
    const rb2 = fileIn(db, RUNNER, F.rollback);
    step('rollback.sql run twice is a clean no-op', rb2.status === 0, rb2.err.trim().split('\n')[0]);
  } finally { drop(db); }

  // Guards: each refusal leaves the catalog as it was.
  const refuse = (tag, prep, re, label) => {
    const d = clone(tag);
    try {
      must(fileIn(d, RUNNER, F.seed), 'seed');
      must(q(d, SUPER, prep), `${tag} prep`);
      const r = fileIn(d, RUNNER, F.apply);
      step(label, r.status !== 0 && re.test(r.err), (r.err || r.out).trim().split('\n')[0]);
      step(`${tag}: after the refusal no function and no trigger on auth.sessions`, hooks(d) === '0'
        && q(d, SUPER, "select to_regprocedure('mazer.mazer_streak_session_login_v1()') is null").out === 't');
    } finally { drop(d); }
  };
  const drift = (sig) => `do $d$ declare v text; begin v := pg_catalog.pg_get_functiondef('${sig}'::regprocedure); v := pg_catalog.regexp_replace(v, '\\$function\\$', E'$function$\\n-- drift', ''); execute v; end $d$`;
  refuse('driftlogin', drift('mazer.mazer_streak_login_v1(uuid)'), /MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOGIN_MD5/, 'apply refuses a drifted login body with PREIMAGE_LOGIN_MD5');
  refuse('driftplay', drift('mazer.mazer_streak_play_v1(uuid)'), /MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOCK_MD5/, 'apply refuses a drifted play body with PREIMAGE_LOCK_MD5');
  refuse('receiptfn', 'create function mazer.mazer_streak_receipt_login_v1() returns trigger language plpgsql as $f$ begin return null; end $f$', /MAZER_STREAK_SESSION_LOGIN_ALREADY_APPLIED/, 'apply refuses when the old receipt function exists');
  refuse('nosessions', 'alter table auth.sessions drop column oauth_client_id', /MAZER_STREAK_SESSION_LOGIN_PREIMAGE_SESSION_COLUMNS/, 'apply refuses when auth.sessions lacks a column it reads');
});

// ------------------------------------------------------------------------------------------------- 2. failure paths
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
await section('failure', [F.apply, F.seed, F.seedLogin, ...BUILD, F.runner], async ({ log, step }) => {
  const fresh = (tag) => { const d = clone(tag); must(fileIn(d, RUNNER, seedBoth), 'seed'); must(fileIn(d, RUNNER, F.apply), 'apply'); return d; };
  const sessionCount = (d, t) => q(d, SUPER, `select count(*) from auth.sessions where user_id = '${U(t)}'`).out;
  // (1) the streak write raises (check constraint): sign-in still commits, WARNING logged.
  let d = fresh('f1');
  try {
    must(q(d, SUPER, "alter table mazer.mazer_streak_states add constraint scratch_boom check (user_id <> '00000000-0000-0000-0000-00000000001a')"), 'boom');
    const r = signIn(d, '1a');
    step('(1) the streak upsert raises 23514: the sign-in (session insert) COMMITS, no row, WARNING logged', r.status === 0 && sessionCount(d, '1a') === '1' && rowOf(d, '1a') === ''
      && /mazer_streak_session_login_v1 skipped/.test(r.err) && /23514/.test(r.err), r.err.split('\n')[0]);
    must(q(d, SUPER, "alter table mazer.mazer_streak_states drop constraint scratch_boom; delete from mazer.mazer_streak_states where user_id = '00000000-0000-0000-0000-000000000016'; alter table mazer.mazer_streak_states add constraint scratch_boom check (user_id <> '00000000-0000-0000-0000-000000000016')"), 'boom2');
    const rr = refresh(d, '10000000-0000-0000-0000-000000000016');
    step('(1) a token refresh in the same state: the refresh (session update) COMMITS, WARNING logged', rr.status === 0 && /23514/.test(rr.err)
      && q(d, SUPER, "select (refreshed_at is not null)::text from auth.sessions where id = '10000000-0000-0000-0000-000000000016'").out === 'true', rr.err.split('\n')[0]);
  } finally { drop(d); }
  // (2) the streak table is gone / renamed: undefined_table is caught.
  d = fresh('f2');
  try {
    must(q(d, SUPER, 'alter table mazer.mazer_streak_states rename to mazer_streak_states_away'), 'rename');
    const r = signIn(d, '11');
    step('(2) streak table missing (42P01): sign-in commits, WARNING logged', r.status === 0 && sessionCount(d, '11') === '2' && /mazer_streak_session_login_v1 skipped/.test(r.err) && /42P01/.test(r.err), r.err.split('\n')[0]);
  } finally { drop(d); }
  // (3) mazer_progression_states unreadable: also caught.
  d = fresh('f3');
  try {
    must(q(d, SUPER, 'alter table mazer.mazer_progression_states rename to mazer_progression_states_away'), 'rename');
    const r = signIn(d, '12', null);
    step('(3) progression table missing (42P01): a no-client sign-in commits, WARNING logged', r.status === 0 && sessionCount(d, '12') === '1' && /42P01/.test(r.err), r.err.split('\n')[0]);
  } finally { drop(d); }
  // (4) lock held by another session: the hook waits at most the 1 s function lock timeout, then gives up and the sign-in commits.
  d = fresh('f4');
  try {
    const holder = sqlAsync(d, SUPER, 'begin;\nlock table mazer.mazer_streak_states in access exclusive mode;\nselect pg_catalog.pg_sleep(4);\ncommit;\n');
    await wait(700);
    const r = await sqlAsync(d, AUTH, insSession('1b', MAZER_CLIENT));
    await holder;
    log(`(4) sign-in while the streak table is locked: ${r.ms} ms, status ${r.status}, ${r.err.split('\n')[0]}`);
    step('(4) streak table exclusively locked by another session: the sign-in commits after about the 1 s lock timeout (< 2.5 s), WARNING 55P03, no row',
      r.status === 0 && r.ms >= 900 && r.ms < 2500 && /55P03/.test(r.err) && sessionCount(d, '1b') === '1' && rowOf(d, '1b') === '', `${r.ms} ms`);
    const again = signIn(d, '1b');
    step('(4) once the lock is gone the next sign-in/refresh records the day (self-healing) -> 1/1/today', again.status === 0 && rowOf(d, '1b') === `1/1/${today}`, rowOf(d, '1b'));
  } finally { drop(d); }
  // (5) another session holds the streak ROW (login_v1 transaction open): the hook waits, then no-ops; no deadlock.
  for (const [tag, holdS, lo, hi] of [['short hold 0.6 s', 0.6, 100, 1500], ['long hold 2.5 s', 2.5, 800, 2200]]) {
    const dd = fresh('f5');
    try {
      const hold = `begin;\nselect set_config('request.jwt.claim.sub', '${U('1b')}', true);\nselect mazer.mazer_streak_login_v1('${U('1b')}');\nselect pg_catalog.pg_sleep(${holdS});\ncommit;\n`;
      const a = sqlAsync(dd, SUPER, hold);
      await wait(300);
      const r = await sqlAsync(dd, AUTH, insSession('1b', MAZER_CLIENT));
      const ra = await a;
      step(`(5) login_v1 transaction holding the row (${tag}) and a sign-in: both succeed, no deadlock, 1/1/today, sign-in ${r.ms} ms`,
        r.status === 0 && ra.status === 0 && !/deadlock/.test(r.err + ra.err) && rowOf(dd, '1b') === `1/1/${today}` && r.ms >= lo && r.ms < hi, `${r.ms} ms ${r.err.split('\n')[0]}`);
    } finally { drop(dd); }
  }
  // (6) GoTrue transaction holds the SESSION row while login_v1 runs (opposite lock order): no cycle.
  d = fresh('f6');
  try {
    const gotrue = sqlAsync(d, AUTH, `begin;\n${insSession('1b', MAZER_CLIENT)};\nselect pg_catalog.pg_sleep(1.5);\ncommit;\n`);
    await wait(300);
    const login = await sqlAsync(d, SUPER, `select set_config('request.jwt.claim.sub', '${U('1b')}', false); select mazer.mazer_streak_login_v1('${U('1b')}');`);
    const ga = await gotrue;
    step('(6) sign-in transaction open (hook already wrote the day) while a new build calls login_v1: both succeed, no deadlock, 1/1/today', ga.status === 0 && login.status === 0 && !/deadlock/.test(ga.err + login.err) && rowOf(d, '1b') === `1/1/${today}`, `${login.ms} ms ${login.err.split('\n')[0]}`);
  } finally { drop(d); }
  // (7) function-level settings (what contains the blast radius).
  d = fresh('f7');
  try {
    const cfg = q(d, SUPER, "select array_to_string(proconfig, ';') from pg_proc where oid = 'mazer.mazer_streak_session_login_v1()'::regprocedure").out;
    step('(7) the function carries an empty search_path and lock_timeout=1s', /search_path=""/.test(cfg) && /lock_timeout=1s/.test(cfg), cfg);
    log('(7) NOT covered by the catch-all on purpose: a query cancel from outside (QUERY_CANCELED is not caught by WHEN OTHERS in PL/pgSQL). supabase_auth_admin has no statement_timeout (readback), so only a manual cancel can do it.');
  } finally { drop(d); }
});

// ------------------------------------------------------------------------------------------------- 3. repair pair
await section('repair-pair', [F.repair, F.rollbackRepair, F.apply, F.seed, F.seedRepair, F.preimage, F.postimage, ...BUILD, F.runner], async ({ log, step }) => {
  const seedPlus = join(dir, 'seed-repair-plus-apply.sql');
  writeFileSync(seedPlus, `${lfText(F.seed)}\n${lfText(F.seedRepair)}\n${applySql}\n`);
  const repairText = lfText(F.repair);
  step('repair.sql pins v_expected = 3 exactly once', repairText.split('v_expected constant integer := 3;').length === 2);
  log('## scratch-pg.mjs pair --apply repair.sql --rollback rollback-repair.sql --seed <boards seed + repair seed + apply.sql> --reapply --schemas mazer');
  pairLog(log, step, ['--apply', F.repair, '--rollback', F.rollbackRepair, '--seed', seedPlus, '--reapply', '--schemas', 'mazer']);
  const db = clone('rep');
  try {
    must(fileIn(db, RUNNER, seedPlus), 'seed + apply');
    const before = rowsOf(db);
    const pre = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql before repair: ${pre.out}`);
    step('repair_candidates = 3 (r1 r2 r3; anonymous, Finance, no-client-no-progression, pre-12-27 and an existing row are not)', postCol(pre.out, 'repair_candidates') === '3' && postCol(pre.out, 'audit_present') === '0', pre.out);
    const pre2 = q(db, RUNNER, lfText(F.preimage));
    step('preimage.sql repair_candidates = 3 too (the count the box pins)', preCol(pre2.out, 'repair_candidates') === '3', pre2.out);
    const rep = fileIn(db, RUNNER, F.repair);
    step('verbatim repair.sql runs as postgres and reports rows=3', rep.status === 0 && /MAZER_STREAK_RECEIPT_REPAIR rows=3/.test(rep.err), rep.err.trim().split('\n').pop());
    step('r1: sessions/tokens 12-27, 12-28, 12-30 -> runs 2 and 1 -> current 1, best 2, last 12-30', rowOf(db, '21') === '1/2/2026-12-30', rowOf(db, '21'));
    step('r2: no-client session + progression row, 12-28 -> 1/1/2026-12-28', rowOf(db, '22') === '1/1/2026-12-28', rowOf(db, '22'));
    step('r3: Mazer client 12-29 -> 1/1/2026-12-29', rowOf(db, '23') === '1/1/2026-12-29', rowOf(db, '23'));
    step('skipped: anonymous, Finance, no progression, pre-12-27 -> no rows', ['24', '25', '26', '27'].every((t) => rowOf(db, t) === ''));
    step('create-only: the existing a8 row is untouched', rowOf(db, 'a8') === before.split(' ').find((x) => x.startsWith('a8=')).slice(3).split('/').slice(0, 3).join('/'), rowOf(db, 'a8'));
    const after = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql after repair: ${after.out}`);
    step('after repair: audit present, 0 candidates', postCol(after.out, 'audit_present') === '1' && postCol(after.out, 'repair_candidates') === '0', after.out);
    const again = fileIn(db, RUNNER, F.repair);
    step('second repair refused (ALREADY_RUN)', again.status !== 0 && /MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN/.test(again.err));
    const undo = fileIn(db, RUNNER, F.rollbackRepair);
    step('rollback-repair.sql runs, deleted=3 kept=0', undo.status === 0 && /deleted=3 kept=0/.test(undo.err), undo.err.trim().split('\n').pop());
    step('every streak row equal to before the repair', rowsOf(db) === before);
  } finally { drop(db); }
  // A claimed row and a row that moved on are kept by the undo.
  const dk = clone('repk');
  try {
    must(fileIn(dk, RUNNER, seedPlus), 'seed + apply'); must(fileIn(dk, RUNNER, F.repair), 'repair');
    must(q(dk, SUPER, `update mazer.mazer_streak_states set last_claim_day = '2026-12-29', claimed_coins_total = 10 where user_id = '${U('23')}'`), 'claim');
    must(q(dk, SUPER, `update mazer.mazer_streak_states set current_streak = 2, best_streak = 2, last_play_day = '2026-12-31' where user_id = '${U('22')}'`), 'moved');
    const undo = fileIn(dk, RUNNER, F.rollbackRepair);
    step('undo keeps a claimed row and a row that moved on: deleted=1 kept=2', undo.status === 0 && /deleted=1 kept=2/.test(undo.err), undo.err.trim().split('\n').pop());
  } finally { drop(dk); }
  // Count guard: a different count refuses and writes nothing.
  const dc = clone('repc');
  try {
    must(fileIn(dc, RUNNER, seedPlus), 'seed + apply');
    must(q(dc, SUPER, `insert into auth.sessions (id, user_id, created_at, updated_at, oauth_client_id) values (gen_random_uuid(), '${U('26')}', timestamptz '2026-12-29 12:00+00', timestamptz '2026-12-29 12:00+00', '${MAZER_CLIENT}')`), 'extra candidate');
    must(q(dc, SUPER, `delete from mazer.mazer_streak_states where user_id = '${U('26')}'`), 'clear any hook row');
    const before = rowsOf(dc);
    const r = fileIn(dc, RUNNER, F.repair);
    step('a 4th candidate appears: repair.sql refuses ROW_COUNT expected=3 got=4, no audit table, no row written', r.status !== 0 && /MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=3 got=4/.test(r.err)
      && q(dc, RUNNER, "select to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null").out === 't' && rowsOf(dc) === before, (r.err || r.out).trim().split('\n')[0]);
  } finally { drop(dc); }
  // Needs the apply first.
  const dn = clone('repn');
  try {
    must(fileIn(dn, RUNNER, F.seed), 'seed');
    const r = fileIn(dn, RUNNER, F.repair);
    step('repair.sql before apply.sql refuses NEEDS_APPLY', r.status !== 0 && /MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY/.test(r.err));
  } finally { drop(dn); }
});

// ------------------------------------------------------------------------------------------------- 4. cost
const COST_N = 2000;
await section('cost', [F.apply, F.seed, F.seedLogin, ...BUILD, F.runner], async ({ log, step }) => {
  const d = clone('cost');
  try {
    must(fileIn(d, RUNNER, seedBoth), 'seed'); must(fileIn(d, RUNNER, F.apply), 'apply');
    must(signIn(d, '11'), 'first sign-in of the day');
    // Steady state: the account already holds today; every refresh is the fast-exit path.
    const sess = '10000000-0000-0000-0000-000000000011';
    const loopMs = (on) => {
      const r = q(d, AUTH, `do $c$ declare t0 timestamptz := clock_timestamp(); begin for i in 1..${COST_N} loop update auth.sessions set refreshed_at = (clock_timestamp() at time zone 'utc') + (i || ' seconds')::interval where id = '${sess}'; end loop; raise notice 'COST_MS %', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1); end $c$`);
      const m = /COST_MS ([0-9.]+)/.exec(r.err);
      if (r.status !== 0 || !m) throw new Error(`cost loop (${on}): ${r.err}`);
      return Number(m[1]);
    };
    const median = (a) => [...a].sort((x, y) => x - y)[1];
    // The runner cannot disable a trigger on auth.sessions (not the owner): the superuser does it for the timing only.
    const off = []; const on = [];
    for (let i = 0; i < 3; i += 1) {
      must(q(d, SUPER, 'alter table auth.sessions disable trigger mazer_streak_session_login_after_refresh'), 'disable');
      off.push(loopMs('off'));
      must(q(d, SUPER, 'alter table auth.sessions enable trigger mazer_streak_session_login_after_refresh'), 'enable');
      on.push(loopMs('on'));
    }
    const perOff = median(off) / COST_N; const perOn = median(on) / COST_N;
    log(`cost: ${COST_N} token refreshes x 3 runs; trigger off ms ${off.join(', ')}; trigger on ms ${on.join(', ')}`);
    log(`cost: median per refresh off ${perOff.toFixed(4)} ms, on ${perOn.toFixed(4)} ms, delta ${(perOn - perOff).toFixed(4)} ms`);
    step('the hook adds under 1 ms per token refresh (median, steady state: the account already holds today)', perOn - perOff < 1, `${(perOn - perOff).toFixed(4)} ms`);
    step('streak row unchanged by the timed refreshes', rowOf(d, '11') === `1/1/${today}`, rowOf(d, '11'));
  } finally { drop(d); }
});

const allOk = results.every(([, ok]) => ok);
console.log(`### apply.sql function body md5 (LF): ${fileMd5}`);
console.log(`PG17 RESULT: ${allOk ? 'PASS' : 'FAIL'} (${results.map(([s, ok]) => `${s}=${ok ? 'PASS' : 'FAIL'}`).join(', ')})`);
process.exit(allOk ? 0 : 1);
