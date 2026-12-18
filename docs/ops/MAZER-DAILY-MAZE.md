# Daily maze (MAZER-CHAL-001)

Status: PR 1 of 3 (deterministic core + replay verifier) and PR 2 of 3 (SQL proposal + Edge Function source, NOT applied, NOT deployed). Nothing is wired into the game yet; no player-visible change.

## Spec (Zac, 2026-12-18)
- One shared maze per day; the day changes at 00:00 UTC.
- Size ramps from about 15x15 on Monday to 25x25 on Sunday; a Switch from Thursday to Sunday.
- The FIRST try of the day is the scored one: time first, moves break ties.
- Results card with a share grid; daily top 100 plus the player's own rank; public display names with a bad-word filter.
- Coins for every finisher, bonuses for top places and streaks.
- The server replays the submitted move list to verify a finish. Everything is keyed on the account, never the device.

## Delivery split
1. **Core (this PR):** `src/legacy-runtime/dailyMazeCore.ts`, tests in `tests/legacy-runtime/dailyMazeCore.test.ts`.
2. **Database proposal:** tables, RLS, RPCs, indexes, rollback file and a scratch test, plus the Edge Function source that runs the replay. Proposal only: Zac sees the SQL (sha256 of the exact apply file) before anything is applied, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Proposal folder: `docs/ops/sql-proposals/mazer-daily-maze-20261218/` (PROPOSED, NOT APPLIED; its README lists the open checklist items and Zac's decisions).
3. **UI:** options page first (`daily-options.html` + `daily-preview.html`, dev only; daily screen, results card, share grid text in `src/ui/daily/`), then the build behind a flag that stays off until the SQL is applied.
   - 2026-12-18 status: Zac picked look A ("Card"). It is now in the real game behind the daily lab (build default OFF, sample data, no server calls): `src/legacy-runtime/legacyDailyLab.ts` (switch, header lists every way in), `src/ui/daily/dailyLabMount.ts`, `src/ui/daily/dailyLabModel.ts`. Ways in: `?lab=daily` on a browser, or tap the locked Daily card in the mode selector 7 times within 4 s (installed app). Done image: Zac picked B "Place ring" (2026-12-18, `src/ui/daily/dailyDoneImage.ts`): a ring that fills with the share of today's field you beat, your place in the middle (gold in the top 100, "Top N%" outside it) and the 7-day streak row. The route / ticket candidates, their `daily-done-options.html` page and the on-screen emoji grid are removed from the lab path; the share text keeps its spoiler-free emoji grid. The real board, the scored submit and the streak still need the SQL in step 2.

## Core contract
- Zero imports, no clock, no random source: every output is a pure function of the UTC date key (`YYYY-MM-DD`). A test pins this, so the server copy can run the same bytes.
- Seed: FNV-1a 32 of `mazer-daily-v<version>:<date>[:<salt>]`; RNG: mulberry32. `DAILY_MAZE_VERSION` re-keys every seed: bump it only with the server copy and the golden fingerprints in the test.
- Day salt: the server hands out a random salt for the day when the player starts the scored try (PR 2). The maze depends on it, so nobody can build or pre-solve the day's maze before their try starts. Salt `''` is the unsalted maze (tests, previews, offline); a salt is 0 to 64 lowercase hex characters (`isValidDailySalt`).
- Sizes (Mon..Sun): 15, 17, 19, 21, 21, 23, 25 tiles (odd, walled ring). Thursday and Friday share 21 because the lattice needs odd sizes.
- Maze: depth-first carve, then `floor(size / 4)` loops; start in a seeded corner, goal at the farthest cell.
- Switch days: one wall tile (the door) opens once the player has stood on the Switch tile. The Switch is off the plain shortest route, at least 8 steps from either side of the door and never next to it, and it always pays (Switch route strictly shorter than the plain route). Among paying Switches the one whose saving is nearest 20% of the plain route wins, so the Switch does not flatten the size ramp. A carve with no paying Switch is re-carved from the next attempt seed (GEN-036/037 rule: a guarantee is a ranked search, never a looser filter). Census over 730 days: every Switch day found one on the first carve; slowest build 24 ms.
- Moves: a string of `U`, `D`, `L`, `R`, one tile per character, only steps that moved the player. Replay rejects a blocked step, an unknown code, an unfinished run, any step after the goal, an empty list and a list longer than `size * size * 8`.
- Time rule: the server ranks by its OWN start-to-finish clock (PR 2), not the client's timer; a time below `moves * 40 ms` is not plausible (`isPlausibleDailyTime`).
- Order: time, then moves, then the earlier server finish (`compareDailyResults`).

## Why a separate small generator, not the level generator
- The spec fixes the size per weekday; the level generator sizes the board from the level and the screen.
- GEN-037 showed the level generator's output depends on the viewport's aspect; one shared maze must not.
- The server must rebuild the maze to replay moves. The level generator is a large import graph and takes up to ~3 s per board; the daily core is one file with no imports and builds in under 25 ms, which fits an Edge Function's CPU budget.
- The rendering in PR 3 adapts the daily grid to the game's board renderer, so the look (Keyline tiles, Socket Switch) stays the game's.
