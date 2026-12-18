// In-memory Postgres (pglite) run of the Mail read-state proposal: second, independent engine next to the PG17 harness.
// Usage (from anywhere):  node run-pglite.cjs [path-to-pglite-sandbox]
//   default sandbox C:/ATLAS/tmp/pglite-sandbox-20261115 (pinned @electric-sql/pglite, memory reference-sql-sandbox-pglite).
// Runs: roles + auth stand-ins (scripts/db-scratch/templates) -> app-stub -> seed -> apply.sql (as given, unchanged) ->
// check.sql (every CHECK_PASS / CHECK_FAILED notice is echoed) -> rollback.sql -> a re-apply.
// KNOWN DIFFERENCE from the PG17 harness: pglite's session user is a SUPERUSER, so `postgres` is not the least-privileged
// runner the live one is; the checks that `set role authenticated|anon` still bite (SET ROLE drops to the real role), and
// the owner/ACL assertions read the catalog, but PG17 stays the authoritative run (non-superuser runner, real clone, locks).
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
  db.onNotice?.((n) => notices.push(n.message ?? String(n)));
  const run = async (name, sql) => {
    // psql meta-commands (\set ...) are not SQL
    const text = sql.split('\n').filter((l) => !l.startsWith('\\')).join('\n').replace(/ \\gset\s*$/gm, ';');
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
  const passes = notices.filter((m) => m.includes('CHECK_PASS'));
  const fails = notices.filter((m) => m.includes('CHECK_FAILED'));
  passes.forEach((m) => console.log(`  ${m}`));
  console.log(`CHECK_PASS count=${passes.length} CHECK_FAILED count=${fails.length}`);
  const second = await run('second apply is refused by its own preflight', apply);
  if (second) ok = false; // the refusal is the EXPECTED outcome; a FAIL line above is the pass here
  await db.exec('rollback;').catch(() => {}); // the refused apply leaves its transaction open
  ok = (await run('rollback.sql (empty table: dropped)', read(join(proposal, 'rollback.sql')))) && ok;
  const after = await db.query("select to_regclass('mazer.mazer_mail_state') is not null as t, (select count(*) from pg_proc where proname='mazer_mail_state_sync_v1') as f");
  console.log(`after rollback (expect t=false f=0): ${JSON.stringify(after.rows[0])}`);
  ok = (await run('clean re-apply after rollback', apply)) && ok;
  const md5 = await db.query("select md5(prosrc) as m from pg_proc where proname = 'mazer_mail_state_sync_v1'");
  console.log(`md5(prosrc) in pglite catalog: ${md5.rows[0].m}`);
  const body = apply.slice(apply.indexOf('as $$') + 5, apply.lastIndexOf('$$;'));
  const fileMd5 = require('node:crypto').createHash('md5').update(body, 'utf8').digest('hex');
  console.log(`md5 of the apply.sql body (LF):    ${fileMd5}`);
  console.log(md5.rows[0].m === fileMd5 && fails.length === 0 && ok ? 'PGLITE RESULT: PASS' : 'PGLITE RESULT: FAIL');
  process.exit(md5.rows[0].m === fileMd5 && fails.length === 0 && ok ? 0 : 1);
})().catch((error) => { console.log(`FAIL  runner: ${error.stack}`); process.exit(1); });
