#!/usr/bin/env node
// PG17 scratch evidence for mazer-streak-receipt-login-20261229 (MAZER-SQL-CHANGE-PROCESS rule 1), adapted from
// mazer-streak-login-20261227/scratch-test/pg17/run-pg17.mjs. Scratch only: scripts/db-scratch/scratch-pg.mjs creates a
// throwaway cluster on 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never
// connects anywhere else. Applier = the non-superuser `postgres` role, as in production (it owns both tables there).
//
//   node docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/scratch-test/pg17/run-pg17.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port>
//
// Run from the repo root. Each log starts with `### tested_file=<path> sha256=<hash> (LF-normalised)`.
// Sections:
//   pair         scratch-pg.mjs pair apply.sql / rollback.sql (boards seed, second apply refused, catalog equal after
//                rollback) + a clone: preimage, apply, receipts written as `authenticated`, md5 = file body, postimage.
//   repair-pair  scratch-pg.mjs pair repair.sql / rollback-repair.sql on (boards seed + missed receipts + apply.sql) + a
//                clone: rows after repair as designed, every streak row equal to before after rollback-repair.
//                repair.sql pins v_expected = 0 (the live count); this seed has 2 candidates, so the pair runs a copy
//                with v_expected = 2 written to --dir (its sha256 is logged) and the verbatim file must refuse with
//                ROW_COUNT expected=0 got=2 and leave no audit table.
// The template also holds the two live completion RPCs (extracted verbatim from the 20260828153000 migration; their
// md5(prosrc) = the apply.sql lock-order guard values), so the guard passes on the faithful shape and a drifted
// complete_level body is refused with PREIMAGE_LOCK_MD5.
// NOT exercised here: lock waits between two sessions (repair uses the same share-row-exclusive lock as the 12-27
// backfill, whose concurrency run is mazer-streak-login-20261227/scratch-test/pg17/run-pg17-concurrency.txt).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-streak-receipt-login-20261229';
const BOARDS = 'docs/ops/sql-proposals/mazer-boards-20261219';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'),
  rollback: P('rollback.sql'),
  repair: P('repair.sql'),
  rollbackRepair: P('rollback-repair.sql'),
  preimage: P('preimage.sql'),
  postimage: P('postimage-readback.sql'),
  standinSuper: P('scratch-test/pg17/standin-auth-super.sql'),
  standinReceipts: P('scratch-test/pg17/standin-receipts.sql'),
  seedReceipts: P('scratch-test/pg17/seed-receipts.sql'),
  runner: P('scratch-test/pg17/run-pg17.mjs'),
  seed: `${BOARDS}/scratch-test/pg17/seed.sql`,
  appStub: `${BOARDS}/scratch-test/pg17/app-stub.sql`,
  stubSuper: `${BOARDS}/scratch-test/pg17/stub-super.sql`,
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
const COMPLETION = 'supabase/migrations/20260828153000_mazer_maze_seed_unsigned32_widen.sql';
// The two completion RPCs, verbatim from the migration (create function .. \n$$;), for the lock-order guard.
const completionFns = () => {
  const t = readFileSync(join(process.cwd(), COMPLETION), 'utf8').replace(/\r\n/g, '\n');
  return ['mazer.mazer_complete_level(', 'mazer.mazer_complete_ai_level('].map((name) => {
    const s0 = t.indexOf(`create function ${name}`);
    if (s0 < 0) throw new Error(`no ${name} in ${COMPLETION}`);
    return t.slice(s0, t.indexOf('\n$$;', s0) + 4);
  }).join('\n\n') + '\n';
};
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
const rowsOf = (db) => q(db, RUNNER, "select coalesce(string_agg(right(user_id::text, 2) || '=' || current_streak || '/' || best_streak || '/' || last_play_day || '/' || coalesce(last_claim_day::text, '-') || '/' || claimed_coins_total, ' ' order by user_id), '') from mazer.mazer_streak_states").out;
const rowOf = (db, t) => q(db, RUNNER, `select current_streak || '/' || best_streak || '/' || last_play_day from mazer.mazer_streak_states where user_id = '${U(t)}'`).out;
// A client-role receipt: the superuser takes the authenticated role, like PostgREST does for a signed-in request.
const clientReceipt = (db, t) => q(db, SUPER, `set role authenticated; insert into mazer.mazer_cycle_receipts (user_id) values ('${U(t)}');`);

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
if (!existsSync(join(dir, 'scratch.json'))) {
  console.log(sh('init', ['--dir', dir, '--port', port]).trim());
  const lockFns = join(dir, 'completion-fns.sql');
  writeFileSync(lockFns, completionFns());
  const extras = [F.appStub, ...PREREQ, F.standinReceipts, lockFns].flatMap((f) => ['--extra', f]);
  console.log(sh('build', ['--dir', dir, '--extra-super', F.stubSuper, '--extra-super', F.standinSuper, ...extras]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}`);
const BUILD = [F.stubSuper, F.standinSuper, F.appStub, ...PREREQ, F.standinReceipts, COMPLETION];
// postimage-readback.sql columns, in order.
const POST = ['present', 'enabled', 'definer', 'fn_md5', 'client_exec', 'login_md5', 'audit_present', 'repair_candidates', 'missed_today', 'receipts_today'];
const col = (out, name) => out.split('|')[POST.indexOf(name)];
const applySql = lfText(F.apply);
const bodyAt = applySql.indexOf('as $$') + 5;
const fileMd5 = createHash('md5').update(applySql.slice(bodyAt, applySql.indexOf('$$;', bodyAt)), 'utf8').digest('hex');
const today = q('postgres', SUPER, "select (timezone('utc', now()))::date::text").out;

// ------------------------------------------------------------------------------------------------- 1. pair
await section('pair', [F.apply, F.rollback, F.seed, F.preimage, F.postimage, ...BUILD, F.runner], async ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole}); new dir, port ${port}; UTC today ${today}`);
  step('applier postgres is not a superuser', runnerRole.startsWith('false'), runnerRole);
  log('## scratch-pg.mjs pair --apply apply.sql --rollback rollback.sql --seed <boards seed> --reapply --schemas mazer');
  pairLog(log, step, ['--apply', F.apply, '--rollback', F.rollback, '--seed', F.seed, '--reapply', '--schemas', 'mazer']);
  const db = clone('chk');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed');
    must(q(db, SUPER, `update auth.users set is_anonymous = true where id = '${U('d4')}'`), 'mark d4 anonymous');
    const pre = q(db, RUNNER, lfText(F.preimage));
    log(`preimage.sql: ${pre.out || pre.err}`);
    step('preimage.sql runs as postgres; login md5 = guard; function + hook absent; 1 user trigger', pre.status === 0
      && pre.out.startsWith(`${LOGIN_MD5}|t|t|1|t|`), pre.out);
    step('preimage.sql lock_bodies_match = 5 (both completion RPCs, play, claim, coin sync at the guard md5s)', pre.out.split('|').at(-1) === '5', pre.out.split('|').at(-1));
    must(fileIn(db, RUNNER, F.apply), 'apply');
    const md5 = q(db, RUNNER, "select md5(prosrc) from pg_proc where oid = 'mazer.mazer_streak_receipt_login_v1()'::regprocedure").out;
    step('md5(prosrc) = the apply.sql body (LF)', md5 === fileMd5, `${md5} vs ${fileMd5}`);
    step('trigger function owner is postgres (non-superuser definer)', q(db, RUNNER, "select r.rolname from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = 'mazer.mazer_streak_receipt_login_v1()'::regprocedure").out === 'postgres');
    let r = clientReceipt(db, 'f6');
    step('a client-role receipt for an account with no streak row -> 1/1/today', r.status === 0 && rowOf(db, 'f6') === `1/1/${today}`, r.err || rowOf(db, 'f6'));
    r = clientReceipt(db, 'f6');
    step('a second receipt the same UTC day changes nothing', r.status === 0 && rowOf(db, 'f6') === `1/1/${today}`);
    r = clientReceipt(db, 'a8');
    step('existing row 50/50 last 2026-12-18 -> gap -> 1/50/today (best kept)', r.status === 0 && rowOf(db, 'a8') === `1/50/${today}`, rowOf(db, 'a8'));
    r = clientReceipt(db, 'd4');
    step('anonymous account: receipt accepted, no streak row', r.status === 0 && rowOf(db, 'd4') === '', r.err || rowOf(db, 'd4'));
    r = q(db, SUPER, `insert into mazer.mazer_cycle_receipts (user_id) values ('${U('77')}')`);
    step('a failing streak upsert (no auth user) never fails the receipt, warns', r.status === 0 && /mazer_streak_receipt_login_v1 skipped/.test(r.err), r.err.split('\n')[0]);
    r = q(db, SUPER, "set role authenticated; select mazer.mazer_streak_receipt_login_v1()");
    step('authenticated cannot call the trigger function', r.status !== 0 && /permission denied/.test(r.err), r.err.split('\n')[0]);
    const post = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql: ${post.out || post.err}`);
    step('postimage-readback.sql: present, enabled O, definer, md5 = file, no client exec, login unchanged', post.status === 0
      && post.out.startsWith(`t|O|t|${fileMd5}|f|${LOGIN_MD5}|0|`), post.out);
    step('postimage missed_today = 0 with receipts_today > 0 (every signed-in receipt today has its streak day)',
      col(post.out, 'missed_today') === '0' && Number(col(post.out, 'receipts_today')) > 0, post.out);
  } finally { drop(db); }
  // Guard on a drifted login body: the apply must refuse and leave the catalog as it was.
  const dg = clone('drift');
  try {
    must(fileIn(dg, RUNNER, F.seed), 'seed');
    must(q(dg, SUPER, "do $d$ declare v text; begin v := pg_catalog.pg_get_functiondef('mazer.mazer_streak_login_v1(uuid)'::regprocedure); "
      + "v := pg_catalog.regexp_replace(v, '\\$function\\$', E'$function$\\n-- drift', ''); execute v; end $d$"), 'drift the login body');
    const drifted = q(dg, RUNNER, "select md5(prosrc) from pg_proc where oid = 'mazer.mazer_streak_login_v1(uuid)'::regprocedure").out;
    step('login body drifted for the guard test', drifted !== LOGIN_MD5 && drifted.length === 32, drifted);
    const before = q(dg, RUNNER, "select count(*) from pg_trigger where tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not tgisinternal").out;
    const r = fileIn(dg, RUNNER, F.apply);
    step('apply refuses a drifted login body with PREIMAGE_LOGIN_MD5', r.status !== 0 && /MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5/.test(r.err), (r.err || r.out).split('\n')[0]);
    const after = q(dg, RUNNER, "select (to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null)::text || '|' || (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not tgisinternal)").out;
    step('after the refusal: no trigger function, user trigger count unchanged', after === `true|${before}`, `${after} (before ${before})`);
    must(clientReceipt(dg, 'f6'), 'receipt without the trigger');
    const post = q(dg, RUNNER, lfText(F.postimage));
    step('postimage missed_today counts a receipt with no streak day (the check fires)', post.status === 0
      && col(post.out, 'missed_today') === '1' && col(post.out, 'receipts_today') === '1', post.out);
  } finally { drop(dg); }
  // Lock-order guard on a drifted completion body: the apply must refuse and leave the catalog as it was.
  const dl = clone('lockdrift');
  try {
    must(fileIn(dl, RUNNER, F.seed), 'seed');
    const sig = 'mazer.mazer_complete_level(bigint,uuid,text,bigint,integer,uuid,text,integer,text,timestamp with time zone,jsonb)';
    must(q(dl, SUPER, `do $d$ declare v text; begin v := pg_catalog.pg_get_functiondef('${sig}'::regprocedure); `
      + "v := pg_catalog.regexp_replace(v, '\\$function\\$', E'$function$\\n-- drift', ''); execute v; end $d$"), 'drift the complete_level body');
    const drifted = q(dl, RUNNER, `select md5(prosrc) from pg_proc where oid = '${sig}'::regprocedure`).out;
    step('complete_level body drifted for the lock guard test', drifted !== 'd129e05890030950a57f886cda01f836' && drifted.length === 32, drifted);
    const before = q(dl, RUNNER, "select count(*) from pg_trigger where tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not tgisinternal").out;
    const r = fileIn(dl, RUNNER, F.apply);
    step('apply refuses a drifted completion body with PREIMAGE_LOCK_MD5', r.status !== 0 && /MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOCK_MD5/.test(r.err), (r.err || r.out).split('\n')[0]);
    const after = q(dl, RUNNER, "select (to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null)::text || '|' || (select count(*) from pg_trigger where tgrelid = 'mazer.mazer_cycle_receipts'::regclass and not tgisinternal)").out;
    step('after the lock refusal: no trigger function, user trigger count unchanged', after === `true|${before}`, `${after} (before ${before})`);
  } finally { drop(dl); }
});

// ------------------------------------------------------------------------------------------------- 2. repair pair
await section('repair-pair', [F.repair, F.rollbackRepair, F.apply, F.seed, F.seedReceipts, F.preimage, F.postimage, ...BUILD, F.runner], async ({ log, step }) => {
  const seedPlus = join(dir, 'seed-receipts-plus-apply.sql');
  writeFileSync(seedPlus, `${lfText(F.seed)}\n${lfText(F.seedReceipts)}\n${applySql}\n`);
  // repair.sql pins v_expected = 0 (the live count at the saved readback); this seed has 2 candidates.
  const repairText = lfText(F.repair);
  const pin = 'v_expected constant integer := 0;';
  step('repair.sql pins v_expected = 0 exactly once', repairText.split(pin).length === 2);
  const repair2 = join(dir, 'repair-v_expected-2.sql');
  writeFileSync(repair2, repairText.replace(pin, 'v_expected constant integer := 2;'));
  log(`## repair copy for this seed: ${repair2} sha256=${createHash('sha256').update(readFileSync(repair2)).digest('hex')} (repair.sql with v_expected 0 -> 2, nothing else)`);
  log(`## UTC today ${today}; seed = boards seed + scratch-test/pg17/seed-receipts.sql + apply.sql (missed receipt days)`);
  log('## scratch-pg.mjs pair --apply <repair copy, v_expected 2> --rollback rollback-repair.sql --seed <seed + receipts + apply> --reapply --schemas mazer');
  pairLog(log, step, ['--apply', repair2, '--rollback', F.rollbackRepair, '--seed', seedPlus, '--reapply', '--schemas', 'mazer']);
  const db = clone('rep');
  try {
    // seed-receipts.sql updates auth.users (owned by supabase_auth_admin; postgres has update there, as in production).
    must(fileIn(db, RUNNER, seedPlus), 'seed + receipts + apply');
    const before = rowsOf(db);
    log(`rows before repair: ${before}`);
    const pre = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql before repair: ${pre.out}`);
    step('repair_candidates = 2 (c3 no row, a8 stale; d4 anonymous and e5 before 12-27 excluded); missed_today = 2 (c3, a8 seeded before the apply)',
      [col(pre.out, 'audit_present'), col(pre.out, 'repair_candidates'), col(pre.out, 'missed_today')].join('|') === '0|2|2', pre.out);
    const verbatim = fileIn(db, RUNNER, F.repair);
    step('verbatim repair.sql (v_expected 0) refuses ROW_COUNT expected=0 got=2', verbatim.status !== 0
      && /MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=0 got=2/.test(verbatim.err), (verbatim.err || verbatim.out).trim().split('\n')[0]);
    step('after the refusal: no audit table, every streak row unchanged', q(db, RUNNER, "select to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null").out === 't'
      && rowsOf(db) === before);
    const rep = fileIn(db, RUNNER, repair2);
    step('repair copy (v_expected 2) runs as postgres, reports rows=2', rep.status === 0 && /MAZER_STREAK_RECEIPT_REPAIR rows=2/.test(rep.err), rep.err.trim().split('\n').pop());
    step('c3: no row, receipts yesterday + today -> 2/2/today', rowOf(db, 'c3') === `2/2/${today}`, rowOf(db, 'c3'));
    step('a8: 50/50 last 2026-12-18, receipt today -> 1/50/today', rowOf(db, 'a8') === `1/50/${today}`, rowOf(db, 'a8'));
    step('d4 (anonymous) and e5 (receipt before 12-27): still no row', rowOf(db, 'd4') === '' && rowOf(db, 'e5') === '');
    const after = q(db, RUNNER, lfText(F.postimage));
    log(`postimage-readback.sql after repair: ${after.out}`);
    step('after repair: audit present, 0 candidates, missed_today 0',
      [col(after.out, 'audit_present'), col(after.out, 'repair_candidates'), col(after.out, 'missed_today')].join('|') === '1|0|0', after.out);
    const again = fileIn(db, RUNNER, repair2);
    step('second repair refused', again.status !== 0 && /MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN/.test(again.err));
    const undo = fileIn(db, RUNNER, F.rollbackRepair);
    step('rollback-repair.sql runs, deleted=1 restored=1 kept=0', undo.status === 0 && /deleted=1 restored=1 kept=0/.test(undo.err), undo.err.trim().split('\n').pop());
    const back = rowsOf(db);
    log(`rows after rollback-repair: ${back}`);
    step('every streak row equal to before the repair', back === before);
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 3. cost + concurrency
// Cost: N single-row receipt inserts in one plpgsql loop, trigger disabled vs enabled, for an account whose streak row
// already holds today (the steady state: every level after the first of the UTC day). Median of 3 runs each.
// Concurrency: two psql sessions on the same account, the sign-in call and a receipt insert, each held open in turn.
const COST_N = 2000;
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
await section('cost-concurrency', [F.apply, F.seed, ...BUILD, F.runner], async ({ log, step }) => {
  const loopMs = (db) => {
    const r = q(db, SUPER, `do $c$ declare t0 timestamptz := clock_timestamp(); begin for i in 1..${COST_N} loop `
      + `insert into mazer.mazer_cycle_receipts (user_id) values ('${U('f6')}'); end loop; `
      + `raise notice 'COST_MS %', round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 1); end $c$`);
    const m = /COST_MS ([0-9.]+)/.exec(r.err);
    if (r.status !== 0 || !m) throw new Error(`cost loop: ${r.err}`);
    return Number(m[1]);
  };
  const median = (a) => [...a].sort((x, y) => x - y)[1];
  let db = clone('cost');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    must(clientReceipt(db, 'f6'), 'first receipt of the day');
    step('f6 holds today before timing', rowOf(db, 'f6') === `1/1/${today}`, rowOf(db, 'f6'));
    const off = []; const on = [];
    for (let i = 0; i < 3; i += 1) {
      must(q(db, SUPER, 'alter table mazer.mazer_cycle_receipts disable trigger mazer_streak_receipt_login_after_insert'), 'disable');
      off.push(loopMs(db));
      must(q(db, SUPER, 'alter table mazer.mazer_cycle_receipts enable trigger mazer_streak_receipt_login_after_insert'), 'enable');
      on.push(loopMs(db));
    }
    const perOff = median(off) / COST_N; const perOn = median(on) / COST_N;
    log(`cost: ${COST_N} receipts x 3 runs; trigger off ms ${off.join(', ')}; trigger on ms ${on.join(', ')}`);
    log(`cost: median per receipt off ${perOff.toFixed(4)} ms, on ${perOn.toFixed(4)} ms, delta ${(perOn - perOff).toFixed(4)} ms`);
    step('trigger adds under 1 ms per receipt (median, steady state)', perOn - perOff < 1, `${(perOn - perOff).toFixed(4)} ms`);
    step('streak row unchanged by the timed receipts', rowOf(db, 'f6') === `1/1/${today}`, rowOf(db, 'f6'));
  } finally { drop(db); }

  const loginSql = (t, holdS) => `begin;\nselect set_config('request.jwt.claim.sub', '${U(t)}', true);\n`
    + `select mazer.mazer_streak_login_v1('${U(t)}')->>'currentStreak';\n${holdS ? `select pg_catalog.pg_sleep(${holdS});\n` : ''}commit;\n`;
  const receiptSql = (t, holdS) => `begin;\nset local role authenticated;\ninsert into mazer.mazer_cycle_receipts (user_id) values ('${U(t)}');\n`
    + `${holdS ? `select pg_catalog.pg_sleep(${holdS});\n` : ''}commit;\n`;
  const firstErr = (r) => (r.err.split('\n').find((x) => /ERROR|WARNING/.test(x)) ?? '');
  const runPair = async (tag, firstSql, secondSql) => {
    const d = clone(tag);
    try {
      must(fileIn(d, RUNNER, F.seed), 'seed'); must(fileIn(d, RUNNER, F.apply), 'apply');
      const a = sqlAsync(d, SUPER, firstSql);
      await wait(400);
      const b = sqlAsync(d, SUPER, secondSql);
      const [ra, rb] = await Promise.all([a, b]);
      const receipts = q(d, RUNNER, `select count(*) from mazer.mazer_cycle_receipts where user_id = '${U('f6')}'`).out;
      return { ra, rb, row: rowOf(d, 'f6'), receipts };
    } finally { drop(d); }
  };
  let p = await runPair('cc', loginSql('f6', 1.5), receiptSql('f6', 0));
  log(`(a) sign-in open 1.5 s first: login status=${p.ra.status} ${p.ra.ms} ms; receipt status=${p.rb.status} ${p.rb.ms} ms ${firstErr(p.rb)}`);
  step('(a) both succeed, no deadlock', p.ra.status === 0 && p.rb.status === 0 && !/deadlock/.test(p.ra.err + p.rb.err), `${firstErr(p.ra)} ${firstErr(p.rb)}`);
  step('(a) the receipt waited for the sign-in (>= 900 ms) and stayed under the 3 s lock timeout', p.rb.ms >= 900 && p.rb.ms < 3000, `${p.rb.ms} ms`);
  step(`(a) end state 1/1/${today}, 1 receipt`, p.row === `1/1/${today}` && p.receipts === '1', `${p.row} receipts=${p.receipts}`);

  p = await runPair('cc', receiptSql('f6', 1.5), loginSql('f6', 0));
  log(`(b) receipt transaction open 1.5 s first: receipt status=${p.ra.status} ${p.ra.ms} ms; login status=${p.rb.status} ${p.rb.ms} ms ${firstErr(p.rb)}`);
  step('(b) both succeed, no deadlock', p.ra.status === 0 && p.rb.status === 0 && !/deadlock/.test(p.ra.err + p.rb.err), `${firstErr(p.ra)} ${firstErr(p.rb)}`);
  step('(b) the sign-in waited for the receipt commit (>= 900 ms)', p.rb.ms >= 900, `${p.rb.ms} ms`);
  step(`(b) end state 1/1/${today}, 1 receipt`, p.row === `1/1/${today}` && p.receipts === '1', `${p.row} receipts=${p.receipts}`);

  p = await runPair('cc', loginSql('f6', 4.5), receiptSql('f6', 0));
  log(`(c) sign-in open 4.5 s first: login status=${p.ra.status} ${p.ra.ms} ms; receipt status=${p.rb.status} ${p.rb.ms} ms ${firstErr(p.rb)}`);
  step('(c) the receipt gives up the streak write at the 3 s lock timeout, warns, and commits', p.rb.status === 0
    && /mazer_streak_receipt_login_v1 skipped/.test(p.rb.err) && /55P03/.test(p.rb.err) && p.rb.ms >= 2900 && p.rb.ms < 4400, `${p.rb.ms} ms ${firstErr(p.rb)}`);
  step(`(c) end state 1/1/${today} from the sign-in, 1 receipt kept`, p.row === `1/1/${today}` && p.receipts === '1', `${p.row} receipts=${p.receipts}`);
});

const allOk = results.every(([, ok]) => ok);
console.log(`### apply.sql function body md5 (LF): ${fileMd5}`);
console.log(`PG17 RESULT: ${allOk ? 'PASS' : 'FAIL'} (${results.map(([s, ok]) => `${s}=${ok ? 'PASS' : 'FAIL'}`).join(', ')})`);
process.exit(allOk ? 0 : 1);
