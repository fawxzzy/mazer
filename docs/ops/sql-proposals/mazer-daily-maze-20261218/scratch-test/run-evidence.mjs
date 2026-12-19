#!/usr/bin/env node
// Re-runs every PG17 scratch evidence log of this proposal (MAZER-CHAL-001, daily maze) on a NEW scratch cluster and
// writes each log with `### tested_file=<path> sha256=<hash> (LF-normalised)` headers for every file it ran, so a log can
// never claim a file it did not test. Scratch only: scripts/db-scratch/scratch-pg.mjs creates a throwaway cluster on
// 127.0.0.1 with trust auth under C:\ATLAS\tmp; this script never reads an env file and never connects anywhere else.
//
//   node docs/ops/sql-proposals/mazer-daily-maze-20261218/scratch-test/run-evidence.mjs \
//     --dir C:\ATLAS\tmp\scratch-pg-<name> --port <free port> [--only pair,check,extra,aborts,mutants,concurrency,e2e] [--keep]
//
// Run from the repo root. Without --keep the cluster is destroyed at the end. Exit 1 when any section fails.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const REL = 'docs/ops/sql-proposals/mazer-daily-maze-20261218';
const P = (f) => `${REL}/${f}`;
const F = {
  apply: P('apply.sql'),
  rollback: P('rollback.sql'),
  seed: P('scratch-test/pg17/seed.sql'),
  check: P('scratch-test/pg17/check.sql'),
  appStub: P('scratch-test/pg17/app-stub.sql'),
  stubSuper: P('scratch-test/pg17/stub-super.sql'),
  runner: P('scratch-test/run-evidence.mjs'),
  submit: P('edge-function/mazer-daily-submit/submit.ts'),
  core: P('edge-function/mazer-daily-submit/dailyMazeCore.ts'),
};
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
  console.log(sh('build', ['--dir', dir, '--extra', F.appStub, '--extra-super', F.stubSuper]).trim());
}
const version = q('postgres', SUPER, 'select version()').out;
const runnerRole = q('postgres', SUPER, "select rolsuper::text||','||rolbypassrls::text from pg_roles where rolname='postgres'").out;
console.log(`cluster: ${version}; runner postgres super,bypassrls=${runnerRole}`);
const BUILD = [F.appStub, F.stubSuper];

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
    psqlLog(fd, db, RUNNER, ['-c', "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false), (mazer.mazer_daily_start_v1('00000000-0000-0000-0000-0000000000a1', mazer.mazer_daily_today_v1(), 1))->>'status' as status"]);
    step('rollback with rows kept runs clean', psqlLog(fd, db, RUNNER, ['-f', F.rollback]) === 0);
    const left = q(db, RUNNER, "select coalesce(to_regclass('mazer.mazer_daily_attempts')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_daily_salts')::text,'-')||'|'||coalesce(to_regclass('mazer.mazer_daily_bad_words')::text,'-')||'|'||(select count(*) from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='mazer' and p.proname like 'mazer_daily%')").out;
    log(`kept: ${left}`);
    step('player-row tables kept, empty bad-word table dropped, 0 daily functions left', left === 'mazer.mazer_daily_attempts|mazer.mazer_daily_salts|-|0', left);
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
        unnest(array['mazer.mazer_daily_record_v1(uuid,date,text,text,integer,boolean,text,text)','mazer.mazer_daily_replay_context_v1(uuid,date)',
          'mazer.mazer_daily_ranked_v1(date)','mazer.mazer_daily_outcome_v1(uuid,date)','mazer.mazer_daily_public_name_v1(uuid,text)']) f
      where has_function_privilege(r, f, 'execute')) s`).out;
    step('no client table privilege and no server-only function execute after the widened apply', leak === '', leak || 'none');
  } finally { drop(db); }
});

// ------------------------------------------------------------------------------------------------- 5. mutants (check must catch)
const MUTANTS = [
  ['rank band coins changed (50 -> 40)', /c_rank_band_coins constant integer\[\] := array\[50,/, (m) => m.replace('[50,', '[40,')],
  ['rank_eligible condition removed from ranked_v1', /and a\.rank_eligible/, () => 'and true'],
  ['streak fix-up loop removed', /v_next := p_day \+ 1;\s*loop[\s\S]*?end loop;/, () => '-- streak fix-up removed by mutant'],
  ['streak cap removed', /least\(c_coins_streak_max, /g, () => 'greatest(0, '],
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
async function concurrency({ log, step }) {
  const db = clone('cnc');
  try {
    must(fileIn(db, RUNNER, F.seed), 'seed'); must(fileIn(db, RUNNER, F.apply), 'apply');
    // closed day D = today - 2 with N finishers, committed, rank_eligible
    const N = Number(args.finishers ?? 6000);
    must(sqlIn(db, SUPER, `
      insert into auth.users (id) select ('00000000-0000-0000-0001-' || lpad(to_hex(g), 12, '0'))::uuid from generate_series(1, ${N}) g;
      insert into mazer.mazer_profiles (user_id, username, leaderboard_hidden)
        select ('00000000-0000-0000-0001-' || lpad(to_hex(g), 12, '0'))::uuid, 'p' || g, false from generate_series(1, ${N}) g;
      insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible)
        select ('00000000-0000-0000-0001-' || lpad(to_hex(g), 12, '0'))::uuid, mazer.mazer_daily_today_v1() - 2, 1, 'finished',
          now() - interval '2 days', now() - interval '2 days' + make_interval(secs => 30 + g), (30 + g) * 1000, 10, 'UUUUURRRRR',
          false, 1, 10, true from generate_series(1, ${N}) g;
      insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible)
        values ('${U('a1')}', mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
          now() - interval '2 days' + interval '20 seconds', 20000, 10, 'UUUUURRRRR', false, 1, 10, true),
               ('${U('b2')}', mazer.mazer_daily_today_v1() - 2, 1, 'finished', now() - interval '2 days',
          now() - interval '2 days' + interval '25 seconds', 25000, 10, 'UUUUURRRRR', false, 1, 10, true);`), 'seed closed day');
    log(`## closed day (today-2) with ${N + 2} committed finishers, statistics NOT refreshed (a new day is unknown to the planner)`);
    log('## A. two sessions call mazer_daily_state_v1 at once: S1 settles, then holds its transaction 1 s; S2 starts 300 ms later');
    const st = (t) => `select set_config('request.jwt.claim.sub','${U(t)}',false) is not null;
      select (mazer.mazer_daily_state_v1('${U(t)}'))->>'coinsTotal';`;
    const s1 = session(db, `begin; ${st('a1')} select round(extract(epoch from clock_timestamp() - now()) * 1000); select pg_sleep(1); commit;`);
    await new Promise((r) => setTimeout(r, 300));
    const s2 = session(db, `begin; ${st('b2')} commit;`);
    const [r1, r2] = await Promise.all([s1, s2]);
    const o1 = r1.out.split('\n'); const o2 = r2.out.split('\n');
    log(`S1 status=${r1.status} wall=${r1.ms} ms coinsTotal=${o1[1]} settle=${o1[2]} ms ${r1.err}`);
    log(`S2 status=${r2.status} wall=${r2.ms} ms coinsTotal=${o2[1]} ${r2.err}`);
    step('both sessions succeed, no deadlock (40P01) and no lock timeout (55P03)', r1.status === 0 && r2.status === 0 && !/40P01|55P03|deadlock|lock timeout/i.test(r1.err + r2.err));
    step(`cold-statistics settle stays linear: under 0.5 ms per finisher (${N + 2})`, Number(o1[2]) < (N + 2) * 0.5, `${o1[2]} ms`);
    step('S2 queued behind S1 (advisory lock held until S1 commit) and then saw the settled day', r2.ms >= 900 && o2[1] === '40', `${r2.ms} ms, B coins ${o2[1]} = 10 finish + 30 rank 2`);
    step('S1 coins = 10 finish + 50 rank 1', o1[1] === '60', o1[1]);
    const ranks = q(db, RUNNER, `select count(*) filter (where rank_final is not null)||'|'||count(*)||'|'||count(*) filter (where coins_rank > 0)||'|'||
      (select rank_final from mazer.mazer_daily_attempts where user_id='${U('a1')}' and day=mazer.mazer_daily_today_v1()-2)||'|'||
      (select coins_rank from mazer.mazer_daily_attempts where user_id='${U('a1')}' and day=mazer.mazer_daily_today_v1()-2)
      from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1() - 2`).out;
    log(`settled (ranked|finishers|paid|A rank|A coins): ${ranks}`);
    step('day settled once for every finisher: all rows ranked, top 100 paid, A rank 1 paid 50', ranks === `${N + 2}|${N + 2}|100|1|50`, ranks);

    log('## B. the lock holder outlives lock_timeout (3 s): the waiter skips the day instead of failing');
    must(sqlIn(db, SUPER, `insert into mazer.mazer_daily_attempts (user_id, day, maze_version, status, started_at, finished_at, server_ms, moves,
        move_list, switch_lit, streak, coins_finish, rank_eligible) values
        ('${U('a1')}', mazer.mazer_daily_today_v1() - 3, 1, 'finished', now() - interval '3 days', now() - interval '3 days' + interval '20 seconds', 20000, 10, 'UUUUURRRRR', false, 1, 10, true),
        ('${U('b2')}', mazer.mazer_daily_today_v1() - 3, 1, 'finished', now() - interval '3 days', now() - interval '3 days' + interval '25 seconds', 25000, 10, 'UUUUURRRRR', false, 1, 10, true);`), 'day today-3');
    const h1 = session(db, `begin; ${st('a1')} select pg_sleep(4); commit;`);
    await new Promise((r) => setTimeout(r, 300));
    const h2 = session(db, `begin; ${st('b2')} commit;`);
    const [k1, k2] = await Promise.all([h1, h2]);
    const after = q(db, RUNNER, `select set_config('request.jwt.claim.sub','${U('b2')}',false) is not null, (mazer.mazer_daily_state_v1('${U('b2')}'))->>'coinsTotal'`).out;
    log(`holder status=${k1.status} wall=${k1.ms} ms; waiter status=${k2.status} wall=${k2.ms} ms coinsTotal=${k2.out.split('\n')[1]} ${k2.err}; waiter next call: ${after}`);
    step('waiter returns ok after about 3 s with no error and without the unsettled rank coins', k2.status === 0 && !k2.err && k2.ms >= 2900 && k2.ms < 4000 && k2.out.split('\n')[1] === '50', `${k2.ms} ms, coins ${k2.out.split('\n')[1]} (40 + 10 finish of today-3)`);
    step('next call sees the day the holder settled (+30 rank 2)', after.endsWith('|80'), after);

    log('## C. settle cost again on the same day, unsettled again (statistics now possibly refreshed by autovacuum)');
    must(q(db, SUPER, `update mazer.mazer_daily_attempts set rank_final = null, coins_rank = 0, rank_settled = false where day = mazer.mazer_daily_today_v1() - 2`), 'unsettle');
    const timing = sqlIn(db, RUNNER, `\\timing on
      select set_config('request.jwt.claim.sub','${U('a1')}',false);
      select (mazer.mazer_daily_state_v1('${U('a1')}'))->>'coinsTotal';
      select (mazer.mazer_daily_state_v1('${U('a1')}'))->>'coinsTotal';`);
    const times = [...timing.out.matchAll(/Time: ([\d.]+) ms/g)].map((m) => m[1]);
    log(`settle cost for ${N + 2} finishers: first state_v1 (settles) ${times[1]} ms, second (already settled) ${times[2]} ms`);
    step('settle cost measured', times.length >= 3, times.join(', '));

    log('## two record_v1 calls for the same finished try at once (Edge retry race)');
    must(sqlIn(db, RUNNER, `select set_config('request.jwt.claim.sub','${U('f6')}',false); select mazer.mazer_daily_start_v1('${U('f6')}', mazer.mazer_daily_today_v1(), 1);
      update mazer.mazer_daily_attempts set started_at = now() - interval '2 minutes' where user_id='${U('f6')}' and day = mazer.mazer_daily_today_v1();`), 'start f6');
    const rec = `select mazer.mazer_daily_record_v1('${U('f6')}', mazer.mazer_daily_today_v1(), '0123456789abcdef', 'UUUUURRRRRDDDDD', 90000, false, 'verified', null);`;
    const [a, b] = await Promise.all([session(db, rec), session(db, rec)]);
    log(`R1 status=${a.status} ${a.out} ${a.err}`); log(`R2 status=${b.status} ${b.out} ${b.err}`);
    const ja = JSON.parse(a.out || '{}'); const jb = JSON.parse(b.out || '{}');
    step('both record calls succeed and return the same stored outcome', a.status === 0 && b.status === 0 && ja.status === 'finished' && jb.status === 'finished' && ja.serverMs === jb.serverMs && ja.coinsFinish === jb.coinsFinish);
    const rows = q(db, RUNNER, `select count(*) from mazer.mazer_daily_attempts where user_id='${U('f6')}' and day = mazer.mazer_daily_today_v1()`).out;
    step('one attempt row only', rows === '1', rows);

    log('## concurrent first starts of a NEW day by 8 players: one salt, everyone gets it');
    must(q(db, SUPER, 'delete from mazer.mazer_daily_attempts where day = mazer.mazer_daily_today_v1(); delete from mazer.mazer_daily_salts'), 'clear today');
    const tails = ['a1', 'b2', 'c3', 'e5', 'f6', 'a1', 'b2', 'c3'];
    const starts = await Promise.all(tails.map((t) => session(db, `select set_config('request.jwt.claim.sub','${U(t)}',false) is not null;
      select (mazer.mazer_daily_start_v1('${U(t)}', mazer.mazer_daily_today_v1(), 1))->>'salt';`)));
    const salts = new Set(starts.map((s) => s.out.split('\n').pop()));
    log(`statuses ${starts.map((s) => s.status).join(',')}; distinct salts returned: ${[...salts].join(',')}; errors: ${starts.map((s) => s.err).filter(Boolean).join(' / ') || 'none'}`);
    const saltRows = q(db, RUNNER, 'select count(*) from mazer.mazer_daily_salts').out;
    step('all starts succeed, one salt row, one salt returned to all', starts.every((s) => s.status === 0) && salts.size === 1 && saltRows === '1', `salt rows ${saltRows}`);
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
section('e2e', [F.apply, F.seed, F.submit, F.core, P('scratch-test/e2e-submit.ts'), ...BUILD, F.runner], e2e);

if (!args.keep) console.log(sh('destroy', ['--dir', dir]).trim());
const bad = results.filter(([, ok]) => !ok);
console.log(bad.length ? `run-evidence FAILED: ${bad.map(([s]) => s).join(', ')}` : `run-evidence PASSED (${results.length} sections)`);
process.exit(bad.length ? 1 : 0);
