# 2026-12-25 - Privacy copy: leaderboard public line says score, not level

- WHAT changed: the min-age/public-name line "Only your username and level are public." now reads "Only your username and score are public." (`src/legacy-runtime/legacyMinAgeCopy.ts`, comment in `src/ui/help/helpState.ts`), with the pinning tests and the player-message inventory doc updated.
- WHY it changed: the leaderboard ranks and shows score, not level (Zac approved 2026-12-25).
- Rule: in-app privacy copy matches what the leaderboard shows and the FawxzzyWeb Mazer Privacy policy; a sister FawxzzyWeb PR makes the same change.
- Status: source only, not merged or deployed. Older dated notes and shipped update entries keep their original wording.
