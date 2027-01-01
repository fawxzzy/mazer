# Mazer coin shop SQL (PROPOSED, NOT APPLIED, NOT SCRATCH-TESTED)

Drafted 2027-01-01 by lane coinshop-20270101. Design and inventory: `docs/architecture/MAZER-COIN-SHOP.md`.
Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Style copied from `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/`.

Nothing here has been run against any database. No scratch Postgres run was made (no pglite or PG 17 stub run), no live
preimage was captured, no independent review has happened. The only checks done are reading the file twice for syntax and
contract errors. Treat every claim in `apply.sql` comments as a design statement, not evidence.

## Do not apply before

1. **ECON-001 (coin spending) is signed by Zac.** The live grant ledger comment says "No spends until ECON-001 is signed".
   It is unsigned. This proposal adds spending, so it must wait.
2. The price pick is made (the seed is the MID table 40 / 100 / 250; only the seed numbers in `apply.sql` change).
3. The process steps below are done (fresh preimage, scratch test, independent review).

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, lock_timeout 3s, statement_timeout 15s; preflight refuses if any shop object exists or a required one is missing; creates `mazer_shop_items` (server price list, seeded), `mazer_shop_owned`, `mazer_shop_equipped`, `mazer_coin_spends` (append-only spend ledger) and the functions `mazer_shop_state_v1`, `mazer_shop_purchase_v1`, `mazer_shop_equip_v1` (+ internal `mazer_shop_state_json`); clients get no table privilege, RLS on with no policy |
| `rollback.sql` | drops the functions; drops tables (see the file for the keep-if-rows rule) |
| `preimage-absence.sql` | read-only, one statement: schema, auth.users, coin ledger present; every shop object absent |
| `postimage-readback.sql` | read-only after apply: tables, ACLs, functions, seed rows |
| `SHA256SUMS.txt` | sha256 of every file in this folder as committed (LF) |

## Open items

1. ECON-001 unsigned (above).
2. Price pick open (options page). Seed is MID.
3. `mazer.mazer_coin_state_v1` (live) returns grants only. The shop functions return the real balance (grants minus
   spends). Any other bank display that reads `mazer_coin_state_v1` (the device ledger pull in `legacyCoinSync.ts`) would
   show the gross amount after a purchase until that function is replaced by one that subtracts spends. That replacement
   is a change to a LIVE function body and needs its own md5-guarded proposal with a fresh pin of the live source.
4. The client has no transport for `?shop=on` yet (`legacyShopHook` takes an optional adapter; without it the sheet says the
   shop opens soon and nothing is spent). Wiring it is a separate change after the apply.
5. Default ACLs (`pg_default_acl`) and role memberships were not read; the seen-sync proposal has a read-only query for
   that (`preimage-extra-acl-members.sql`) that should be reused.

## SQL proposal checklist (from MAZER-SQL-CHANGE-PROCESS.md)

- [ ] Live capture (read-only preimage pack): NOT DONE. `preimage-absence.sql` is the query to run.
- [x] Pin source: N/A. No live function body is replaced by this file (item 3 above is a separate, later proposal).
- [ ] Faithful scratch stub, apply + rollback pair, mutation tests, concurrency test: NOT DONE.
- [ ] Evidence logs with sha256 headers: NOT DONE.
- [ ] Independent review: NOT DONE.
- [ ] ECON-001 signed by Zac: NOT DONE.
