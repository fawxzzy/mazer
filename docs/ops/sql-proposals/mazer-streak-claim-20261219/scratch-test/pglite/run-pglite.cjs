// In-memory Postgres (pglite) run of the streak-claim proposal (adapted from mazer-mail-state-20261217).
// Usage (from anywhere):  node run-pglite.cjs [path-to-pglite-sandbox]
//   default sandbox C:/ATLAS/tmp/pglite-sandbox-20261115 (pinned @electric-sql/pglite, memory reference-sql-sandbox-pglite).
// Runs: roles + auth stand-ins (scripts/db-scratch/templates) -> app-stub -> stub-super -> seed -> apply.sql (as given,
// unchanged) -> check.sql (every CHECK_PASS / CHECK_FAILED notice is echoed) -> second apply (must be refused) ->
// rollback.sql -> a clean re-apply -> md5 of the stored body vs the file body.
// KNOWN DIFFERENCE from a PG17 run: pglite's session user is a SUPERUSER, so `postgres` is not the least-privileged runner
// the live one is; `set role authenticated|anon` still bites, the ACL assertions read the catalog. A PG17 scratch-pg.mjs
// pair run (non-superuser runner, locks) HAS been done: see ../pg17/run-pg17-pair.txt and ../pg17/run-pg17-extra.txt.
const { createRequire } = require('node:module');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const sandbox = process.argv[2] ?? 'C:/ATLAS/tmp/pglite-sandbox-20261115';
const { PGlite } = createRequire(join(sandbox, 'package.json'))('@electric-sql/pglite');
const here = __dirname;
const proposal = resolve(here, '..', '..');
const repo = resolve(proposal, '..', '..', '..', '..');
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

(async () => {
  const notices = [];
  const db = new PGlite({ debug: 0 });
  const run = async (name, sql) => {
    const text = sql.split('\n').filter((l) => !l.startsWith('\\')).join('\n');
    try {
      await db.exec(text, { onNotice: (n) => notices.push(n.message ?? String(n)) });
      console.log(`PASS  ${name}`);
      return true;
    } catch (error) {
      console.log(`${name.includes('is refused') ? 'REFUSED (expected)' : 'FAIL'}  ${name}: ${error.message}`);
      return false;
    }
  };
  const templates = join(repo, 'scripts', 'db-scratch', 'templates');
  const roles = read(join(templates, '00-roles.sql')).replace(/alter role postgres nosuperuser login;/g, '');
  let ok = await run('roles', roles);
  ok = (await run('auth stand-ins (harness template)', read(join(templates, '10-auth-stub.sql')))) && ok;
  ok = (await run('app stub (mazer schema)', read(join(here, '..', 'pg17', 'app-stub.sql')))) && ok;
  ok = (await run('stub-super (role memberships)', read(join(here, '..', 'pg17', 'stub-super.sql')))) && ok;
  ok = (await run('seed', read(join(here, '..', 'pg17', 'seed.sql')))) && ok;
  const apply = read(join(proposal, 'apply.sql'));
  ok = (await run('apply.sql (unchanged file)', apply)) && ok;
  notices.length = 0;
  ok = (await run('check.sql', read(join(here, '..', 'pg17', 'check.sql')))) && ok;
  await db.exec('rollback;').catch(() => {}); // a failed check leaves its transaction open
  const passes = notices.filter((m) => m.includes('CHECK_PASS'));
  const fails = notices.filter((m) => m.includes('CHECK_FAILED'));
  passes.forEach((m) => console.log(`  ${m}`));
  console.log(`CHECK_PASS count=${passes.length} CHECK_FAILED count=${fails.length}`);
  const second = await run('second apply is refused by its own preflight', apply);
  if (second) ok = false; // the refusal is the EXPECTED outcome
  await db.exec('rollback;').catch(() => {});
  ok = (await run('rollback.sql (empty table: dropped)', read(join(proposal, 'rollback.sql')))) && ok;
  const after = await db.query("select to_regclass('mazer.mazer_streak_states') is not null as t, (select count(*)::int from pg_proc where proname like 'mazer_streak_%') as f");
  console.log(`after rollback (expect t=false f=0): ${JSON.stringify(after.rows[0])}`);
  if (after.rows[0].t !== false || after.rows[0].f !== 0) ok = false;
  // Rollback with rows keeps the table: re-apply, write one row as the function, roll back, read back.
  ok = (await run('re-apply for the kept-rows rollback', apply)) && ok;
  ok = (await run('one row through the function', "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',false); select mazer.mazer_streak_play_v1('00000000-0000-0000-0000-0000000000a1');")) && ok;
  ok = (await run('rollback.sql (rows: table kept)', read(join(proposal, 'rollback.sql')))) && ok;
  const kept = await db.query(read(join(proposal, 'readback-after-rollback.sql')));
  console.log(`readback-after-rollback with a row (expect true,1,0): ${JSON.stringify(kept.rows[0])}`);
  if (kept.rows[0].streak_table !== true || Number(kept.rows[0].streak_rows) !== 1 || Number(kept.rows[0].functions) !== 0) ok = false;
  await db.exec('drop table mazer.mazer_streak_states;');
  ok = (await run('clean re-apply after rollback', apply)) && ok;
  const post = await db.query(read(join(proposal, 'postimage-readback.sql')));
  console.log(`postimage-readback: ${JSON.stringify(post.rows.map((r) => ({ f: r.function_name, md5: r.body_md5, def: r.security_definer, auth: r.authenticated_exec, anon: r.anon_exec, svc: r.service_role_exec, rls: r.table_rls, rows: String(r.rows) })))}`);
  // Bodies between "as $$" and "$$;" in file order = build, state, play, claim = the read-back order.
  const bodies = [];
  for (let at = apply.indexOf('as $$'); at !== -1; at = apply.indexOf('as $$', at + 5)) {
    const end = apply.indexOf('$$;', at + 5);
    bodies.push(apply.slice(at + 5, end));
  }
  const fileMd5 = bodies.map((b) => require('node:crypto').createHash('md5').update(b, 'utf8').digest('hex'));
  const dbMd5 = post.rows.map((r) => r.body_md5);
  console.log(`md5(prosrc) in pglite catalog: ${dbMd5.join(' ')}`);
  console.log(`md5 of the apply.sql bodies (LF): ${fileMd5.join(' ')}`);
  const same = bodies.length === 4 && post.rows.length === 4 && fileMd5.every((m, i) => m === dbMd5[i]);
  const pass = same && fails.length === 0 && passes.length === 10 && ok;
  console.log(pass ? 'PGLITE RESULT: PASS' : 'PGLITE RESULT: FAIL');
  process.exit(pass ? 0 : 1);
})().catch((error) => { console.log(`FAIL  runner: ${error.stack}`); process.exit(1); });
