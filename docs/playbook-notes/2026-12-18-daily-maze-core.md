WHAT changed: MAZER-CHAL-001 daily maze, PR 1 of 3. New pure module `src/legacy-runtime/dailyMazeCore.ts` (zero imports, no clock or random source): UTC date key, FNV-1a seed, weekday size ramp 15..25, Switch on Thursday to Sunday with a guaranteed paying Switch, maze fingerprint, move-list replay verifier, time plausibility floor and leaderboard order. Tests `tests/legacy-runtime/dailyMazeCore.test.ts` (golden fingerprints, two-year Switch guarantee, difficulty ramp, replay accept and reject cases, server-safe source check). Design doc `docs/ops/MAZER-DAILY-MAZE.md`. Not wired into the game.

WHY it changed: the daily maze must be identical on every client and on the server that replays the moves, so the core is one file the server can run byte for byte. The level generator depends on the screen (GEN-037) and is too heavy for a server replay.

Decision: the seed takes an optional server day salt (handed out when the scored try starts) because a date-only seed lets anyone build and pre-solve the day's maze offline; salt '' keeps the unsalted maze and the golden fingerprints.

Rule: a pick rule for an optional feature (here the Switch) must be measured against the difficulty ramp it sits in; picked by largest saving, the Switch cut a 21x21 Thursday to a 12-move par and the week's median par fell from 66 (Wednesday) to 36 (Thursday). Picking the saving nearest 20% of the plain route restored a rising week (medians 42, 50, 66, 60, 70, 78). Failure Mode: "best" (largest benefit) is the wrong yardstick for a helper feature; pin the ramp in a test (`keeps the median par rising`).

Status: source only; no SQL, no UI, no flag yet. Not verified on a real phone.
