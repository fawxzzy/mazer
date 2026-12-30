# 2026-12-29 - Login streak from the sign-in, not from finished levels (SQL proposal)

- WHAT changed:
  - The SQL proposal `docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/` (folder name historical; PROPOSED, NOT APPLIED) no longer reacts to level receipts. `apply.sql` now adds `mazer.mazer_streak_session_login_v1()` on `auth.sessions` (AFTER INSERT and AFTER UPDATE OF refreshed_at): a sign-in or token refresh runs the same upsert as `mazer_streak_login_v1` on the server UTC day. Nothing in the proposal reads or writes `mazer_cycle_receipts`.
  - Rollback is one `DROP FUNCTION ... CASCADE`; `repair.sql` (create-only, `v_expected = 3`, own owner box) writes the 3 missing rows found by a fresh preimage; `rollback-repair.sql` undoes it.
  - `tests/reset/mazer-streak-receipt-login-sql.test.ts` is rewritten for this design (15 tests): no receipt path in the writer SQL, function body and guards, repair expected count, every saved readback pinned by sha256, PG17 logs match the current file bytes.
- WHY it changed: Zac 2026-12-29 said finishing a level must not move the streak; only logging in does. The first design (a trigger on level receipts) was the wrong signal.
- Rule: A "login" fact is written from the login event, never from a different action that usually follows it.
- Pattern: Before choosing the trigger source for a derived fact, name the exact user action the owner described and check the source table records that action and nothing else.
- Failure Mode: A fallback writer keyed on the wrong table (level receipts) would have moved the streak for players who finished a level without signing in again.
- Decision: auth.sessions trigger is proposed, never forced; errors and a 1 s lock_timeout never block a sign-in; only an outside QUERY_CANCELED is not caught. Safer alternative if declined: no server hook, rely on the client login call plus the 3-row repair.
- Evidence: `scratch-test/pg17/run-pg17-{pair,failure,repair-pair,cost}.txt` (PostgreSQL 17.9, PASS, tested file sha256 pinned), saved read-only readbacks `readback-*.txt` (run time and query text per block), the pin test with mutation proof (day rule, `v_expected`, README row count, a receipt trigger each fail it), and this pull request's checks.
- Status: source only; the SQL is not applied (needs independent review and Zac's owner box on each sha256).
