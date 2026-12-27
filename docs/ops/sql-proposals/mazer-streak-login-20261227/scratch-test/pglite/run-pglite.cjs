// In-memory Postgres (pglite) run of the login-streak proposal (adapted from mazer-boards-20261219).
// Usage (from anywhere):  node run-pglite.cjs [path-to-pglite-sandbox]
//   default sandbox C:/ATLAS/tmp/pglite-sandbox-20261115 (pinned @electric-sql/pglite, memory reference-sql-sandbox-pglite).
// Builds the LIVE shape first, from the real files: roles + auth stand-ins (scripts/db-scratch/templates) -> boards
// app-stub + stub-super -> coin-ledger migration -> streak-claim -> streak-payout -> daily-maze v3 -> boards seed -> boards
// apply (live since 2026-12-24). Then: this apply.sql (unchanged) -> login rules (day 1, same day, consecutive, gap, UTC
// day under two session time zones, 28000, anon refused) -> board = mazer_streak_states.best_streak for every ranked
// user (board/counter agreement) -> second apply refused -> backfill.sql + rollback-backfill.sql -> rollback.sql ->
// readback -> md5 guard refuses a changed board -> clean re-apply -> md5 of the stored bodies vs the file bodies.
// KNOWN DIFFERENCE from a PG17 run: pglite's session user is a SUPERUSER; `set role authenticated|anon` still bites.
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
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const OLD_BOARD_MD5 = '667fe75d13acf24bf6de8eb89fc6ac9c';
const U = (s) => `00000000-0000-0000-0000-0000000000${s}`;

(async () => {
  const notices = [];
  const db = new PGlite({ debug: 0 });
  let ok = true;
  let checks = 0;
  const check = (name, cond, detail = '') => {
    checks += 1;
    console.log(`${cond ? 'CHECK_PASS' : 'CHECK_FAILED'}  ${name}${detail ? ` ${detail}` : ''}`);
    if (!cond) ok = false;
  };
  const run = async (name, sql) => {
    const text = sql.split('\n').filter((l) => !l.startsWith('\\')).join('\n');
    try {
      await db.exec(text, { onNotice: (n) => notices.push(n.message ?? String(n)) });
      console.log(`PASS  ${name}`);
      return true;
    } catch (error) {
      console.log(`${name.includes('is refused') ? 'REFUSED (expected)' : 'FAIL'}  ${name}: ${error.message}`);
      await db.exec('rollback;').catch(() => {});
      return false;
    }
  };
  const must = async (name, sql) => { if (!(await run(name, sql))) ok = false; };
  const refused = async (name, sql, code) => {
    const text = sql.split('\n').filter((l) => !l.startsWith('\\')).join('\n');
    try {
      await db.exec(text);
      check(name, false, '(ran, expected a refusal)');
    } catch (error) {
      await db.exec('rollback;').catch(() => {});
      check(name, error.message.includes(code) || error.code === code, `-> ${error.code ?? ''} ${error.message}`);
    }
  };
  const one = async (sql) => (await db.query(sql)).rows[0];
  const login = async (who) => {
    await db.query(`select set_config('request.jwt.claim.sub', '${U(who)}', false)`);
    return (await one(`select mazer.mazer_streak_login_v1('${U(who)}') as s`)).s;
  };
  const row = (who) => one(`select current_streak as c, best_streak as b, last_play_day::text as d from mazer.mazer_streak_states where user_id = '${U(who)}'`);
  const utcToday = async () => (await one("select (timezone('utc', now()))::date::text as d")).d;
  const boardRows = async (who = 'a1') => {
    await db.query(`select set_config('request.jwt.claim.sub', '${U(who)}', false)`);
    return (await one('select mazer.mazer_leaderboard_streak_v1(100) as b')).b;
  };
  const agreement = async (label) => {
    const b = await boardRows();
    const truth = (await db.query(`select p.username, s.best_streak from mazer.mazer_streak_states s
      join mazer.mazer_profiles p on p.user_id = s.user_id where p.username is not null and not p.leaderboard_hidden
      order by s.best_streak desc, p.username collate "C"`)).rows;
    const same = b.rows.length === truth.length && b.rows.every((r, i) => r.username === truth[i].username && r.value === truth[i].best_streak);
    check(`${label}: board rows = mazer_streak_states.best_streak (named, unhidden, best desc)`, same,
      JSON.stringify(b.rows.map((r) => `${r.rank}:${r.username}=${r.value}`)));
    const self = (await one(`select mazer.mazer_streak_state_build_v1('${U('a1')}', (timezone('utc', now()))::date) as s`)).s;
    check(`${label}: caller self.value = the badge state's bestStreak`, b.self.value === self.bestStreak, `${b.self.value} vs ${self.bestStreak}`);
  };

  // --- live shape ---------------------------------------------------------------------------------------------------
  const templates = join(repo, 'scripts', 'db-scratch', 'templates');
  await must('roles', read(join(templates, '00-roles.sql')).replace(/alter role postgres nosuperuser login;/g, ''));
  await must('auth stand-ins (harness template)', read(join(templates, '10-auth-stub.sql')));
  await must('app stub (boards scratch, mazer schema)', read(join(boards, 'scratch-test', 'pg17', 'app-stub.sql')));
  await must('stub-super (boards scratch)', read(join(boards, 'scratch-test', 'pg17', 'stub-super.sql')));
  await must('coin ledger migration (real, live)', read(join(repo, 'supabase', 'migrations', '20261212155959_mazer_coin_seen_sync_v1.sql')));
  await must('streak-claim apply.sql (real, live)', read(join(proposals, 'mazer-streak-claim-20261219', 'apply.sql')));
  // The daily-maze preflight pins mazer_coin_state_v1 to the streak-payout body (S10), so payout comes first.
  await must('streak-payout apply.sql (real, live)', read(join(proposals, 'mazer-streak-payout-20261219', 'apply.sql')));
  await must('daily-maze v3 apply.sql (real, live)', read(join(proposals, 'mazer-daily-maze-20261220-v3', 'apply.sql')));
  await must('boards seed', read(join(boards, 'scratch-test', 'pg17', 'seed.sql')));
  await must('boards apply.sql (real, live since 2026-12-24)', read(join(boards, 'apply.sql')));
  const liveMd5 = (await one("select md5(prosrc) as m from pg_proc where oid = to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)')")).m;
  check('live board body md5 = the guard value', liveMd5 === OLD_BOARD_MD5, liveMd5);
  const before = await boardRows();
  check('before: the board ranks Daily finishes (charlie 5 first, hotel/bravo client rows not counted)',
    before.rows[0]?.username === 'charlie' && before.rows[0]?.value === 5 && !before.rows.some((r) => r.username === 'hotel'),
    JSON.stringify(before.rows.map((r) => `${r.username}=${r.value}`)));
  const pre = await one(read(join(proposal, 'preimage.sql')));
  check('preimage.sql reads the expected live state', pre.board_md5 === OLD_BOARD_MD5 && pre.login_absent && pre.play_present
    && pre.audit_absent && pre.board_authenticated_exec && !pre.board_anon_exec, JSON.stringify(pre));

  // --- apply ----------------------------------------------------------------------------------------------------------
  const apply = read(join(proposal, 'apply.sql'));
  await must('apply.sql (unchanged file)', apply);
  const today = await utcToday();

  // Login rules on foxtrot (f6: profile, no streak row).
  let s = await login('f6');
  check('day 1: first login of an account with no row = 1 (never 0)', s.currentStreak === 1 && s.bestStreak === 1 && s.playedToday === true, JSON.stringify(s));
  s = await login('f6');
  check('same UTC day: a second login changes nothing', s.currentStreak === 1 && s.bestStreak === 1);
  await db.exec(`update mazer.mazer_streak_states set current_streak = 4, best_streak = 4, last_play_day = date '${today}' - 1 where user_id = '${U('f6')}'`);
  s = await login('f6');
  check('consecutive: logged in yesterday -> +1, best follows', s.currentStreak === 5 && s.bestStreak === 5, JSON.stringify(s));
  await db.exec(`update mazer.mazer_streak_states set last_play_day = date '${today}' - 3 where user_id = '${U('f6')}'`);
  s = await login('f6');
  check('gap: missed days -> back to 1 (not 0), best kept', s.currentStreak === 1 && s.bestStreak === 5, JSON.stringify(s));
  for (const tz of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
    await db.exec(`set timezone = '${tz}'; delete from mazer.mazer_streak_states where user_id = '${U('99')}'`);
    await login('99');
    const r = await row('99');
    check(`UTC day boundary: session time zone ${tz} still writes the UTC day`, r.d === today && r.c === 1, JSON.stringify(r));
  }
  await db.exec("reset timezone; delete from mazer.mazer_streak_states where user_id = '" + U('99') + "'");
  await db.query(`select set_config('request.jwt.claim.sub', '${U('a1')}', false)`);
  await refused('another account id is refused (28000)', `select mazer.mazer_streak_login_v1('${U('b2')}')`, '28000');
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  await refused('no signed-in account is refused (28000)', `select mazer.mazer_streak_login_v1('${U('a1')}')`, '28000');
  await refused('anon cannot call the login function', `set role anon; select mazer.mazer_streak_login_v1('${U('a1')}');`, 'permission denied');
  await db.exec('reset role;').catch(() => {});
  await db.query(`select set_config('request.jwt.claim.sub', '${U('a7')}', false)`);
  await db.exec('set role authenticated;');
  const asAuth = await one(`select mazer.mazer_streak_login_v1('${U('a7')}') as s`).catch((e) => ({ error: e.message }));
  await db.exec('reset role;').catch(() => {});
  check('the authenticated role can call it', !asAuth?.error && (await row('a7'))?.c === 1, JSON.stringify(asAuth));
  await db.exec(`delete from mazer.mazer_streak_states where user_id = '${U('a7')}'`);
  const noDaily = await one(`select count(*)::int as n from mazer.mazer_daily_attempts where user_id = '${U('f6')}'`);
  check('not tied to Daily or coin claims: foxtrot has no Daily row and no claim, the streak still counts', noDaily.n === 0 && (await row('f6')).c === 1);

  await agreement('after apply');
  const afterBoard = await boardRows();
  check('the board now ranks the LOGIN best (hotel 50, bravo 7), Daily-only charlie leaves it',
    afterBoard.rows[0].username === 'hotel' && afterBoard.rows[0].value === 50 && !afterBoard.rows.some((r) => r.username === 'charlie'));
  check('signing in opens the daily coin claim (claimable after login, no level finished)', s.claimable === true);
  await refused('second apply is refused by its own preflight', apply, 'MAZER_STREAK_LOGIN_ALREADY_APPLIED');

  // --- backfill -------------------------------------------------------------------------------------------------------
  // First-login row written before the backfill (account 99: no Daily row, no earlier streak row).
  s = await login('99');
  check('first-login row before the backfill = 1 / 1 / today', s.currentStreak === 1 && s.bestStreak === 1 && (await row('99')).d === today, JSON.stringify(s));
  const preRows = (await db.query('select user_id::text as u, current_streak as c, best_streak as b, last_play_day::text as d from mazer.mazer_streak_states order by 1')).rows;
  notices.length = 0;
  await must('backfill.sql', read(join(proposal, 'backfill.sql')));
  console.log(`  ${notices.filter((n) => n.includes('MAZER_STREAK_LOGIN_BACKFILL')).join(' | ')}`);
  const c3 = await row('c3');
  check('backfill: Daily days of any status count (charlie 12-01..12-06 incl. a rejected day = 6, inserted)', c3?.c === 6 && c3.b === 6 && c3.d === '2026-12-06', JSON.stringify(c3));
  const b2 = await row('b2');
  check('backfill: Daily days join the stored run (bravo 12-10..12 + stored 12-12..18 = 9)', b2.c === 9 && b2.b === 9 && b2.d === '2026-12-18', JSON.stringify(b2));
  const a1 = await row('a1');
  check('backfill: best raised to the longest proven run, current stays the latest run (alpha 1 / best 3)', a1.c === 1 && a1.b === 3, JSON.stringify(a1));
  const a8 = await row('a8');
  check('backfill: nothing is lowered (hotel 50 untouched)', a8.c === 50 && a8.b === 50);
  const audit = await one('select count(*)::int as n, count(*) filter (where inserted)::int as ins from mazer.mazer_streak_login_backfill_20261227');
  const auditAcl = await one("select has_table_privilege('authenticated', 'mazer.mazer_streak_login_backfill_20261227', 'select') as a, has_table_privilege('service_role', 'mazer.mazer_streak_login_backfill_20261227', 'select') as s");
  check('audit table records every changed row and is closed to client roles', audit.n > 0 && !auditAcl.a && !auditAcl.s, JSON.stringify({ ...audit, ...auditAcl }));
  await agreement('after backfill');
  await refused('a second backfill is refused', read(join(proposal, 'backfill.sql')), 'MAZER_STREAK_LOGIN_BACKFILL_ALREADY_RUN');
  const r99 = await row('99');
  const audit99 = await one(`select count(*)::int as n from mazer.mazer_streak_login_backfill_20261227 where user_id = '${U('99')}'`);
  check('backfill leaves a first-login row alone (99 still 1 / 1 / today, not in the audit)', r99.c === 1 && r99.b === 1 && r99.d === today && audit99.n === 0, JSON.stringify(r99));
  // Ordering: a sign-in after the backfill lands on top of the backfilled row (charlie 12-06 run of 6 -> gap -> 1, best 6).
  s = await login('c3');
  check('login after the backfill lands on top (charlie: 1 today, best 6 kept)', s.currentStreak === 1 && s.bestStreak === 6 && (await row('c3')).d === today, JSON.stringify(s));
  const c3After = await row('c3');
  // A player acts after the backfill: e5 gets a later change, which the rollback must keep.
  await db.exec(`update mazer.mazer_streak_states set current_streak = current_streak + 1, best_streak = best_streak + 1 where user_id = '${U('e5')}'`);
  const e5 = await row('e5');
  // Ordering outside the lock (defensive): an audit row marked "not inserted" with no old values must be kept, never
  // restored as NULLs. Simulated for 99 (its row unchanged since).
  await db.exec(`insert into mazer.mazer_streak_login_backfill_20261227 (user_id, inserted, old_current, old_best, old_last, new_current, new_best, new_last)
    values ('${U('99')}', false, null, null, null, 1, 1, date '${today}')`);
  notices.length = 0;
  await must('rollback-backfill.sql', read(join(proposal, 'rollback-backfill.sql')));
  console.log(`  ${notices.filter((n) => n.includes('ROLLBACK')).join(' | ')}`);
  const postRows = (await db.query('select user_id::text as u, current_streak as c, best_streak as b, last_play_day::text as d from mazer.mazer_streak_states order by 1')).rows;
  const keptE5 = postRows.find((r) => r.u === U('e5'));
  const keptC3 = postRows.find((r) => r.u === U('c3'));
  const changedSince = new Set([U('e5'), U('c3')]);
  const restOk = preRows.every((r) => JSON.stringify(postRows.find((p) => p.u === r.u)) === JSON.stringify(r))
    && postRows.filter((r) => !changedSince.has(r.u)).length === preRows.length;
  check('rollback-backfill restores every pre-backfill row exactly and removes inserted rows', restOk);
  check('rollback-backfill keeps a row the player changed since', keptE5 && keptE5.c === e5.c && keptE5.b === e5.b, JSON.stringify(keptE5));
  check('rollback-backfill keeps an inserted row a later sign-in changed (charlie)', keptC3 && keptC3.c === c3After.c && keptC3.b === c3After.b && keptC3.d === c3After.d, JSON.stringify(keptC3));
  const kept99 = postRows.find((r) => r.u === U('99'));
  check('rollback-backfill skips an audit row with no old values (99 kept 1 / 1, no NULL written)', kept99 && kept99.c === 1 && kept99.b === 1 && kept99.d === today, JSON.stringify(kept99));
  check('rollback-backfill notice counts the kept rows', notices.some((n) => /kept_changed_since=3\b/.test(n)), notices.join(' | '));
  check('rollback-backfill drops the audit table', (await one("select to_regclass('mazer.mazer_streak_login_backfill_20261227') is null as g")).g === true);
  await db.exec(`delete from mazer.mazer_streak_states where user_id in ('${U('e5')}', '${U('c3')}', '${U('99')}')`);

  // --- rollback -------------------------------------------------------------------------------------------------------
  await must('rollback.sql', read(join(proposal, 'rollback.sql')));
  const rb = await one(read(join(proposal, 'readback-after-rollback.sql')));
  check('readback-after-rollback: login gone, the 2026-12-24 board body is back (md5), ACL kept', rb.login_absent && rb.board_md5 === OLD_BOARD_MD5
    && rb.board_authenticated_exec && !rb.board_anon_exec && rb.audit_absent, JSON.stringify(rb));
  const again = await boardRows();
  check('after rollback the board ranks Daily finishes again', again.rows[0]?.username === 'charlie' && again.rows[0]?.value === 5);
  const oldComment = (await one("select obj_description(to_regprocedure('mazer.mazer_leaderboard_streak_v1(integer)'), 'pg_proc') as c")).c;
  check('rollback restores the old board comment', oldComment.includes('server-verified daily-maze finishes'));

  // md5 guard: a board someone changed since must stop the apply with nothing written.
  const rollbackSql = read(join(proposal, 'rollback.sql'));
  const oldFn = rollbackSql.slice(rollbackSql.indexOf('create or replace function mazer.mazer_leaderboard_streak_v1'), rollbackSql.indexOf('$$;', rollbackSql.indexOf('create or replace function mazer.mazer_leaderboard_streak_v1')) + 3);
  await db.exec(oldFn.replace('from me;', 'from me ;'));
  await refused('apply is refused when the live board body changed (md5 guard)', apply, 'MAZER_STREAK_LOGIN_PREIMAGE_BOARD_MD5');
  check('the refused apply wrote nothing', (await one("select to_regprocedure('mazer.mazer_streak_login_v1(uuid)') is null as g")).g === true);
  await db.exec(oldFn);

  // --- clean re-apply + md5 -------------------------------------------------------------------------------------------
  await must('clean re-apply after rollback', apply);
  const post = await db.query(read(join(proposal, 'postimage-readback.sql')));
  console.log(`postimage-readback: ${JSON.stringify(post.rows.map((r) => ({ f: r.function_name, md5: r.body_md5, def: r.definer, auth: r.authenticated_exec, anon: r.anon_exec, svc: r.service_role_exec, daily: r.board_reads_daily })))}`);
  check('postimage: definer, authenticated only, board reads no Daily table', post.rows.length === 2 && post.rows.every((r) => r.definer
    && r.authenticated_exec && !r.anon_exec && !r.service_role_exec && !r.board_reads_daily));
  const bodies = [];
  for (let at = apply.indexOf('as $$'); at !== -1; at = apply.indexOf('as $$', at + 5)) bodies.push(apply.slice(at + 5, apply.indexOf('$$;', at + 5)));
  const fileMd5 = bodies.map((b) => createHash('md5').update(b, 'utf8').digest('hex'));
  const dbMd5 = post.rows.map((r) => r.body_md5);
  console.log(`md5(prosrc) in pglite catalog: ${dbMd5.join(' ')}`);
  console.log(`md5 of the apply.sql bodies (LF): ${fileMd5.join(' ')}`);
  check('md5(prosrc) = md5 of the file bodies (login, board)', bodies.length === 2 && fileMd5.every((m, i) => m === dbMd5[i]));
  console.log(`checks=${checks}`);
  console.log(ok ? 'PGLITE RESULT: PASS' : 'PGLITE RESULT: FAIL');
  process.exit(ok ? 0 : 1);
})().catch((error) => { console.log(`FAIL  runner: ${error.stack}`); process.exit(1); });
