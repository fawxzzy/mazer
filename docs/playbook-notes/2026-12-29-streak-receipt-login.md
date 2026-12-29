# 2026-12-29 - Login streak from finished levels (receipt trigger proposal)

- WHAT changed:
  - New SQL proposal `docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/` (PROPOSED, NOT APPLIED): an AFTER INSERT trigger on `mazer.mazer_cycle_receipts` that runs the live login-streak upsert for the receipt's account on the server's UTC day, plus rollback, a repair (own owner box; needed for the reported player, since the trigger alone records only days after the apply) with its rollback, read-only preimage/postimage, PG17 + pglite scratch runs and `SHA256SUMS.txt`.
  - New pin test `tests/reset/mazer-streak-receipt-login-sql.test.ts`.
- WHY it changed: Zac 2026-12-29, a signed-in player "played yesterday and her streak never went to 1 and she isn't on the board". Read-only evidence: no streak row, 15 receipts on 2026-12-29 from a weeks-old cached build (hazardScheduleVersion 3) that never calls `mazer_streak_login_v1`, the only writer of the login streak.
- Rule: Server state that every client build must keep current is written by the server from a record every build already sends, not only by a client call that new builds add.
- Pattern: Before adding a client-only RPC for server-side state, list which deployed builds will never call it (PWA precache, deferred update) and give the server a fallback writer.
- Failure Mode: A PWA that applies updates only when the page is hidden lets a returning player run a whole session on an old build, so features shipped as client calls silently do nothing for that player.
- Decision: server trigger now (no look change); a faster boot-time update for returning players is a follow-up that needs Zac's pick, because it changes what the player sees at boot.
- Failure Mode: plpgsql `exception when others` does not catch `query_canceled` or `assert_failure`, so "a trigger error never fails the caller" needs a `lock_timeout` well under the caller's `statement_timeout`, and the claim has to name that exception.
- Evidence: `run-pg17-pair.txt`, `run-pg17-repair-pair.txt`, `run-pg17-cost-concurrency.txt` (PostgreSQL 17.9, non-superuser applier, PASS), `run-pglite.txt` (32 checks PASS), `readback-20261229.txt` (read-only, UTC timestamp), the pin test, and this pull request's checks.
- Status: source only; the SQL is not applied (needs independent review and Zac's owner box on the apply sha256).
