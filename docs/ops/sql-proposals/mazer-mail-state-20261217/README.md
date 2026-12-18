# Mail read state follows the account (MAZER-DATA-013) - APPLIED 2026-12-17

Status update (2026-12-17, after the apply): `apply.sql` (sha256 below) was APPLIED to the live database and read back OK; the live
function body md5 equals `14f2a9b992777f27d3a33eac70953532`. `apply.sql` and `rollback.sql` are the exact applied bytes, so their
"PROPOSED, NOT APPLIED" header comments are kept on purpose (same as the coin/seen sync, `docs/ops/MAZER-COIN-SEEN-SYNC-APPLIED-2026-12-12.md`):
this line is the status. The migration copy is `supabase/migrations/20261217200000_mazer_mail_state_sync_v1.sql` (byte-identical to
`apply.sql`; a test pins it). The migration timestamp is the repo-history slot chosen on 2026-12-17, not the database's apply clock.
The sections below are the proposal text as reviewed; the checklist boxes are the state at review time.

Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Zac approved the change in principle on 2026-12-17; the apply needed his box on the
exact `apply.sql` sha256 below.

## What and why

Today Mail read state is three forward-only watermarks (`updatesSeenThrough`, `casesSeenThrough`, `updatePulsedThrough`)
in `localStorage` key `mail.seen.v1:<userId>`. Signing in on a second device shows every old update as unread again.
This proposal adds ONE row per account that holds those same three values and one RPC the client calls to push and pull.

- Table `mazer.mazer_mail_state` (one row per `auth.users` id, `on delete cascade`): `user_id`, the three markers
  (text, nullable), `updated_at`, `created_at`. RLS on, NO policy, no client table privilege: the only way in is the RPC.
- Function `mazer.mazer_mail_state_sync_v1(p_expected_user_id uuid, p_state jsonb) returns jsonb`: `security definer`,
  `search_path` empty, `lock_timeout 3s`, `execute` for `authenticated` only (not `anon`, not `public`).
  - Binds to the session: `auth.uid()` must equal `p_expected_user_id` or it raises `28000`; nothing is written.
  - Merge is a per-field maximum (later wins, never backwards). The answer is the stored row, so the client writes it
    through its own forward-only writer and two devices converge on the union.
  - A pure pull (all fields null) never creates a row; an unchanged push writes nothing (no `updated_at` churn).
  - Validation raises `22023`: unknown shape, id not `YYYY-MM-DD-<letter>`, bad time, a cases time more than 1 day ahead, a
    payload over 2048 bytes. Unknown keys are ignored (forward compatible).
- Independent of MAZER-DATA-012 (settings): no shared table, column or function. Existing objects are untouched, so no md5
  guard is needed. `mail.cleared.v1` (the "hide on this device" set) stays device-only on purpose.

Client: `src/legacy-runtime/legacyMailSync.ts` (offline-first; the device marker is written first, the account sync is
best effort, gated like the coin/seen sync: signed in, remote progression on, not Level Preview, not `?accountSync=off`).
`unavailable` (PGRST202 / 42883, i.e. the function is not live yet) stops the sync, so the client can ship BEFORE the SQL
is applied and behaves exactly as today until then.

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, `lock_timeout 3s`; preflight refuses if the table or function already exists or the schema / `auth.users` is missing; postcondition aborts before commit on any miss: client table privileges (anon, authenticated: none), service_role (SELECT only), RLS on with no policy, function EXECUTE (authenticated yes; anon, service_role no). It does NOT check the owner: `postimage-readback*.sql` report it, compare it by eye |
| `rollback.sql` | drops the function; drops the table only when empty, else keeps it and raises NOTICE `MAZER_MAILSTATE_ROLLBACK_KEPT_TABLE rows=N` |
| `preimage-absence.sql` | read-only, one statement: the objects are absent, schema and `auth.users` present |
| `postimage-readback.sql` | read-only, one statement: objects exist, ACLs, RLS on, no policy, row count, `md5(prosrc)`. REFUSED by the read-only wrapper (see below): its header line "passes the sb-query.ps1 screen" is wrong; kept unchanged as reviewed |
| `postimage-readback-wrapper-safe.sql` | same read-back, wrapper-safe: reads the table ACL with `aclexplode(relacl)` instead of `has_table_privilege('...,insert,update,delete,...')`. Added after the apply; run on pglite after `apply.sql`, returns the expected row and the md5 above |
| `readback-after-rollback.sql` | read-only, one statement: table kept or dropped, row count, functions left |
| `scratch-test/pg17/` | stubs, seed, `check.sql`, `extra-cases.ps1`, run logs (each log carries `### tested_file=<path> sha256=<hash>` headers) |
| `scratch-test/pglite/` | `run-pglite.cjs` + `run-pglite.txt`: a second, independent engine |
| `scratch-test/make-sums.mjs` | writes / verifies `SHA256SUMS.txt` and prints the function-body md5 together |
| `SHA256SUMS.txt` | sha256 of every file here, from the committed bytes (LF; `.gitattributes` forces `eol=lf`) |

## Hashes (sha256 of the committed bytes)

- apply.sql `956ca520d414b2f19c93ad7d8237d92e0a6da339c8271e4233ed0838965a5d4a`
- rollback.sql `a7773e21a1d421e62c52106d8e694d44cf03b595c9abedcde8611b11bcf558d4`
- function body md5 (text between `as $$` and `$$;`, LF) `14f2a9b992777f27d3a33eac70953532`

The md5 note: there is no live function to compare against before the apply (the function is new). After the apply,
`postimage-readback.sql` returns `md5(prosrc)` of the live function; it must equal the value above. Hashing the WHOLE
file is wrong (the file has a header and the DDL around the body): hash only the body. The scratch runs print both
numbers and they agree (PG17 `extra-cases.ps1`, pglite `run-pglite.txt`).

Verify the hashes against the committed blobs (from the repo root; prints OK/BAD per file):

```
node docs/ops/sql-proposals/mazer-mail-state-20261217/scratch-test/make-sums.mjs --check
```

The same script (without `--check`) writes `SHA256SUMS.txt` and prints the function-body md5 in the same run. It hashes
LF-normalised bytes, which are the committed blobs; a working-copy `Get-FileHash` can disagree on Windows.

## Evidence

PG 17 scratch (`scripts/db-scratch/scratch-pg.mjs`, runner `postgres` NON-superuser, locale en_US.UTF-8, port 55480):

- `run-pg17-pair.txt`: 6/6 PASS (apply clean, catalog changed, check passes, re-apply refused by its guard, rollback clean,
  catalog after rollback equals before).
- `run-pg17-extra.txt`: `check.sql` 12/12 CHECK_PASS, 0 failed (table/function ACLs, account binding with `28000`,
  pull creates no row, per-field merge, idempotent re-send, two devices converge and accounts are isolated, 26 malformed
  payloads refused with `22023`, forward compatibility, cascade on delete, `authenticated` direct table operations 5/5
  denied, `anon` denied). 12/12 mutants caught (a mutant that fails to compile is reported INVALID, not "caught");
  5/5 preflight aborts with nothing created; rollback with a row keeps the table (`t|1|0`), an empty-table rollback
  drops it (`f||0`); function-body md5 equals the catalog md5.
- Locks on `auth.users`: apply takes AccessShare + ShareRowExclusive (the foreign key) until commit; rollback takes
  AccessExclusive (dropping a table drops its foreign key). `lock_timeout 3s` makes a queued apply or rollback give up
  and change nothing. Plan: low-traffic window, fresh waiting-locks read first.
- `scratch-test/pglite/run-pglite.txt`: PGLITE RESULT PASS (roles, stand-ins, apply, 12/12 checks, a second apply
  refused by its own preflight, rollback, clean re-apply, md5 equal). Difference stated plainly: pglite's session user is a
  superuser, so the runner is not the least-privileged `postgres` of production. The checks that `set role
  authenticated|anon` still bite and ACL/owner assertions read the catalog, but PG17 stays the authoritative run.
- Client: `tests/legacy-runtime/legacy-mail-account-sync.test.ts` (merge, backoff, error classes, gate, hook wiring).

## SQL proposal checklist

- [x] Pin source: N/A (new objects only; no live function body replaced).
- [x] Faithful scratch stub: `pg17/app-stub.sql` (mazer schema stub), `stub-super.sql` (harness-only role memberships).
- [x] Apply and rollback pair: `run-pg17-pair.txt`, 6/6.
- [x] Mutation and abort tests: `run-pg17-extra.txt` (12 mutants, 5 preflight aborts).
- [x] Concurrency and cost: lock modes on `auth.users` above; the write path takes one row lock, no advisory lock needed
  (a per-field maximum is order independent, so a race converges).
- [x] Evidence logs carry sha256 headers.
- [ ] **Independent review** of this proposal (reviewer agent on the PR head).
- [ ] **Fresh read-only preimage** immediately before the apply, through `scripts/db-scratch/run-preimage-pack.ps1
  -IncludeVolatile` (waiting locks, long transactions), PLUS `preimage-absence.sql` (objects still absent), PLUS the coin
  proposal's `../mazer-coin-seen-sync-20261211/preimage-extra-acl-members.sql` (`pg_default_acl` for schema mazer and
  global, role memberships of postgres/anon/authenticated/service_role). A default ACL granting a client role anything in
  mazer, or a changed runner membership, stops the apply for re-review.
- [ ] **Box**: Zac's yes on the exact apply sha256; apply through `sb-query.ps1 -Write -ApprovedSha256`; then
  `postimage-readback.sql` (objects exist, function ACL `{postgres=X,authenticated=X}`, RLS on, no policy, row count 0,
  md5 equals the value above); rollback.sql and its hash on hand.

Post-apply read-back note (2026-12-17): the read-only wrapper (`sb-query.ps1`, mirror `scripts/db-scratch/lib/sql-screen.mjs`) refuses any file where a
danger word appears as a whole word, string literals included. `postimage-readback.sql` lists `select,insert,update,delete,truncate,...` in its
`has_table_privilege` calls, so the wrapper refused it (`delete`, `insert`, `truncate`, `update`). A wrapper-safe equivalent built on
`aclexplode(relacl)` was used live and is saved as `postimage-readback-wrapper-safe.sql`. Run that one through the wrapper from now on.

After a rollback (if ever run): run `readback-after-rollback.sql`. Do not rely on the NOTICE, which `sb-query.ps1` may not
show. `t|<n>|0` means the table was kept with rows (function gone); `f||0` means a clean rollback.
Re-apply after a rollback that KEPT rows is refused: `apply.sql` preflight raises `MAZER_MAILSTATE_PREIMAGE_TABLE_EXISTS` because the table is
still there (the function is gone, so the client sees `unavailable` meanwhile). That refusal is by design; re-creating the function alone needs a
new reviewed file, never an edit of `apply.sql`. Deleting the kept rows does not help, the table is still there: a re-apply works only when the table is gone (an empty-table rollback drops it, and
the pglite run shows a clean re-apply after that; dropping a kept table is a separate, deliberate owner decision).

After the apply (DONE 2026-12-17): `apply.sql` copied into `supabase/migrations/20261217200000_mazer_mail_state_sync_v1.sql`, pinned by
`tests/legacy-runtime/legacy-mail-account-sync.test.ts`; no schema-parity test lists the mail objects (`mazer-master-schema-parity` covers the
progression tables only), and the Mail update entry `content/updates/entries/2026-12-17-d.json` ships with it.

## Repeating the runs (from the repo root)

```
node scripts/db-scratch/scratch-pg.mjs init --dir C:\ATLAS\tmp\scratch-pg-mailstate-<date> --port 55480 --locale en_US.UTF-8
node scripts/db-scratch/scratch-pg.mjs build --dir <dir> --extra <this>/scratch-test/pg17/app-stub.sql --extra-super <this>/scratch-test/pg17/stub-super.sql
node scripts/db-scratch/scratch-pg.mjs pair --dir <dir> --apply <this>/apply.sql --rollback <this>/rollback.sql --seed <this>/scratch-test/pg17/seed.sql --check <this>/scratch-test/pg17/check.sql --reapply --schemas mazer
powershell -File <this>/scratch-test/pg17/extra-cases.ps1 -Dir <dir>
node scripts/db-scratch/scratch-pg.mjs destroy --dir <dir>
node <this>/scratch-test/pglite/run-pglite.cjs      # needs the pinned pglite sandbox (default path inside the script)
```
