#!/usr/bin/env node
// PG17 lifecycle + rollback-keeps-rows driver for the level-stars proposal. TEST EVIDENCE ONLY: it never edits apply.sql /
// rollback.sql, only runs them. Needs a scratch cluster from scripts/db-scratch/scratch-pg.mjs (init + build with this folder's
// stub-super.sql and app-stub.sql). Talks to 127.0.0.1 only, as the non-superuser runner `postgres` (scratch_super only clones and
// drops the throwaway databases). Refuses every live / local-Supabase port.
//   node pg17-extra.mjs --port 55471
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROPOSAL = resolve(HERE, '..', '..');
const PSQL = join(process.env.MAZER_SCRATCH_PG_BIN ?? 'C:\\Program Files\\PostgreSQL\\17\\bin', 'psql.exe');
const portArg = process.argv.indexOf('--port');
const PORT = portArg > 0 ? process.argv[portArg + 1] : '55471';
if (['5432', '5433', '6543', '54321', '54322', '54323', '54324'].includes(PORT)) throw new Error('refusing a live/local-supabase port');
const BODY_MD5 = 'ebfa3e5cef615d644f5ac417e55467e0';
const PINNED = {
  'apply.sql': 'f31847f9f14c617ecc4dfb7d1b8a5d0fecd5d6c09b70fc7dad54c3d285fc1c2c',
  'rollback.sql': '273f9633dd8353e031850caf451f20352e8d9b1946b775cc43c12cfa65042549',
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
let failures = 0;
const say = (s = '') => console.log(s);
const check = (name, ok, detail = '') => { if (!ok) failures += 1; say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`); return ok; };
function psql(db, role, { file, sql } = {}) {
  const args = ['-X', '-h', '127.0.0.1', '-p', PORT, '-U', role, '-d', db, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
  if (file) args.push('-f', file);
  if (sql) args.push('-q', '-A', '-t', '-c', sql);
  const r = spawnSync(PSQL, args, { encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' } });
  return { status: r.status, out: (r.stdout ?? '').replace(/\r\n/g, '\n'), err: (r.stderr ?? '').replace(/\r\n/g, '\n') };
}
const scalar = (db, sql, role = 'postgres') => { const r = psql(db, role, { sql }); if (r.status !== 0) throw new Error(`${sql}\n${r.err}`); return r.out.trim(); };
const sup = (sql) => { const r = psql('postgres', 'scratch_super', { sql }); if (r.status !== 0) throw new Error(r.err); return r.out.trim(); };
const file = (name) => join(PROPOSAL, name);
const bare = (name) => readFileSync(file(name), 'utf8').split('\n').filter((l) => !l.startsWith('--')).join('\n');
const first = (s) => (s.split('\n').find((l) => l.trim() !== '') ?? '').trim();
const A1 = '00000000-0000-0000-0000-0000000000a1';
const call = (db, uid, json, role = 'authenticated') => psql(db, 'postgres', {
  sql: `set role ${role}; select set_config('request.jwt.claim.sub', '${uid}', false); select mazer.mazer_level_stars_sync_v1('${uid}', '${json}'::jsonb)::text;`,
});

say('# PG17 lifecycle + rollback-keeps-rows run for mazer-level-stars-20261218');
say(`# server: ${scalar('postgres', 'select version()', 'scratch_super')}`);
say(`# port ${PORT} (127.0.0.1 only, throwaway cluster, no env/credential/Supabase involvement)`);
for (const [f, h] of Object.entries(PINNED)) { const a = sha(readFileSync(file(f))); check(`frozen file ${f} sha256 equals the pinned hash`, a === h, a.slice(0, 12)); }
const runner = scalar('postgres', "select current_user || ',super=' || rolsuper::text || ',bypassrls=' || rolbypassrls::text from pg_roles where rolname = current_user");
check('runner role is a non-superuser', /,super=false,/.test(runner), runner);
const memberOfAuthAdmin = scalar('postgres', "select pg_has_role('postgres','supabase_auth_admin','member')");
say(`postgres member of supabase_auth_admin: ${memberOfAuthAdmin}`);

const db = `stars_life_${Date.now()}`;
sup(`create database ${db} template stub owner postgres`);
try {
  say('\n## A. lifecycle as the non-superuser runner');
  check('seed.sql', psql(db, 'postgres', { file: file('scratch-test/pg17/seed.sql') }).status === 0);
  const pre = scalar(db, bare('preimage-absence.sql'));
  say(`preimage-absence row: ${pre}`);
  const ap = psql(db, 'postgres', { file: file('apply.sql') });
  check('apply.sql runs clean', ap.status === 0, first(ap.err));
  const post = scalar(db, bare('postimage-readback.sql'));
  const safe = scalar(db, bare('postimage-readback-wrapper-safe.sql'));
  say(`postimage-readback (original):\n${post}`);
  say(`postimage-readback-wrapper-safe:\n${safe}`);
  const [fc, md5, secdef, cfg, owner, aex, nex, sex, rls, pols, clientPrivs, svcSel, rows] = post.split('|');
  const [sfc, smd5, ssecdef, scfg, sowner, saex, snex, ssex, srls, spols, sclientAcl, ssvcPrivs, scols, spk, sfk, schecks, srows] = safe.split('|');
  check('original read-back: function_count 1, body md5 = reviewed md5', fc === '1' && md5 === BODY_MD5, md5);
  check('twin gives the same facts as the original (function, md5, secdef, config, owner, execute grants, rls, policies, rows)',
    [sfc, smd5, ssecdef, scfg, sowner, saex, snex, ssex, srls, spols, srows].join('|') === [fc, md5, secdef, cfg, owner, aex, nex, sex, rls, pols, rows].join('|'));
  check('twin: client_acl_entries 0 and service_role_privs {SELECT} (= original client_table_privs f, service_role_select t)',
    sclientAcl === '0' && ssvcPrivs === '{SELECT}' && clientPrivs === 'f' && svcSel === 't');
  check('twin: secdef t, config search_path + lock_timeout, authenticated yes / anon no / service_role no, rls t, 0 policies, 0 rows',
    ssecdef === 't' && /search_path=/.test(scfg) && scfg.includes(String.raw`\"\"`) && /lock_timeout=3s/.test(scfg) && saex === 't' && snex === 'f' && ssex === 'f' && srls === 't' && spols === '0' && srows === '0');
  check('twin: 7 columns in order with types and not null',
    scols === 'user_id:uuid:notnull,level:integer:notnull,stars:smallint:notnull,best_moves:integer:notnull,par:integer:notnull,created_at:timestamp with time zone:notnull,updated_at:timestamp with time zone:notnull', scols);
  check('twin: primary key (user_id, level)', spk === 'PRIMARY KEY (user_id, level)', spk);
  check('twin: foreign key to auth.users(id) on delete cascade', /FOREIGN KEY \(user_id\) REFERENCES auth\.users\(id\) ON DELETE CASCADE/.test(sfk), sfk);
  check('twin: 4 check constraints', schecks.split(' ; ').length === 4, schecks);
  check('runner owns the function', sowner === 'postgres', sowner);

  say('\n## B. a few rows, then rollback keeps the table');
  const w = call(db, A1, '[{"level":1,"stars":3,"bestMoves":10,"par":10},{"level":2,"stars":2,"bestMoves":14,"par":10}]');
  check('two rows written through the function as authenticated', w.status === 0, first(w.err));
  const before = scalar(db, "select count(*) || '|' || md5(string_agg(t::text, ',' order by level)) from mazer.mazer_level_stars t");
  say(`rows before rollback (count|md5 of all rows incl. timestamps): ${before}`);
  const rb = psql(db, 'postgres', { file: file('rollback.sql') });
  check('rollback.sql runs clean with rows present', rb.status === 0, first(rb.err));
  check('rollback raised MAZER_STARS_ROLLBACK_KEPT_TABLE rows=2', /MAZER_STARS_ROLLBACK_KEPT_TABLE rows=2/.test(rb.err));
  const after = scalar(db, "select count(*) || '|' || md5(string_agg(t::text, ',' order by level)) from mazer.mazer_level_stars t");
  say(`rows after rollback: ${after}`);
  check('every row is byte-identical after the rollback', before === after);
  const rar = scalar(db, bare('readback-after-rollback.sql'));
  check('readback-after-rollback = t|2|0 (table kept, 0 functions)', rar === 't|2|0', rar);
  const priv = scalar(db, "select (select count(*) from pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a, pg_catalog.pg_roles r where c.oid='mazer.mazer_level_stars'::regclass and r.oid=a.grantee and r.rolname in ('anon','authenticated'))::text || '|' || (select relrowsecurity::text from pg_class where oid='mazer.mazer_level_stars'::regclass)");
  check('kept table still has no client privilege and RLS on', priv === '0|true', priv);
  const gone = call(db, A1, '[]');
  check('function is gone after rollback (42883)', gone.status !== 0 && /42883/.test(gone.err), first(gone.err));
  const rb2 = psql(db, 'postgres', { file: file('rollback.sql') });
  check('rollback is idempotent when run again (still keeps the rows)', rb2.status === 0 && /KEPT_TABLE rows=2/.test(rb2.err));
  const re = psql(db, 'postgres', { file: file('apply.sql') });
  check('apply over the KEPT table is refused by the preflight (TABLE_EXISTS); rows untouched', re.status !== 0 && /MAZER_STARS_PREIMAGE_TABLE_EXISTS/.test(re.err) && scalar(db, 'select count(*) from mazer.mazer_level_stars') === '2', first(re.err));
  say('NOTE (owner decision, documented in README): after a rollback that kept the table, a re-apply needs the kept table dealt with first (preflight refuses by design).');
  scalar(db, 'truncate mazer.mazer_level_stars');
  const rb3 = psql(db, 'postgres', { file: file('rollback.sql') });
  check('after the owner empties the table: rollback drops it', rb3.status === 0 && scalar(db, bare('readback-after-rollback.sql')) === 'f||0');
  const ap2 = psql(db, 'postgres', { file: file('apply.sql') });
  check('clean re-apply runs', ap2.status === 0, first(ap2.err));
  check('body md5 after re-apply equals the reviewed md5', scalar(db, bare('postimage-readback-wrapper-safe.sql')).split('|')[1] === BODY_MD5);
} finally {
  try { sup(`drop database if exists ${db}`); } catch (e) { say(`cleanup: ${e.message}`); }
}
say(failures === 0 ? '\nALL PASS' : `\n${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);
