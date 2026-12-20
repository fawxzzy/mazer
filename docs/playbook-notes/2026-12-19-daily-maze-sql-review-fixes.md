WHAT changed: The daily maze SQL proposal (`docs/ops/sql-proposals/mazer-daily-maze-20261218/`, MAZER-CHAL-001, NOT applied) after its independent review: rank eligibility fixed at finish time (`rank_eligible`), a stored outcome for retries (`mazer_daily_outcome_v1`, 9 functions now), streak fix-ups for finishes after midnight, a per-day advisory settle lock, band constants, a plan-proof settle, a lock-timeout skip, and the Edge Function flow split into `submit.ts`. New evidence tooling: `scratch-test/run-evidence.mjs` (pair, check, extra, aborts, mutants, concurrency, e2e on one fresh PG17 scratch cluster, every log with `### tested_file=` sha256 headers) and `scratch-test/e2e-submit.ts` (the real `submit.ts` against scratch PG). Tests: `tests/legacy-runtime/dailyMazeServerParity.test.ts`, `tests/legacy-runtime/dailyMazeSubmit.test.ts`.

WHY it changed: The review returned HOLD. Fixing it on scratch also found a real cost bug: the old settle joined the day's rows with `mazer_daily_ranked_v1(day)`; a new day has no planner statistics, the join became a nested loop and took 12.6 s for 6000 finishers.

Rule: a settle or batch update over "today's" rows must not depend on the planner knowing today's row count. Loop over the ranked set with primary-key updates, or measure on a cold-statistics day before you trust a set-based join.

Failure Mode: (1) `lock_timeout` also bounds `pg_advisory_xact_lock`; a waiter past 3 s failed with 55P03 until the wait was wrapped to skip the day. (2) A PowerShell `-replace` turned `$$` into `$` inside `check.sql`; edit SQL with literal replaces only. (3) psql on Windows prints CRLF; strip `\r` before comparing output.

Decision: keep the 40 ms per move floor and the rank bands as they are and list both as OPEN for Zac in the README; the loop settle was chosen over `set enable_nestloop = off` (76 ms, but plan-dependent).

Evidence: all seven runner sections PASS on a fresh PG 17.9 scratch cluster (non-superuser runner `postgres`); settle linear at about 0.33 ms per finisher; `make-sums.mjs --check` OK. No SQL ran against any real database, nothing touched Supabase, the Edge Function was not deployed.

Status: proposal only; needs the live preimage, Zac's two decisions and his box on the apply sha256.
