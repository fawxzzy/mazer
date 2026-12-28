# 2026-12-28 - Streak-login SQL status corrected to APPLIED

- WHAT changed: `docs/ops/sql-proposals/mazer-streak-login-20261227/README.md` status line now says APPLIED (was "PROPOSED, NOT APPLIED"); `SHA256SUMS.txt` regenerated with `scratch-test/make-sums.mjs` and verified with `--check`. No `.sql` file changed.
- WHY it changed: `apply.sql` (sha256 `972465fd...`) and `backfill.sql` (sha256 `68e05912...`) were both written to production 2026-12-27 13:52 ET; the read-only postimage readback 2026-12-28 matched the file bodies (`mazer_streak_login_v1` md5 `ea47cde1e9689ef709d69c998f3943f5`, `mazer_leaderboard_streak_v1` md5 `bf9213b0460b29ebeadf4635dae05c15`). PR #951 (merged as 50e649d8) described it as not applied.
- Rule: when a SQL proposal is applied, flip its README status and regenerate `SHA256SUMS.txt` in a follow-up docs PR with the readback md5s. The 2026-12-27 note keeps its "not applied" wording as history.
- Evidence: `make-sums.mjs --check` all OK.
