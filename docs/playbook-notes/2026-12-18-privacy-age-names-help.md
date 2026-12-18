# 2026-12-18 - Privacy copy: minimum age and public leaderboard names in Help and the leaderboard

- WHAT changed:
  - `src/ui/help/helpState.ts`: two Quick fixes rows, "Who can see my name?" (username and level are public on the leaderboard; change it in Profile) and "How old must I be?" (at least 13 to have a Mazer account).
  - `src/legacy-runtime/legacyLeaderboardView.ts`: the You-row hint and the needs-username body now say other players see the name.
  - Tests pin the exact copy, ban legal claims (COPPA/GDPR/verify/guarantee/parent, other ages) and cap Help question length at 22 characters.
  - Player-message inventory (test + doc) mirrors the new copy; stale Help route notes now say the build default is on in browsers.
- WHY it changed: Zac 2026-12-18 asked for a minimum-age section (13, decided) and a public line saying leaderboard names are public.
- Rule: in-app privacy copy states only what is true in the product and matches the FawxzzyWeb Mazer Privacy sections "Leaderboard and your name" and "Children"; change them together.
- Failure Mode: a 24-character Help question ("How old do I need to be?") touched the chevron at 320 px in chromium; the question was shortened and a 22-character cap test guards it.
- Status: source only, not merged or deployed; checked in emulated chromium and webkit at 320 and 390 px, not on a real phone. The live FawxzzyWeb policy still shows the 2026-12-08 version until Web deploys #262/#263.
