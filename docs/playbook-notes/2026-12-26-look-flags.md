# 2026-12-26 - Three look changes behind default-off query flags

- WHAT changed: `src/legacy-runtime/lookFlags.ts` adds three query flags, each `a|b|c|d` with `a` = today's look: `?lookMailGap` (extra px between the Mail envelope and the Menu button: +0/4/8/12), `?lookModePeek` (how much of the Daily card peeks on the mode picker; CSS under `[data-look-peek]`), `?lookDemoLevel` (home big number during the menu demo: today / "DEMO LEVEL" caption / hidden / pinned to the player level).
- WHY: Zac has not picked among the options yet. The flags let each option be shown on the real build while the default stays as is, so merging changes nothing for a player.
- Rule: a pending look decision ships as a default-off flag in ONE module; `tests/architecture/look-flags-contained.test.ts` keeps the flag names out of every other source file. When Zac picks, the winning option becomes the code path and the module, the CSS block and that test are deleted.
- Status: source only, not merged or deployed. Release message: none (default off, no player-visible change).
