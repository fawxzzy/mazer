# Mail read-state account sync SQL: applied (2026-12-17)

- Applied to production Supabase (schema `mazer`) on 2026-12-17; read back OK. The exact apply clock time is not recorded in this repo.
- apply.sql sha256: `956ca520d414b2f19c93ad7d8237d92e0a6da339c8271e4233ed0838965a5d4a`
- rollback.sql sha256: `a7773e21a1d421e62c52106d8e694d44cf03b595c9abedcde8611b11bcf558d4`
- Live function body md5 (`md5(prosrc)`) equals the reviewed one: `14f2a9b992777f27d3a33eac70953532`.
- The `PROPOSED, NOT APPLIED` comment on the first lines of apply.sql and rollback.sql is kept on purpose: those files are the exact applied
  bytes (sha above). Status is this note.
- Migration history copy: `supabase/migrations/20261217200000_mazer_mail_state_sync_v1.sql` (byte-identical to apply.sql; pinned by
  `tests/legacy-runtime/legacy-mail-account-sync.test.ts`). Its timestamp is a repo-history slot after the coin/seen migration, not the apply clock.
- Read-back: use `postimage-readback-wrapper-safe.sql` (the original `postimage-readback.sql` is refused by the read-only wrapper).
- Rollback: `sb-query.ps1 -SqlFile docs/ops/sql-proposals/mazer-mail-state-20261217/rollback.sql -Write -ApprovedSha256 a7773e21a1d421e62c52106d8e694d44cf03b595c9abedcde8611b11bcf558d4`
  then `readback-after-rollback.sql`. A rollback that kept rows leaves the table, and a re-apply is then refused by `MAZER_MAILSTATE_PREIMAGE_TABLE_EXISTS`.
- Client: `src/legacy-runtime/legacyMailSync.ts` (live-eligible now; before the apply it stopped on `unavailable`). Player entry: `content/updates/entries/2026-12-17-e.json`.
- Proposal: `docs/ops/sql-proposals/mazer-mail-state-20261217/README.md`.
