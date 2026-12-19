WHAT changed: Star ratings follow-up (the two open questions in `2026-12-18-level-stars.md`, both decided by Zac 2026-12-18). (1) A progress reset KEEPS stars: no code path clears them (the reset's local effects are an explicit key-base list in `src/legacy-runtime/legacyProgressionResetFlow.ts`, now commented and pinned; the server reset only touches the progression tables). (2) On sign-in the guest (device) stars move to the account, best per level: `moveGuestLevelStarsToAccount` in `src/legacy-runtime/legacyLevelStarsStore.ts`, called by `src/render/levelStarsPresenter.ts` the first time it installs under a `user:<id>` scope. Tests: `tests/legacy-runtime/legacyLevelStarsSync.test.ts` (6 migration cases), `tests/render/levelStarsPresenter.test.ts` (2), `tests/reset/legacy-progression-reset-flow.test.ts` (2). Nothing changed in the SQL proposal: the server already merges best-per-level and never lowers a record, so the moved records ride the existing sync call.

WHY it changed: Zac's picks. A reset is a progression reset, not a record wipe, and a player who played as a guest and then signed in should not lose or have to replay for their stars.

Rule: the merge order (more stars, then fewer moves, then lower par) is the only way a star record is ever written, locally and in the SQL, so a migration, a re-run, a second device and a stale answer all converge and an account star is never lowered.

Failure Mode: a "move" that empties the source before the destination write sticks loses the data. The guest record is emptied only after the account record read back holding every moved level (a throwing or silently dropped write keeps the guest stars), the same ordering as the coin move (`moveLegacyGuestCoinsToAccount`).

Decision: (1) The move runs where the stars are read (the presenter, flag-gated), not in the auth bootstrap, so no hot auth file changes and flag-off builds do nothing; a guest who earned stars under `?stars=on` and signs in later still has them moved on the next play-maze install. (2) Unlike coins, the move does not wait for the guest's progression to be adopted: stars are per level best results, not tied to the guest's level. (3) No Guide, reset-confirmation or Help copy changed: none of it says stars reset or stay local, and the flag stays default off.

Evidence: unit tests above; mutation check (removing the presenter call fails the new presenter test); tsc clean. Nothing ran against Supabase, nothing was checked on a real phone.

Follow-up: PG17 scratch pair run, independent review and Zac's box for the stars SQL (unchanged by this PR); a small "your stars are kept" line in the reset confirmation when the flag ships on.

Status: source change behind the default-off `?stars=on` flag.
