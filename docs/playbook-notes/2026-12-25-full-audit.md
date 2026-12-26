# 2026-12-25 - Full audit: stale SQL-status comments and Daily help touch target

- WHAT changed: comment-only fixes of stale "SQL not applied / proposal" status in nine legacy-runtime files (daily v3, mail-state, level-stars, min-age names, boards, streak are applied per docs/ops notes); `.mazer-daily__help-title` now has a 44px minimum touch target, with a CSS source pin in `tests/ui/dailyTryScreen.test.ts`.
- WHY: audit found comments contradicting applied state and a 32px summary row on the Daily screen.
- Rule: a status comment about applied SQL must match the docs/ops applied notes; touch targets stay >= 44px.
- Status: source only, not merged or deployed. Findings table kept outside the repo; follow-ups listed in the PR body.
