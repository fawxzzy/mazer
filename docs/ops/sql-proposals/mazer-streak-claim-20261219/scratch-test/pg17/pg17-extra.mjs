#!/usr/bin/env node
// PG17 lifecycle + concurrency + rollback-keeps-rows driver for the streak/claim proposal. TEST EVIDENCE ONLY: it never edits
// apply.sql / rollback.sql, only runs them. Needs a scratch cluster from scripts/db-scratch/scratch-pg.mjs (init + build with
// this folder's stub-super.sql and app-stub.sql). Talks to 127.0.0.1 only, as the non-superuser runner `postgres` (and
// scratch_super only to clone/drop the throwaway databases).
//   node pg17-extra.mjs --port 55447
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROPOSAL = resolve(HERE, '..', '..');
const PSQL = join(process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin', 'psql.exe');
const portArg = process.argv.indexOf('--port');
const PORT = portArg > 0 ? process.argv[portArg + 1] : '55447';
if (['5432', '5433', '6543', '54321', '54322', '54323', '54324'].includes(PORT)) throw new Error('refusing a live/local-supabase port');
const EXPECTED_BODY_MD5 = {
  mazer_streak_state_build_v1: '7c106af9f8016cc3ea77639f92ca1d76',
  mazer_streak_state_v1: '52363f05a29033185eff0d44da03386d',
  mazer_streak_play_v1: '038e4e7680d96194204d81535eefa06d',
  mazer_streak_claim_v1: '03e81eec77c827f4a94d951bb759f551',
};
const PINNED = {
  'apply.sql': 'b315e9a5815aad59c386ecdf7097889b93aafc91f3c2bb3293aa2d02f5459cae',
  'rollback.sql': '12090c0e8190c0695cab154885b12a5bad1cb7dc0f831a5272ede187e14c36c3',
  'preimage-absence.sql': '14acda32e6dc4269e4fc876d8e3ffea79d861e9458a559dcb175718282e3b9a7',
  'postimage-readback.sql': 'ee77a00f2419c74179f435c0198c005ba169a70ce3852686857d5735c7b1b8b8',
  'readback-after-rollback.sql': '561323e165e6f0f59ed9032152a74fa3f3312892b4554b94a8fe0b4afcca96eb',
};
const md5 = (s) => createHash('md5').update(s).digest('hex');
const sha = (b) => createHash('sha256').update(b).digest('hex');
let failures = 0;
const say = (s = '') => console.log(s);
const check = (name, ok, detail = '') => { if (!ok) failures += 1; say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`); return ok; };

function psql(db, role, { file, sql, input } = {}) {
  const args = ['-X', '-h', '127.0.0.1', '-p', PORT, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
  if (file) args.push('-f', file);
  if (sql) args.push('-q', '-A', '-t', '-c', sql);
  const r = spawnSync(PSQL, args, { encoding: 'utf8', input, env: { ...process.env, PGCLIENTENCODING: 'UTF8' } });
  return { status: r.status, out: (r.stdout ?? '').replace(/\r\n/g, '\n'), err: (r.stderr ?? '').replace(/\r\n/g, '\n') };
}
const scalar = (db, sql, role = 'postgres') => { const r = psql(db, role, { sql }); if (r.status !== 0) throw new Error(`${sql}\n${r.err}`); return r.out.trim(); };
const sup = (sql) => { const r = psql('postgres', 'scratch_super', { sql }); if (r.status !== 0) throw new Error(r.err); return r.out.trim(); };
const file = (name) => join(PROPOSAL, name);
const cloneDb = (label) => { const db = `${label}_${Date.now()}`; sup(`create database ${db} template stub owner postgres`); return db; };

// ---- worker: one real client connection (role authenticated, JWT sub set) waiting on an advisory barrier, then one call
function spawnWorker(db, uid, fn, { barrier = true, role = 'authenticated', tz } = {}) {
  const script = [
    role === 'none' ? '' : `set role ${role};`,
    tz ? `set time zone '${tz}';` : '',
    `select set_config('request.jwt.claim.sub', '${uid}', false);`,
    barrier ? 'select pg_advisory_lock_shared(77);\nselect pg_advisory_unlock_shared(77);' : '',
    `select 'RESULT ' || mazer.${fn}('${uid}')::text;`,
  ].join('\n');
  return new Promise((done) => {
    const p = spawn(PSQL, ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], { env: { ...process.env, PGCLIENTENCODING: 'UTF8' } });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => {
      const line = out.split(/\r?\n/).find((l) => l.startsWith('RESULT '));
      done({ code, json: line ? JSON.parse(line.slice(7)) : null, err: err.trim() });
    });
    p.stdin.end(script);
  });
}
// holder: takes the exclusive advisory lock, signals HELD, keeps it holdMs, releases -> every waiting worker proceeds together
function startHolder(db, holdMs) {
  return new Promise((ready) => {
    const p = spawn(PSQL, ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1'], { env: process.env });
    let buf = '';
    const done = new Promise((fin) => p.on('close', fin));
    p.stdout.on('data', (d) => { buf += d; if (buf.includes('HELD')) ready({ done }); });
    p.stdin.end(`select pg_advisory_lock(77);\nselect 'HELD';\nselect pg_sleep(${holdMs / 1000});\nselect pg_advisory_unlock(77);\n`);
  });
}
async function race(db, uid, calls, holdMs = 3000) {
  const holder = await startHolder(db, holdMs);
  const workers = calls.map((fn) => spawnWorker(db, uid, fn));
  const results = await Promise.all(workers);
  await holder.done;
  return results;
}
const tally = (rs) => rs.reduce((m, r) => { const k = r.json?.status ?? (r.code === 0 ? 'ok' : `ERR:${r.err.split('\n')[0]}`); m[k] = (m[k] ?? 0) + 1; return m; }, {});
const rowOf = (db, uid) => JSON.parse(scalar(db, `select coalesce((select to_jsonb(t) - 'created_at' - 'updated_at' from mazer.mazer_streak_states t where user_id = '${uid}'), 'null'::jsonb)`));
const uidN = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const seedUsers = (db, from, to) => scalar(db, `insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid from generate_series(${from}, ${to}) g`);

// ====================================================================================================================
say('# PG17 lifecycle + concurrency + rollback-keeps-rows run for mazer-streak-claim-20261219');
say(`# server: ${scalar('postgres', 'select version()', 'scratch_super')}`);
say(`# port ${PORT} (127.0.0.1 only, throwaway cluster, no env/credential/Supabase involvement)`);
for (const [f, h] of Object.entries(PINNED)) {
  const b = readFileSync(file(f)); const a = sha(b);
  check(`frozen file ${f} sha256 equals the pinned hash`, a === h, a.slice(0, 12));
}
const runner = scalar('postgres', "select current_user || ',super=' || rolsuper::text || ',bypassrls=' || rolbypassrls::text from pg_roles where rolname = current_user");
check('runner role is a non-superuser', /,super=false,/.test(runner), runner);

// -------- Phase A: lifecycle ------------------------------------------------------------------------------------------
say('\n## A. lifecycle as the non-superuser runner (clean clone, seed, no streak rows)');
const A = cloneDb('life_a');
try {
  if (psql(A, 'postgres', { file: file('scratch-test/pg17/seed.sql') }).status !== 0) throw new Error('seed.sql failed');
  const pre = psql(A, 'postgres', { file: file('preimage-absence.sql'), sql: undefined });
  const preRow = scalar(A, readFileSync(file('preimage-absence.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n'));
  say(`preimage-absence row (schema_mazer|auth_users|auth_uid|table_exists|function_exists|runner_superuser|postgres_member_of_authenticated|client_default_acl): ${preRow}`);
  check('preimage-absence matches the header expectation (t|t|t|f|f|f|*|0)', /^t\|t\|t\|f\|f\|f\|[tf]\|0$/.test(preRow));
  say(`preimage-absence output md5=${md5(preRow + '\n')} (md5 of the one-line row + LF)`);
  void pre;

  const ap = psql(A, 'postgres', { file: file('apply.sql') });
  check('apply.sql runs clean', ap.status === 0, ap.err.split('\n')[0]);
  const postSql = readFileSync(file('postimage-readback.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n');
  const post1 = scalar(A, postSql);
  say('postimage-readback rows (function|body_md5|secdef|config|owner|auth_exec|anon_exec|svc_exec|rls|policies|client_acl_entries|service_role_privs|rows|columns|foreign_key|authenticated_schema_usage):');
  say(post1);
  say(`postimage-readback output md5=${md5(post1 + '\n')}`);
  const rows1 = post1.split('\n').map((l) => l.split('|'));
  check('postimage: 4 rows', rows1.length === 4);
  for (const r of rows1) check(`postimage md5 of ${r[0]} equals the reviewed body md5`, r[1] === EXPECTED_BODY_MD5[r[0]], r[1]);
  check('postimage: security definer on all, owner postgres, anon/service_role cannot execute, helper not executable by authenticated',
    rows1.every((r) => r[2] === 't' && r[4] === 'postgres' && r[6] === 'f' && r[7] === 'f') && rows1.filter((r) => r[5] === 't').length === 3 && rows1[0][5] === 'f');
  check('postimage: RLS on, 0 policies, no client ACL entry, service_role privs {SELECT}, 0 rows', rows1.every((r) => r[8] === 't' && r[9] === '0' && r[10] === '0' && r[11] === '{SELECT}' && r[12] === '0'));
  check('postimage shape: columns, cascade FK to auth.users, authenticated schema USAGE', rows1.every((r) => r[13] === 'user_id:uuid:notnull,current_streak:integer:notnull,best_streak:integer:notnull,last_play_day:date:notnull,last_claim_day:date:null,claimed_coins_total:integer:notnull,created_at:timestamp with time zone:notnull,updated_at:timestamp with time zone:notnull' && r[14] === 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE' && r[15] === 't'), rows1[0].slice(13).join(' | '));
  check('postimage config: helper {search_path=""}, client functions also lock_timeout=3s', rows1[0][3] === '{"search_path=\\"\\""}' && rows1.slice(1).every((r) => r[3] === '{"search_path=\\"\\"",lock_timeout=3s}'), rows1.map((r) => r[3]).join(' '));

  const ck = psql(A, 'postgres', { file: file('scratch-test/pg17/check.sql') });
  const passes = (ck.err.match(/CHECK_PASS/g) ?? []).length;
  check('check.sql: exit 0 and 10 CHECK_PASS notices as the non-superuser runner', ck.status === 0 && passes === 10, `exit=${ck.status} passes=${passes}`);
  for (const l of ck.err.split('\n').filter((x) => x.includes('CHECK_PASS'))) say(`   ${l.replace(/^psql:[^ ]+ /, '').trim()}`);
  if (ck.status !== 0) say(ck.err);
  check('check.sql left no rows behind (it rolls back)', scalar(A, 'select count(*) from mazer.mazer_streak_states') === '0');

  const rb = psql(A, 'postgres', { file: file('rollback.sql') });
  check('rollback.sql (empty table) runs clean', rb.status === 0, rb.err.split('\n')[0]);
  const rbSql = readFileSync(file('readback-after-rollback.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n');
  const rbRow = scalar(A, rbSql);
  say(`readback-after-rollback (empty table): ${rbRow}  output md5=${md5(rbRow + '\n')}`);
  check('readback-after-rollback = f||0 0 (table gone, no functions)', rbRow === 'f||0', rbRow);

  const ap2 = psql(A, 'postgres', { file: file('apply.sql') });
  check('re-apply after rollback runs clean', ap2.status === 0, ap2.err.split('\n')[0]);
  const post2 = scalar(A, postSql);
  check('re-apply postimage readback is byte-identical to the first apply', post2 === post1, `md5=${md5(post2 + '\n')}`);
  const ap3 = psql(A, 'postgres', { file: file('apply.sql') });
  check('a third apply on top is refused by its preflight and changes nothing', ap3.status !== 0 && /MAZER_STREAK_PREIMAGE_TABLE_EXISTS/.test(ap3.err) && scalar(A, postSql) === post1, ap3.err.split('\n')[0]);
} finally { sup(`drop database if exists ${A} with (force)`); }

// -------- Phase B: concurrency and day rules ------------------------------------------------------------------------
say('\n## B. concurrency (real separate connections, role authenticated, released together by an advisory-lock barrier)');
const B = cloneDb('race_b');
try {
  seedUsers(B, 1, 200);
  check('apply.sql on the race database', psql(B, 'postgres', { file: file('apply.sql') }).status === 0);
  const today = scalar(B, "select (timezone('utc', now()))::date");

  // B1: 12 simultaneous claims, 5 rounds, same player/day: exactly one claim, one coin credit
  for (let round = 1; round <= 5; round += 1) {
    const uid = uidN(10 + round);
    await race(B, uid, ['mazer_streak_play_v1'], 300);
    const rs = await race(B, uid, Array(12).fill('mazer_streak_claim_v1'));
    const t = tally(rs); const row = rowOf(B, uid);
    check(`B1 round ${round}: 12 simultaneous claims -> exactly 1 claimed + 11 already_claimed, coins_total 3`,
      t.claimed === 1 && t.already_claimed === 11 && Object.keys(t).length === 2 && row.claimed_coins_total === 3 && row.last_claim_day === today, JSON.stringify(t) + ' total=' + row.claimed_coins_total);
    check(`B1 round ${round}: every response reports claimedCoinsTotal 3 (no response shows 6)`, rs.every((r) => r.json?.claimedCoinsTotal === 3));
  }
  // B2: same without a barrier (natural overlap), 16 claims x 3 rounds
  for (let round = 1; round <= 3; round += 1) {
    const uid = uidN(30 + round);
    await race(B, uid, ['mazer_streak_play_v1'], 300);
    const rs = await Promise.all(Array(16).fill(0).map(() => spawnWorker(B, uid, 'mazer_streak_claim_v1', { barrier: false })));
    const t = tally(rs); const row = rowOf(B, uid);
    check(`B2 round ${round}: 16 unsynchronised claims -> 1 claimed, coins_total 3`, t.claimed === 1 && (t.already_claimed ?? 0) === 15 && row.claimed_coins_total === 3, JSON.stringify(t));
  }
  // B3: simultaneous first plays (no row yet): one row, streak 1
  { const uid = uidN(41); const rs = await race(B, uid, Array(10).fill('mazer_streak_play_v1'));
    const row = rowOf(B, uid);
    check('B3 10 simultaneous FIRST plays (no row yet): all succeed, one row, streak 1', rs.every((r) => r.code === 0) && row.current_streak === 1 && row.best_streak === 1 && scalar(B, `select count(*) from mazer.mazer_streak_states where user_id='${uid}'`) === '1', JSON.stringify(row)); }
  // B4: simultaneous plays on the day after: +1 exactly once
  { const uid = uidN(42); await race(B, uid, ['mazer_streak_play_v1'], 300);
    scalar(B, `update mazer.mazer_streak_states set current_streak=5, best_streak=5, last_play_day=last_play_day-1 where user_id='${uid}'`);
    const rs = await race(B, uid, Array(10).fill('mazer_streak_play_v1')); const row = rowOf(B, uid);
    check('B4 10 simultaneous plays the day after a streak of 5: streak is 6 (not 5+10), best 6', rs.every((r) => r.code === 0 && r.json.currentStreak === 6) && row.current_streak === 6 && row.best_streak === 6, JSON.stringify(row)); }
  // B5: mixed play+claim storm on a player who played yesterday and has not claimed today
  for (let round = 1; round <= 3; round += 1) {
    const uid = uidN(50 + round); await race(B, uid, ['mazer_streak_play_v1'], 300);
    scalar(B, `update mazer.mazer_streak_states set current_streak=2, best_streak=2, last_play_day=last_play_day-1, last_claim_day=null where user_id='${uid}'`);
    const calls = [...Array(8).fill('mazer_streak_claim_v1'), ...Array(8).fill('mazer_streak_play_v1')].sort(() => Math.random() - 0.5);
    const rs = await race(B, uid, calls); const row = rowOf(B, uid);
    const claimed = rs.filter((r) => r.json?.status === 'claimed').length;
    check(`B5 round ${round}: 8 claims + 8 plays at once: streak 3 once, coins 0 or 3 (never more), claimed count matches coins`,
      rs.every((r) => r.code === 0) && row.current_streak === 3 && (row.claimed_coins_total === 3 * claimed) && claimed <= 1, `claimed=${claimed} coins=${row.claimed_coins_total} streak=${row.current_streak}`);
  }
  // B6: lock_timeout: a long row lock makes a claim fail cleanly (55P03) without a reward; a retry then pays once
  { const uid = uidN(60); await race(B, uid, ['mazer_streak_play_v1'], 300);
    const holder = spawn(PSQL, ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', B], { env: process.env });
    let held = ''; const hdone = new Promise((f) => holder.on('close', f));
    await new Promise((ready) => { holder.stdout.on('data', (d) => { held += d; if (held.includes('HELD')) ready(); }); holder.stdin.end(`begin;\nselect 1 from mazer.mazer_streak_states where user_id='${uid}' for update;\nselect 'HELD';\nselect pg_sleep(4.5);\ncommit;\n`); });
    const t0 = Date.now(); const r = await spawnWorker(B, uid, 'mazer_streak_claim_v1', { barrier: false }); const ms = Date.now() - t0; await hdone;
    check('B6 claim blocked behind a long row lock fails with 55P03 after ~3 s (lock_timeout) and pays nothing', r.code !== 0 && /55P03/.test(r.err) && ms >= 2800 && rowOf(B, uid).claimed_coins_total === 0, `elapsed=${ms}ms ${r.err.split('\n')[0]}`);
    const retry = await spawnWorker(B, uid, 'mazer_streak_claim_v1', { barrier: false });
    check('B6 the retry afterwards pays exactly once', retry.json?.status === 'claimed' && rowOf(B, uid).claimed_coins_total === 3); }

  say('\n## B7. single-flow rules over separate connections (no barrier)');
  const one = (uid, fn, o = {}) => spawnWorker(B, uid, fn, { barrier: false, ...o });
  { const uid = uidN(70);
    let r = await one(uid, 'mazer_streak_claim_v1');
    check('claim with no play at all -> not_played, no row created', r.json.status === 'not_played' && rowOf(B, uid) === null, JSON.stringify(r.json));
    r = await one(uid, 'mazer_streak_state_v1');
    check('read with no row -> zeros, claimable false, writes nothing', r.json.currentStreak === 0 && r.json.claimable === false && rowOf(B, uid) === null);
    await one(uid, 'mazer_streak_play_v1');
    scalar(B, `update mazer.mazer_streak_states set last_play_day = last_play_day - 1 where user_id='${uid}'`);
    r = await one(uid, 'mazer_streak_claim_v1');
    check('claim when the last play was YESTERDAY (no play today) -> not_played, 0 coins', r.json.status === 'not_played' && r.json.claimedCoinsTotal === 0, JSON.stringify(r.json));
    r = await one(uid, 'mazer_streak_play_v1');
    check('play today after yesterday -> streak 2, claimable', r.json.currentStreak === 2 && r.json.claimable === true);
    const c1 = await one(uid, 'mazer_streak_claim_v1'); const c2 = await one(uid, 'mazer_streak_claim_v1'); const c3 = await one(uid, 'mazer_streak_claim_v1');
    check('claim, then replay x2 -> claimed, already_claimed, already_claimed; total stays 3', c1.json.status === 'claimed' && c2.json.status === 'already_claimed' && c3.json.status === 'already_claimed' && c3.json.claimedCoinsTotal === 3);
    // second device = another connection of the same account, state matches
    const dev2 = await one(uid, 'mazer_streak_state_v1');
    check('second device (new connection, same account) sees played+claimed, not claimable, total 3, same answer as the last claim', dev2.json.playedToday && !dev2.json.claimable && dev2.json.claimedCoinsTotal === 3 && dev2.json.lastClaimDay === today);
    const p2 = await one(uid, 'mazer_streak_play_v1');
    check('a play from the second device does not re-open the claim or add coins', p2.json.claimable === false && p2.json.claimedCoinsTotal === 3);
    const cd2 = await one(uid, 'mazer_streak_claim_v1');
    check('claim from the second device -> already_claimed (account-wide, not per device)', cd2.json.status === 'already_claimed' && cd2.json.claimedCoinsTotal === 3);
    // UTC day rollover: the day after (stored days moved back 1 == the clock moving forward 1 day)
    scalar(B, `update mazer.mazer_streak_states set last_play_day = last_play_day - 1, last_claim_day = last_claim_day - 1 where user_id='${uid}'`);
    r = await one(uid, 'mazer_streak_state_v1');
    check('rollover: the morning after, before playing: streak still alive (2), played false, claimable false (needs a play)', r.json.currentStreak === 2 && r.json.playedToday === false && r.json.claimable === false, JSON.stringify(r.json));
    r = await one(uid, 'mazer_streak_claim_v1');
    check('rollover: claim the morning after, before playing -> not_played (yesterday claim does not carry)', r.json.status === 'not_played' && r.json.claimedCoinsTotal === 3);
    await one(uid, 'mazer_streak_play_v1');
    r = await one(uid, 'mazer_streak_claim_v1');
    check('rollover: play + claim the next day -> claimed, streak 3, total 6', r.json.status === 'claimed' && r.json.currentStreak === 3 && r.json.claimedCoinsTotal === 6, JSON.stringify(r.json));
    // two-day gap
    scalar(B, `update mazer.mazer_streak_states set last_play_day = last_play_day - 2, last_claim_day = last_claim_day - 2 where user_id='${uid}'`);
    r = await one(uid, 'mazer_streak_state_v1');
    check('gap: 2 days idle -> read shows streak 0 (best 3 kept), no write', r.json.currentStreak === 0 && r.json.bestStreak === 3);
    r = await one(uid, 'mazer_streak_play_v1');
    check('gap: next play restarts at 1, best 3 kept', r.json.currentStreak === 1 && r.json.bestStreak === 3);
    r = await one(uid, 'mazer_streak_claim_v1');
    check('gap: claim after the restart pays again (total 9)', r.json.status === 'claimed' && r.json.claimedCoinsTotal === 9);
  }
  // UTC, not session time zone
  for (const tz of ['Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles']) {
    const uid = uidN(80 + ['Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles'].indexOf(tz));
    const r = await one(uid, 'mazer_streak_play_v1', { tz });
    const localDay = scalar(B, `select (now() at time zone '${tz}')::date`);
    check(`day is the UTC date regardless of the session time zone (${tz}: local date ${localDay}, answer ${r.json.today})`, r.json.today === today && r.json.lastPlayDay === today);
  }
  // identity: another account / no session
  { const r = await spawnWorker(B, uidN(1), 'mazer_streak_claim_v1', { barrier: false });
    const mismatch = spawnSync(PSQL, ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', B, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], { input: `set role authenticated;\nselect set_config('request.jwt.claim.sub','${uidN(1)}',false);\nselect mazer.mazer_streak_claim_v1('${uidN(2)}');\n`, encoding: 'utf8' });
    check('claiming for another account id -> 28000, nothing paid', /28000/.test(mismatch.stderr) && (r.json?.status === 'not_played'), (mismatch.stderr || '').split('\n')[0]); }

  // -------- Phase C: rollback keeps player rows ---------------------------------------------------------------------
  say('\n## C. rollback keeps player rows (database B now holds many real rows)');
  const snap = () => scalar(B, "select count(*) || '|' || coalesce(md5(string_agg(to_jsonb(t)::text, '' order by t.user_id)), '') from mazer.mazer_streak_states t");
  const before = snap(); say(`rows before rollback (count|md5 of all rows incl. timestamps): ${before}`);
  check('there are player rows to protect', Number(before.split('|')[0]) >= 15);
  const rbk = psql(B, 'postgres', { file: file('rollback.sql') });
  check('rollback.sql runs clean with rows present', rbk.status === 0, rbk.err.split('\n')[0]);
  check('rollback raised MAZER_STREAK_ROLLBACK_KEPT_TABLE with the row count', /MAZER_STREAK_ROLLBACK_KEPT_TABLE rows=\d+/.test(rbk.err), (rbk.err.match(/MAZER_STREAK_ROLLBACK_KEPT_TABLE rows=\d+/) ?? [''])[0]);
  const after = snap(); say(`rows after rollback  (count|md5): ${after}`);
  check('every player row is byte-identical after the rollback (same count, same md5)', after === before);
  const rbRow2 = scalar(B, readFileSync(file('readback-after-rollback.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n'));
  say(`readback-after-rollback (rows kept): ${rbRow2}  output md5=${md5(rbRow2 + '\n')}`);
  check('readback-after-rollback = t|<rows>|0 (table kept, 0 functions)', new RegExp(`^t\\|${before.split('|')[0]}\\|0$`).test(rbRow2), rbRow2);
  const priv = scalar(B, "select has_table_privilege('authenticated','mazer.mazer_streak_states','select,insert,update,delete') or has_table_privilege('anon','mazer.mazer_streak_states','select,insert,update,delete')");
  const rls = scalar(B, "select relrowsecurity from pg_class where oid='mazer.mazer_streak_states'::regclass");
  check('kept table still has no client privilege and RLS on', priv === 'f' && rls === 't');
  const dead = psql(B, 'postgres', { sql: "set role authenticated; select mazer.mazer_streak_claim_v1('" + uidN(1) + "')" });
  check('claim function is gone after rollback (undefined_function 42883)', dead.status !== 0 && /42883/.test(dead.err), dead.err.split('\n')[0]);
  const rb2 = psql(B, 'postgres', { file: file('rollback.sql') });
  check('rollback is idempotent when run again (still keeps the rows)', rb2.status === 0 && snap() === before);
  const reap = psql(B, 'postgres', { file: file('apply.sql') });
  check('apply over a KEPT table is refused by the preflight (MAZER_STREAK_PREIMAGE_TABLE_EXISTS); rows untouched', reap.status !== 0 && /MAZER_STREAK_PREIMAGE_TABLE_EXISTS/.test(reap.err) && snap() === before, reap.err.split('\n')[0]);
  say('NOTE (owner decision, documented): after a rollback that kept the table, a re-apply needs the kept table dealt with first (preflight refuses by design).');
  // owner-driven cleanup then a full cycle
  scalar(B, 'truncate mazer.mazer_streak_states');
  check('after the owner empties the table: rollback drops it', psql(B, 'postgres', { file: file('rollback.sql') }).status === 0 && scalar(B, "select to_regclass('mazer.mazer_streak_states') is null") === 't');
  const reap2 = psql(B, 'postgres', { file: file('apply.sql') });
  const post3 = scalar(B, readFileSync(file('postimage-readback.sql'), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n'));
  check('clean re-apply runs and body md5 values still equal the reviewed ones', reap2.status === 0 && post3.split('\n').every((l) => { const c = l.split('|'); return c[1] === EXPECTED_BODY_MD5[c[0]]; }));
} finally { sup(`drop database if exists ${B} with (force)`); }

// -------- Phase D: negative control (proves the race test can fail) ------------------------------------------------
say('\n## D. negative control on a THROWAWAY copy: claim function with the row lock removed must double-pay under the same race');
const D = cloneDb('neg_d');
try {
  seedUsers(D, 1, 5);
  check('apply.sql on the control database', psql(D, 'postgres', { file: file('apply.sql') }).status === 0);
  const src = readFileSync(file('apply.sql'), 'utf8');
  const start = src.indexOf('create function mazer.mazer_streak_claim_v1');
  const end = src.indexOf('$$;', src.indexOf('as $$', start)) + 3;
  const broken = src.slice(start, end).replace('create function', 'create or replace function').replace('  where s.user_id = v_user_id\n  for update;', '  where s.user_id = v_user_id;');
  check('control copy really lost its FOR UPDATE', !/for update/.test(broken), 'edited copy only; apply.sql untouched');
  const ctl = psql(D, 'postgres', { sql: broken });
  check('control function installed', ctl.status === 0, ctl.err.split('\n')[0]);
  const uid = uidN(1); await race(D, uid, ['mazer_streak_play_v1'], 300);
  const rs = await race(D, uid, Array(12).fill('mazer_streak_claim_v1')); const row = rowOf(D, uid);
  check('control: without the row lock the same race pays MORE than once (so the real test can detect a missing guard)', row.claimed_coins_total > 3, `claimed=${rs.filter((r) => r.json?.status === 'claimed').length} coins_total=${row.claimed_coins_total}`);
} finally { sup(`drop database if exists ${D} with (force)`); }

say(`\n${failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`}`);
process.exit(failures === 0 ? 0 : 1);
