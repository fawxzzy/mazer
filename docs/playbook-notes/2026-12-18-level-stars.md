WHAT changed: Star ratings preview behind `?stars=on` (build default off), Zac's picks CCBB. `src/legacy-runtime/legacyLevelStars.ts` (new: flag, Balanced rule, exact par planner, copy, pause line text), `src/legacy-runtime/legacyLevelStarsStore.ts` (new: per-scope best record per level, `mazer.stars.v1:<scope>`), `src/legacy-runtime/legacyLevelStarsSync.ts` (new: push/pull client for `mazer_level_stars_sync_v1`), `src/legacy-runtime/legacyAccountSync.ts` + `legacyAccountSyncTransport.ts` (gate and RPC name), `src/render/levelStarsPresenter.ts` (new: notice card + pause line owner), `src/ui/stars/` (new: pause line DOM + CSS), `src/ui/notice/inFlowNotice.*` (stars row), `src/scenes/MenuScene.ts` (install on a play maze, one frame call; both skipped when the flag is off). Server proposal (NOT applied): `docs/ops/sql-proposals/mazer-level-stars-20261218/`. Tests: `tests/legacy-runtime/legacyLevelStars.test.ts`, `tests/legacy-runtime/legacyLevelStarsSync.test.ts`, `tests/render/levelStarsPresenter.test.ts`.

WHY it changed: Zac picked a star rating per level on the options page: Balanced rule (3 stars at par + 10 %, 2 stars at 1.5 x par, else 1), a Notice card "Level N" with the stars that hides by itself, a pause line in the coin pill slot, and account sync.

Rule: par must never count a move the player cannot make. The planner is an exact BFS over (cell, lit Switch set, next key) built from the same step function the player uses (`advanceLegacyPlayStep`), with keys in order; boards past 2,000,000 plan states or 8 Switches get no rating (null par) instead of a wrong one.

Failure Mode: a MenuScene method called every frame breaks the scene tests that drive `tick` on a fake prototype (`this.drawLegacyLevelStars is not a function`, 11 failures in `tests/scenes/menu-render-frame.test.ts`). Guard per-frame feature calls on the feature's own field (`if (this.levelStars)`), the same way the hazard gate layer is guarded; that also keeps flag-off frames free of the call.

Decision: (1) Default off; the preview is `?stars=on`. (2) The server recomputes the rule and refuses a `stars` value that does not match `(bestMoves, par)` (22023); par is client-planned and stated as a limit. (3) No Guide or Mail update copy while the flag is off; the release check is `--silent`. (4) Stars survive a progression reset and a guest's stars are not merged into an account at sign-in: open questions for Zac, not built.

Evidence: unit + source-contract tests (rule, flag, planner on hand boards and real L2-L200 boards, store, sync, presenter, client-SQL parity); pglite scratch run of the SQL proposal PASS (9/9 checks, rollback both ways, body md5 match). No SQL was applied, nothing ran against Supabase, nothing was checked on a real phone.

Follow-up: PG17 scratch pair run + independent review + Zac's box on the apply sha256; guest-to-account stars merge; reset policy for stars.

Status: source change behind a default-off flag plus a proposed, unapplied SQL folder.
