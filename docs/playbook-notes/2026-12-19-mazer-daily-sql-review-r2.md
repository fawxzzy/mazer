WHAT changed: Review round 2 fixes on the daily maze SQL proposal (`docs/ops/sql-proposals/mazer-daily-maze-20261218/`, MAZER-CHAL-001, NOT applied). `mazer_daily_ranked_v1` returns frozen rows with their stored `rank_final` and ranks unfrozen rows after the day's highest frozen rank; the leaderboard reads those ranks, drops hidden-now frozen rows from the public list and gains a `settled` key (P2-1). `mazer_daily_state_v1` freezes at most 2000 rows / 1500 ms per call in rank order and is resumable, with `lock_timeout 1s` (P2-2), and a row-lock wait during a batch undoes that day's batch and skips it instead of failing the call (P3-4). `mazer_daily_record_v1` locks day D-1 `for update` before reading the previous streak (P3-3). Two partial indexes for the unsettled and frozen lookups. New evidence: `check.sql` block 6a (hide after the settle), two new mutants, and a rewritten concurrency section (batched settle, advisory and row-lock skips, 26000 finishers with a hide between batches, a function-level statement_timeout probe, the streak race in both orders plus a mutant). Test pin: `tests/legacy-runtime/dailyMazeServerParity.test.ts` keeps the per-call cap at or below 2000 rows.

WHY it changed: the review of PR #872 found that settled days recomputed live ranks (a hide after the settle moved paid ranks), that one settle call did the whole day under one statement_timeout (fails around 26k finishers), a streak race between D-1 and D, and an uncaught row-lock wait in the settle.

Rule: work done inside one RPC call is bounded by the caller's statement_timeout, and a function-level `set statement_timeout` does not extend the running statement (proven on scratch PG 17). Unbounded per-call work over a day's rows needs a per-call cap and a resumable cursor (here: the frozen flag plus rank order).

Pattern: once a value has been paid out (a rank that earned coins), store it and read it back; never recompute it from live state that can change later (hide, rename, unhide).

Failure Mode: a mutant test is only as good as its pattern match; each mutant in `run-evidence.mjs` first checks that its pattern exists in `apply.sql` and FAILs when it does not, so a refactor cannot turn a mutant into a silent no-op.

Decision: keep the 40 ms per move floor and the rank bands OPEN for Zac (unchanged). Cap chosen at 2000 rows / 1500 ms: measured 253-369 ms per 2000-row batch on scratch, leaving room under an 8 s (or a 3 s) timeout on slower hardware.

Evidence: all seven `run-evidence.mjs` sections PASS on a fresh PG 17.9 scratch cluster (runner `postgres`, not a superuser), 43 `### tested_file=` headers equal the committed files, `make-sums.mjs --check` OK. No SQL ran against any real database; the anon / authenticated rolconfig is UNVERIFIED.

Status: proposal only; needs a re-review of this head, the live preimage, Zac's two decisions and his box on the apply sha256.
