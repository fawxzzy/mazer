# Mazer coin shop SQL (PROPOSED, NOT APPLIED; scratch-tested 2027-01-01)

Drafted and scratch-tested 2027-01-01 by lane coinshop-20270101. Design and inventory: `docs/architecture/MAZER-COIN-SHOP.md`.
Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Style copied from `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/`.

Status: NOT APPLIED. Nothing here has been run against the live database. The lane never touches a database; the apply is
a separate step the coordinator runs after a fresh live preimage. The scratch test ran in an in-memory Postgres (pglite
0.5.13), not PG 17 and not Supabase.

## Sign-off and order

1. ECON-001 (coin spending): treated as signed off by the owner on 2027-01-01 (coordinator context; the spec quote on
   the PR is "are there previews for me? or if not then just ship all"). The live grant ledger comment still says "No
   spends until ECON-001 is signed"; this proposal does not change the grant ledger (amount stays = 1).
2. Prices: the owner delegated open shop choices ("Use your own picks"); the seed is the MID table 40 / 100 / 250.
   After apply a price change is an UPDATE by service_role, not a new apply.
3. Before apply: fresh read-only live preimage (`preimage-absence.sql`, plus `preimage-extra-acl-members.sql` from the
   seen-sync proposal for default ACLs and role memberships), independent review (done, see below), then `apply.sql`,
   then `postimage-readback.sql`. The client ships default ON; until the functions exist the sheet answers "the shop
   opens soon" (the adapter treats a missing function as not open) and nothing is spent.

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, lock_timeout 3s, statement_timeout 15s; preflight refuses if any shop object exists or a required one is missing; creates `mazer_shop_items` (server price list, seeded), `mazer_shop_owned`, `mazer_shop_equipped`, `mazer_coin_spends` (append-only spend ledger) and the functions `mazer_shop_state_v1`, `mazer_shop_purchase_v1`, `mazer_shop_equip_v1` (+ internal `mazer_shop_state_json`); clients get no table privilege, RLS on with no policy; postcondition aborts before commit |
| `rollback.sql` | drops the functions; drops each player table only when empty (else keeps it and raises NOTICE `MAZER_SHOP_ROLLBACK_KEPT_TABLE`) |
| `preimage-absence.sql` | read-only, one statement: schema, auth.users, coin ledger present; every shop object absent |
| `postimage-readback.sql` | read-only after apply: tables, ACLs, functions, seed rows |
| `readback-after-rollback.sql` | read-only after rollback: which tables were kept, functions left, grant ledger rows |
| `scratch-test/coinshop_scratch.cjs` | the scratch test (pglite); stand-ins for roles, `auth.users`, `auth.uid()`, `mazer_progression_states`, then the REAL `supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql` verbatim, then `apply.sql` verbatim |
| `scratch-test/run-pglite.txt` | the run log; its header carries the sha256 of every tested file |
| `SHA256SUMS.txt` | sha256 of every file in this folder as committed (LF) |

## What the scratch test proved (run-pglite.txt: 48 + 10 checks, 6/6 mutants caught)

- Preimage before apply, apply in one transaction, postimage (4 tables RLS on / 0 policies / no client privilege, 12 seed
  rows, 3 public functions executable by `authenticated` only, the internal builder by nobody), re-apply refused.
- Purchase: bought; a replayed buy answers `owned` and changes nothing; a wrong or forged expected price answers
  `price_changed` and spends nothing; `short`; `unknown_item`; a default (price 0) answers `owned` and stores no row; the
  exact balance buys and the next buy is `short` (no double spend); bad payload 22023.
- Equip: not owned 22023 `MAZER_SHOP_NOT_OWNED`; unknown item and slot mismatch 22023 `MAZER_SHOP_BAD_ITEM`; double equip
  is idempotent; equipping a slot default deletes the row; two slots are kept independently.
- Account contract: another account id, and no `auth.uid()`, answer 28000 for all three functions. Users never see each
  other's rows.
- Grants: `authenticated` and `anon` have no table privilege (select, insert, update all 42501) and cannot execute the
  internal builder; `anon` cannot execute any shop function; `service_role` (BYPASSRLS stand-in, as in Supabase) can
  select but not write. Deleting the account cascades owned + spends.
- Rollback: with player rows present the functions go and the tables (with their rows) stay, closed to clients; on an
  empty shop everything goes, the preimage reads as before, re-apply works, a second rollback is a no-op. The coin grant
  ledger is never touched.
- Mutants (price check removed, balance check removed, equip ownership check removed, purchase account check removed, a
  client table grant added, slot mismatch allowed): every one fails at least one check.

Not exercised: two devices buying at the same instant (pglite is one connection; the per-account advisory transaction
lock is read and argued, and the primary keys `(user_id, item_id)` on the spend ledger and owned table make a double
spend of the same item impossible even without it); real Supabase roles, `pg_default_acl`, role memberships, PostgREST
exposure of schema `mazer`, the `auth.users` lock window (measured for the 2026-12-12 coin ledger apply: FK share-row-exclusive
lock until COMMIT; lock_timeout 3s bounds the wait).

## Open items

1. `mazer.mazer_coin_state_v1` (live) returns grants only. The shop functions return the real balance (grants minus
   spends). Any other bank display that reads `mazer_coin_state_v1` (the device ledger pull in `legacyCoinSync.ts`) shows
   the gross amount after a purchase until that function is replaced by one that subtracts spends. That replacement is a
   change to a LIVE function body and needs its own md5-guarded proposal with a fresh pin of the live source. NOT done by
   this lane.
2. Default ACLs (`pg_default_acl`) and role memberships were not read live; reuse
   `../mazer-coin-seen-sync-20261211/preimage-extra-acl-members.sql`.
3. The transport is wired in the client (`src/legacy-runtime/legacyShopHook.ts` with `createLegacyAccountSyncSupabaseTransport`;
   `src/legacy-runtime/coinShopAdapters.ts` maps the three RPCs). Before the apply a live account sees "the shop opens soon".

## SQL proposal checklist (from MAZER-SQL-CHANGE-PROCESS.md)

- [ ] Live capture (read-only preimage pack): NOT DONE by this lane (no database access). `preimage-absence.sql` is the query.
- [x] Pin source: N/A. No live function body is replaced by this file (open item 1 is a separate, later proposal).
- [x] Scratch stub, apply + rollback pair, mutation tests: done (pglite; not a PG 17 container run).
- [ ] Concurrency test: NOT DONE (single-connection pglite; see above).
- [x] Evidence log with sha256 header: `scratch-test/run-pglite.txt`.
- [ ] Independent review: see the PR body (reviewer result recorded there).
- [x] ECON-001: treated as signed 2027-01-01 (see above).
