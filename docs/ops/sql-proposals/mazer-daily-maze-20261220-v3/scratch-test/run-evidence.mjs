#!/usr/bin/env node
// Re-runs every PG17 scratch evidence log of this proposal (MAZER-CHAL-001, daily maze) on a NEW scratch cluster and
// writes each log with `### tested_file=<path> sha256=<hash> (LF-normalised)` headers for every file it ran, so a log can
// never claim a file it did not test. Scratch only: scripts/db-scratch/scratch-pg.mjs creates a throwaway cluster on
// 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never connects anywhere else.
//
//   node docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/scratch-test/run-evidence.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--only pair,check,extra,aborts,mutants,concurrency,e2e] [--keep]
//
// Run from the repo root. Without --keep the cluster is destroyed at the end. Exit 1 when any section fails.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-daily-maze-20261220-v3';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'),
  rollback: P('rollback.sql'),
  seed: P('scratch-test/pg17/seed.sql'),
  check: P('scratch-test/pg17/check.sql'),
  appStub: P('scratch-test/pg17/app-stub.sql'),
  stubSuper: P('scratch-test/pg17/stub-super.sql'),
  runner: P('scratch-test/run-evidence.mjs'),
  submit: 'supabase/functions/mazer-daily-submit/submit.ts',
  core: 'src/legacy-runtime/dailyMazeCore.ts',
  verify: 'supabase/functions/mazer-daily-submit/verify.ts',
};
// v2 (paid retry): apply.sql requires the coin ledger, the streak claim and the S10 streak payout applied first. The REAL
// files are applied in apply order when the template database is built (after the app stub).
const PREREQ = [
  'docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-claim-20261219/apply.sql',
  'docs/ops/sql-proposals/mazer-streak-payout-20261219/apply.sql',
];
const OUT = (name) => join(ROOT, REL, 'scratch-test', 'pg17', name);
const SCRATCH = join(ROOT, 'scripts', 'db-scratch', 'scratch-pg.mjs');
const PG_BIN = process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin';
const SUPER = 'scratch_super';
const RUNNER = 'postgres';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.dir || !args.port) { console.error('usage: run-evidence.mjs --dir <new dir under C:\\ATLAS\\tmp> --port <n> [--only a,b] [--keep]'); process.exit(2); }
const dir = resolve(args.dir);
const port = String(args.port);
const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;

const lf = (buf) => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = (rel) => createHash('sha256').update(lf(readFileSync(join(ROOT, rel)))).digest('hex');
const header = (files) => files.map((f) => `### tested_file=${f} sha256=${sha(f)} (LF-normalised)`).join('\n') + '\n';
const psqlExe = join(PG_BIN, 'psql.exe');
const base = (db, role) => ['-X', '-h', '127.0.0.1', '-p', port, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1'];
const env = { ...process.env, PGCLIENTENCODING: 'UTF8', PGTZ: 'UTC' };

// psql with stdout + stderr merged in order into an open log fd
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
function fileIn(db, role, rel) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', rel], { env, encoding: 'utf8' }); return { status: r.status, out: r.stdout || '', err: r.stderr || '' }; }
function sqlIn(db, role, sql) { const r = spawnSync(psqlExe, [...base(db, role), '-q', '-f', '-'], { env, encoding: 'utf8', input: sql }); return { status: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }; }
const firstErr = (r) => (r.err.split('\n').find((l) => /ERROR|FATAL/.test(l)) || r.err.split('\n')[0] || '').trim();

const results = [];
function section(name, files, fn) {
  if (only && !only.has(name)) return;
  const path = OUT(`run-pg17-${name}.txt`);
  const fd = openSync(path, 'w');
  writeFileSync(fd, header(files));
  const lines = [];
  const log = (s) => { lines.push(s); writeFileSync(fd, `${s}\n`); };
  let ok = true;
  const step = (label, pass, detail = '') => { if (!pass) ok = false; log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`); };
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
  const extras = [F.appStub, ...PREREQ].flatMap((f) => ['--extra', f]);
  console.log(sh('build', ['--dir', dir, '--extra-super', F.stubSuper, ...extras]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}`);
const BUILD = [F.stubSuper, F.appStub, ...PREREQ];

// ------------------------------------------------------------------------------------------------- 1. pair
section('pair', [F.apply, F.rollback, F.seed, F.check, ...BUILD, F.runner], ({ log, step }) => {
  log(`## ${version}; runner role postgres (rolsuper,rolbypassrls = ${runnerRole})`);
  log('## scratch-pg.mjs pair --apply --rollback --seed --check --reapply --schemas mazer');
  const r = spawnSync(process.execPath, [SCRATCH, 'pair', '--dir', dir, '--apply', F.apply, '--rollback', F.rollback, '--seed', F.seed, '--check', F.check, '--reapply', '--schemas', 'mazer'], { encoding: 'utf8' });
  for (const l of (r.stdout || '').trimEnd().split('\n')) log(l);
  step('pair exits 0', r.status === 0, r.status === 0 ? '' : (r.stderr || '').trim().split('\n')[0]);
});

// ------------------------------------------------------------------------------------------------- 2. check (full output)
section('check', [F.apply, F.seed, F.check, ...BUILD, F.runner], ({ fd, log, step }) => {
  const db = clone('chk');
  try {
    log('## seed + apply as postgres, then check.sql as postgres (psql output, stdout and stderr in order)');
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    const status = psqlLog(fd, db, RUNNER, ['-f', F.check]);
    step('check.sql exits 0 (every CHECK_PASS reached, rolled back at the end)', status === 0);
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 3. extra (rollback keeps rows)
section('extra', [F.apply, F.rollback, F.seed, ...BUILD, F.runner], ({ fd, log, step }) => {
  const db = clone('ext');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    log('## extra: rollback keeps a table that holds player rows');
    psqlLog(fd, db, RUNNER, ['-c', "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false), (mazer.mazer_daily_start_v1('00000000-0000-0000-0000-0000000000a1', mazer.mazer_daily_today_v1(), 2))->>'status' as status"]);
    step('rollback with rows kept runs clean', psqlLog(fd, db, RUNNER, ['-f', F.rollback]) === 0);
    const left = q(db, RUNNER, "select coalesce(to_regclass('mazer.mazer_daily_attempts')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_daily_salts')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_daily_bad_words')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_daily_tries')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_coin_spends')::text,'-')||'|'||(select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%')").out;
    log(`kept: ${left}`);
    step('player-row tables kept (empty spends kept by the tries FK), empty bad-word table dropped, 0 daily functions left', left === 'mazer.mazer_daily_attempts|mazer.mazer_daily_salts|-|mazer.mazer_daily_tries|mazer.mazer_coin_spends|0', left);
    log('## rollback again (idempotent)');
    step('second rollback runs clean', psqlLog(fd, db, RUNNER, ['-f', F.rollback]) === 0);
    log('## re-apply with kept rows must refuse (no silent merge into old rows)');
    const again = fileIn(db, RUNNER, F.apply);
    log(firstErr(again));
    step('re-apply refuses with MAZER_DAILY_PREIMAGE_TABLE_EXISTS', again.status !== 0 && /MAZER_DAILY_PREIMAGE_TABLE_EXISTS/.test(again.err));
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 4. aborts
const ABORT_CASES = [
  ['pre-created attempts table', 'create table mazer.mazer_daily_attempts (x int);', /MAZER_DAILY_PREIMAGE/],
  ['existing mazer_daily_* function', 'create function mazer.mazer_daily_today_v1() returns date language sql as $$ select current_date $$;', /MAZER_DAILY_PREIMAGE/],
  ['mazer_profiles.leaderboard_hidden missing', 'alter table mazer.mazer_profiles drop column leaderboard_hidden;', /MAZER_DAILY_PREIMAGE/],
  ['mazer_profiles.username missing', 'alter table mazer.mazer_profiles drop column username;', /MAZER_DAILY_PREIMAGE/],
  // S10 not applied: the live coin balance function is not the S10 body (md5 differs), or it is missing altogether.
  ['S10 not applied (mazer_coin_state_v1 body differs)', "do $s10$ declare d text; begin select pg_get_functiondef(p.oid) into d from pg_proc p where p.oid = 'mazer.mazer_coin_state_v1(uuid)'::regprocedure; execute replace(d, 'AS $function$', E'AS $function$ -- not S10\\n'); end $s10$;", /MAZER_DAILY_PREIMAGE_COIN_BALANCE_NOT_S10/],
  ['S10 not applied (mazer_coin_state_v1 missing)', 'drop function mazer.mazer_coin_state_v1(uuid);', /MAZER_DAILY_PREIMAGE_COIN_BALANCE_NOT_S10/],
];
// postcondition mutants: the apply text with one leaking grant appended before COMMIT; the postcondition must refuse
const POST_CASES = [
  ['salts select granted to service_role', 'grant select on mazer.mazer_daily_salts to service_role;'],
  ['helper ranked_v1 execute granted to authenticated', 'grant execute on function mazer.mazer_daily_ranked_v1(date) to authenticated;'],
  ['insert on attempts granted to authenticated', 'grant insert on mazer.mazer_daily_attempts to authenticated;'],
  ['a policy on attempts', 'create policy p on mazer.mazer_daily_attempts for select to authenticated using (true);'],
];
function injectBeforePostcondition(sql, extra) {
  const marker = sql.search(/^-- 9\. Postcondition/m);
  if (marker === -1) throw new Error('apply.sql has no "-- 9. Postcondition" marker line');
  return `${sql.slice(0, marker)}${extra}\n${sql.slice(marker)}`;
}
section('aborts', [F.apply, F.seed, ...BUILD, F.runner], ({ log, step }) => {
  const applySql = lf(readFileSync(join(ROOT, F.apply))).toString('utf8');
  for (const [label, pre, want] of ABORT_CASES) {
    const db = clone('abt');
    try {
      must(fileIn(db, RUNNER, F.seed), 'seed');
      must(sqlIn(db, SUPER, pre), `pre ${label}`);
      const r = fileIn(db, RUNNER, F.apply);
      const fns = q(db, RUNNER, "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%'").out;
      step(`preflight aborts: ${label}`, r.status !== 0 && want.test(r.err), firstErr(r));
      step(`  ... and leaves nothing behind (daily functions = ${label.startsWith('existing') ? 1 : 0})`, fns === (label.startsWith('existing') ? '1' : '0'), `functions=${fns}`);
    } finally { drop(db); }
  }
  for (const [label, extra] of POST_CASES) {
    const db = clone('pst');
    try {
      must(fileIn(db, RUNNER, F.seed), 'seed');
      const r = sqlIn(db, RUNNER, injectBeforePostcondition(applySql, extra));
      const left = q(db, RUNNER, "select coalesce(to_regclass('mazer.mazer_daily_attempts')::text,'none')").out;
      step(`postcondition refuses: ${label}`, r.status !== 0 && /MAZER_DAILY_POSTCONDITION/.test(r.err) && left === 'none', `${firstErr(r)} (table after: ${left})`);
    } finally { drop(db); }
  }
  // guarded rollback: refuses against a state that is not the v3 one (retry_v1 gone = an older apply), then runs once v3 is whole
  {
    const gdb = clone('rbg');
    try {
      must(fileIn(gdb, RUNNER, F.seed), 'seed'); must(fileIn(gdb, RUNNER, F.apply), 'apply');
      must(sqlIn(gdb, SUPER, 'drop function mazer.mazer_daily_retry_v1(uuid, date, integer, uuid);'), 'simulate an older state');
      const before = q(gdb, RUNNER, "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%'").out;
      const rb = fileIn(gdb, RUNNER, F.rollback);
      const after = q(gdb, RUNNER, "select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%'").out;
      step('rollback refuses a state that is not v3 (retry_v1 missing) and drops nothing', rb.status !== 0 && /MAZER_DAILY_ROLLBACK_STATE_MISMATCH/.test(rb.err) && before === after, `${firstErr(rb)} (functions ${before} -> ${after})`);
    } finally { drop(gdb); }
  }
  // widened default privileges: the real apply must still pass its postcondition AND leave clients with nothing
  const db = clone('dfp');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed');
    must(sqlIn(db, SUPER, [
      'alter default privileges for role postgres in schema mazer grant all on tables to anon, authenticated, service_role;',
      'alter default privileges for role postgres in schema mazer grant all on functions to anon, authenticated, service_role;',
      'alter default privileges for role postgres grant all on functions to public;',
    ].join('\n')), 'widen default privileges');
    const r = fileIn(db, RUNNER, F.apply);
    step('real apply passes under widened default privileges', r.status === 0, firstErr(r));
    const leak = q(db, RUNNER, `select string_agg(x, ', ') from (
      select r || ' ' || t as x from unnest(array['anon','authenticated']) r,
        unnest(array['mazer.mazer_daily_salts','mazer.mazer_daily_attempts','mazer.mazer_daily_bad_words']) t
      where has_table_privilege(r, t, 'select,insert,update,delete,truncate,references,trigger')
      union all
      select 'service_role write ' || t from unnest(array['mazer.mazer_daily_salts','mazer.mazer_daily_attempts','mazer.mazer_daily_bad_words']) t
      where has_table_privilege('service_role', t, 'insert,update,delete,truncate,references,trigger')
      union all
      select 'service_role select mazer.mazer_daily_salts' where has_table_privilege('service_role', 'mazer.mazer_daily_salts', 'select')
      union all
      select 'policy ' || polname from pg_policy where polrelid in ('mazer.mazer_daily_salts'::regclass, 'mazer.mazer_daily_attempts'::regclass, 'mazer.mazer_daily_bad_words'::regclass)
      union all
      select r || ' ' || f from unnest(array['anon','authenticated']) r,
        unnest(array['mazer.mazer_daily_record_v1(uuid,date,integer,text,text,integer,boolean,text,text)','mazer.mazer_daily_replay_context_v1(uuid,date)',
          'mazer.mazer_daily_ranked_v1(date)','mazer.mazer_daily_outcome_v1(uuid,date,integer)','mazer.mazer_daily_public_name_v1(uuid,text)']) f
      where has_function_privilege(r, f, 'execute')) s`).out;
    step('no client table privilege and no server-only function execute after the widened apply', leak === '', leak || 'none');
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 5. mutants (check must catch)
const MUTANTS = [
  ['rank band coins changed (50 -> 40)', /c_rank_band_coins constant integer\[\] := array\[50,/, (m) => m.replace('[50,', '[40,')],
  ['paid retry: spendable-coins check removed', /when v_spendable < c_retry_cost_coins then 'not-enough-coins'/, () => "when false then 'not-enough-coins'"],
  ['paid retry: per-day cap removed', /when v_day\.current_try >= 1 \+ c_max_paid_retries then 'retry-cap'/, () => "when false then 'retry-cap'"],
  ['best try comparison reversed (a slower try replaces the best)', /\(v_server_ms < v_row\.server_ms or/, () => '(v_server_ms > v_row.server_ms or'],
  ['rank_eligible condition removed from ranked_v1', /and a\.rank_eligible/, () => 'and true'],
  ['streak fix-up loop removed', /v_next := p_day \+ 1;\s*loop[\s\S]*?end loop;/, () => '-- streak fix-up removed by mutant'],
  ['streak cap removed', /least\(c_coins_streak_max, /g, () => 'greatest(0, '],
  // review round 2, P2-1: a settled day recomputing ranks among the not-hidden rows (a hide after the settle shifts them)
  ['frozen ranks recomputed live among not-hidden rows', /a\.rank_final, true,/,
    () => '(pg_catalog.row_number() over (partition by coalesce(p.leaderboard_hidden, true) order by a.server_ms, a.moves, a.finished_at, a.user_id))::integer, true,'],
  ['hidden-now frozen rows kept on the public list', /filter \(where r\.shown and /, () => 'filter (where '],
  // round 3 (Zac 2026-12-19): ties share a rank on the score alone, also across a settle batch boundary
  ['ties split by row_number (no shared rank)', /pg_catalog\.rank\(\) over \(order by a\.server_ms\)/,
    () => 'pg_catalog.row_number() over (order by a.server_ms, a.moves, a.finished_at, a.user_id)'],
  ['moves made part of the ranked score', /pg_catalog\.rank\(\) over \(order by a\.server_ms\)/,
    () => 'pg_catalog.rank() over (order by a.server_ms, a.moves)'],
  ['tie with the last frozen group not kept across a batch boundary', /case when a\.server_ms = b\.last_ms then b\.last_rank/,
    () => 'case when false then b.last_rank'],
  // round 4 (owner pick Q1): the account gate must be caught from either side
  ['account age condition removed from the rank gate', /u\.created_at <= v_now - c_min_account_age/, () => 'true'],
  ['rank gate switched off (c_rank_gate_on := false)', /c_rank_gate_on constant boolean := true;/, () => 'c_rank_gate_on constant boolean := false;'],
  ['confirmed address condition removed from the rank gate', /u\.email_confirmed_at is not null and u\.created_at/, () => 'true and u.created_at'],
  ['near-floor review flag never written', /review_flag = case when v_server_ms < v_moves \* c_review_ms_per_move then 'near-floor' end/,
    () => 'review_flag = null'],
];
section('mutants', [F.apply, F.seed, F.check, ...BUILD, F.runner], ({ log, step }) => {
  const applySql = lf(readFileSync(join(ROOT, F.apply))).toString('utf8');
  for (const [label, pattern, edit] of MUTANTS) {
    const m = applySql.match(pattern);
    if (!m) { step(`mutant applies: ${label}`, false, `pattern ${pattern} not found in apply.sql`); continue; }
    const mutated = applySql.replace(pattern, edit(m[0]));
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

// ------------------------------------------------------------------------------------------------- 6. concurrency (committed data)
function session(db, sql) {
  return new Promise((done) => {
    const t0 = Date.now();
    const c = spawn(psqlExe, [...base(db, RUNNER), '-q', '-A', '-t', '-f', '-'], { env });
    let out = ''; let err = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (status) => done({ status, out: out.replace(/\r/g, '').trim(), err: err.replace(/\r/g, '').trim(), ms: Date.now() - t0 }));
    c.stdin.end(sql);
  });
}
const U = (t) => `00000000-0000-0000-0000-0000000000${t}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits until another session of `db` is running a statement containing `marker` (pg_stat_activity, read as the
// super role), so a test never depends on how fast psql starts.
async function waitActive(db, marker, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = q('postgres', SUPER, `select count(*) from pg_stat_activity where datname = '${db}' and state = 'active' and pid <> pg_backend_pid() and query like '%${marker}%'`);
    if (r.status === 0 && r.out !== '0') return true;
    await sleep(25);
  }
  return false;
}
const GEN = (prefix, g) => `('00000000-0000-0000-${prefix}-' || lpad(to_hex(${g}), 12, '0'))::uuid`;
// n committed, rank-eligible finishers of the day `ago` days back; finisher g has server time (30 + g) s, so live rank g
function seedDay(db, prefix, n, ago) {
  must(sqlIn(db, SUPER, `
    insert into auth.users (id) select ${GEN(prefix, 'g')} from generate_series(1, ${n}) g;
    insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden)
      select ${GEN(prefix, 'g')}, 'p${prefix}_' || g, false from generate_series(1, ${n}) g;
    insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
      move_list, switch_lit, streak, coins_finish, rank_eligible, best_try)
      select ${GEN(prefix, 'g')}, mazer.mazer_daily_today_v1() - ${ago}, 1, 'finished',
        now() - make_interval(days => ${ago}), now() - make_interval(days => ${ago}) + make_interval(secs => 30 + g), (30 + g) * 1000, 10,
        'UUUUURRRRR', false, 1, 10, true, 1 from generate_series(1, ${n}) g;`), `seed day -${ago}`);
}
const stateSql = (t) => `select set_config('request.jwt.claim.sub','${t}',false) is not null;
      select (mazer.mazer_daily_state_v1('${t}'))->>'coinsTotal';`;
// One mazer_daily_state_v1 call per loop by an account that still has an unsettled row on the day, each under the
// live authenticator statement_timeout (8s), until the day is fully frozen. Returns every call's time.
function drain(db, day, max = 40) {
  const calls = [];
  for (let i = 0; i < max; i += 1) {
    const who = q(db, RUNNER, `select user_id from mazer.mazer_daily_attempts where day = ${day} and status = 'finished' and not rank_settled order by user_id limit 1`).out;
    if (!who) break;
    const t = sqlIn(db, RUNNER, `\\timing on\nset statement_timeout = '8s';\n${stateSql(who)}`);
    const ms = Number(([...t.out.matchAll(/Time: ([\d.]+) ms/g)].pop() || [])[1]);
    calls.push({ ms, status: t.status, err: firstErr(t) });
  }
  return calls;
}
const rankSummary = (db, day) => q(db, RUNNER, `select count(*) filter (where rank_final is not null)||'|'||count(distinct rank_final)||'|'||
  coalesce(max(rank_final), 0)||'|'||count(*)||'|'||count(*) filter (where coins_rank > 0)||'|'||count(*) filter (where not rank_settled)
  from mazer.mazer_daily_attempts where day = ${day} and status = 'finished'`).out;

// Streak race (review round 2, P3-3): day D-1 and day D of one account are recorded at the same time. The first
// recorder holds its transaction 1 s; the second starts while it sleeps. Returns the streaks of D-2, D-1, D.
async function streakRace(db, t, yesterdayFirst) {
  must(sqlIn(db, SUPER, `
    insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
      move_list, switch_lit, streak, coins_finish, coins_streak, rank_settled, best_try)
      values ('${U(t)}', mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
        now() - interval '2 days' + interval '1 minute', 60000, 4, 'RRRR', false, 3, 10, 4, true, 1);
    insert into mazer.mazer_daily_attempts (user_id, day, maze_version, started_at) values
      ('${U(t)}', mazer.mazer_daily_today_v1() - 1, 2, now() - interval '20 minutes'),
      ('${U(t)}', mazer.mazer_daily_today_v1(), 2, now() - interval '1 minute');
    insert into mazer.mazer_daily_tries (user_id, day, try_no, started_at) values
      ('${U(t)}', mazer.mazer_daily_today_v1() - 1, 1, now() - interval '20 minutes'),
      ('${U(t)}', mazer.mazer_daily_today_v1(), 1, now() - interval '1 minute');`), `race rows ${t}`);
  const rec = (ago) => `select (mazer.mazer_daily_record_v1('${U(t)}', mazer.mazer_daily_today_v1() - ${ago}, 1, '0123456789abcdef', 'RRRR', 1000, false, 'verified', null))->>'streak';`;
  const [first, second] = yesterdayFirst ? [1, 0] : [0, 1];
  const marker = `pg_sleep(1.0${yesterdayFirst ? 1 : 2})`;
  const a = session(db, `begin; ${rec(first)} select ${marker}; commit;`);
  const seen = await waitActive(db, marker);
  const b = session(db, `begin; ${rec(second)} commit;`);
  const [ra, rb] = await Promise.all([a, b]);
  const rows = q(db, RUNNER, `select string_agg(streak::text, ',' order by day) from mazer.mazer_daily_attempts
    where user_id = '${U(t)}' and day >= mazer.mazer_daily_today_v1() - 2`).out;
  return { seen, ok: ra.status === 0 && rb.status === 0 && !ra.err && !rb.err, err: `${ra.err} ${rb.err}`.trim(), rows, waitMs: rb.ms };
}
// Double retry race (paid retry): two concurrent mazer_daily_retry_v1 calls on ONE balance of exactly one retry (5 coins).
// The first holds its transaction ~1 s after the call; the second starts while it sleeps. `sameId`: both carry one
// request id (a double tap / network retry: the second must be the replay of the first, one spend); otherwise two request
// ids (two devices: exactly one buys the try, the other is refused for coins). Returns what both saw and what is stored.
const RETRY_COINS = 5;
async function retryRace(db, t, sameId) {
  const uid = U(t);
  must(sqlIn(db, SUPER, `
    insert into auth.users (id) values ('${uid}');
    insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden) values ('${uid}', 'rr_${t}', false);
    insert into mazer.mazer_coin_events (user_id, event_id, kind, amount, level)
      select '${uid}', 'L' || (1000 + g) || ':0:0', 'grant', 1, 1000 + g from generate_series(1, ${RETRY_COINS}) g;`), `retry race setup ${t}`);
  must(sqlIn(db, RUNNER, `select set_config('request.jwt.claim.sub','${uid}',false) is not null;
    select (mazer.mazer_daily_start_v1('${uid}', mazer.mazer_daily_today_v1(), 2))->>'status';`), `retry race start ${t}`);
  const idA = '00000000-0000-4000-8000-0000000000a1';
  const idB = sameId ? idA : '00000000-0000-4000-8000-0000000000b2';
  const call = (id) => `select set_config('request.jwt.claim.sub','${uid}',false) is not null;
    select (mazer.mazer_daily_retry_v1('${uid}', mazer.mazer_daily_today_v1(), 2, '${id}'))::text;`;
  const marker = `pg_sleep(1.0${sameId ? 3 : 4})`;
  const a = session(db, `begin; ${call(idA)} select ${marker}; commit;`);
  const seen = await waitActive(db, marker);
  const b = session(db, `begin; ${call(idB)} commit;`);
  const [ra, rb] = await Promise.all([a, b]);
  const parse = (r) => { try { return JSON.parse(r.out.split('\n').filter(Boolean).pop()); } catch { return null; } };
  const ja = parse(ra); const jb = parse(rb);
  const stored = q(db, RUNNER, `select (select count(*) from mazer.mazer_coin_spends where user_id = '${uid}')||'|'||
    (select current_try from mazer.mazer_daily_attempts where user_id = '${uid}' and day = mazer.mazer_daily_today_v1())||'|'||
    (select count(*) from mazer.mazer_daily_tries where user_id = '${uid}' and day = mazer.mazer_daily_today_v1())`).out;
  return { seen, ja, jb, errs: `${ra.err} ${rb.err}`.trim(), stored, waitMs: rb.ms };
}
// Same id: both ok, both answer try 2, exactly one of them is the replay, one spend row, current try 2, two tries.
const sameIdHolds = (r) => !!(r.ja && r.jb && r.ja.ok === true && r.jb.ok === true && r.ja.tryNo === 2 && r.jb.tryNo === 2
  && r.jb.replayed === true && r.ja.replayed === false && r.stored === '1|2|2' && !r.errs);
// Two ids: exactly one buys try 2, the other is refused 'not-enough-coins' (writes nothing), one spend, current try 2.
const twoIdsHold = (r) => !!(r.ja && r.jb && r.ja.ok === true && r.ja.tryNo === 2 && r.jb.ok === false && r.jb.reason === 'not-enough-coins'
  && r.stored === '1|2|2' && !r.errs);
const RETRY_MUTANTS = [
  ['spend lock removed', /(-- The account's spend lock[\s\S]*?)perform pg_catalog\.pg_advisory_xact_lock\([^;]*;/, '$1'],
  ['request-id idempotency removed', /(from mazer\.mazer_coin_spends s where s\.user_id = v_user_id) and s\.request_id = p_request_id;/, '$1 and false;'],
];
const RACE_MUTANT =[/(where a\.user_id = p_user_id and a\.day = p_day - 1)\s*for update;/, '$1;'];

async function concurrency({ log, step }) {
  const db = clone('cnc');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    // closed day D = today - 2 with N + 2 committed, rank-eligible finishers (A first, B second)
    const N = Number(args.finishers ?? 6000);
    const BATCH = 2000;
    seedDay(db, '0001', N, 2);
    must(sqlIn(db, SUPER, `insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible, best_try)
        values ('${U('a1')}', mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
          now() - interval '2 days' + interval '20 seconds', 20000, 10, 'UUUUURRRRR', false, 1, 10, true, 1),
               ('${U('b2')}', mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
          now() - interval '2 days' + interval '25 seconds', 25000, 10, 'UUUUURRRRR', false, 1, 10, true, 1);`), 'seed A and B');
    const D2 = 'mazer.mazer_daily_today_v1() - 2';
    log(`## closed day (today-2) with ${N + 2} committed finishers, statistics NOT refreshed (a new day is unknown to the planner)`);
    log(`## A. two sessions call mazer_daily_state_v1 at once: S1 freezes the first batch (${BATCH} rows), then holds its transaction 0.71 s; S2 starts while S1 sleeps`);
    const s1 = session(db, `begin; ${stateSql(U('a1'))} select round(extract(epoch from clock_timestamp() - now()) * 1000); select pg_sleep(0.71); commit;`);
    const seenA = await waitActive(db, 'pg_sleep(0.71)');
    const s2 = session(db, `begin; ${stateSql(U('b2'))} commit;`);
    const [r1, r2] = await Promise.all([s1, s2]);
    const o1 = r1.out.split('\n'); const o2 = r2.out.split('\n');
    log(`S1 status=${r1.status} wall=${r1.ms} ms coinsTotal=${o1[1]} first batch=${o1[2]} ms ${r1.err}`);
    log(`S2 status=${r2.status} wall=${r2.ms} ms coinsTotal=${o2[1]} (started while S1 slept: ${seenA}) ${r2.err}`);
    step('both sessions succeed, no deadlock (40P01) and no lock timeout (55P03)', r1.status === 0 && r2.status === 0 && !/40P01|55P03|deadlock|lock timeout/i.test(r1.err + r2.err));
    step(`cold-statistics first batch stays linear: ${BATCH} rows under 0.5 ms per row`, Number(o1[2]) < BATCH * 0.5, `${o1[2]} ms`);
    step('S2 queued behind S1 (advisory lock held until S1 commit) and then saw its own row frozen', seenA && r2.ms >= 500 && o2[1] === '40', `${r2.ms} ms, B coins ${o2[1]} = 10 finish + 30 rank 2`);
    step('S1 coins = 10 finish + 50 rank 1', o1[1] === '60', o1[1]);
    const afterA = rankSummary(db, D2);
    log(`after A (ranked|distinct ranks|max rank|finishers|paid|unsettled): ${afterA}`);
    step(`each call froze one batch: ${2 * BATCH} rows frozen, ${N + 2 - 2 * BATCH} left for later calls`, afterA === `${2 * BATCH}|${2 * BATCH}|${2 * BATCH}|${N + 2}|100|${N + 2 - 2 * BATCH}`, afterA);
    const restA = drain(db, D2);
    log(`drain: ${restA.length} more calls, ${restA.map((c) => `${c.ms} ms`).join(', ')}`);
    step(`the next calls finish the day (${Math.ceil((N + 2) / BATCH)} calls in all), each one ok`, 2 + restA.length === Math.ceil((N + 2) / BATCH) && restA.every((c) => c.status === 0 && !c.err), restA.map((c) => c.err).filter(Boolean).join(' / '));
    const ranks = rankSummary(db, D2);
    const a1 = q(db, RUNNER, `select rank_final||'|'||coins_rank from mazer.mazer_daily_attempts where user_id='${U('a1')}' and day=${D2}`).out;
    log(`settled (ranked|distinct ranks|max rank|finishers|paid|unsettled): ${ranks}; A rank|coins ${a1}`);
    step('day frozen once for every finisher: ranks 1..N each given once, top 100 paid, A rank 1 paid 50', ranks === `${N + 2}|${N + 2}|${N + 2}|${N + 2}|100|0` && a1 === '1|50', ranks);

    log('## B. the advisory lock holder outlives lock_timeout (1 s in mazer_daily_state_v1): the waiter skips the day instead of failing');
    must(sqlIn(db, SUPER, `insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible, best_try) values
        ('${U('a1')}', mazer.mazer_daily_today_v1() - 3, 1, 'finished', now() - interval '3 days', now() - interval '3 days' + interval '20 seconds', 20000, 10, 'UUUUURRRRR', false, 1, 10, true, 1),
        ('${U('b2')}', mazer.mazer_daily_today_v1() - 3, 1, 'finished', now() - interval '3 days', now() - interval '3 days' + interval '25 seconds', 25000, 10, 'UUUUURRRRR', false, 1, 10, true, 1);`), 'day today-3');
    const h1 = session(db, `begin; ${stateSql(U('a1'))} select pg_sleep(4.01); commit;`);
    const seenB = await waitActive(db, 'pg_sleep(4.01)');
    const h2 = session(db, `begin; ${stateSql(U('b2'))} commit;`);
    const [k1, k2] = await Promise.all([h1, h2]);
    const after = q(db, RUNNER, `select set_config('request.jwt.claim.sub','${U('b2')}',false) is not null, (mazer.mazer_daily_state_v1('${U('b2')}'))->>'coinsTotal'`).out;
    log(`holder status=${k1.status} wall=${k1.ms} ms; waiter status=${k2.status} wall=${k2.ms} ms coinsTotal=${k2.out.split('\n')[1]} ${k2.err}; waiter next call: ${after}`);
    step('waiter returns ok after about 1 s with no error and without the unsettled rank coins', seenB && k2.status === 0 && !k2.err && k2.ms >= 900 && k2.ms < 2500 && k2.out.split('\n')[1] === '50', `${k2.ms} ms, coins ${k2.out.split('\n')[1]} (40 + 10 finish of today-3)`);
    step('next call sees the day the holder settled (+30 rank 2)', after.endsWith('|80'), after);

    log('## B2. a ROW lock held past lock_timeout during the settle (a record retry holding a row): the day is skipped, not the call failed');
    must(sqlIn(db, SUPER, `insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible, best_try) values
        ('${U('a1')}', mazer.mazer_daily_today_v1() - 5, 1, 'finished', now() - interval '5 days', now() - interval '5 days' + interval '20 seconds', 20000, 10, 'UUUUURRRRR', false, 1, 10, true, 1),
        ('${U('b2')}', mazer.mazer_daily_today_v1() - 5, 1, 'finished', now() - interval '5 days', now() - interval '5 days' + interval '25 seconds', 25000, 10, 'UUUUURRRRR', false, 1, 10, true, 1);`), 'day today-5');
    const holder = session(db, `begin; select 1 from mazer.mazer_daily_attempts where user_id = '${U('b2')}' and day = mazer.mazer_daily_today_v1() - 5 for update; select pg_sleep(3.01); commit;`);
    const seenB2 = await waitActive(db, 'pg_sleep(3.01)');
    const w = await session(db, `begin; ${stateSql(U('a1'))} commit;`);
    const mid = q(db, RUNNER, `select string_agg(coalesce(rank_final::text, '-') || ':' || rank_settled, ',' order by user_id) from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1() - 5`).out;
    log(`row-lock waiter status=${w.status} wall=${w.ms} ms ${w.err}; day rows (rank:settled) ${mid}`);
    step('the call returns ok after about 1 s and the whole batch of that day is undone (no half-frozen day)', seenB2 && w.status === 0 && !w.err && w.ms >= 900 && w.ms < 2500 && mid === '-:false,-:false', `${w.ms} ms, ${mid}`);
    await holder;
    must(q(db, RUNNER, `select set_config('request.jwt.claim.sub','${U('a1')}',false) is not null, mazer.mazer_daily_state_v1('${U('a1')}') is not null`), 'state after the row lock');
    const done5 = q(db, RUNNER, `select string_agg(rank_final || ':' || coins_rank, ',' order by user_id) from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1() - 5`).out;
    step('after the row lock is gone the next call freezes the day (A 1:50, B 2:30)', done5 === '1:50,2:30', done5);

    log(`## C. cost at scale: a closed day (today-6) with 26000 finishers, cold statistics, every call under statement_timeout 8s (authenticator, read live 2026-11-26)`);
    seedDay(db, '0002', 26000, 6);
    const D6 = 'mazer.mazer_daily_today_v1() - 6';
    const first = drain(db, D6, 1);
    log(`first call: ${first.map((c) => `${c.ms} ms`).join(', ')}; then hide the account at frozen rank 1500 and the one at live rank 10000`);
    must(q(db, SUPER, `update mazer.mazer_profiles set leaderboard_hidden = true where user_id in (${GEN('0002', 1500)}, ${GEN('0002', 10000)})`), 'hide two');
    const rest = drain(db, D6);
    const all = [...first, ...rest];
    const maxMs = Math.max(...all.map((c) => c.ms));
    log(`calls: ${all.length}; times ${all.map((c) => Math.round(c.ms)).join(', ')} ms; max ${maxMs} ms`);
    step(`26000 finishers frozen in ${Math.ceil(25999 / BATCH)} calls, every call ok under statement_timeout 8s`, all.length === Math.ceil(25999 / BATCH) && all.every((c) => c.status === 0 && !c.err), all.map((c) => c.err).filter(Boolean).join(' / '));
    step('every call stays under 1500 ms (one batch of at most 2000 rows; the old single call needed about 0.3 ms x 26000 = 7.8 s)', maxMs < 1500, `max ${maxMs} ms`);
    const r6 = rankSummary(db, D6);
    const kept = q(db, RUNNER, `select string_agg(coalesce(rank_final::text, '-') || ':' || coins_rank, ',' order by server_ms) from mazer.mazer_daily_attempts
      where day = ${D6} and user_id in (${GEN('0002', 1500)}, ${GEN('0002', 10000)}, ${GEN('0002', 10001)})`).out;
    log(`ranked|distinct|max|finishers|paid|unsettled: ${r6}; rank:coins of #1500 (hidden after freeze), #10000 (hidden before), #10001: ${kept}`);
    step('hide between batches: ranks 1..25999 each given once, the frozen #1500 keeps rank 1500, the unfrozen #10000 is unranked, #10001 moves up to 10000', r6 === '25999|25999|25999|26000|100|0' && kept === '1500:0,-:0,10000:0', `${r6}; ${kept}`);
    const lb6 = JSON.parse(q(db, RUNNER, `select set_config('request.jwt.claim.sub','',false) is not null, mazer.mazer_daily_leaderboard_v1(${D6})`).out.split('|')[1] || '{}');
    step('the board of that day: settled, 25999 ranked, top 100 = ranks 1..100', lb6.settled === true && lb6.finishers === 25999 && lb6.top?.length === 100 && lb6.top[0].rank === 1 && lb6.top[99].rank === 100, `settled=${lb6.settled} finishers=${lb6.finishers}`);
    const first6 = q(db, RUNNER, `select ${GEN('0002', 1)}`).out;
    const again = sqlIn(db, RUNNER, `\\timing on\n${stateSql(first6)}`);
    log(`(second call on a settled day: ${([...again.out.matchAll(/Time: ([\d.]+) ms/g)].pop() || [])[1]} ms)`);
    const probe = sqlIn(db, RUNNER, `create function pg_temp.slow() returns void language sql set statement_timeout = '60s' as $$ select pg_sleep(1.5) $$;\nset statement_timeout = '1s';\nselect pg_temp.slow();`);
    step('a function-level statement_timeout does NOT extend the running statement (why the settle caps its work instead)', probe.status !== 0 && /statement timeout/i.test(probe.err), firstErr(probe));

    log('## D. streak race: day D-1 and day D of one account recorded at the same time (the previous day row is locked first)');
    const yFirst = await streakRace(db, 'c3', true);
    log(`D-1 first, D while it is open: ${JSON.stringify(yFirst)}`);
    step('D-1 recorded first, D during its transaction: D waits and counts streak 5 (D-2 3, D-1 4, D 5)', yFirst.seen && yFirst.ok && yFirst.rows === '3,4,5' && yFirst.waitMs >= 500, `${yFirst.rows}, D waited ${yFirst.waitMs} ms ${yFirst.err}`);
    const tFirst = await streakRace(db, 'e5', false);
    log(`D first, D-1 while it is open: ${JSON.stringify(tFirst)}`);
    step('D recorded first, D-1 during its transaction: the fix-up re-counts D to 5, no deadlock', tFirst.seen && tFirst.ok && tFirst.rows === '3,4,5', `${tFirst.rows} ${tFirst.err}`);
    const mdb = clone('rmu');
    try {
      must(fileIn(mdb, RUNNER, F.seed), 'seed mutant');
      const mutated = lf(readFileSync(join(ROOT, F.apply))).toString('utf8').replace(RACE_MUTANT[0], RACE_MUTANT[1]);
      const ma = sqlIn(mdb, RUNNER, mutated);
      const mrace = ma.status === 0 && mutated.includes('p_day - 1;') ? await streakRace(mdb, 'c3', true) : { rows: `mutant did not apply: ${firstErr(ma)}` };
      log(`mutant without the previous-day lock: ${JSON.stringify(mrace)}`);
      step('the race test catches a missing previous-day lock (mutant ends at streak 1 for D)', mrace.rows === '3,4,1', mrace.rows);
    } finally { drop(mdb); }

    log('## two record_v1 calls for the same finished try at once (Edge retry race)');
    must(sqlIn(db, RUNNER, `select set_config('request.jwt.claim.sub','${U('f6')}',false); select mazer.mazer_daily_start_v1('${U('f6')}', mazer.mazer_daily_today_v1(), 2);
      update mazer.mazer_daily_attempts set started_at = now() - interval '2 minutes' where user_id='${U('f6')}' and day = mazer.mazer_daily_today_v1();
      update mazer.mazer_daily_tries set started_at = now() - interval '2 minutes' where user_id='${U('f6')}' and day = mazer.mazer_daily_today_v1();`), 'start f6');
    const rec = `select mazer.mazer_daily_record_v1('${U('f6')}', mazer.mazer_daily_today_v1(), 1, '0123456789abcdef', 'UUUUURRRRRDDDDD', 90000, false, 'verified', null);`;
    const [a, b] = await Promise.all([session(db, rec), session(db, rec)]);
    log(`R1 status=${a.status} ${a.out} ${a.err}`); log(`R2 status=${b.status} ${b.out} ${b.err}`);
    const ja = JSON.parse(a.out || '{}'); const jb = JSON.parse(b.out || '{}');
    step('both record calls succeed and return the same stored outcome', a.status === 0 && b.status === 0 && ja.status === 'finished' && jb.status === 'finished' && ja.serverMs === jb.serverMs && ja.coinsFinish === jb.coinsFinish);
    const rows = q(db, RUNNER, `select count(*) from mazer.mazer_daily_attempts where user_id='${U('f6')}' and day = mazer.mazer_daily_today_v1()`).out;
    step('one attempt row only', rows === '1', rows);

    // T. Ties across the batch cap (round 3, Zac 2026-12-19): 4500 finishers in 3-way ties (rows 3k-2..3k share
    // server_ms, competition rank 3k-2). Row 2000 is the middle of the tie group 1999..2001, so the first batch of 2000
    // freezes two of its three rows; the third must still get rank 1999 from the next batch.
    log('## T. 4500 finishers in 3-way ties; the 2000-row batch cap splits the tie group at ranks 1999-2001');
    const DT = 'mazer.mazer_daily_today_v1() - 9';
    must(sqlIn(db, SUPER, `
      insert into auth.users (id) select ${GEN('0009', 'g')} from generate_series(1, 4500) g;
      insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden)
        select ${GEN('0009', 'g')}, 'p0009_' || g, false from generate_series(1, 4500) g;
      insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible, best_try)
        select ${GEN('0009', 'g')}, ${DT}, 1, 'finished', now() - interval '9 days',
          now() - interval '9 days' + make_interval(secs => g), (30 + (g + 2) / 3) * 1000, 10,
          'UUUUURRRRR', false, 1, 10, true, 1 from generate_series(1, 4500) g;`), 'seed tie day');
    const firstT = q(db, RUNNER, `select user_id from mazer.mazer_daily_attempts where day = ${DT} order by user_id limit 1`).out;
    must(sqlIn(db, RUNNER, `set statement_timeout = '8s';\n${stateSql(firstT)}`), 'tie day first batch');
    const afterOne = q(db, RUNNER, `select (select count(*) from mazer.mazer_daily_attempts where day = ${DT} and rank_settled)
      ||'|'||(select count(*) from mazer.mazer_daily_attempts where day = ${DT} and server_ms = (30 + 667) * 1000 and rank_settled)
      ||'|'||(select min(rank_value) from mazer.mazer_daily_ranked_v1(${DT}) where not frozen)`).out;
    log(`after the first batch: frozen | frozen rows of the split tie group | best live rank = ${afterOne}`);
    step('first batch stops inside the tie: 2000 frozen, 2 of 3 rows of the group frozen, the third still ranks 1999', afterOne === '2000|2|1999', afterOne);
    const tieCalls = drain(db, DT);
    log(`drain: ${tieCalls.length} more calls, ${tieCalls.map((c) => c.ms.toFixed(0)).join(', ')} ms`);
    const tieCheck = q(db, RUNNER, `select count(*) filter (where z.rank_final is distinct from z.r)||'|'||count(distinct z.rank_final)||'|'||
        count(*) filter (where z.rank_final = 1999)||'|'||count(*) filter (where z.coins_rank > 0)||'|'||count(*) filter (where not z.rank_settled)
      from (select a.rank_final, a.coins_rank, a.rank_settled, rank() over (order by a.server_ms) as r
            from mazer.mazer_daily_attempts a where a.day = ${DT} and a.status = 'finished') z`).out;
    log(`ranks wrong | distinct ranks | rows at rank 1999 | paid rows | unsettled = ${tieCheck}`);
    // 1500 tie groups; ranks 1..100 = 34 groups (rank 100 = group 34) = 102 paid rows (a tie at 100 pays all three).
    step('every row frozen at its competition rank; the split group shares 1999; 1500 ranks; 102 paid (tie at 100 pays all 3)',
      tieCheck === '0|1500|3|102|0' && tieCalls.every((c) => c.status === 0), tieCheck);

    log('## concurrent first starts of a NEW day by 8 players: one salt, everyone gets it');
    must(q(db, SUPER, 'delete from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1(); delete from mazer.mazer_daily_salts'), 'clear today');
    const tails = ['a1', 'b2', 'c3', 'e5', 'f6', 'a1', 'b2', 'c3'];
    const starts = await Promise.all(tails.map((t) => session(db, `select set_config('request.jwt.claim.sub','${U(t)}',false) is not null;
      select (mazer.mazer_daily_start_v1('${U(t)}', mazer.mazer_daily_today_v1(), 2))->>'salt';`)));
    const salts = new Set(starts.map((s) => s.out.split('\n').pop()));
    log(`statuses ${starts.map((s) => s.status).join(',')}; distinct salts returned: ${[...salts].join(',')}; errors: ${starts.map((s) => s.err).filter(Boolean).join(' / ') || 'none'}`);
    const saltRows = q(db, RUNNER, 'select count(*) from mazer.mazer_daily_salts').out;
    step('all starts succeed, one salt row, one salt returned to all', starts.every((s) => s.status === 0) && salts.size === 1 && saltRows === '1', `salt rows ${saltRows}`);

    // R. Double paid retry on one balance (exactly one retry affordable)
    log(`## R1. two retry_v1 calls at once, SAME request id (double tap): the second is the replay, one spend, one new try (balance ${RETRY_COINS} coins = one retry)`);
    const r1x = await retryRace(db, 'd1', true);
    log(`first=${JSON.stringify(r1x.ja)} second=${JSON.stringify(r1x.jb)} started while first held: ${r1x.seen}, second waited ${r1x.waitMs} ms; stored spends|current try|tries = ${r1x.stored}; errors: ${r1x.errs || 'none'}`);
    step('same request id: both ok, both answer try 2, the second is the replay, exactly one spend, no error', r1x.seen && sameIdHolds(r1x) && r1x.waitMs >= 500, r1x.stored);
    log('## R2. two retry_v1 calls at once, DIFFERENT request ids (two devices), one retry affordable: one buys, one is refused for coins');
    const r2x = await retryRace(db, 'd2', false);
    log(`first=${JSON.stringify(r2x.ja)} second=${JSON.stringify(r2x.jb)} started while first held: ${r2x.seen}, second waited ${r2x.waitMs} ms; stored spends|current try|tries = ${r2x.stored}; errors: ${r2x.errs || 'none'}`);
    step('different request ids: exactly one retry bought (try 2), the other refused not-enough-coins, one spend, current try 2', r2x.seen && twoIdsHold(r2x) && r2x.waitMs >= 500, r2x.stored);
    // The race tests must kill the matching mutants (same apply.sql with one protection removed, fresh database each).
    const applyText = lf(readFileSync(join(ROOT, F.apply))).toString('utf8');
    for (const [label, pattern, repl] of RETRY_MUTANTS) {
      const m = applyText.match(pattern);
      if (!m) { step(`retry race mutant applies: ${label}`, false, `pattern ${pattern} not found in apply.sql`); continue; }
      const mdb = clone('rrm');
      try {
        must(fileIn(mdb, RUNNER, F.seed), 'seed retry mutant');
        const ma = sqlIn(mdb, RUNNER, applyText.replace(pattern, repl));
        if (ma.status !== 0) { step(`retry race mutant applies: ${label}`, false, firstErr(ma)); continue; }
        const mr = await retryRace(mdb, 'd1', true);
        log(`mutant "${label}": first=${JSON.stringify(mr.ja)} second=${JSON.stringify(mr.jb)} stored ${mr.stored} errors: ${mr.errs || 'none'}`);
        step(`the same-id race test catches the mutant: ${label}`, !sameIdHolds(mr), mr.stored);
      } finally { drop(mdb); }
    }
  } finally { drop(db); }
}

// ------------------------------------------------------------------------------------------------- 7. e2e (real submit.ts)
function e2e({ log, step }) {
  const db = clone('e2e');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    const driver = join(ROOT, REL, 'scratch-test', 'e2e-submit.ts');
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', driver, '--port', port, '--db', db, '--psql', psqlExe],
      { encoding: 'utf8', env, cwd: ROOT, timeout: 120000 });
    for (const l of `${r.stdout || ''}${r.stderr || ''}`.trimEnd().split('\n')) log(l);
    step('e2e driver exits 0', r.status === 0, `exit ${r.status}`);
  } finally { drop(db); }
}

if (!only || only.has('concurrency')) {
  const path = OUT('run-pg17-concurrency.txt');
  const fd = openSync(path, 'w'); writeFileSync(fd, header([F.apply, F.seed, ...BUILD, F.runner]));
  let ok = true;
  const log = (s) => writeFileSync(fd, `${s}\n`);
  const step = (label, pass, detail = '') => { if (!pass) ok = false; log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`); };
  try { await concurrency({ log, step }); } catch (e) { ok = false; log(`FAIL  section crashed: ${e.message}`); }
  log(`SECTION concurrency: ${ok ? 'PASS' : 'FAIL'}`); closeSync(fd); results.push(['concurrency', ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  concurrency -> ${relative(ROOT, path)}`);
}
section('e2e', [F.apply, F.seed, F.submit, F.verify, F.core, P('scratch-test/e2e-submit.ts'), ...BUILD, F.runner], e2e);

if (!args.keep) console.log(sh('destroy', ['--dir', dir]).trim());
const bad = results.filter(([, ok]) => !ok);
console.log(bad.length ? `run-evidence FAILED: ${bad.map(([s]) => s).join(', ')}` : `run-evidence PASSED (${results.length} sections)`);
process.exit(bad.length ? 1 : 0);
