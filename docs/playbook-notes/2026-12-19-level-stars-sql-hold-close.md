# Level-stars SQL proposal: reviewer HOLD closed (2026-12-19)

- PG17 scratch evidence (non-superuser runner, `scratch-pg.mjs pair`, rollback with rows) committed under `scratch-test/pg17/` with sha256 headers.
- `postimage-readback-wrapper-safe.sql` added (screens clean with `sql-screen.mjs`); the original read-back is kept for the record.
- README states: rollback with rows keeps the table, no server rate limit or row cap, par is client-set.
- Client fix: `levelStarsAheadOf` skips stored records whose stars break the Balanced rule (one such record made the whole call fail 22023).
- `apply.sql` and `rollback.sql` are byte-identical (hashes pinned in `tests/reset/mazer-level-stars-sql.test.ts`, which also compares SHA256SUMS to the folder listing).
- Not applied; no database touched.
