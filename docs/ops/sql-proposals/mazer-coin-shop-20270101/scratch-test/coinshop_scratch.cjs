// Scratch test for the PROPOSED coin shop SQL (in-memory Postgres via pglite; never touches Supabase or any live DB).
// Layers: stand-ins (roles, auth.users, auth.uid(), mazer schema, mazer_progression_states), then the REAL coin ledger
// migration supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql verbatim, then apply.sql under test verbatim.
// Usage: PGLITE_SANDBOX=<folder with node_modules/@electric-sql/pglite> node coinshop_scratch.cjs <repo root>
// Limits (printed at the end): pglite is ONE connection, so the advisory-lock interleaving between two devices is not
// exercised; serialisation is argued from the lock call and covered by the primary keys + exact-balance sequence tests.
const { createRequire } = require('module');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sandbox = process.env.PGLITE_SANDBOX;
const { PGlite } = createRequire(`${sandbox}/package.json`)('@electric-sql/pglite');
const repo = process.argv[2];
const dir = path.join(repo, 'docs/ops/sql-proposals/mazer-coin-shop-20270101');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const read = (p) => fs.readFileSync(p);
const applySrc = read(path.join(dir, 'apply.sql')).toString('utf8');
const rollbackSrc = read(path.join(dir, 'rollback.sql')).toString('utf8');
const preimageSrc = read(path.join(dir, 'preimage-absence.sql')).toString('utf8');
const postimageSrc = read(path.join(dir, 'postimage-readback.sql')).toString('utf8');
const ledgerPath = path.join(repo, 'supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql');
const ledgerSrc = read(ledgerPath).toString('utf8');

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

const STANDINS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema mazer;
grant usage on schema mazer to anon, authenticated, service_role;
create table mazer.mazer_progression_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  player_level bigint not null default 1 check (player_level >= 1),
  player_completed_cycles bigint not null default 0 check (player_completed_cycles >= 0),
  mode text not null default 'endless',
  revision bigint not null default 0,
  constraint mazer_progression_states_completion_ordinal_check check ((player_level - 1) = player_completed_cycles)
);
alter table mazer.mazer_progression_states enable row level security;
insert into auth.users values ('${U1}'), ('${U2}'), ('${U3}');
`;

async function freshLedger() {
  const db = new PGlite();
  await db.exec(STANDINS);
  await db.exec(ledgerSrc);
  return db;
}
async function grants(db, user, n) {
  await db.query(
    `insert into mazer.mazer_coin_events (user_id, event_id, level) select $1, 'L' || (i + 1) || ':0:0', i + 1 from generate_series(1, $2::int) i`,
    [user, n],
  );
}
async function as(db, role, sub) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub ?? '']);
  if (role) await db.exec(`set role ${role}`);
}
async function call(db, sql, params) {
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { error: e }; }
}
const state = async (db, user) => (await call(db, 'select mazer.mazer_shop_state_v1($1) as s', [user])).rows?.[0]?.s;

async function suite(applySql, label, log) {
  let pass = 0, fail = 0;
  const failures = [];
  const check = (name, ok, detail = '') => {
    (ok ? pass++ : (fail++, failures.push(name)));
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  [' + detail + ']' : ''}`);
  };
  const db = await freshLedger();
  await grants(db, U1, 300); await grants(db, U2, 10); await grants(db, U3, 40);

  // --- preimage (before apply) ---
  const pre = (await db.query(preimageSrc)).rows[0];
  check('preimage: schema, auth.users, coin ledger present; no shop object; 0 functions',
    pre.schema_present && pre.auth_users_present && pre.coin_ledger_present && !pre.shop_items_present && !pre.shop_owned_present
    && !pre.shop_equipped_present && !pre.coin_spends_present && Number(pre.functions_found) === 0, JSON.stringify(pre));

  // --- apply ---
  let applyErr = null;
  try { await db.exec(applySql); } catch (e) { applyErr = e; }
  check('apply.sql runs in one transaction without error', !applyErr, applyErr ? applyErr.message : 'ok');
  if (applyErr) return { pass, fail, failures };
  const post = (await db.query(postimageSrc)).rows[0];
  const tables = post.tables;
  check('postimage: 4 tables, RLS on, 0 policies, no client privilege',
    tables.length === 4 && tables.every((t) => t.rls_on && Number(t.policies) === 0 && !t.client_privilege), JSON.stringify(tables));
  check('postimage: 12 items seeded', Number(post.items_seeded) === 12);
  const fx = post.functions;
  const fnOk = (name, auth, anon) => { const f = fx.find((x) => x.function.startsWith(`mazer.${name}(`)); return f && f.authenticated === auth && f.anon === anon; };
  check('postimage: 3 public functions authenticated-only, state_json nobody',
    fx.length === 4 && fnOk('mazer_shop_state_v1', true, false) && fnOk('mazer_shop_purchase_v1', true, false)
    && fnOk('mazer_shop_equip_v1', true, false) && fnOk('mazer_shop_state_json', false, false), JSON.stringify(fx));
  let re = {}; try { await db.exec(applySql); } catch (e) { re = { error: e }; }
  check('re-apply refused by preflight (MAZER_SHOP_PREIMAGE_TABLE_EXISTS)', !!re.error && /PREIMAGE_TABLE_EXISTS/.test(re.error.message), re.error?.message);
  await db.exec('rollback').catch(() => {});

  // --- as authenticated U1 ---
  await as(db, 'authenticated', U1);
  let s = await state(db, U1);
  check('state: balance 300, nothing owned, nothing equipped', s && Number(s.balance) === 300 && s.owned.length === 0 && Object.keys(s.equipped).length === 0, JSON.stringify(s));

  let r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.mint', 40]);
  s = r.rows?.[0]?.s;
  check('buy accent.mint at 40: bought, balance 260, owned', s && s.status === 'bought' && Number(s.balance) === 260 && s.owned.includes('accent.mint'), r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.mint', 40]);
  s = r.rows?.[0]?.s;
  check('replay of the same buy: owned, balance unchanged 260 (idempotent)', s && s.status === 'owned' && Number(s.balance) === 260, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.rose', 39]);
  s = r.rows?.[0]?.s;
  check('wrong expected price 39 for a 40 item: price_changed, nothing spent', s && s.status === 'price_changed' && Number(s.balance) === 260 && !s.owned.includes('accent.rose'), r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.rose', 1]);
  s = r.rows?.[0]?.s;
  check('client cannot set its own price (expected 1 for a 40 item): price_changed', s && s.status === 'price_changed' && Number(s.balance) === 260, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.nope', 40]);
  s = r.rows?.[0]?.s;
  check('unknown item: unknown_item, nothing spent', s && s.status === 'unknown_item' && Number(s.balance) === 260, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.teal', 0]);
  s = r.rows?.[0]?.s;
  check('default item (price 0): owned, no row stored, balance unchanged', s && s.status === 'owned' && !s.owned.includes('accent.teal') && Number(s.balance) === 260, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'player-colour.white', 250]);
  s = r.rows?.[0]?.s;
  check('buy epic player-colour.white at 250: bought, balance 10', s && s.status === 'bought' && Number(s.balance) === 10, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.gold', 100]);
  s = r.rows?.[0]?.s;
  check('balance 10 cannot buy a 100 item: short, nothing spent', s && s.status === 'short' && Number(s.balance) === 10 && !s.owned.includes('accent.gold'), r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'accent.mint', null]);
  check('null expected price: 22023 bad payload', r.error && r.error.code === '22023', r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U1, 'x'.repeat(65), 40]);
  check('item id over 64 chars: 22023 bad payload', r.error && r.error.code === '22023', r.error?.message);

  // exact-balance boundary (U3 has exactly 40)
  await as(db, 'authenticated', U3);
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U3, 'accent.mint', 40]);
  s = r.rows?.[0]?.s;
  check('balance exactly 40 buys a 40 item: bought, balance 0', s && s.status === 'bought' && Number(s.balance) === 0, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U3, 'accent.rose', 40]);
  s = r.rows?.[0]?.s;
  check('second 40 item at balance 0: short (no double spend), balance stays 0', s && s.status === 'short' && Number(s.balance) === 0, r.error?.message || JSON.stringify(s));
  // U2 short
  await as(db, 'authenticated', U2);
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U2, 'accent.mint', 40]);
  s = r.rows?.[0]?.s;
  check('balance 10 buying a 40 item: short', s && s.status === 'short' && Number(s.balance) === 10, r.error?.message || JSON.stringify(s));
  s = await state(db, U2);
  check('isolation: U2 sees none of U1/U3 purchases', s && s.owned.length === 0 && Number(s.balance) === 10, JSON.stringify(s));

  // --- equip (U1 owns accent.mint and player-colour.white) ---
  await as(db, 'authenticated', U1);
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', 'accent.rose']);
  check('equip a not-owned item: 22023 MAZER_SHOP_NOT_OWNED', r.error && r.error.code === '22023' && /NOT_OWNED/.test(r.error.message), r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', 'accent.nope']);
  check('equip an unknown item: 22023 MAZER_SHOP_BAD_ITEM', r.error && r.error.code === '22023' && /BAD_ITEM/.test(r.error.message), r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'player-colour', 'accent.mint']);
  check('equip an item into another slot: 22023 MAZER_SHOP_BAD_ITEM', r.error && r.error.code === '22023' && /BAD_ITEM/.test(r.error.message), r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', 'accent.mint']);
  s = r.rows?.[0]?.s;
  check('equip owned accent.mint: equipped.accent = accent.mint', s && s.equipped.accent === 'accent.mint', r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', 'accent.mint']);
  s = r.rows?.[0]?.s;
  check('double equip of the same item: same state, no error', s && s.equipped.accent === 'accent.mint' && Object.keys(s.equipped).length === 1, r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'player-colour', 'player-colour.white']);
  s = r.rows?.[0]?.s;
  check('equip a second slot keeps the first', s && s.equipped.accent === 'accent.mint' && s.equipped['player-colour'] === 'player-colour.white', r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', 'accent.teal']);
  s = r.rows?.[0]?.s;
  check('equip the slot default: deletes the row (no accent key)', s && s.equipped.accent === undefined && s.equipped['player-colour'] === 'player-colour.white', r.error?.message || JSON.stringify(s));
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U1, 'accent', null]);
  check('equip with null item: 22023 bad payload', r.error && r.error.code === '22023', r.error?.message);

  // --- account contract ---
  r = await call(db, 'select mazer.mazer_shop_state_v1($1) as s', [U2]);
  check('state for another account id: 28000', r.error && r.error.code === '28000', r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3) as s', [U2, 'accent.mint', 40]);
  check('purchase with another account id: 28000, U2 untouched', r.error && r.error.code === '28000', r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_equip_v1($1,$2,$3) as s', [U2, 'accent', 'accent.teal']);
  check('equip with another account id: 28000', r.error && r.error.code === '28000', r.error?.message);
  await as(db, 'authenticated', '');
  r = await call(db, 'select mazer.mazer_shop_state_v1($1) as s', [U1]);
  check('no auth.uid() (signed out): 28000', r.error && r.error.code === '28000', r.error?.message);

  // --- RLS / grants ---
  await as(db, 'authenticated', U1);
  for (const t of ['mazer_shop_items', 'mazer_shop_owned', 'mazer_shop_equipped', 'mazer_coin_spends']) {
    r = await call(db, `select count(*) from mazer.${t}`);
    check(`authenticated cannot select mazer.${t} (permission denied)`, r.error && r.error.code === '42501', r.error?.message);
  }
  r = await call(db, `insert into mazer.mazer_shop_owned (user_id, item_id, price_paid) values ($1, 'accent.gold', 1)`, [U1]);
  check('authenticated cannot insert into owned directly', r.error && r.error.code === '42501', r.error?.message);
  r = await call(db, `update mazer.mazer_shop_items set price = 0`);
  check('authenticated cannot change the price list', r.error && r.error.code === '42501', r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_state_json($1)', [U1]);
  check('authenticated cannot execute the internal builder', r.error && r.error.code === '42501', r.error?.message);
  await as(db, 'anon', U1);
  r = await call(db, 'select mazer.mazer_shop_state_v1($1)', [U1]);
  check('anon cannot execute mazer_shop_state_v1', r.error && r.error.code === '42501', r.error?.message);
  r = await call(db, 'select mazer.mazer_shop_purchase_v1($1,$2,$3)', [U1, 'accent.gold', 100]);
  check('anon cannot execute mazer_shop_purchase_v1', r.error && r.error.code === '42501', r.error?.message);
  r = await call(db, 'select count(*) from mazer.mazer_shop_items');
  check('anon cannot select the price list', r.error && r.error.code === '42501', r.error?.message);
  await as(db, 'service_role', '');
  r = await call(db, 'select count(*)::int as n from mazer.mazer_shop_items');
  check('service_role may select the price list (12 rows)', r.rows?.[0]?.n === 12, r.error?.message || JSON.stringify(r.rows));
  r = await call(db, `update mazer.mazer_shop_items set price = 1`);
  check('service_role cannot write tables directly either', r.error && r.error.code === '42501', r.error?.message);
  await as(db, null, '');

  // --- ledger integrity (superuser reads) ---
  const led = (await db.query(`select (select count(*) from mazer.mazer_coin_spends)::int spends, (select coalesce(sum(amount),0) from mazer.mazer_coin_spends)::int spent,
    (select count(*) from mazer.mazer_coin_events)::int grants`)).rows[0];
  check('ledger: 3 spend rows totalling 330 (mint x2 users, white), 350 grant rows untouched', led.spends === 3 && led.spent === 40 + 250 + 40 && led.grants === 350, JSON.stringify(led));
  const dup = await call(db, `insert into mazer.mazer_coin_spends (user_id, item_id, amount) values ($1, 'accent.mint', 40)`, [U1]);
  check('spend ledger primary key: one spend per (user, item)', dup.error && dup.error.code === '23505', dup.error?.message);

  // --- cascade ---
  await db.query('delete from auth.users where id = $1', [U3]);
  const casc = (await db.query(`select (select count(*) from mazer.mazer_shop_owned where user_id=$1)::int o, (select count(*) from mazer.mazer_coin_spends where user_id=$1)::int s`, [U3])).rows[0];
  check('deleting the account cascades owned + spends', casc.o === 0 && casc.s === 0, JSON.stringify(casc));
  await db.query('insert into auth.users values ($1)', [U3]);

  return { pass, fail, failures, db };
}

function mutate(src, from, to) { if (!src.includes(from)) throw new Error('mutation anchor missing: ' + from); return src.replace(from, to); }

(async () => {
  const lines = [];
  const log = (l) => { lines.push(l); console.log(l); };
  log(`# coin shop scratch test (pglite in-memory Postgres; no live database touched)`);
  log(`# apply.sql      sha256 ${sha(read(path.join(dir, 'apply.sql')))}`);
  log(`# rollback.sql   sha256 ${sha(read(path.join(dir, 'rollback.sql')))}`);
  log(`# preimage       sha256 ${sha(read(path.join(dir, 'preimage-absence.sql')))}`);
  log(`# postimage      sha256 ${sha(read(path.join(dir, 'postimage-readback.sql')))}`);
  log(`# ledger migration (real, verbatim) sha256 ${sha(read(ledgerPath))}`);
  log(`# harness        sha256 ${sha(read(__filename))}`);
  log(`# pglite ${require(`${sandbox}/node_modules/@electric-sql/pglite/package.json`).version}`);
  log('');
  log('## 1. apply.sql as committed');
  const base = await suite(applySrc, 'base', log);
  log(`=> ${base.pass} pass, ${base.fail} fail`);

  // --- rollback with rows present, then without rows ---
  log('');
  log('## 2. rollback.sql');
  let pass2 = 0, fail2 = 0;
  const ck = (name, ok, d = '') => { (ok ? pass2++ : fail2++); log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  [' + d + ']' : ''}`); };
  const db = base.db;
  await as(db, null, '');
  const notices = [];
  let rbErr = null;
  try { await db.exec(rollbackSrc); } catch (e) { rbErr = e; }
  ck('rollback with player rows present runs without error', !rbErr, rbErr?.message);
  const rel = async () => (await db.query(`select to_regclass('mazer.mazer_shop_items') is not null i, to_regclass('mazer.mazer_shop_owned') is not null o, to_regclass('mazer.mazer_shop_equipped') is not null e, to_regclass('mazer.mazer_coin_spends') is not null s,
    (select count(*) from pg_proc p where p.pronamespace='mazer'::regnamespace and p.proname like 'mazer_shop%')::int f`)).rows[0];
  let rr = await rel();
  ck('functions all dropped (shop closed)', rr.f === 0, JSON.stringify(rr));
  ck('tables with rows are KEPT (owned, spends, equipped, items); rows intact', rr.i && rr.o && rr.s && rr.e, JSON.stringify(rr));
  const kept = (await db.query('select (select count(*) from mazer.mazer_shop_owned)::int o, (select count(*) from mazer.mazer_coin_spends)::int s')).rows[0];
  ck('kept rows intact (owned 3, spends 3 after U3 cascade-delete and re-add: owned 2, spends 2)', kept.o === 2 && kept.s === 2, JSON.stringify(kept));
  const grantsLeft = (await db.query('select count(*)::int n from mazer.mazer_coin_events')).rows[0].n;
  ck('coin GRANT ledger untouched by rollback (350 minus 40 cascaded with U3)', grantsLeft === 310, String(grantsLeft));
  await as(db, 'authenticated', U1);
  const after = await call(db, 'select count(*) from mazer.mazer_shop_owned');
  ck('kept tables stay closed to clients (permission denied)', after.error && after.error.code === '42501', after.error?.message);
  await as(db, null, '');

  // clean apply -> rollback with no rows -> tables gone -> re-apply works
  const db2 = await freshLedger();
  await db2.exec(applySrc);
  await db2.exec(rollbackSrc);
  const gone = (await db2.query(`select to_regclass('mazer.mazer_shop_items') is null and to_regclass('mazer.mazer_shop_owned') is null and to_regclass('mazer.mazer_shop_equipped') is null and to_regclass('mazer.mazer_coin_spends') is null as gone,
     (select count(*) from pg_proc p where p.pronamespace='mazer'::regnamespace and p.proname like 'mazer_shop%')::int f, to_regclass('mazer.mazer_coin_events') is not null as ledger`)).rows[0];
  ck('apply then rollback on an empty shop: every shop object gone, coin ledger still there', gone.gone && gone.f === 0 && gone.ledger, JSON.stringify(gone));
  const pre2 = (await db2.query(preimageSrc)).rows[0];
  ck('preimage after rollback equals preimage before apply', !pre2.shop_items_present && !pre2.shop_owned_present && !pre2.shop_equipped_present && !pre2.coin_spends_present && Number(pre2.functions_found) === 0, JSON.stringify(pre2));
  let again = null; try { await db2.exec(applySrc); } catch (e) { again = e; }
  ck('re-apply after a clean rollback works', !again, again?.message);
  let rb2 = null; try { await db2.exec(rollbackSrc); await db2.exec(rollbackSrc); } catch (e) { rb2 = e; }
  ck('rollback is re-runnable (second run is a no-op)', !rb2, rb2?.message);
  log(`=> ${pass2} pass, ${fail2} fail`);

  // --- mutation tests: the suite must notice a broken function ---
  log('');
  log('## 3. mutation tests (each mutant of apply.sql must fail at least one check)');
  const muts = [
    ['M1 price check removed', (s) => mutate(s, "elsif p_expected_price <> v_price then", "elsif false then")],
    ['M2 balance check removed', (s) => mutate(s, 'if v_balance < v_price then', 'if false then')],
    ['M3 equip ownership check removed', (s) => mutate(s, "if not exists (select 1 from mazer.mazer_shop_owned o where o.user_id = v_user_id and o.item_id = p_item_id) then\n      raise exception 'MAZER_SHOP_NOT_OWNED'", "if false then\n      raise exception 'MAZER_SHOP_NOT_OWNED'")],
    ['M4 purchase account check removed', (s) => mutate(s, "raise exception 'mazer_shop_purchase_v1 account mismatch'", "null; --")],
    ['M5 client table grant added', (s) => mutate(s, 'grant select on table mazer.mazer_shop_owned to service_role;', 'grant select on table mazer.mazer_shop_owned to authenticated;')],
    ['M6 slot mismatch allowed', (s) => mutate(s, 'if not found or v_slot <> p_slot_id then', 'if not found then')],
  ];
  let mutMiss = 0;
  for (const [name, fn] of muts) {
    const quiet = [];
    let res;
    try { res = await suite(fn(applySrc), name, (l) => quiet.push(l)); }
    catch (e) { res = { fail: 1, failures: ['threw: ' + e.message] }; }
    const caught = res.fail > 0;
    if (!caught) mutMiss++;
    log(`${caught ? 'CAUGHT' : 'MISSED'}  ${name}  [${res.fail} failing check(s)${res.failures?.length ? ': ' + res.failures.slice(0, 2).join(' | ') : ''}]`);
  }
  log(`=> ${muts.length - mutMiss}/${muts.length} mutants caught`);

  log('');
  log('## Not exercised here');
  log('- Two devices buying at the same instant: pglite is one connection; the advisory transaction lock is read, not raced.');
  log('- Real Supabase roles, default ACLs (pg_default_acl), role memberships, PostgREST exposure of schema mazer, auth.users locks.');
  log('- The live preimage (fresh read-only capture by the coordinator before apply).');
  const bad = base.fail + fail2 + mutMiss;
  log(`\nRESULT: ${bad === 0 ? 'ALL GREEN' : 'FAILURES: ' + bad}`);
  process.exit(bad === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
