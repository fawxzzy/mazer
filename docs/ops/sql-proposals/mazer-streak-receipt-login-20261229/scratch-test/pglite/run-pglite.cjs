// In-memory Postgres (pglite) run of the receipt-login proposal (adapted from mazer-streak-login-20261227).
// Usage (from anywhere):  node run-pglite.cjs [path-to-pglite-sandbox]
//   default sandbox C:/ATLAS/tmp/pglite-sandbox-20261115 (pinned @electric-sql/pglite, memory reference-sql-sandbox-pglite).
// Builds the LIVE shape from the real files (the same chain as the 12-27 runner, ending with the APPLIED login
// apply.sql), adds two stand-ins the boards app-stub lacks: auth.users.is_anonymous (live: boolean not null default
// false) and a minimal mazer.mazer_cycle_receipts (the trigger reads only new.user_id). Then: preimage -> apply ->
// receipt rules (no row -> 1, same day, yesterday +1, gap 1 best kept, anonymous skipped, a failing upsert never fails
// the receipt, a client-role receipt insert still writes the streak, login after receipt changes nothing) -> second
// apply refused -> postimage -> repair (replays receipt days; best and last day never lowered, current follows the login rule) -> rollback-repair (exact undo, moved-on rows
// kept) -> rollback -> clean re-apply -> stored body md5 = file body md5.
// The two live completion RPCs are installed verbatim from supabase/migrations/20260828153000 (the apply.sql lock-order
// guard pins their md5s); repair.sql pins v_expected = 0 (the live count), so the repair here runs a copy with
// v_expected = this seed's candidate count, and the verbatim file must refuse with ROW_COUNT.
// KNOWN DIFFERENCES from production: pglite's session user is a SUPERUSER (definer = superuser, not postgres); one
// session only, so lock waits are not exercised; the real receipt table has more columns and a BEFORE INSERT hook.
const { createRequire } = require('node:module');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { createHash } = require('node:crypto');
const sandbox = process.argv[2] ?? 'C:/ATLAS/tmp/pglite-sandbox-20261115';
const { PGlite } = createRequire(join(sandbox, 'package.json'))('@electric-sql/pglite');
const here = __dirname;
const proposal = resolve(here, '..', '..');
const proposals = resolve(proposal, '..');
const repo = resolve(proposals, '..', '..', '..');
const boards = join(proposals, 'mazer-boards-20261219');
const loginDir = join(proposals, 'mazer-streak-login-20261227');
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const U = (s) => `00000000-0000-0000-0000-0000000000${s}`;
const LOGIN_MD5 = 'ea47cde1e9689ef709d69c998f3943f5';

(async () => {
  const db = new PGlite({ debug: 0 });
  const warnings = [];
  let ok = true;
  let checks = 0;
  const check = (name, cond, detail = '') => {
    checks += 1;
    console.log(`${cond ? 'CHECK_PASS' : 'CHECK_FAILED'}  ${name}${detail ? ` ${detail}` : ''}`);
    if (!cond) ok = false;
  };
  const exec = (sql) => db.exec(sql.split('\n').filter((l) => !l.startsWith('\\')).join('\n'),
    { onNotice: (n) => warnings.push(n.message ?? String(n)) });
  const must = async (name, sql) => {
    try { await exec(sql); console.log(`PASS  ${name}`); } catch (e) { ok = false; console.log(`FAIL  ${name}: ${e.message}`); await db.exec('rollback;').catch(() => {}); }
  };
  const refused = async (name, sql, code) => {
    try { await exec(sql); check(name, false, '(ran, expected a refusal)'); } catch (e) {
      await db.exec('rollback;').catch(() => {});
      check(name, e.message.includes(code), `-> ${e.message}`);
    }
  };
  const one = async (sql) => (await db.query(sql)).rows[0];
  const row = (who) => one(`select current_streak as c, best_streak as b, last_play_day::text as d from mazer.mazer_streak_states where user_id = '${U(who)}'`);
  const receipt = (who) => exec(`insert into mazer.mazer_cycle_receipts (user_id) values ('${U(who)}')`);
  const fmt = (r) => (r ? `${r.c}/${r.b}/${r.d}` : 'none');

  // --- live shape ---------------------------------------------------------------------------------------------------
  const templates = join(repo, 'scripts', 'db-scratch', 'templates');
  await must('roles', read(join(templates, '00-roles.sql')).replace(/alter role postgres nosuperuser login;/g, ''));
  await must('auth stand-ins (harness template)', read(join(templates, '10-auth-stub.sql')));
  await must('app stub (boards scratch, mazer schema)', read(join(boards, 'scratch-test', 'pg17', 'app-stub.sql')));
  await must('stub-super (boards scratch)', read(join(boards, 'scratch-test', 'pg17', 'stub-super.sql')));
  await must('coin ledger migration (real, live)', read(join(repo, 'supabase', 'migrations', '20261212155959_mazer_coin_seen_sync_v1.sql')));
  await must('streak-claim apply.sql (real, live)', read(join(proposals, 'mazer-streak-claim-20261219', 'apply.sql')));
  await must('streak-payout apply.sql (real, live)', read(join(proposals, 'mazer-streak-payout-20261219', 'apply.sql')));
  await must('daily-maze v3 apply.sql (real, live)', read(join(proposals, 'mazer-daily-maze-20261220-v3', 'apply.sql')));
  await must('boards seed', read(join(boards, 'scratch-test', 'pg17', 'seed.sql')));
  await must('boards apply.sql (real, live since 2026-12-24)', read(join(boards, 'apply.sql')));
  await must('login apply.sql (real, live since 2026-12-27)', read(join(loginDir, 'apply.sql')));
  const completion = read(join(repo, 'supabase', 'migrations', '20260828153000_mazer_maze_seed_unsigned32_widen.sql'));
  const fnText = (name) => { const s0 = completion.indexOf(`create function ${name}`); return completion.slice(s0, completion.indexOf('\n$$;', s0) + 4); };
  await must('completion RPCs complete_level + complete_ai_level (real, verbatim from the 20260828153000 migration)',
    `${fnText('mazer.mazer_complete_level(')}\n\n${fnText('mazer.mazer_complete_ai_level(')}\n`);
  await must('stand-ins: auth.users.is_anonymous + minimal mazer.mazer_cycle_receipts', `
    alter table auth.users add column is_anonymous boolean not null default false;
    insert into auth.users (id, is_anonymous) values ('${U('d9')}', true), ('${U('e7')}', false);
    create table mazer.mazer_cycle_receipts (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      receipt jsonb not null default '{}'::jsonb,
      completed_at timestamptz not null default now(),
      created_at timestamptz not null default now()
    );
    grant insert on mazer.mazer_cycle_receipts to authenticated;`);
  const liveLogin = (await one("select md5(prosrc) as m from pg_proc where oid = to_regprocedure('mazer.mazer_streak_login_v1(uuid)')")).m;
  check('live login body md5 = the guard value', liveLogin === LOGIN_MD5, liveLogin);
  const pre = await one(read(join(proposal, 'preimage.sql')));
  check('preimage.sql reads the expected state', pre.login_md5 === LOGIN_MD5 && pre.receipt_fn_absent && pre.receipt_hook_absent
    && pre.audit_absent, JSON.stringify(pre));
  check('preimage.sql lock_bodies_match = 5 (completion x2, play, claim, coin sync at the guard md5s)', Number(pre.lock_bodies_match) === 5, String(pre.lock_bodies_match));

  // Receipts made BEFORE the apply (the repair replays them later): e7 on yesterday and today.
  const today = (await one("select (timezone('utc', now()))::date::text as d")).d;
  await db.query(`insert into mazer.mazer_cycle_receipts (user_id, created_at) values ('${U('e7')}', (date '${today}' - 1)::timestamp at time zone 'utc' + interval '1 hour'), ('${U('e7')}', now())`);
  check('before the apply a receipt writes no streak row (the bug)', (await row('e7')) === undefined);

  // --- apply ----------------------------------------------------------------------------------------------------------
  const apply = read(join(proposal, 'apply.sql'));
  // Abort tests (MAZER-SQL-CHANGE-PROCESS checklist): a missing login function, and repair before apply.
  await db.exec('alter function mazer.mazer_streak_login_v1(uuid) rename to mazer_streak_login_v1_hidden');
  await refused('apply with the login function missing is refused', apply, 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOGIN');
  await db.exec('alter function mazer.mazer_streak_login_v1_hidden(uuid) rename to mazer_streak_login_v1');
  const cl = 'mazer.mazer_complete_level(bigint,uuid,text,bigint,integer,uuid,text,integer,text,timestamp with time zone,jsonb)';
  await db.exec(`alter function ${cl} rename to mazer_complete_level_hidden`);
  await refused('apply with a lock-order body (complete_level) missing is refused', apply, 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOCK_FN');
  await db.exec(`alter function ${cl.replace('mazer_complete_level(', 'mazer_complete_level_hidden(')} rename to mazer_complete_level`);
  await refused('repair before apply is refused', read(join(proposal, 'repair.sql')), 'MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY');
  check('abort tests left no trigger function behind', (await one("select to_regprocedure('mazer.mazer_streak_receipt_login_v1()') is null as gone")).gone === true);
  await must('apply.sql (unchanged file)', apply);
  await refused('second apply is refused', apply, 'MAZER_STREAK_RECEIPT_LOGIN_ALREADY_APPLIED');

  await receipt('f6');
  check('no row: a finished level = day 1 (the Unicornxxbb case)', fmt(await row('f6')) === `1/1/${today}`, fmt(await row('f6')));
  await receipt('f6');
  check('same UTC day: a second receipt changes nothing', fmt(await row('f6')) === `1/1/${today}`);
  await db.exec(`update mazer.mazer_streak_states set current_streak = 4, best_streak = 4, last_play_day = date '${today}' - 1 where user_id = '${U('f6')}'`);
  await receipt('f6');
  check('consecutive: played yesterday -> +1, best follows', fmt(await row('f6')) === `5/5/${today}`, fmt(await row('f6')));
  await db.exec(`update mazer.mazer_streak_states set last_play_day = date '${today}' - 3 where user_id = '${U('f6')}'`);
  await receipt('f6');
  check('gap: back to 1 (never 0), best kept', fmt(await row('f6')) === `1/5/${today}`, fmt(await row('f6')));
  await db.query(`select set_config('request.jwt.claim.sub', '${U('f6')}', false)`);
  const s = (await one(`select mazer.mazer_streak_login_v1('${U('f6')}') as s`)).s;
  check('a sign-in after the receipt the same day changes nothing', s.currentStreak === 1 && s.bestStreak === 5 && fmt(await row('f6')) === `1/5/${today}`, JSON.stringify(s));

  await receipt('d9');
  check('anonymous account: receipt kept, no streak row', (await row('d9')) === undefined
    && (await one(`select count(*)::int as n from mazer.mazer_cycle_receipts where user_id = '${U('d9')}'`)).n === 1);
  warnings.length = 0;
  let failed = null;
  try { await receipt('c0'); } catch (e) { failed = e.message; }
  check('a failing streak upsert (no auth user, FK) never fails the receipt', failed === null
    && (await one(`select count(*)::int as n from mazer.mazer_cycle_receipts where user_id = '${U('c0')}'`)).n === 1
    && (await row('c0')) === undefined, failed ?? '');
  check('... and it says so as a warning', warnings.some((w) => w.includes('mazer_streak_receipt_login_v1 skipped')), JSON.stringify(warnings));

  await db.exec(`set role authenticated; insert into mazer.mazer_cycle_receipts (user_id) values ('${U('b2')}'); reset role;`);
  const b2 = await row('b2');
  check('a receipt written under the client role still records the day (definer)', b2 && b2.d === today, fmt(b2));
  const acl = await one("select has_function_privilege('authenticated', 'mazer.mazer_streak_receipt_login_v1()', 'execute') as a, has_function_privilege('anon', 'mazer.mazer_streak_receipt_login_v1()', 'execute') as n");
  check('no client role may call the trigger function', !acl.a && !acl.n, JSON.stringify(acl));

  const post = await one(read(join(proposal, 'postimage-readback.sql')));
  const body = apply.slice(apply.indexOf('as $$') + 5, apply.indexOf('$$;', apply.indexOf('as $$') + 5));
  const fileMd5 = createHash('md5').update(body, 'utf8').digest('hex');
  check('postimage: present, enabled, definer, no client exec, login unchanged, stored md5 = file body md5',
    post.receipt_fn_present && post.hook_enabled === 'O' && post.definer && !post.client_exec && post.login_md5 === LOGIN_MD5
    && post.fn_md5 === fileMd5, JSON.stringify(post));
  check('postimage: e7 (receipts before the apply) is a repair candidate', Number(post.repair_candidates) >= 1, String(post.repair_candidates));

  // --- repair ---------------------------------------------------------------------------------------------------------
  await db.exec(`update mazer.mazer_streak_states set current_streak = 2, best_streak = 7, last_play_day = date '${today}' - 3, last_claim_day = date '${today}' - 3 where user_id = '${U('a1')}'`);
  // Trigger off while seeding a1 (it stamps now(), not created_at), so these two receipts are "missed" days.
  await db.exec(`alter table mazer.mazer_cycle_receipts disable trigger mazer_streak_receipt_login_after_insert`);
  await db.query(`insert into mazer.mazer_cycle_receipts (user_id, created_at) values ('${U('a1')}', (date '${today}' - 1)::timestamp at time zone 'utc')`);
  await db.query(`insert into mazer.mazer_cycle_receipts (user_id, created_at) values ('${U('a1')}', now())`);
  await db.exec(`alter table mazer.mazer_cycle_receipts enable trigger mazer_streak_receipt_login_after_insert`);
  const a1Before = fmt(await row('a1'));
  const repairFile = read(join(proposal, 'repair.sql'));
  const pin = 'v_expected constant integer := 0;';
  check('repair.sql pins v_expected = 0 exactly once', repairFile.split(pin).length === 2);
  const candidates = Number((await one(read(join(proposal, 'postimage-readback.sql')))).repair_candidates);
  check('this seed has 2 repair candidates (e7 no row, a1 stale)', candidates === 2, String(candidates));
  await refused('verbatim repair.sql (v_expected 0) refuses on 2 candidates', repairFile, 'MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=0 got=2');
  check('... and leaves no audit table', (await one("select to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null as gone")).gone);
  const repair = repairFile.replace(pin, `v_expected constant integer := ${candidates};`);
  console.log(`### repair copy: repair.sql with v_expected 0 -> ${candidates}, sha256 ${createHash('sha256').update(repair, 'utf8').digest('hex')}`);
  await must('repair.sql copy (v_expected = 2)', repair);
  check('repair: e7 (no row, receipts yesterday + today) -> 2/2/today', fmt(await row('e7')) === `2/2/${today}`, fmt(await row('e7')));
  check('repair: a1 (row 3 days old, best 7, receipts yesterday + today) -> 2/7/today, best kept', fmt(await row('a1')) === `2/7/${today}`, `${a1Before} -> ${fmt(await row('a1'))}`);
  check('repair: f6 (already holds today) untouched', fmt(await row('f6')) === `1/5/${today}`);
  check('repair: anonymous d9 still has no row', (await row('d9')) === undefined);
  await refused('second repair is refused', repair, 'MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN');
  const post2 = await one(read(join(proposal, 'postimage-readback.sql')));
  check('postimage after repair: no candidates left', Number(post2.repair_candidates) === 0 && Number(post2.audit_present) === 1, JSON.stringify(post2));

  // A row that moves on after the repair is kept by its rollback.
  await db.exec(`update mazer.mazer_streak_states set last_claim_day = date '${today}', claimed_coins_total = 3 where user_id = '${U('e7')}'`);
  await must('rollback-repair.sql', read(join(proposal, 'rollback-repair.sql')));
  check('rollback-repair: a1 back to its old values', fmt(await row('a1')) === `2/7/${(await one(`select (date '${today}' - 3)::text as d`)).d}`, fmt(await row('a1')));
  check('rollback-repair: e7 was claimed after the repair -> kept', fmt(await row('e7')) === `2/2/${today}`);
  check('rollback-repair reports deleted=0 restored=1 kept=1', warnings.some((w) => w.includes('deleted=0 restored=1 kept=1')), JSON.stringify(warnings.slice(-3)));
  check('rollback-repair drops the audit table', (await one("select to_regclass('mazer.mazer_streak_receipt_repair_20261229') is null as gone")).gone);

  // --- rollback + clean re-apply --------------------------------------------------------------------------------------
  await must('rollback.sql', read(join(proposal, 'rollback.sql')));
  const back = await one(read(join(proposal, 'preimage.sql')));
  check('after rollback the preimage reads as before (function + hook gone, login unchanged)', back.receipt_fn_absent && back.receipt_hook_absent
    && back.login_md5 === LOGIN_MD5 && Number(back.receipt_user_triggers) === Number(pre.receipt_user_triggers), JSON.stringify(back));
  await db.exec(`delete from mazer.mazer_streak_states where user_id = '${U('e7')}'`);
  await receipt('e7');
  check('after rollback a receipt writes no streak row again', (await row('e7')) === undefined);
  await must('clean re-apply after rollback', apply);
  await receipt('e7');
  check('re-applied: a receipt records the day again', fmt(await row('e7')) === `1/1/${today}`, fmt(await row('e7')));

  console.log(`### apply.sql function body md5 (between "as $$" and "$$;", LF): ${fileMd5}`);
  console.log(`PGLITE RESULT: ${ok ? 'PASS' : 'FAIL'} (${checks} checks)`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
