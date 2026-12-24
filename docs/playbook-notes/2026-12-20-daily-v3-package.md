WHAT changed: MAZER-CHAL-001 daily server, ONE package that supersedes PR 900 (SQL v2 + paid retry) and PR 901 (Edge Function + SQL r4). New folder `docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/` (apply, rollback, preimage-absence, postimage-readback, live preimage capture, 7 PG 17 evidence logs, SHA256SUMS) with the 9-argument `mazer_daily_record_v1` (`p_try_no`), `mazer_daily_retry_v1`, the tries and coin-spend tables, the Q1 rank gate as the constant `c_rank_gate_on`, an S10 preflight (md5 of `mazer_coin_state_v1`) and a guarded rollback. Edge Function source `supabase/functions/mazer-daily-submit/` ported to the `tryNo` contract (answers `409 stale-try`), bundle script `scripts/daily/bundle-daily-submit.mjs`, boards proposal evidence re-run against the v3 apply.

WHY it changed: two open PRs each held half of the apply-ready package and disagreed on function count, rank rule and Edge location; one reviewable, hash-pinned unit is what the owner can approve.

Proof: PG 17.9 scratch `run-evidence.mjs` PASSED 7 sections (pair 7, check 107, extra 4, aborts 19 incl. S10 abort and rollback guard, mutants 16 incl. gate-off, concurrency 28 incl. the double-retry race and two mutants, e2e 13); vitest on the daily parity, submit, verify and bundle tests; boards evidence re-run.

Decision: Q1 default (7 days, confirmed email) taken, no tap recorded in the Picks DB; one constant to switch it off before the apply. Rollback only runs against the v3 state.

Rule: when two proposals touch one function signature, merge them into one folder and one hash before any apply. Failure Mode: a rollback written for an older function set silently drops the wrong objects.

Status: source only. NOT applied, NOT deployed, not verified on a real phone; independent review of the head pending.
