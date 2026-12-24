WHAT changed: Round 3 of two SQL proposals, both still PROPOSED and NOT APPLIED. `docs/ops/sql-proposals/mazer-daily-maze-20261218/`: equal server times share a rank (competition ranking 1, 2, 2, 4, also when the 2000-row settle batch cuts a tie group), rank coins follow the shared rank, a finish under 60 ms per move is stored with `review_flag 'near-floor'` for support (never in an answer), README Decisions + cheat-proof audit table + TS follow-ups; new apply sha256 `a6636878...`, rollback unchanged. `docs/ops/sql-proposals/mazer-boards-20261219/`: coins (lifetime EARNED: grants + daily coins + claimed streak coins), streak (best server-verified daily finish streak, first day reached first) and a new level board, all with `rank()`; new PG17 runner `scratch-test/pg17/run-pg17.mjs` with 14 mutants; new apply `09e997ce...`, rollback `4067b20c...` (now also drops the level function). Test: `tests/reset/mazer-boards-sql.test.ts`.

WHY it changed: Zac 2026-12-19: ties share a rank on every board; floor option 3 with a review flag; bands = proposed defaults; the streak source, the coins definition and the streak tie order were delegated ("go with your recommendation").

Rule: every ranked board in a proposal uses `rank()` over the scored value only; tie-break keys order rows INSIDE a rank and never change it. Each ORDER BY key and each rank function gets a mutant in the scratch run, so a silent switch back to `row_number()` fails the evidence.

Failure Mode: round 2 ranked with `row_number()` and folded moves or a hidden key into the order, so two equal players got different places and different coins. A capped, resumable settle can also cut a tie group in two; without the boundary rule the second half would rank one place lower (check section 6t, concurrency part T).

Decision: (1) Streak board reads `mazer_daily_attempts.streak` (server replay-verified), not the client-attested play streak. (2) Lifetime coins = every coin earned, never reduced by spend; all amounts are server-set. (3) Streak tie order = first day the best streak was reached, then user_id. (4) The live Endless board (`supabase/migrations/20260828170000_mazer_leaderboard_game_mode.sql`, `mazer_leaderboard_page` / `_self_rank`) still uses `row_number()`: left untouched, its own follow-up proposal with a live md5 pin.

Evidence: daily `run-evidence.mjs` on a fresh PG 17.9 scratch cluster, all 7 sections PASS (65 CHECK_PASS, 10 mutants, 24 concurrency cases); boards PG17 pair PASS + 14 mutants PASS; boards pglite 16/16; `make-sums.mjs --check` OK in both folders; vitest pins pass. No SQL ran on any real database.

Follow-up: independent review of this head; live preimage; Zac's box on both apply sha256s; the daily rules lane (daily core v2) must copy its core into the proposal's Edge Function folder in its own PR; the multi-account rank-coin gate is a Zac pick; TS follow-ups listed in both READMEs.

Status: proposals only, nothing applied, no `src/` change.
