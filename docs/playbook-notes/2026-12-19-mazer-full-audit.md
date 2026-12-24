WHAT changed: Docs only. New `docs/ops/MAZER-FULL-AUDIT-2026-12-19.md` and `docs/ops/mazer-full-audit-2026-12-19.json`: every Mazer board card (405) plus 26 non-card items (open PRs, lab flags, owner asks, SQL applies, board hygiene), 432 rows, each with true state, evidence, bucket (BUILDABLE / NEEDS-DECISION / NEEDS-DEVICE / HARD-STOP / BLOCKED / DEFERRED / DONE), next action and recommendation. Top section: bucket counts, top 15, items needing Zac, DB applies waiting with sha256, phone-only items, wrong board statuses (46).

WHY it changed: Zac asked for one full, evidence-backed picture of the Mazer backlog so the next lanes are picked from true state, not board status.

Rule: a board status is a claim; an audit row cites the merge commit on origin/main, the Phone Checks row, or the file path that proves it.

Failure Mode: about 25 cards sit in `review` although their phone check is marked OK, and several SQL README status lines say PROPOSED for folders that were applied. Board status drifts when the closing evidence lives in another store.

Decision: the audit does not edit the board, the ledger or any SQL README; it lists the 46 wrong statuses for one coordinator board fold.

Evidence: generated from origin/main 83fd2434, the board registry on origin/main, `gh pr list`, the Phone Checks page and the ledger; 65 rows spot-verified against origin/main code with path-level scans; 10 random rows re-checked against the raw registry and `git merge-base --is-ancestor`. Nothing was run against Supabase, nothing deployed, nothing checked on a real phone.

Status: docs only; no source change.
