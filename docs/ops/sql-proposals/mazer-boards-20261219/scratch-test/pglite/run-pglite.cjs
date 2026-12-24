// In-memory Postgres (pglite) run of the boards proposal (adapted from mazer-streak-claim-20261219).
// Usage (from anywhere):  node run-pglite.cjs [path-to-pglite-sandbox]
//   default sandbox C:/ATLAS/tmp/pglite-sandbox-20261115 (pinned @electric-sql/pglite, memory reference-sql-sandbox-pglite).
// Runs: roles + auth stand-ins (scripts/db-scratch/templates) -> app-stub -> stub-super -> the REAL coin-ledger migration
// (supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql, live since 2026-12-12) -> the REAL streak-claim
// proposal apply.sql (docs/ops/sql-proposals/mazer-streak-claim-20261219, must be applied first) -> the REAL daily-maze
// proposal apply.sql (docs/ops/sql-proposals/mazer-daily-maze-20261220-v3, also a prerequisite) -> seed -> boards
// apply.sql (as given, unchanged) -> check.sql (every CHECK_PASS / CHECK_FAILED notice is echoed) -> second apply (must be
// refused) -> rollback.sql -> readback-after-rollback -> a clean re-apply -> md5 of the stored bodies vs the file bodies.
// KNOWN DIFFERENCE from a PG17 run: pglite's session user is a SUPERUSER, so `postgres` is not the least-privileged runner
// the live one is; `set role authenticated|anon` still bites, the ACL assertions read the catalog.
const { createRequire } = require('node:module');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { createHash } = require('node:crypto');
const sandbox = process.argv[2] ?? 'C:/ATLAS/tmp/pglite-sandbox-20261115';
const { PGlite } = createRequire(join(sandbox, 'package.json'))('@electric-sql/pglite');
const here = __dirname;
const proposal = resolve(here, '..', '..');
const repo = resolve(proposal, '..', '..', '..', '..');
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const EXPECTED_PASSES = 16;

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
  ok = (await run('coin ledger migration (real, live file)',
    read(join(repo, 'supabase', 'migrations', '20261212155959_mazer_coin_seen_sync_v1.sql')))) && ok;
  ok = (await run('streak-claim apply.sql (real proposal, prerequisite)',
    read(join(proposal, '..', 'mazer-streak-claim-20261219', 'apply.sql')))) && ok;
  ok = (await run('daily-maze apply.sql (real proposal, prerequisite)',
    read(join(proposal, '..', 'mazer-daily-maze-20261220-v3', 'apply.sql')))) && ok;
  ok = (await run('seed', read(join(here, '..', 'pg17', 'seed.sql')))) && ok;
  const apply = read(join(proposal, 'apply.sql'));
  ok = (await run('boards apply.sql (unchanged file)', apply)) && ok;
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
  ok = (await run('rollback.sql', read(join(proposal, 'rollback.sql')))) && ok;
  const after = await db.query(read(join(proposal, 'readback-after-rollback.sql')));
  const a = after.rows[0];
  console.log(`readback-after-rollback (expect functions 0 and all four source tables true): ${JSON.stringify(a)}`);
  if (Number(a.functions) !== 0 || a.coin_ledger !== true || a.streak_table !== true || a.daily_table !== true
    || a.progression_table !== true) ok = false;
  ok = (await run('clean re-apply after rollback', apply)) && ok;
  const post = await db.query(read(join(proposal, 'postimage-readback.sql')));
  console.log(`postimage-readback: ${JSON.stringify(post.rows.map((r) => ({ f: r.function_name, md5: r.body_md5, def: r.security_definer, vol: r.volatility, auth: r.authenticated_exec, anon: r.anon_exec, svc: r.service_role_exec, pub: r.public_exec })))}`);
  const shapeOk = post.rows.every((r) => r.security_definer === true && r.volatility === 's' && r.authenticated_exec === true
    && r.anon_exec === false && r.service_role_exec === false && r.public_exec === false);
  // Bodies between "as $$" and "$$;" in file order = coins, streak = the read-back order.
  const bodies = [];
  for (let at = apply.indexOf('as $$'); at !== -1; at = apply.indexOf('as $$', at + 5)) {
    bodies.push(apply.slice(at + 5, apply.indexOf('$$;', at + 5)));
  }
  const fileMd5 = bodies.map((b) => createHash('md5').update(b, 'utf8').digest('hex'));
  const dbMd5 = post.rows.map((r) => r.body_md5);
  console.log(`md5(prosrc) in pglite catalog: ${dbMd5.join(' ')}`);
  console.log(`md5 of the apply.sql bodies (LF): ${fileMd5.join(' ')}`);
  const same = bodies.length === 3 && post.rows.length === 3 && fileMd5.every((m, i) => m === dbMd5[i]);
  const pass = same && shapeOk && fails.length === 0 && passes.length === EXPECTED_PASSES && ok;
  console.log(pass ? 'PGLITE RESULT: PASS' : 'PGLITE RESULT: FAIL');
  process.exit(pass ? 0 : 1);
})().catch((error) => { console.log(`FAIL  runner: ${error.stack}`); process.exit(1); });
