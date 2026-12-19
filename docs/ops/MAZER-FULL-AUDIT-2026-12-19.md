# Mazer full audit, 2026-12-19

Every Mazer item: all 405 board cards (registry on origin/main), the 3 open PRs, unboarded lab work, ledger and owner asks, SQL proposals and Phone Checks rows. Machine-readable twin: `docs/ops/mazer-full-audit-2026-12-19.json` (schema `mazer-full-audit.v1`). Generated from raw sources, then hand-checked; see "Method" at the end.

- main: `83fd2434 (#874)`. Live: `25962ae6bca4 (#870, deployment fawxzzy-mazer-89ptinb3u; read from live assets/main-BOctji6T.js 2026-12-19)`.
- Merged but not live: #871 docs, #872 docs, #873 boards lab (flag off), #874 share card (held), #875 docs.
- Board: 0 pending events. board.mjs show mazer prints a 2026-11-28 Web snapshot (341 cards); the registry on origin/main (405 cards) is the source used here.

## 1. Counts per bucket

| Bucket | Items |
|---|---|
| BUILDABLE | 35 |
| NEEDS-DECISION | 12 |
| NEEDS-DEVICE | 87 |
| HARD-STOP | 21 |
| BLOCKED | 4 |
| DEFERRED | 14 |
| DONE | 259 |
| **Total** | 432 |

Of the DONE items, 215 are already archived/completed on the board; the rest are cards whose board status is behind (section 4).

## 2. The 15 highest-value next items

| # | Item | Why / action |
|---|---|---|
| 1 | X-LAB-SHARECARD | Chip-spot options page for the share card; it holds the deploy of #873 + #874. |
| 2 | X-LEDGER-SUPPORT-ADDR | Zac sets up support@ forwarding; unblocks #856 account delete and the Help contact swap. |
| 3 | X-SQL-STREAK-CLAIM | One DB box session: streak-claim, then boards, then level stars; turns three labs into live features. |
| 4 | MAZER-CHAL-001 | Daily: build the new rules + retry-cost options page, then box SQL 97ef9192 + Edge Function. |
| 5 | MAZER-DATA-007 | Failed-read data-loss class (DATA-007..010) in one code-only lane. |
| 6 | X-ASK-DESIGN-1 | Design batch: shared sheet code (Help first) with options pages. |
| 7 | MAZER-UI-027 | Carve the sheet/dropdown out of the 17,450-line MenuScene before the design batch lands on it. |
| 8 | X-PR-856 | Rebase #856 (DIRTY) so it is ready when the address exists. |
| 9 | X-BOARD-HYGIENE | Board fold: 46 card statuses are wrong (list in section 4). |
| 10 | X-ASK-NEWPLAYER | New-player playthrough on the installed app; report findings. |
| 11 | MAZER-MSG-004 | Decide Mail cases (#782): apply (after re-test) or close; it blocks MSG-005/006/007 and FB-003. |
| 12 | MAZER-GEN-039 | Generator gaps GEN-038/039 (gateless/keyless boards). |
| 13 | MAZER-GOV-015 | Board event command refuses unknown cards at append time. |
| 14 | X-PR-728 | Close stale #728. |
| 15 | MAZER-UI-108 | Small debt lane: UI-107, UI-108, GOV-013 dispatch, DOC-020 (coordinator). |

## 3. Everything that needs Zac

| Item | What is needed | Recommendation |
|---|---|---|
| MAZER-PROG-008 Decide which maze features unlock at which level and content band | Zac: Zac: flip default after a look. | - |
| MAZER-HAZ-004 Add obstacles, traps and puzzles (covered by the hazard phases) | Zac: Zac: flip default after a look. | - |
| MAZER-HAZ-005 Make the pursuing enemy playable (covered by the hazard phases) | Zac: Zac: flip default after a look. | - |
| MAZER-HAZ-008 Plan hazard introduction and contact moments | Zac: Zac: flip default after a look. | - |
| MAZER-ACCT-004 Harden progress reset across devices with a reset epoch | Zac (DB/provider box): - | Keep parked until its dependency moves. |
| MAZER-DATA-002 Decide whether to raise the server-side difficulty cap and rank steps | Zac (DB/provider box): - | Keep parked until its dependency moves. |
| MAZER-DATA-003 Finish the remote run receipt and playbook sync bridge | Zac (DB/provider box): - | Keep parked until its dependency moves. |
| MAZER-SHARE-001 Finish web share metadata, the preview image and external verification | Zac: share chip spot options page (answered 2026-12-19: make the page): Build the chip-spot options page (current vs above board), then deploy #874. | Top item: it holds the next deploy. |
| MAZER-RUN-003 Decide how run quality gates leaderboard and achievement entries | Zac (DB/provider box): - | Keep parked until its dependency moves. |
| MAZER-ECON-001 Sign the shop and random item economy contract | Zac: sign the shop/random item contract: - | Decide together with ECON-004 and the daily paid retry. |
| MAZER-CHAL-001 Add shared-seed daily and weekly challenges | Zac exact-hash box after live rolconfig read + different-model re-review: Zac answered 2026-12-19: option 3 (40 ms/move floor) + recommended rank bands; NEW rules: every daily uses keys + switches with a gap only a switch warp reconnects, and paid retries ("Try Again -<cost>") with an options page. Build the rules + retry options page, then the apply box. | Do the new daily rules and the retry-cost options page first (code-only), then one apply box for SQL + Edge Function together. |
| MAZER-ACCT-026 Username sign-in lockout (v4) live and sign-in verified; v5 proposal o | Zac exact-hash box (proposal is from 2026-11-24, re-test first): Re-run scratch test on main, then box. | Low urgency: v4 already blocks the guesser in the common case. |
| MAZER-ACCT-028 Verify the before-user-created auth hook is registered at the provider | Zac: Supabase dashboard read (auth hooks page): One dashboard read: is before-user-created registered? | Do it with the next DB box; 1 minute. |
| MAZER-ECON-004 Offer the saved skin designs as shop unlockables | Zac: shop design + prices (ECON-001 contract unsigned): Options page for the shop. | After the coin retry spend (daily) proves coin spending. |
| MAZER-MODE-001 Game modes shell with Endless and a leaderboard tab per mode | Zac (DB/provider box): Apply box. | - |
| MAZER-MSG-004 Mail: case tables and send/read functions (database proposal) | Zac: apply or close: Decide whether Mail cases still ship; if yes re-run scratch PG17 on today's main and box the hash. | Keep: Mail cases are the only path that lets support reply in-game; re-test before apply (11 days stale). |
| MAZER-FB-004 Retire the first Help save call and harden the Help alert pipeline | Zac (DB/provider box): SQL proposal to drop v1 + alert-pipeline hardening. | Fold into the next DB batch. |
| MAZER-FLOW-020 Level 1 teach redo behind a lab flag | Zac: default flip: Zac looks via the preview link; flip default when OK. | Pair with the new-player playthrough (ask 9fc726d9 item 4). |
| MAZER-ACCT-048 Account delete entry default off with contact guard | Zac: support address (Cloudflare Email Routing) + delete backend proposal: Rebase #856 on main; wait for the support address to swap HELP_CONTACT_EMAIL. | Rebase now (cheap), keep the flag off until the address exists. |
| MAZER-PROG-023 Star ratings per level behind ?stars=on (default off), SQL proposal no | Zac exact-hash box: Phone row mzr-stars-1218, then apply box, then flip default. | Batch the apply with streak/boards SQL. |
| X-PR-782 Mail cases database proposal (MAZER-MSG-004) | Zac: See MAZER-MSG-004. | See MAZER-MSG-004. |
| X-LAB-STREAK Play streak badge + tap-to-claim coin (?lab=streak) | Zac exact-hash box: Apply box (must precede the boards SQL). | Apply streak, then boards, in one box session. |
| X-LAB-BOARDS Leaderboard Level / Streak / Coins tabs (?lab=boards) | Zac exact-hash box: Apply tie rule in SQL text if not already, then box after streak SQL. | Note chosen calls (streak plays, lifetime coins) in the proposal README before the box. |
| X-LAB-SHARECARD Share result card: chip after every 10th level + pause Share row | Zac pick: Build the chip-spot options page (lasting artifact) and send the link. | Top of the list: it holds the deploy of #873/#874. |
| X-LAB-TUTORIAL Browser-tab tutorial look B (?lab=tutorial) | Zac: Default flip needs Zac's install-gate OK. | Decide together with "play in the browser before installing" (Zac: no decision yet). |
| X-LEDGER-SUPPORT-ADDR Support address @fawxzzy.com (Cloudflare Email Routing) | Zac (DNS): Zac picks the address (rec support@fawxzzy.com) and verifies forwarding; then swap HELP_CONTACT_EMAIL + Web policy text. | Do it: it unblocks account delete (#856) and the daily bad-word list follow-up. |
| X-LEDGER-MASTER-ENGINE Master procedural engine (lab only, B5c set C failed rule 1 at L600) | Zac: Zac: ship-or-shelve. | Shelve as designed (recommendation in ledger): nothing breaks; keep findings. |
| X-SQL-DAILY-MAZE SQL apply waiting: mazer-daily-maze-20261218 | Zac exact-hash box: Zac box naming this sha256 after a fresh read-only preimage. | - |
| X-SQL-STREAK-CLAIM SQL apply waiting: mazer-streak-claim-20261219 | Zac exact-hash box: Zac box naming this sha256 after a fresh read-only preimage. | - |
| X-SQL-BOARDS SQL apply waiting: mazer-boards-20261219 | Zac exact-hash box: Zac box naming this sha256 after a fresh read-only preimage. | - |
| X-SQL-LEVEL-STARS SQL apply waiting: mazer-level-stars-20261218 | Zac exact-hash box: Zac box naming this sha256 after a fresh read-only preimage. | - |
| X-SQL-USERNAME-THROTTLE SQL apply waiting: mazer-username-throttle-20261124 | Zac exact-hash box: Zac box naming this sha256 after a fresh read-only preimage. | - |

### DB applies waiting (sha256 of the exact file bytes in git)

| Proposal | File | sha256 | For | State |
|---|---|---|---|---|
| `docs/ops/sql-proposals/mazer-daily-maze-20261218` | apply.sql | `97ef9192e15c254663cdbd75c3ff18970184c2fb2556e5a27ad85653fea01543` | MAZER-CHAL-001 | PROPOSED, not applied (+ Edge Function mazer-daily-submit) |
| `docs/ops/sql-proposals/mazer-streak-claim-20261219` | apply.sql | `b315e9a5815aad59c386ecdf7097889b93aafc91f3c2bb3293aa2d02f5459cae` | streak lab | PROPOSED, not applied (apply before boards) |
| `docs/ops/sql-proposals/mazer-boards-20261219` | apply.sql | `62adf1ec50251970c5633e8a27ced162a2d93e481d0881c5505c9124d6df0da7` | boards lab | PROPOSED, not applied (needs streak-claim first) |
| `docs/ops/sql-proposals/mazer-level-stars-20261218` | apply.sql | `f31847f9f14c617ecc4dfb7d1b8a5d0fecd5d6c09b70fc7dad54c3d285fc1c2c` | MAZER-PROG-023 | PROPOSED, not applied |
| `docs/ops/sql-proposals/mazer-username-throttle-20261124` | apply.sql | `1ab0cf2571ecf74c2ddeffd0b23922b124c48ffa0bed136c7674e34dbc77c309` | MAZER-ACCT-026 v5 | PROPOSED, not applied (25 days old: re-test) |
| `docs/ops/sql-proposals/mazer-mail-cases-20261208 (PR #782, not on main)` | apply.sql | `8cdeec3fa317ca71053058c95b4d43cb125ec1ed383ce0b10cb7bb63ce0aa934` | MAZER-MSG-004 | PROPOSED, not applied (11 days old: re-test) |
| `docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit` | index.ts | `cf69d98df127d89d5f1fd358fd7ad9ab75aa2b0eae38b938ad32293b6d180359` | MAZER-CHAL-001 | Edge Function deploy, not deployed |
| `docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit` | submit.ts | `5476d7a3d94aa0a2bde9539f8bdf26d880aceb3759a5f9f8c4ac56869d3e06fe` | MAZER-CHAL-001 | Edge Function deploy, not deployed |
| `docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit` | dailyMazeCore.ts | `692443e0ce6203129399985e01dc7a04fa551550273b402b7cf1e205f042d9c0` | MAZER-CHAL-001 | Edge Function deploy, not deployed |

Already applied or superseded (no action):

- `docs/ops/sql-proposals/mazer-coin-seen-sync-20261211`: APPLIED 2026-12-12 (docs/ops/MAZER-COIN-SEEN-SYNC-APPLIED-2026-12-12.md)
- `docs/ops/sql-proposals/mazer-mail-state-20261217`: APPLIED 2026-12-17 (docs/ops/MAZER-MAIL-STATE-SYNC-APPLIED-2026-12-17.md)
- `docs/ops/sql-proposals/mazer-help-notify-20261207`: APPLIED 2026-12-08 (README, sha256 4392a8f9...)
- `docs/ops/sql-proposals/mazer-feedback-20261124-v2`: APPLIED 2026-11-24 per MAZER-FB-001 board text; README still says PROPOSED (doc stale)
- `docs/ops/sql-proposals/mazer-feedback-20261123`: superseded by v2
- `docs/ops/sql-proposals/mazer-leaderboard-mode-20261119`: APPLIED 2026-11-24 per MAZER-MODE-001 board text; README still says NOT APPLIED (doc stale)
- `docs/ops/sql-proposals/mazer-leaderboard-hide-qa-20261116`: APPLIED (live since 2026-08-28 migration per leaderboard-mode README; MAZER-ACCT-044)
- `docs/ops/sql-proposals/mazer-help-requests-20261126`: INFERRED applied (help-notify v2 builds on it; FB-004 wants v1 retired); README says PROPOSED: UNVERIFIED

### Only a real phone can check

Phone Checks page rows still pending (page `https://claude.ai/artifact/8ts9TepywdVa9Ef9T3Kfst`):

- `mzr-hint-account-1218`: DATA-011/012 level-1 hint follows the account
- `mzr-switch-viewports-1218`: GEN-036/037 Switch at every screen shape
- `mazer-darktheme-1218`: A11Y-001 colour mapper refactor: dark theme unchanged
- `mzr-reduce-motion-1218`: A11Y-002 Reduce motion System/On/Off
- `mzr-colourblind-1218`: A11Y-001 colour-blind mode
- `mzr-stars-1218`: PROG-023 star ratings (?stars=on)
- `lb-layout-c-20261219`: Leaderboard layout C (#870)

Plus 87 NEEDS-DEVICE items with no row yet (mostly November headless-only cards). Recommendation: one "November backlog" row for the ones still relevant, archive the superseded ones. IDs: VIS-018, UI-013, PERF-002, DATA-004, PWA-004, QA-006, AUTH-EMAIL-001, ACCT-006, VIS-023, VIS-025, ACCT-013, ACCT-014, ACCT-015, ACCT-016, ACCT-018, ACCT-019, ACCT-021, ACCT-022, MOTION-008, PERF-006, PERF-007, VIS-028, VIS-029, ACCT-023, ACCT-025, ACCT-029, ACCT-032, ACCT-033, ACCT-036, ACCT-037, GEN-007, VIS-030, ACCT-042, VIS-043, GEN-020, PROG-021, PROG-020, GEN-021, ACCT-044, HAZ-011, FLOW-019, VIS-058, VIS-059, VIS-060, UI-092, PERF-012, ACCT-045, ACCT-046, PROG-022, GEN-022, GEN-024, CTRL-004, PERF-013, PERF-014, PERF-015, CTRL-005, VIS-061, VIS-062, UI-093, UI-094, CTRL-006, UI-097, VIS-064, VIS-065, VIS-066, UI-099, UI-100, GEN-030, ACCT-047, CTRL-007, VIS-068, PERF-016, GEN-033, FB-001, PERF-017, UI-104, UI-105, UI-106, UI-103, ONB-001, HAZ-012, HAZ-013, HAZ-014, MSG-002, SEC-001, X-ASK-MINAGE, X-LEDGER-TAP-DROPOUT.

## 4. Board statuses that are wrong

46 items. Spot-verified against origin/main code or the Phone Checks page; the coordinator records the board events (workers never edit the board).

| Card | Board says | Should be / why |
|---|---|---|
| MAZER-MOTION-004 | review | review -> archive (A11Y-002 completed; phone row mzr-reduce-motion-1218) |
| MAZER-PROG-005 | planning | planning -> archive: past-198 growth was answered by board size rule 3 (#809, cap L600), plateau gates from L283 (GEN-032) and keys from L30 |
| MAZER-PWA-004 | in_progress | in_progress since 2026-11-15 with no work -> review |
| MAZER-QA-001 | blocked | blocked -> archive: the single-checklist pass it waits on is now the Phone Checks page (61 rows OK, 7 pending) |
| MAZER-ECON-002 | review | review -> completed: Phone Checks row mazer-coins-look-count-20261212 (+6 coin rows) marked OK by Zac |
| MAZER-MOTION-005 | review | review -> archive |
| MAZER-CTRL-003 | review | review -> completed: Phone Checks row mazer-controls-feel marked OK by Zac |
| MAZER-PERF-003 | review | review -> archive |
| MAZER-MOTION-008 | planning | planning -> archive once that row is OK |
| MAZER-ACCT-024 | review | review -> completed |
| MAZER-ACCT-027 | review | review -> completed |
| MAZER-ACCT-030 | review | review: client half claim is stale; all main up to 25962ae6 is live, so PR 558 (if merged) is live |
| MAZER-PROG-019 | planning | planning -> archive: hazards/keys/Switch levers shipped (HAZ-011, GEN-032, GEN-036) |
| MAZER-DEBT-001 | deferred_candidate | deferred_candidate -> archived as duplicate |
| MAZER-HAZ-009 | review | review -> completed: Phone Checks row mazer-key-display-multi marked OK by Zac |
| MAZER-VIS-057 | review | review -> completed: Phone Checks row mazer-dark-mode-board marked OK by Zac |
| MAZER-UI-090 | review | review -> completed: Phone Checks row mazer-guide-locked-wrap marked OK by Zac |
| MAZER-UI-091 | review | review -> completed: Phone Checks row mazer-menu-dropdown-profile marked OK by Zac |
| MAZER-GEN-023 | review | review -> completed: Phone Checks row mazer-switch-visuals-ping marked OK by Zac |
| MAZER-VIS-063 | review | review -> completed: Phone Checks row mazer-gate-tile-look marked OK by Zac |
| MAZER-UI-095 | review | review -> completed: Phone Checks row mazer-menu-dropdown-profile marked OK by Zac |
| MAZER-UI-096 | review | review -> completed: Phone Checks row mazer-menu-dropdown-profile marked OK by Zac |
| MAZER-UI-098 | review | review -> completed: Phone Checks row mazer-board-size-rule3 marked OK by Zac |
| MAZER-VIS-067 | review | review -> completed: Phone Checks row mazer-gate-tile-look marked OK by Zac |
| MAZER-UI-101 | review | review -> completed: Phone Checks row mazer-dark-mode-board marked OK by Zac |
| MAZER-UI-102 | review | review -> completed: Phone Checks row mazer-dark-mode-board marked OK by Zac |
| MAZER-GEN-031 | review | review -> completed: Phone Checks row mazer-wrap-ladder-goal-reset marked OK by Zac |
| MAZER-GEN-032 | review | review -> completed: Phone Checks row mazer-keys-behind-switches marked OK by Zac |
| MAZER-HAZ-015 | review | review -> completed: Phone Checks row mazer-key-counter marked OK by Zac |
| MAZER-PWA-008 | review | review -> completed: Phone Checks row mazer-launch-screen marked OK by Zac |
| MAZER-PERF-018 | review | review -> completed: Phone Checks row mazer-trail-last-25 marked OK by Zac |
| MAZER-PWA-009 | review | review -> completed: Phone Checks row mazer-update-ready marked OK by Zac |
| MAZER-MSG-001 | review | review -> completed: Phone Checks row mazer-mail-look marked OK by Zac |
| MAZER-VIS-069 | review | review -> completed: Phone Checks row mazer-locked-padlock marked OK by Zac |
| MAZER-PWA-010 | review | review -> completed: Phone Checks row mazer-update-ready marked OK by Zac |
| MAZER-FB-003 | in_progress | in_progress -> review/blocked: the code is merged; the rest waits on Mail cases (#782) |
| MAZER-UI-110 | review | review -> completed: Phone Checks row mazer-selector-look marked OK by Zac |
| MAZER-VIS-070 | review | review -> completed: Phone Checks row mazer-icon-reveal marked OK by Zac |
| MAZER-GEN-034 | review | review -> completed: Phone Checks row mazer-star-far-side-l4-9 marked OK by Zac |
| MAZER-UI-114 | review | review -> completed: Phone Checks row mazer-hud-keepout-start-star-keys-switch marked OK by Zac |
| MAZER-PWA-011 | review | review -> completed: Phone Checks row mazer-pwa-help-after-update-20261212 marked OK by Zac |
| MAZER-PWA-014 | in_progress | in_progress with no open PR or lane -> planning |
| MAZER-VIS-072 | review | review -> completed: Phone Checks row mazer-keyline-early-levels-20261212 + mazer-socket-switch-20261212 marked OK by Zac |
| MAZER-GEN-035 | review | review -> completed: Phone Checks row mazer-switch-rescue-20261217 marked OK by Zac |
| MAZER-ECON-006 | planning | planning -> partial: shard notice + tutorial acks already follow the account (DATA-011 #834, DATA-012 #860); only the endless checkpoint is left |
| MAZER-UI-117 | review | review -> archive as duplicate of MAZER-A11Y-001 (completed); title "lab flag default off" is wrong |

### Spot-verification log (code reads on origin/main)

| Card | Board says | Code evidence | Verdict |
|---|---|---|---|
| MAZER-MOTION-004 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PROG-005 | planning | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-004 | in_progress | Phone Checks row / superseding card | WRONG |
| MAZER-QA-001 | blocked | Phone Checks row / superseding card | WRONG |
| MAZER-AI-002 | deferred_candidate | no spendable-hint code in src/ | status right |
| MAZER-ECON-002 | review | Phone Checks row / superseding card | WRONG |
| MAZER-CHAL-001 | in_progress | src/legacy-runtime/legacyDailyLab.ts:1 "Build default OFF" | status right |
| MAZER-MOTION-005 | review | Phone Checks row / superseding card | WRONG |
| MAZER-CTRL-003 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PERF-003 | review | Phone Checks row / superseding card | WRONG |
| MAZER-MOTION-008 | planning | Phone Checks row / superseding card | WRONG |
| MAZER-ACCT-024 | review | Phone Checks row / superseding card | WRONG |
| MAZER-ACCT-027 | review | Phone Checks row / superseding card | WRONG |
| MAZER-ACCT-030 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PROG-019 | planning | Phone Checks row / superseding card | WRONG |
| MAZER-UI-027 | planning | src/scenes/MenuScene.ts is 17,450 lines on origin/main (card said ~16,600); no carve-out commits | status right |
| MAZER-UI-029 | planning | src/future-runtime/phaser/{config,runtime}.ts and vite.config.ts still reference future-phaser | status right |
| MAZER-GOV-013 | planning | gh run list --workflow board-sync.yml: last 3 scheduled runs (11-30, 12-07, 12-15) all "skipped"; never dispatched | status right |
| MAZER-DEBT-001 | deferred_candidate | Phone Checks row / superseding card | WRONG |
| MAZER-HAZ-009 | review | Phone Checks row / superseding card | WRONG |
| MAZER-HAZ-010 | planning | src/mazer-core/hazards/rewind.ts exported from index.ts; no direct import from contact.ts/hunterRun.ts found | status right |
| MAZER-HAZ-011 | review | src/legacy-runtime/legacyHazardLayerFlag.ts:22 HAZARD_LAYER_BUILD_DEFAULT = true (commit 25ef1437, "owner's say-so, no phone check first") | status right |
| MAZER-VIS-057 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-090 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-091 | review | Phone Checks row / superseding card | WRONG |
| MAZER-GEN-023 | review | Phone Checks row / superseding card | WRONG |
| MAZER-ECON-004 | planning | src/domain/cosmetics/cosmeticCatalog.ts, src/render/skinRegistry.ts exist; no shop screen | status right |
| MAZER-VIS-063 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-095 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-096 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-098 | review | Phone Checks row / superseding card | WRONG |
| MAZER-VIS-067 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-101 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-102 | review | Phone Checks row / superseding card | WRONG |
| MAZER-GEN-031 | review | Phone Checks row / superseding card | WRONG |
| MAZER-GEN-032 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-107 | planning | only src/render/typeScale.ts:11 TYPE_BODY_FACE found; the unconsumed value was not located by name | status right |
| MAZER-UI-108 | planning | src/scenes/MenuScene.ts:1038 progressionBadge + :2234 progressionBadgeText still present | status right |
| MAZER-DOC-020 | planning | docs/current-truth.md still has rank wording (lines 185, 409 talk about AI rank) | status right |
| MAZER-HAZ-015 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-008 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PERF-018 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-009 | review | Phone Checks row / superseding card | WRONG |
| MAZER-MSG-001 | review | Phone Checks row / superseding card | WRONG |
| MAZER-MSG-006 | planning | no "suggested answer" code in src/ | status right |
| MAZER-VIS-069 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-010 | review | Phone Checks row / superseding card | WRONG |
| MAZER-FB-003 | in_progress | Phone Checks row / superseding card | WRONG |
| MAZER-FB-004 | planning | src/legacy-runtime/legacyHelpSubmit.ts:20 LEGACY_HELP_RPC = mazer_submit_help_request_v2 | status right |
| MAZER-UI-110 | review | Phone Checks row / superseding card | WRONG |
| MAZER-VIS-070 | review | Phone Checks row / superseding card | WRONG |
| MAZER-GEN-034 | review | Phone Checks row / superseding card | WRONG |
| MAZER-UI-114 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-011 | review | Phone Checks row / superseding card | WRONG |
| MAZER-PWA-014 | in_progress | Phone Checks row / superseding card | WRONG |
| MAZER-GOV-015 | planning | scripts/board/board-sync.mjs:303 checks unknown cards only at fold time, not at event time | status right |
| MAZER-VIS-072 | review | Phone Checks row / superseding card | WRONG |
| MAZER-GEN-035 | review | Phone Checks row / superseding card | WRONG |
| MAZER-DATA-007 | planning | src/legacy-runtime/legacyProgression.ts has no failed-read guard (0 hits) | status right |
| MAZER-DATA-008 | planning | src/legacy-runtime/legacyRemoteProgression.ts has no failed-read guard (0 hits) | status right |
| MAZER-DATA-009 | planning | src/legacy-runtime/legacyGameTogglePreferences.ts has no failed-read guard (0 hits) | status right |
| MAZER-ECON-006 | planning | src/legacy-runtime/legacyPreferenceSyncStores.ts (DATA-012 stores), src/legacy-runtime/legacyFirstTimeSync.ts | WRONG |
| MAZER-ACCT-048 | review | src/legacy-runtime/legacyAccountDelete.ts:20 ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT = false | status right |
| MAZER-UI-117 | review | src/theme/colourBlind/colourBlindLab.ts:2 "Build default ON since Zac's round-2 picks (2026-12-18)" | WRONG |
| MAZER-PROG-023 | review | src/legacy-runtime/legacyLevelStars.ts:31 LEVEL_STARS_BUILD_DEFAULT = false | status right |

Also found: the profile "frozen" line says hazards ship behind `?lab=hazards` default OFF, but `src/legacy-runtime/legacyHazardLayerFlag.ts:22` has `HAZARD_LAYER_BUILD_DEFAULT = true` since 2026-11-28 (commit 25ef1437, on the owner's say-so). The profile line is stale, not the code.

## 5. Every item by area

Columns: id, title, board status, true state, bucket, evidence, next action / recommendation. DONE items that the board already shows as archived or completed are listed compactly at the end of each area.

### account (48)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-ACCT-003 | Prove installed-app sign-in and progress end to end | planning | not started | BUILDABLE | PR #364 #367 #368 #369 #370; board planning @ 2026-11-15 | Lane it. |
| MAZER-ACCT-004 | Harden progress reset across devices with a reset epoch | deferred_candidate | not started (parked) | HARD-STOP | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-AUTH-EMAIL-001 | Branded Mazer auth emails | review | live at provider (Resend + hook); only the Fitness-theme link click verified | NEEDS-DEVICE | board review @ 2026-11-10 | One real Mazer sign-up/change-of-address mail on a phone (QA account, Zac types). / Pair with the support-address work. |
| MAZER-ACCT-006 | Skip the Mazer OAuth consent screen (Continue to Mazer?): live, needs a device check | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | PR #118; board review @ 2026-11-11 | Confirm PR and add a phone row. |
| MAZER-ACCT-013 | Confirm where sign-in lands on the installed Android app | planning | not started | NEEDS-DEVICE | board planning @ 2026-11-14 | - / Fold into one Android phone row. |
| MAZER-ACCT-014 | Record a failure code on every sign-in boot failure: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #453 #454; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-015 | Keep the sign-in failure message readable: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #453 #454; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-016 | Collect the Galaxy S21 sign-in details from the owner family member | deferred_candidate | not started (needs a family member's Galaxy S21) | NEEDS-DEVICE | board deferred_candidate @ 2026-11-14 | - / Close if the S21 sign-in issue has not recurred. |
| MAZER-ACCT-019 | Re-read the username after profile creation mid sign-in: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #455; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-021 | Refresh the header name after a rename: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #455; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-022 | Offer Edit name to a named player with no rank: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #455; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-023 | Account-site sign-out no longer races to login: merged, not live until aliases move | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #130; board review @ 2026-11-15 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-024 | Receipt typed columns now filled by a trigger and backfill; run-quality use still open | review | applied (owner decision 2026-11-14: close as applied) | DONE | board review @ 2026-11-15 | Complete. / Close. |
| MAZER-ACCT-025 | Stored display name is now server-owned after a rename: live, device check open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #462; commit 0537aa61 (2026-11-12, live); board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-026 | Username sign-in lockout (v4) live and sign-in verified; v5 proposal open, not applied | review | v4 live; v5 username throttle SQL 1ab0cf25 proposed, not applied | HARD-STOP | PR #129 #133; commit 9eaa079c (2026-11-12, live); board review @ 2026-11-15 | Re-run scratch test on main, then box. / Low urgency: v4 already blocks the guesser in the common case. |
| MAZER-ACCT-027 | Resolve the duplicate-username collisions with the oldest account winning | review | applied 2026-11-14 (0 duplicates, readback) | DONE | board review @ 2026-11-14 | Complete. / Close. |
| MAZER-ACCT-028 | Verify the before-user-created auth hook is registered at the provider | review | UNKNOWN at provider | HARD-STOP | board review @ 2026-12-09 | One dashboard read: is before-user-created registered? / Do it with the next DB box; 1 minute. |
| MAZER-ACCT-029 | Taken username named on the account site: merged, not live; Fitness patch proposed as text | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #130; board review @ 2026-11-15 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-030 | Shorten or index the usernames over 15 characters for sign-in | review | DB half applied (read-back 0 over-15); client PR 558 never deployed per card | DONE | PR #558; board review @ 2026-11-15 | Confirm PR 558 merged; then complete. / Close. |
| MAZER-ACCT-032 | A long header name is ellipsized instead of hidden: merged and live, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #470; board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-033 | Header follows the saved profile name after reload: PR #487 merged and live, recheck open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #487 #519; commit 5a346d3d (2026-11-13, live); board review @ 2026-11-14 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-034 | Optionally backfill the stored display name for already renamed profiles | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-ACCT-036 | Sign-in outage handling: never strand the player on a provider error page | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #466 #467; commit 79966fe3 (2026-11-12, live); board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-037 | Welcome warms the account-service check so Sign in is quick: live, device check open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #470; board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-042 | No pending text screen between host sign-in and the Mazer loader | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #156 #518; commit 8f857f24 (2026-11-14, live); board review @ 2026-11-14 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-045 | Bounded boot read of the sign-in session | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-ACCT-046 | Profile icon sign-in continues to the account page | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-ACCT-048 | Account delete entry default off with contact guard | review | deployed default off (#853); Settings row PR #856 open and DIRTY | NEEDS-DECISION | board review @ 2026-12-18 | Rebase #856 on main; wait for the support address to swap HELP_CONTACT_EMAIL. / Rebase now (cheap), keep the flag off until the address exists. |
| X-PR-856 | Settings: Delete account row (option A), default off | - | open PR, DIRTY (conflicts), 12/12 green on its old head ed3e20bb | BUILDABLE | gh pr view 856: mergeStateStatus DIRTY | Rebase onto main 83fd2434 and re-run CI. / Rebase now; keep flag off until the support address exists. |
| X-ASK-MINAGE | Minimum age (13) + leaderboard public-name privacy copy | - | merged+deployed (#863) | NEEDS-DEVICE | #863 (before live stamp) | Add a phone row (Help + leaderboard copy). / Close after the row. |
| X-SQL-USERNAME-THROTTLE | SQL apply waiting: mazer-username-throttle-20261124 | - | PROPOSED, not applied (25 days old: re-test) | HARD-STOP | apply.sql sha256 1ab0cf2571ecf74c2ddeffd0b23922b124c48ffa0bed136c7674e34dbc77c309 (git blob bytes on origin/main) | Zac box naming this sha256 after a fresh read-only preimage. |

Done on the board (17): ACCOUNT-001 (completed: Adopt the shared account consumer contract); AUTH-QA-001 (completed: Align production auth persistence verification); ACCT-001 (completed: Harden sign-in: shared portal, refresh handling and retired-); ACCT-002 (archived, superseded: Finish the atomic sign-up username flow (blocked on provider); ACCT-005 (completed: Persist settings per account); ACCT-007 (archived: Give accounts made on the account site a Mazer profile); ACCT-008 (archived: Widen the sign-in window to 15 minutes and name each sign-in); ACCT-009 (archived, superseded: Make the Create Account result honest); ACCT-010 (completed: Decide the Create Account non-enumeration trade-off: accepte); ACCT-012 (archived, superseded: Retire dead Mazer sign-up code: PRs #485 and #486 merged and); ACCT-020 (archived: Fix the four account-site usernames longer than 15 character); ACCT-031 (archived: Show a failure code a player can read off a phone); ACCT-038 (archived: Retire the remaining dead sign-in form helpers and sign-up s); ACCT-039 (archived: Test the account reset flow end to end); ACCT-040 (archived: Load straight into the account sign-in instead of the Mazer ); ACCT-043 (archived: No Mazer account screens: only account.fawxzzy.com screens); ACCT-041 (archived: Account pages never scroll, host sign-out endpoint, reset en).

### daily (5)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-CHAL-001 | Add shared-seed daily and weekly challenges | in_progress | deployed behind ?lab=daily (default off); SQL 97ef9192 + Edge Function proposed, not applied | HARD-STOP | PR #848 #849 #852; commit 95636ab5 (2026-12-18, live); board in_progress @ 2026-12-18 | Zac answered 2026-12-19: option 3 (40 ms/move floor) + recommended rank bands; NEW rules: every daily uses keys + switches with a gap only a switch warp reconnects, and paid retries ("Try Again -<cost>") with an options page. Build the rules + retry options page, then the apply box. / Do the new daily rules and the retry-cost options page first (code-only), then one apply box for SQL + Edge Function together. |
| X-LAB-STREAK | Play streak badge + tap-to-claim coin (?lab=streak) | - | deployed behind flag (default off) (#869 live); SQL b315e9a5 not applied | HARD-STOP | src/legacy-runtime/legacyStreakLab.ts:1 build default OFF; docs/ops/sql-proposals/mazer-streak-claim-20261219 (PG17 evidence #871) | Apply box (must precede the boards SQL). / Apply streak, then boards, in one box session. |
| X-ASK-DAILY-RULES | Daily rules: keys + switches always, goal cut off by a gap only a switch warp reconnects;  | - | not started (asked 2026-12-19) | BUILDABLE | ask 670d4bfe | Generator rule + retry button; options page for the retry cost before shipping. / Build behind ?lab=daily; cost options page = lasting artifact. |
| X-SQL-DAILY-MAZE | SQL apply waiting: mazer-daily-maze-20261218 | - | PROPOSED, not applied (+ Edge Function mazer-daily-submit) | HARD-STOP | apply.sql sha256 97ef9192e15c254663cdbd75c3ff18970184c2fb2556e5a27ad85653fea01543 (git blob bytes on origin/main) | Zac box naming this sha256 after a fresh read-only preimage. |
| X-SQL-STREAK-CLAIM | SQL apply waiting: mazer-streak-claim-20261219 | - | PROPOSED, not applied (apply before boards) | HARD-STOP | apply.sql sha256 b315e9a5815aad59c386ecdf7097889b93aafc91f3c2bb3293aa2d02f5459cae (git blob bytes on origin/main) | Zac box naming this sha256 after a fresh read-only preimage. |

### leaderboard (16)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-RUN-003 | Decide how run quality gates leaderboard and achievement entries | deferred_candidate | not started (parked) | HARD-STOP | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-ACCT-018 | Tell sign-up users their username shows on the leaderboard: live, phone check open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #124 #125; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-ACCT-044 | Hide QA accounts from the public leaderboard | review | merged+deployed (headless only) | NEEDS-DEVICE | commit 6f5de6f4 (2026-11-14, live); board review @ 2026-11-16 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-MODE-001 | Game modes shell with Endless and a leaderboard tab per mode | review | proposal not applied | HARD-STOP | PR #655; board review @ 2026-11-24 | Apply box. |
| MAZER-ACCT-047 | Edit the username only on the account site; retire leaderboard Edit name | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #679 #697; commit 24284e4f (2026-11-24, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-106 | UI polish B, C, D: sentence case copy, one sheet title, Esc resumes, leaderboard wording | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #724; board review @ 2026-11-27 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| X-LAB-BOARDS | Leaderboard Level / Streak / Coins tabs (?lab=boards) | - | merged (not live) (#873 after live stamp 25962ae6); SQL 62adf1ec not applied | HARD-STOP | src/legacy-runtime/legacyLeaderboardBoards.ts:1 build default OFF; Zac 2026-12-19: tied players share a rank, rest per recommendation | Apply tie rule in SQL text if not already, then box after streak SQL. / Note chosen calls (streak plays, lifetime coins) in the proposal README before the box. |
| X-SQL-BOARDS | SQL apply waiting: mazer-boards-20261219 | - | PROPOSED, not applied (needs streak-claim first) | HARD-STOP | apply.sql sha256 62adf1ec50251970c5633e8a27ced162a2d93e481d0881c5505c9124d6df0da7 (git blob bytes on origin/main) | Zac box naming this sha256 after a fresh read-only preimage. |

Done on the board (8): UI-004 (completed: Redo the Leaderboard as a Settings-style sheet); UI-017 (completed: Pin the empty, loading, error, offline and username-gate sta); ACCT-011 (archived: Add a leaderboard username editor (Edit name): merged and de); ACCT-017 (completed: Give account-site players the username they typed on the lea); UI-024 (archived: Online counter in the main menu, profile and leaderboard ico); MODE-002 (completed: Mode-select sheet after Play, Endless only); UI-109 (completed: Leaderboard header block with the one live online counter; M); UI-113 (completed: Leaderboard header centred with a rule either side and the c).

### coins/economy (6)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-ECON-001 | Sign the shop and random item economy contract | deferred_candidate | not signed | NEEDS-DECISION | board deferred_candidate @ 2026-11-14 | - / Decide together with ECON-004 and the daily paid retry. |
| MAZER-ECON-002 | Add coin pickups, inventory and a data-driven cosmetic catalog | review | merged+deployed+device-checked | DONE | PR #823 #828 #831; commit ab9bb96d (2026-12-12, live); board review @ 2026-12-13 | Board event: completed (device true). / Close. |
| MAZER-ECON-003 | Define account entitlements and store checkout | deferred_candidate | not started | HARD-STOP | board deferred_candidate @ 2026-11-14 | - / Keep deferred (memory: monetization gate, no entity). |
| MAZER-ECON-004 | Offer the saved skin designs as shop unlockables | planning | not started (catalog + skin registry exist, no shop) | NEEDS-DECISION | board planning @ 2026-11-19 | Options page for the shop. / After the coin retry spend (daily) proves coin spending. |
| MAZER-ECON-005 | Coin sync: a second device can briefly over-show an already-banked coin | planning | not started | BUILDABLE | board planning @ 2026-12-13 | Lane it. |
| MAZER-ECON-006 | Account sync for the shard unlock notice, tutorial acks and the endless checkpoint | planning | partial (2 of 3 parts done) | BUILDABLE | board planning @ 2026-12-13 | Narrow the card to the endless checkpoint (needs a server table = HARD-STOP part). / Re-scope the card text; the checkpoint table goes in one SQL proposal with the next DB batch. |

### menus/UI (167)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-VIS-018 | Trail colour reported static on the owner phone: not reproduced, needs device data | planning | not reproduced | NEEDS-DEVICE | PR #421; board planning @ 2026-11-14 | - / Close: the trail look changed twice since (Star dust, last 25 steps; phone OK). |
| MAZER-UI-013 | Off-theme colour ratchet landed: new stray colour literals now fail, no source edits | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #481 #647; commit f8eaab8a (2026-11-19, live); board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-016 | Frame the game on desktop instead of stretching the phone layout | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-VIS-023 | Round the player ring to the cap-tile shape on start and goal: deployed, check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #458; commit aa721e56 (2026-11-12, live); board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-025 | Snap the trail head to the marker device pixel: deployed, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #458; board review @ 2026-11-12 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-CTRL-003 | Revisit and rework the controls | review | merged+deployed+device-checked | DONE | PR #658 #665; commit 6944c999 (2026-11-19, live); board review @ 2026-11-19 | Board event: completed (device true). / Close. |
| MAZER-VIS-028 | The player ring morphs between cap and chip shape, no pop: live, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #478; commit 8c25bdbd (2026-11-12, live); board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-029 | The trail head follows the marker wall-bump nudge: merged and live, device check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #478; board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-030 | Edge diamonds fill on beam contact, drain on release: merged and live, phone check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #492 #660; commit 1dc4e9ca (2026-11-13, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-031 | Lower the edge beam draw-call count if a phone hitches | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-UI-027 | Split the menu scene into smaller owned modules | planning | not started | BUILDABLE | board planning @ 2026-11-14 | Carve one section (e.g. the dropdown) behind its tests. / Do it before the design batch touches Help/Guide/Settings (shared sheet code). |
| MAZER-UI-029 | Retire the future-phaser path | planning | not started | BUILDABLE | PR #572; board planning @ 2026-11-15 | Retirement slice per PR 572 evidence. / Low priority. |
| MAZER-VIS-043 | Keep edge diamonds inside the screen with the outer tip on the edge | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #536 #660; commit 258cf20d (2026-11-14, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-036 | Move remaining legacy font stacks to the shared type scale | planning | not started | BUILDABLE | board planning @ 2026-11-14 | Lane it. |
| MAZER-FLOW-019 | Show the build stamp in Settings | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #702; commit e2cf7b88 (2026-11-24, live); board review @ 2026-11-25 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-057 | Bottom corner stars in landscape and iPads | review | merged+deployed+device-checked | DONE | PR #631 #689; board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-UI-090 | Update the in-app guide for hazards and menu changes | review | merged+deployed+device-checked | DONE | PR #662 #696 #794 #796 #798; commit 19fe3365 (2026-11-19, live); board review @ 2026-12-09 | Board event: completed (device true). / Close. |
| MAZER-VIS-058 | Spark player and Star dust trail with a skin registry | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-VIS-059 | Seed spiral start tile and Twin stars end tile | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-VIS-060 | Edge stars travel with the ring and stay full size | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #660; board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-091 | Dropdown Menu button replaces the menu corner icons | review | merged+deployed+device-checked | DONE | board review @ 2026-11-19 | Board event: completed (device true). / Close. |
| MAZER-UI-092 | Menu cleanup: remove LEVEL, You and time labels | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-CTRL-004 | Floating touch anchor for the controls, off by default | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #656 #665; board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-CTRL-005 | Make stick and keyboard step at the same speed at every Move Speed | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #689; board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-061 | Smooth the edge star orbit speed at screen corners | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #708; commit 900b3190 (2026-11-24, live); board review @ 2026-11-25 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-062 | Make the player locator ring and glow follow the player colour | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #708; commit 900b3190 (2026-11-24, live); board review @ 2026-11-25 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-093 | Check whether the Arrows setting does anything | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #702; commit e2cf7b88 (2026-11-24, live); board review @ 2026-11-25 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-063 | Make idle gate tiles easy to see: darker floor plus corner brackets, keeping the ring | review | merged+deployed+device-checked | DONE | PR #668; commit 6a9034ed (2026-11-19, live); board review @ 2026-11-19 | Board event: completed (device true). / Close. |
| MAZER-UI-094 | Make the TAP TO PLAY label breathe and sweep to draw the eye | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #671; commit 668adb86 (2026-11-19, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-CTRL-006 | New controller look: Halo ring with 8-direction highlight | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #672; commit 7a41883a (2026-11-19, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-095 | In-game Menu dropdown replaces the Settings button | review | merged+deployed+device-checked | DONE | PR #673; commit 14d8b23c (2026-11-23, live); board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-UI-096 | Main-menu dropdown matches the in-game Menu dropdown | review | merged+deployed+device-checked | DONE | PR #673; commit 14d8b23c (2026-11-23, live); board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-UI-097 | Button icons switch to the Star Dust set (C) | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #674; commit 62b7e0b7 (2026-11-19, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-064 | Board tiles switch to Starlit Bevel (H) | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #675; commit 99f2abde (2026-11-20, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-065 | Start tile spiral redrawn without circles | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #680; commit 4a33ac01 (2026-11-20, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-098 | Maze size limit and zoom progression by level | review | merged+deployed+device-checked | DONE | PR #678 #809; commit cc7a2de5 (2026-11-20, live); board review @ 2026-12-10 | Board event: completed (device true). / Close. |
| MAZER-VIS-066 | Star field uses real star shapes with rainbow colour shift | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #676; commit fb49f832 (2026-11-20, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-099 | Update pass on remaining screens to match the new look | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #688; commit d9f885a3 (2026-11-23, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-067 | Bleed gate tile easier to see when idle | review | merged+deployed+device-checked | DONE | PR #686; commit 994984d2 (2026-11-23, live); board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-UI-100 | Sign out and Reset progress move to the account screen only | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #673; commit 14d8b23c (2026-11-23, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-101 | Played board uses the full screen height | review | merged+deployed+device-checked | DONE | PR #686; commit 994984d2 (2026-11-23, live); board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-UI-102 | Dark mode setting with neon purple UI | review | merged+deployed+device-checked | DONE | PR #683 #708; commit 900b3190 (2026-11-24, live); board review @ 2026-11-24 | Board event: completed (device true). / Close. |
| MAZER-CTRL-007 | Lock controls until the maze finishes generating | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #677; commit 9cee1555 (2026-11-20, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-068 | Fix the bottom corner stars cut off in portrait on iPhone | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #676; commit fb49f832 (2026-11-20, live); board review @ 2026-11-20 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-104 | Remove the player rank display everywhere incl. the game mode selector | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #722; board review @ 2026-11-27 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-105 | Account recovery link opens the plain request form in any browser | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #723; board review @ 2026-11-27 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-103 | Batch A style cleanup: shared style values and type scale groundwork | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #721; board review @ 2026-11-27 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-UI-107 | Retire the unconsumed legacy system font style value | planning | not started (unverified which value; no "legacy system font" constant name found) | BUILDABLE | board planning @ 2026-11-27 | Find the value via a usage scan of src/render style exports. / Bundle with UI-108. |
| MAZER-UI-108 | Remove retired progression badge scaffolding in MenuScene | planning | not started | BUILDABLE | board planning @ 2026-11-27 | Delete the dead badge fields; keep the change small (hot file). / Bundle with UI-107 and DOC-020 in one debt lane. |
| MAZER-ONB-001 | First-time cards for every mechanic | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #745 #747; commit 4e787708 (2026-11-27, live); board review @ 2026-11-28 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-VIS-069 | Locked end tile is a padlock, no ring, no ping, no turning | review | merged+deployed+device-checked | DONE | PR #777; commit 168b666c (2026-12-07, live); board review @ 2026-12-09 | Board event: completed (device true). / Close. |
| MAZER-UI-110 | Mode selector polish: chip-glyph title, names and BACK, ENTER, shared Play border | review | merged+deployed+device-checked | DONE | board review @ 2026-12-09 | Board event: completed (device true). / Close. |
| MAZER-VIS-070 | Maze icons appear on their own edge-star beam after the player lands | review | merged+deployed+device-checked | DONE | board review @ 2026-12-09 | Board event: completed (device true). / Close. |
| MAZER-UI-114 | Start, star, keys and Switch stay clear of the Menu icon and key counter | review | merged+deployed+device-checked | DONE | board review @ 2026-12-11 | Board event: completed (device true). / Close. |
| MAZER-UI-115 | HUD keep-out follow-ups: soft key rule, margins, wrap mouths, silent fallback, tests | planning | not started (8 sub-items) | BUILDABLE | board planning @ 2026-12-11 | Items 7-8 (golden fingerprint bump test, margin = generation change) are code-only. / Build items 7-8; the rest needs measurement. |
| MAZER-VIS-072 | Tiles redesign: Keyline by difficulty band, Socket Switch, no Switch on a dead-end cap | review | merged+deployed+device-checked | DONE | board review @ 2026-12-12 | Board event: completed (device true). / Close. |
| MAZER-FLOW-020 | Level 1 teach redo behind a lab flag | review | deployed behind ?level1= lab (pick C narrowed, #850 + #859) | NEEDS-DECISION | board review @ 2026-12-18 | Zac looks via the preview link; flip default when OK. / Pair with the new-player playthrough (ask 9fc726d9 item 4). |
| MAZER-UI-117 | Colour-blind mode lab flag default off | review | merged+deployed, default ON | DONE | board review @ 2026-12-18 | Archive card; phone row mzr-colourblind-1218 carries the check. / Archive. |
| X-PR-728 | Options pages: endless shards and Help tab (dev only, not wired) | - | open PR, DIRTY, 22 days old | DONE | gh pr view 728: DIRTY, updated 2026-11-27; shards and Help shipped since (#735, #746, Help sheet) | Close as superseded. / Close (coordinator: superseded by merged work). |
| X-LAB-TUTORIAL | Browser-tab tutorial look B (?lab=tutorial) | - | deployed behind flag (default off) (#862) | NEEDS-DECISION | src/legacy-runtime/legacyBrowserTutorialLab.ts:1 build default OFF | Default flip needs Zac's install-gate OK. / Decide together with "play in the browser before installing" (Zac: no decision yet). |
| X-ASK-DESIGN-1 | Design batch 1: leaderboard layout C structure for Help, then Guide, then Settings (one sh | - | not started | BUILDABLE | ask 52b34d2e item 1 | Options page per screen before shipping. / Do UI-027 style carve-out of the sheet code first. |
| X-ASK-DESIGN-2 | Design batch 2: main title slightly larger, TAP TO PLAY smaller and higher | - | not started | BUILDABLE | ask 52b34d2e item 2 | Options page. |
| X-ASK-DESIGN-3 | Design batch 3: borderless coin/key counters; key slot near the end tile that fills on the | - | not started | BUILDABLE | ask 52b34d2e item 3 | Options page. / Touches HUD keep-out (UI-114/115): re-run the keep-out census. |
| X-ASK-DESIGN-4 | Design batch 4: Menu button -15% colour; fades to 50% in play, back on touch for 1.5-2 s | - | not started | BUILDABLE | ask 52b34d2e item 4 | Options page. / Respect Reduce motion (A11Y-002). |
| X-ASK-DESIGN-5 | Design batch 5: Guide rebuild as a list with expandable detail and a live mini preview | - | not started | BUILDABLE | ask 52b34d2e item 5 | Options page. / Guide drift test (tests/reset/legacy-guide-content-drift.test.ts) must move with it. |
| X-LEDGER-TIPS-SCOPE | Reset / Show tips again replay scope | - | DONE: Zac chose account based (ask 95c763e9), shipped as MAZER-DATA-011 (#834, completed) | DONE | ledger Needs-you line 7 is stale | Coordinator: strike the ledger line. / Strike. |
| X-LEDGER-TAP-DROPOUT | TAP TO PLAY letter drop-out (~1 s every 12-16 s) | - | unknown on live build | NEEDS-DEVICE | ledger In-flight "12-08 carryover"; #821 only covers menus open | Check live build 25962ae6; if it still happens Zac sends a screen recording. / One headless 60 s capture first. |

Done on the board (100): ICON-001 (completed: Establish one deterministic app-icon authority); NAV-001 (completed: Freeze Navigation Core v1); VIS-001 (completed: Ship the Chip board tile style as the default); VIS-002 (completed: Polish the Chip board: junction dots, player shape, start ti); VIS-003 (completed: Make the player trail iridescent with a gentle pulse); VIS-013 (completed: End markers without a box, start arrow, visible trail shift,); VIS-014 (completed: Remove backdrop stars, centre the end markers, lighten the l); VIS-015 (completed: Fix image and vector misalignment: whole-pixel placement and); VIS-016 (completed: Dock pulse takes trail head colour; backdrop stars restored,); VIS-017 (archived: Purge the disabled backdrop glyph drawing code and its pinne); VIS-004 (completed: Replace the edge diamonds with one new set that fires beams ); VIS-005 (completed: Make the edge diamonds orbit the screen during build and dec); VIS-006 (completed: Remove the leftover tile after deconstruct and the red squar); VIS-007 (completed: Restore the slower tile-by-tile maze build and deconstruct p); VIS-008 (completed: Fix the missing maze deconstruction and fire the spawn beams); VIS-009 (completed: Add a goal beacon, minimum-size goal marker and legible trai); VIS-010 (completed: Make the player easy to find and fix readability checkpoints); VIS-011 (archived: Regenerate the HUD icons as one matched set and atlas); VIS-012 (archived: Unify the backdrop across boot, install gate and sign-in); UI-001 (completed: Unify Settings into one sheet for menu and pause); UI-002 (completed: Add a server-first Reset progress action to Settings); UI-003 (completed: Redo the in-app Guide as a shared sheet with matching icons); UI-005 (completed: Remove the Board Zoom setting); UI-006 (completed: Redo the Pause menu and remove the profile icon from it); UI-007 (completed: Show the username beside the profile icon and drop the botto); UI-008 (completed: Ship the Welcome sign-in screen and bound the sign-in loadin); UI-009 (completed: Fix menu accessibility: 320px clipping, 44px hit zones, Star); UI-010 (archived: Define one type scale and a second display typeface); UI-011 (completed: Ship a self-hosted Space Grotesk and wait for it before Phas); UI-012 (completed: Add tone, scrim and motion values to the shared theme); UI-014 (completed: Make the in-play pause control a 44px target: shipped, now p); UI-015 (archived: Build one shared button kit); UI-018 (completed: Draw a player message toast and fix stale guest copy: merged); UI-019 (archived: UI rework migration: wave status report landed, umbrella to ); UI-020 (archived: Decide the six design-board picks: font, quit confirm, start); FLOW-001 (archived: Teach the controls and the goal on level 1); FLOW-002 (completed: Add a level-complete moment); FLOW-003 (completed: Add a rank-up moment); FLOW-004 (completed: Level/Rank display removed (owner decision): no rank letter,); FLOW-005 (completed: Confirm before quitting a level); FLOW-006 (archived: Decide: resume the same maze after quit or reload); FLOW-007 (completed: Menu demo is an independent attract loop on the ai-runner tr); FLOW-008 (completed: Handle orientation flips mid-run: merged and deployed); FLOW-009 (completed: Flush the completion queue when back online and say so: merg); FLOW-010 (completed: Polish the install gate copy and feedback: merged and deploy); FLOW-011 (archived: Decide when input unlocks during the level intro); FLOW-012 (completed: Auto-pause when the page is hidden and fix lifecycle timing); FLOW-013 (completed: AI and play marker glide at steady speed instead of per-step); CTRL-001 (completed: Add a haptics setting and test the vibration helper: merged ); CTRL-002 (completed: Make controls fluid and input movement correct); VIS-019 (completed: Remove the Level N and Rank X captions); VIS-020 (completed: Fix the trail corner-cut when stepping back over the trail); VIS-021 (completed: Run the trail colour clock on the menu demo too); UI-021 (archived: Route auth, sync, username and boot errors into the message ); UI-022 (archived: Move the offline-notice strings into the message module copy); VIS-022 (archived: AI player and play player share one marker drawn like the en); VIS-024 (archived: Make the marker diagnostics report the real block size: depl); VIS-026 (archived: Decide dense-board player prominence after the tile-sized ri); VIS-027 (archived: Unused backdrop shard, glass shard and rune generators delet); FLOW-014 (archived: Make player speed constant and 8% slower: merged and deploye); UI-023 (archived: Narrow the menu diagnostics form mode to login only (wave 1C); VIS-032 (archived: Start the outro ring orbit from the master laser clock, not ); FLOW-015 (archived: Show the level clear time above the level number between lev); VIS-033 (archived: Edge diamonds: one fill only, fill inner to outer, drain out); VIS-034 (archived: Centre the goal star by its centre of mass in the tile); VIS-035 (archived: Keep a few background stars rainbow-coloured); VIS-036 (archived: Centre the start arrow by its painted centroid); VIS-037 (archived: Bound the trail canvas colour step at the sheen crossing); VIS-039 (archived: One smooth loader and the website app image everywhere); VIS-038 (archived: Edge diamonds: beams on the inner tip, half size while playi); UI-025 (archived: Privacy text names the live Mazer online count); UI-026 (archived: Settings: three rows removed and a description line required); VIS-040 (archived: Smooth maze build-in and build-out); VIS-041 (archived: End star spins slowly and stays visible under the player); VIS-042 (archived: Mirror the Fitness loader hardening in the Mazer loader); UI-028 (archived: Give every UI rework wave a visual proof surface (Wave 6)); FLOW-016 (archived: Keep the same maze after quit or reload); UI-030 (archived: Show the offline cache update warning in the message toast); FLOW-017 (archived: Touch-first level 1 hint that follows the input in use); UI-031 (archived: Migrate stray colour literals to theme values in slices); UI-032 (archived: Finish the wave 1C diagnostics type cleanup); UI-033 (archived: Shrink the menu online counter to username text size and add); VIS-044 (archived: Keep the four corner edge diamonds anchored in the screen co); UI-034 (archived: Smaller font for the sign-in failure code line); UI-035 (archived: Move the settings gear off the top-right corner diamond at 3); VIS-050 (archived: Remove the thin white pre-draw line and the centre dot on ev); VIS-051 (archived: Make trail colours bolder and more arcade, less pastel); VIS-052 (archived: Main menu: restore bleed-off paths that run off the screen e); UI-050 (archived: Touch up the Start, Mazer title and Level text designs); VIS-053 (archived: Spiral start marker synced with the end star; polish start a); VIS-054 (archived: Corner diamonds fully visible on rounded displays); VIS-055 (archived: Edge marker redesign); UI-056 (archived: Online counter readability on the menu); VIS-056 (archived: Bottom corner stars clear the real display corner); FLOW-018 (archived: Menu demo starts at player level; tap anywhere to play); UI-111 (completed: Dropdown header: Guide and Sound icon buttons, Help under Se); UI-112 (completed: Menu holds the game still: freeze everything behind an open ); VIS-071 (completed: Mode selector no longer jitters at rest); UI-116 (completed: TAP TO PLAY stays off while the menu dropdown or a sub menu ); VIS-073 (completed: Keyline tile colour ramps level by level and cycles forever).

### engine (71)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-2D-001 | Maintain the mobile-clean 2D shipping baseline: evidence rule and stale reference fixed | active | ongoing baseline (live) | DONE | PR #474; commit 472b2eb2 (2026-11-12, live); board active @ 2026-11-13 | Keep as the one active lifecycle fixture. / Leave active. |
| MAZER-PROG-005 | Decide what happens past level 198 so levels keep getting harder | planning | superseded | DONE | PR #551; commit 9cb1c34f (2026-11-14, live); board planning @ 2026-11-14 | Archive. / Archive; the master-engine lab (ledger) is the open follow-on. |
| MAZER-PROG-007 | Add milestone moments for levels past rank S | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-06 | - / Keep parked until its dependency moves. |
| MAZER-PROG-008 | Decide which maze features unlock at which level and content band | review | deployed behind flag (default off) | NEEDS-DECISION | PR #621 #622; board review @ 2026-11-16 | Zac: flip default after a look. |
| MAZER-HAZ-003 | Phase 2: introduce obstacles and enemies one at a time | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-06 | - / Keep parked until its dependency moves. |
| MAZER-HAZ-004 | Add obstacles, traps and puzzles (covered by the hazard phases) | review | deployed behind flag (default off) | NEEDS-DECISION | PR #620 #629; board review @ 2026-11-16 | Zac: flip default after a look. |
| MAZER-HAZ-005 | Make the pursuing enemy playable (covered by the hazard phases) | review | deployed behind flag (default off) | NEEDS-DECISION | PR #624 #630; commit 494326f6 (2026-11-16, live); board review @ 2026-11-16 | Zac: flip default after a look. |
| MAZER-HAZ-006 | Add usable items and the invisibility cloak (covered by the hazard phases) | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-05 | - / Keep parked until its dependency moves. |
| MAZER-HAZ-008 | Plan hazard introduction and contact moments | review | deployed behind flag (default off) | NEEDS-DECISION | PR #625 #629; board review @ 2026-11-16 | Zac: flip default after a look. |
| MAZER-AI-002 | Add AI-assisted maze completion with spendable hints | deferred_candidate | not started | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep deferred. |
| MAZER-RUN-004 | Build the shared run status panel | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-PROG-019 | Revisit ladder length after the no-stub rule: another cost-free lever or hazards | planning | superseded | DONE | PR #551; commit 9cb1c34f (2026-11-14, live); board planning @ 2026-11-14 | Archive. / Archive. |
| MAZER-GEN-007 | Straighter ladder mazes, ladder to 288: PR #484 merged and live, owner look pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #484; commit 5cee1ed2 (2026-11-12, live); board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-GEN-020 | Revisit diagonal maze paths now that movement is automatic | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #618; commit 06920efe (2026-11-15, live); board review @ 2026-11-16 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PROG-021 | Research and design an endless maze progression engine | review | merged+deployed (headless only) | NEEDS-DEVICE | board review @ 2026-11-15 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PROG-020 | Grow the maze board with progression (2-5 more tiles each way) | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #589 #592 #619; commit 9af930a9 (2026-11-15, live); board review @ 2026-11-16 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-GEN-021 | Make generated mazes feel like a real maze | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #611 #619; commit 8e2a75f1 (2026-11-15, live); board review @ 2026-11-16 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-HAZ-009 | Shards core for hazard levels | review | merged+deployed+device-checked | DONE | PR #735 #813; board review @ 2026-12-10 | Board event: completed (device true). / Close. |
| MAZER-HAZ-010 | Unify H4 and H5 rewind into one path | planning | partial (shared rewind module exists; unverified whether both callers use it) | BUILDABLE | board planning @ 2026-11-16 | Confirm both rewinds route through rewind.ts; merge if not. / Only matters when Hunter is wired. |
| MAZER-HAZ-011 | Wire Shards and Hunter into play behind the lab flag | review | merged+deployed; hazard layer build default ON since 2026-11-28 | NEEDS-DEVICE | PR #733 #746; board review @ 2026-11-28 | Phone rows for shards/keys are OK; Hunter is not in play. / Close the shard part; split Hunter into its own card. |
| MAZER-PROG-022 | Menu demo starts at the signed-in player's level | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-GEN-022 | Limit bleed path shortcuts and make least-saving the default | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #659; board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-GEN-023 | Bleed gates: a Pulse ring tile that opens a wrap | review | merged+deployed+device-checked | DONE | PR #794 #812; board review @ 2026-12-10 | Board event: completed (device true). / Close. |
| MAZER-GEN-024 | Weigh bleed gates in the felt tuner | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #663; commit 197d202e (2026-11-19, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-GEN-030 | Maze generation quality: fewer dead stubs, more route choice | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #684 #687; commit 58d3470d (2026-11-23, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-GEN-031 | Keep bleed gates alive past level 140 | review | merged+deployed+device-checked | DONE | PR #773; commit 168b666c (2026-12-07, live); board review @ 2026-12-08 | Board event: completed (device true). / Close. |
| MAZER-GEN-032 | Make plateau gates meaningful from level 283 | review | merged+deployed+device-checked | DONE | PR #813 #814; commit 9654da71 (2026-12-10, live); board review @ 2026-12-10 | Board event: completed (device true). / Close. |
| MAZER-GEN-033 | Widen gate placement below level 100 | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #707; commit b0f7ae48 (2026-11-24, live); board review @ 2026-11-25 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-HAZ-012 | Shard placement v2: the key sits in a dead end off the route | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-12-02 | Confirm PR and add a phone row. |
| MAZER-HAZ-013 | Shard look: rainbow tone, gems-only counter, ping, one-time goal-open notice | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-12-02 | Confirm PR and add a phone row. |
| MAZER-HAZ-014 | Main menu and AI demo play the shard run; menu follows the last-played mode | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-12-02 | Confirm PR and add a phone row. |
| MAZER-HAZ-015 | Key look: counter under Menu, Skeleton key icon, centred fit, level-start card | review | merged+deployed+device-checked | DONE | PR #765 #811; commit 779a8700 (2026-12-03, live); board review @ 2026-12-10 | Board event: completed (device true). / Close. |
| MAZER-GEN-034 | Levels 4 to 9 end the star on the side opposite the start | review | merged+deployed+device-checked | DONE | board review @ 2026-12-11 | Board event: completed (device true). / Close. |
| MAZER-GEN-035 | Switch gate loss at 320 px: 27 of 2131 Switch boards lose their gate on PR 823 | review | merged+deployed+device-checked | DONE | PR #823 #828 #836; commit 13da3448 (2026-12-17, live); board review @ 2026-12-17 | Board event: completed (device true). / Close. |
| MAZER-GEN-038 | Wrap-less L18-30 boards still gateless | planning | not started (analysis) | BUILDABLE | board planning @ 2026-12-17 | Measure wrap-less L18-30 boards. / Medium; same family as GEN-036. |
| MAZER-GEN-039 | Empty gated-key plan on 10 of 248 boards | planning | not started (analysis) | BUILDABLE | board planning @ 2026-12-17 | Find why 10/248 boards have an empty gated-key plan. / Medium. |
| MAZER-PROG-023 | Star ratings per level behind ?stars=on (default off), SQL proposal not applied | review | deployed behind ?stars=on (default off); SQL f31847f9 not applied | HARD-STOP | board review @ 2026-12-19 | Phone row mzr-stars-1218, then apply box, then flip default. / Batch the apply with streak/boards SQL. |
| X-LEDGER-MASTER-ENGINE | Master procedural engine (lab only, B5c set C failed rule 1 at L600) | - | lab commits only (lab/routes-r2-20261210), never a PR | NEEDS-DECISION | ledger 2026-12-19 Needs-you lines 3-4 | Zac: ship-or-shelve. / Shelve as designed (recommendation in ledger): nothing breaks; keep findings. |
| X-LEDGER-FOLLOWUPS | Known-limit follow-ups: key off the main thread at L400+, HUD keep-out at 320/1440, worker | - | not started, no cards | BUILDABLE | ledger In-flight "Follow-up cards (known limits)" | Register as cards at the next fold. / Register; the 320 px one overlaps UI-115. |
| X-SQL-LEVEL-STARS | SQL apply waiting: mazer-level-stars-20261218 | - | PROPOSED, not applied | HARD-STOP | apply.sql sha256 f31847f9f14c617ecc4dfb7d1b8a5d0fecd5d6c09b70fc7dad54c3d285fc1c2c (git blob bytes on origin/main) | Zac box naming this sha256 after a fresh read-only preimage. |

Done on the board (31): WORLD-001 (archived: Complete the World Identity visual maintenance lane); TELEPORT-001 (completed: Freeze Teleport System v1); MAZEV2-001 (completed: Land the MazeV2 convergence analysis contract); PROG-001 (completed: Make level 1 a straight corridor); PROG-002 (completed: Replace the difficulty ladder with a felt-difficulty ladder ); PROG-003 (completed: Make maze geometry follow the displayed level); PROG-004 (completed: Add shortcuts, alternate routes and decoy loops plus progres); PROG-013 (completed: Extend the ladder to level 268 with side stubs the explorer ); PROG-014 (completed: Mastery tier to level 388: mazes also hard to solve from the); PROG-015 (archived: Double lure on levels 2-268 and the mastery tier removed (la); PROG-006 (archived: Decide a minimum tile size for very large boards); PROG-009 (completed: Preserve authoritative progression and fix level/target desy); PROG-010 (completed: Make board scale ceiling and feeder count device-relative); PROG-011 (completed: Ship the perpetual play loop); PROG-012 (completed: Show rank-only progression to the player); GEN-001 (completed: Smooth maze generation, reveal and menu-demo pacing); GEN-002 (completed: Deliver edge-wrap topology and notch fill); GEN-004 (completed: Fade wrap corridors out between levels 100 and 140 and price); HAZ-001 (completed: Land the hazard foundations as dormant source); HAZ-002 (completed: Sign or reject the endless hazard product contract); HAZ-007 (archived: Turn-synchronous simulation: phase status table landed, only); AI-001 (archived, superseded: AI runner calibration: per-band thresholds and checker lande); RUN-001 (completed: Score run quality and store it on local receipts); PROG-016 (archived: Touch sprint diagnostics now live in the progression section); PROG-017 (archived: Every sign-in failure code is pinned to the class map by a t); PROG-018 (archived: Test every database change on a scratch Postgres 17, pin the); GEN-006 (archived: No one-tile dead-end stubs in generated mazes); GEN-005 (archived: Unreachable floor islands appear in about 6% of generated ma); AI-003 (completed: Menu demo AI prices the Switch and touches it at the cheapes); GEN-036 (completed: Guarantee a Switch on L22-36 and L70-100); GEN-037 (completed: Skip Switch rescue on boards that can never take a Switch).

### perf (18)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-PERF-002 | Cut canvas redraw cost: trail gate merged and live; backdrop bake still open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #459; commit 7d6312eb (2026-11-12, live); board review @ 2026-11-15 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-003 | Throttle colour-only redraws under reduced motion: deployed, device check pending | review | superseded by MAZER-A11Y-002 (every animation source honours Reduce motion) | DONE | PR #456; commit 57951734 (2026-11-12, live); board review @ 2026-11-12 | Archive. / Archive. |
| MAZER-PERF-004 | Cheaper trail while walking: draft PR #461 needs an owner decision, no pixel parity | deferred_candidate | draft PR #461 (not in open list: closed) | DEFERRED | PR #461; board deferred_candidate @ 2026-11-14 | - / Archive: memory feedback-mazer-no-visual-reduction-for-perf says no visual cuts for perf. |
| MAZER-PERF-005 | Cheaper long-trail bloom: measured in PR #488, change needs an owner pixel review | deferred_candidate | measured only (#488) | DEFERRED | PR #461 #488; commit 3d5f3614 (2026-11-13, live); board deferred_candidate @ 2026-11-14 | - / Archive for the same reason. |
| MAZER-PERF-006 | Cap the trail canvas backing resolution on 3x phones | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #685; commit 9e77ce5b (2026-11-23, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-007 | Wrap-dock glow redraw on the shared 33 ms schedule: PR #488 open for review | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #488; commit 3d5f3614 (2026-11-13, live); board review @ 2026-11-13 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-012 | Cheaper menu: no backdrop fill and slower star redraw | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-PERF-013 | Smoother loop: fewer redraws, 60 fps cap, and a slightly slower player | review | merged (board text; no commit names the card), live if merged before 25962ae6 | NEEDS-DEVICE | board review @ 2026-11-19 | Confirm PR and add a phone row. |
| MAZER-PERF-014 | Cut the star field draw cost, still about 4.5 ms per frame | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #667 #676; commit fb49f832 (2026-11-20, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-015 | Find why steps slow as the trail grows late in a level | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #669; commit 6b4dff3e (2026-11-19, live); board review @ 2026-11-19 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-016 | Full performance pass and a permanent regression guard | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #685; commit 9e77ce5b (2026-11-23, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-017 | Fix phone lag with a long trail: batch star-dust keylines and measure the rest | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #712 #713 #714 #715 #716; commit cb7ade5a (2026-11-25, live); board review @ 2026-11-26 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PERF-018 | Star-dust trail draws only the last 25 steps; a step back is written, not wiped | review | merged+deployed+device-checked | DONE | PR #761 #762 #766; commit c9bd6560 (2026-12-03, live); board review @ 2026-12-04 | Board event: completed (device true). / Close. |

Done on the board (5): PERF-001 (completed: Cut the cold-boot payload from about 5.7 MB to about 1.6 MB); PERF-008 (archived: Spread level-start maze generation across frames or a worker); PERF-009 (archived: Prefetch or time-slice the first maze of a session); PERF-010 (archived: Investigate an intermittent slow boot seen by the QA sign-in); PERF-011 (archived: Drop the 934 KB app icon from the service worker precache).

### a11y (14)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-MOTION-004 | Add a Reduce Motion setting: merged and deployed, crossfade length still open | review | superseded by MAZER-A11Y-002 (#864 System/On/Off) | DONE | PR #425; commit f8c16c72 (2026-11-12, live); board review @ 2026-11-14 | Archive. / Archive. |
| MAZER-MOTION-005 | One reduced-motion crossfade length of 200 ms: deployed, device check pending | review | superseded by MAZER-A11Y-002 | DONE | PR #457; commit 428220a9 (2026-11-12, live); board review @ 2026-11-12 | Archive. / Archive. |
| MAZER-MOTION-008 | Device check: reduced motion on a real phone | planning | device check now carried by phone row mzr-reduce-motion-1218 | NEEDS-DEVICE | PR #425; board planning @ 2026-11-14 | Zac checks the row. / Archive on OK. |

Done on the board (11): MOTION-001 (archived: Adopt one motion scale for durations, loops and easing); MOTION-002 (archived, superseded: Animate overlays, controls and the Start and splash transiti); MOTION-003 (completed: Fix step glide overlap and add wall-bump feedback: merged an); MOTION-006 (archived: Scene motion constants read the motion scale, values unchang); MOTION-007 (archived: Decide off-scale loops and durations and sweep dead motion c); MOTION-009 (archived: The teleport transfer reads the shared 200 ms crossfade, ali); MOTION-010 (archived: Delete or bind the unused tuning value menu.status.pulseDura); MOTION-011 (archived: Rise and stagger entrance for overlays and controls); MOTION-020 (archived: Replace the maze fade in and out with a smooth build and tea); A11Y-001 (completed: Colour-blind mode: Sky and sun palette, goal ring, account b); A11Y-002 (completed: Reduce motion: System / On / Off, account based).

### content/updates (23)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-AUDIO-002 | Compose and wire original Mazer music from the music-language brief | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-SHARE-001 | Finish web share metadata, the preview image and external verification | review | share picks shipped (#845: L7 hero image, new title); result card #874 merged NOT live (held) | NEEDS-DECISION | PR #437; commit 75542b19 (2026-11-11, live); board review @ 2026-11-11 | Build the chip-spot options page (current vs above board), then deploy #874. / Top item: it holds the next deploy. |
| MAZER-FB-001 | In-game 1-5 star feedback popup with optional comment | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #701; commit 54eca51f (2026-11-24, live); board review @ 2026-11-24 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-DOC-020 | Update the current-truth doc: player ranks removed in PR 722 | planning | not started | BUILDABLE | PR #722; board planning @ 2026-11-27 | Coordinator edit (current-truth is on the worker do-not-edit list). / Coordinator does it at the next fold. |
| MAZER-MSG-001 | Mail: release update messages shipped in the build | review | merged+deployed+device-checked | DONE | PR #779 #784; commit dd17aec2 (2026-12-08, live); board review @ 2026-12-08 | Board event: completed (device true). / Close. |
| MAZER-MSG-002 | Mail: release check so every deploy carries a message | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #780 #792; commit 8ab810ee (2026-12-07, live); board review @ 2026-12-08 | Phone check (one row) or close if superseded. / Add a Phone Checks row. |
| MAZER-MSG-004 | Mail: case tables and send/read functions (database proposal) | review | open PR #782 (CLEAN, 12/12 green, 11 days old); apply.sql 8cdeec3f not applied | HARD-STOP | PR #782; board review @ 2026-12-08 | Decide whether Mail cases still ship; if yes re-run scratch PG17 on today's main and box the hash. / Keep: Mail cases are the only path that lets support reply in-game; re-test before apply (11 days stale). |
| MAZER-MSG-005 | Mail: send help or feedback, case receipt and case thread | review | partial: Help send + receipt live (phone OK mazer-help-send); case list/thread flag off | BLOCKED | PR #782 #799 #826; board review @ 2026-12-12 | Wait on #782. |
| MAZER-MSG-006 | Mail: suggested answers before a help message is sent | planning | not started | BLOCKED | PR #826; board planning @ 2026-12-12 | Wait on #782. |
| MAZER-MSG-007 | Mail: owner reply tooling and case retention clean-up | planning | not started | BLOCKED | PR #782 #826; board planning @ 2026-12-12 | Wait on #782. |
| MAZER-FB-003 | Help sheet follow-ups: focus after send and reply wording for signed-in players | in_progress | merged+deployed (#826, build dz1puphf9); reply wording hidden until Mail cases go live | BLOCKED | PR #826; commit ac688931 (2026-12-12, live); board in_progress @ 2026-12-12 | Nothing to build until #782 is decided. / Mark blocked on MSG-004. |
| MAZER-FB-004 | Retire the first Help save call and harden the Help alert pipeline | planning | client half done (client calls only mazer_submit_help_request_v2); retiring v1 is a DB drop | HARD-STOP | board planning @ 2026-12-08 | SQL proposal to drop v1 + alert-pipeline hardening. / Fold into the next DB batch. |
| X-PR-782 | Mail cases database proposal (MAZER-MSG-004) | - | open PR, CLEAN, 12/12 green | HARD-STOP | head 222464c4; apply.sql sha256 prefix 8cdeec3f | See MAZER-MSG-004. / See MAZER-MSG-004. |
| X-LAB-SHARECARD | Share result card: chip after every 10th level + pause Share row | - | merged (not live) (#874, 83fd2434); deploy HELD | NEEDS-DECISION | ledger 2026-12-19 Needs-you line 8; Zac 2026-12-19 asked for an options page (current spot vs above board) | Build the chip-spot options page (lasting artifact) and send the link. / Top of the list: it holds the deploy of #873/#874. |
| X-ASK-NEWPLAYER | New-player playthrough on the installed app + plain link-preview description | - | partial: share picks shipped (#845); playthrough report not done | BUILDABLE | ask 9fc726d9 items 3-5; #845 | Play L1-10 as a new player on this PC, report. / Do after the design batch options are out. |
| X-LEDGER-874-P3 | Review P3s: #874 (Escape repeat guard, overlays stop mouse/touch, copy-test assert), #875  | - | not started | BUILDABLE | ledger In-flight last row | One small follow-up PR. / Ride with the chip-spot change. |

Done on the board (7): AUDIO-001 (archived: Decide whether the game has sound); DOCS-001 (archived: Multi-target deployment architecture doc); AUDIO-003 (archived: Add small synthesized sound effects with a Settings toggle, ); AUDIO-004 (archived: Gentler step sound and Sound on by default); DOCS-002 (completed: Refresh the current truth document for the new menu and demo); MSG-003 (completed: Mail row, Menu notification symbol and inbox screen); FB-002 (completed: Help sheet redesign with a reference code and an automatic o).

### ops/infra (63)

| Id | Title | Board | True state | Bucket | Evidence | Next / rec |
|---|---|---|---|---|---|---|
| MAZER-NATIVE-001 | Plan the native app-store wrapper after web stabilization | deferred_candidate | not started | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Zac 2026-12-18: app store comes last in the batch order. |
| MAZER-CYBERDECK-001 | Retain Cyberdeck research as planning evidence | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-04-16 | - / Keep parked until its dependency moves. |
| MAZER-DATA-002 | Decide whether to raise the server-side difficulty cap and rank steps | deferred_candidate | not started (parked) | HARD-STOP | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-DATA-003 | Finish the remote run receipt and playbook sync bridge | deferred_candidate | not started (parked) | HARD-STOP | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-DATA-004 | Offline-first contract: proof fixtures landed, owner signing and device test open | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #476; commit 8bc01637 (2026-11-12, live); board review @ 2026-11-14 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PWA-004 | Settle the install gate policy and prove the offline shell | in_progress | merged+deployed (#372, #501, #583); offline-shell nightly run only ever "proven" headless | NEEDS-DEVICE | PR #372 #583; commit e2e84c62 (2026-11-13, live); board in_progress @ 2026-11-15 | Read the nightly offline-shell workflow result; one installed-app offline launch on a phone. / Move to review; add one phone row (airplane-mode launch). |
| MAZER-QA-001 | Verify deployed Mazer changes on a real phone and installed app | blocked | superseded by the Phone Checks page | DONE | board blocked @ 2026-11-15 | Archive; per-change rows live on the Phone Checks page. / Archive. |
| MAZER-QA-002 | Close the mobile shell device harness with real-device proof | planning | not started | BUILDABLE | board planning @ 2026-11-14 | Lane it. |
| MAZER-QA-006 | Cross-viewport reliability: viewport matrix and presets landed, rotate check pending | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #480; commit 62f36472 (2026-11-12, live); board review @ 2026-11-14 | Phone check (one row) or close if superseded. / Old headless-only card: fold into one "November backlog" phone row or archive if later work replaced it. |
| MAZER-PWA-005 | Provide approved app icon art with proper corners and a clean screenshot capture route | deferred_candidate | not started (parked) | DEFERRED | board deferred_candidate @ 2026-11-14 | - / Keep parked until its dependency moves. |
| MAZER-GOV-013 | Dispatch the Board sync workflow once on GitHub and record the run | planning | not started | BUILDABLE | board planning @ 2026-11-14 | gh workflow run board-sync.yml once and record the run. / Two-minute job; do it at the next fold. |
| MAZER-DEBT-001 | Retire the future-phaser dependency | deferred_candidate | superseded (duplicate of UI-029) | DONE | board deferred_candidate @ 2026-11-15 | Archive. / Archive. |
| MAZER-PWA-008 | iOS launch image is a flat dark panel: no icon-only screen, no flicker | review | merged+deployed+device-checked | DONE | PR #764 #771 #774; commit 51d7087f (2026-12-03, live); board review @ 2026-12-09 | Board event: completed (device true). / Close. |
| MAZER-PWA-009 | Update ready row and Menu badge when a new version is waiting | review | merged+deployed+device-checked | DONE | PR #771 #772; commit a3a01a4d (2026-12-04, live); board review @ 2026-12-04 | Board event: completed (device true). / Close. |
| MAZER-PWA-010 | Update ready path proven and hardened | review | merged+deployed+device-checked | DONE | PR #783 #827; commit 46251437 (2026-12-12, live); board review @ 2026-12-12 | Board event: completed (device true). / Close. |
| MAZER-SEC-001 | Browser response headers and robots.txt for the live site | review | merged+deployed (headless only) | NEEDS-DEVICE | PR #800; board review @ 2026-12-09 | Phone check (one row) or close if superseded. / Add a Phone Checks row. |
| MAZER-PWA-011 | Help from the pause still opens after an update (idle prefetch of on-demand chunks) | review | merged+deployed+device-checked | DONE | board review @ 2026-12-12 | Board event: completed (device true). / Close. |
| MAZER-PWA-014 | End-to-end test for mode select and in-flow notice chunk failures after an update | in_progress | partial: integration tests merged (PR 827); real-browser forced chunk failure not covered | BUILDABLE | PR #827; board in_progress @ 2026-12-12 | Add one Playwright test that forces a mode-select chunk 404 after the 1.2 s prefetch. / Low value; keep planning. |
| MAZER-GOV-015 | Board events: refuse a status event for an unknown card when it is appended | planning | not started | BUILDABLE | board planning @ 2026-12-12 | Move the registry check into the event command. / Build: it has bitten folds twice (memory feedback-board-new-card-event). |
| MAZER-PWA-015 | Update proof tap helper waits for menus to settle after every visibility change | planning | not started | BUILDABLE | board planning @ 2026-12-12 | Lane it. |
| MAZER-GOV-016 | Lint: storage wrapper whose read catch returns an empty record while it also writes | planning | not started | BUILDABLE | PR #828; board planning @ 2026-12-12 | Lane it. |
| MAZER-GOV-017 | Seed-pinned some-board-has-property tests should search a level list and assert a minimum | planning | not started | BUILDABLE | PR #823 #828; board planning @ 2026-12-12 | Lane it. |
| MAZER-DATA-007 | Progression state: a failed read can let a write replace the core level record | planning | not started | BUILDABLE | PR #828 #830; board planning @ 2026-12-13 | Own lane: failed-read flag + MenuScene wiring. / High: a failed read can overwrite the level record (data loss class). |
| MAZER-DATA-008 | Remote completion outbox: a failed read could drop unsent completions | planning | not started | BUILDABLE | board planning @ 2026-12-13 | Small design: what callers do on a blocked write. / Same lane as DATA-007. |
| MAZER-DATA-009 | Game toggle settings: the menu writes defaults back after a failed read | planning | not started | BUILDABLE | board planning @ 2026-12-13 | Same lane as DATA-007. / Low impact; bundle. |
| MAZER-DATA-010 | Maze cycle telemetry: a failed read can replace the local learning record | planning | not started | BUILDABLE | board planning @ 2026-12-13 | Same lane as DATA-007. / Lowest; bundle. |
| X-LEDGER-SUPPORT-ADDR | Support address @fawxzzy.com (Cloudflare Email Routing) | - | not started; tab open for Zac | HARD-STOP | ledger 2026-12-19 Needs-you lines 5-6 | Zac picks the address (rec support@fawxzzy.com) and verifies forwarding; then swap HELP_CONTACT_EMAIL + Web policy text. / Do it: it unblocks account delete (#856) and the daily bad-word list follow-up. |

Done on the board (36): DATA-001 (completed: Complete the Supabase master cutover); PWA-001 (completed: Harden PWA installability and delivery assets); PWA-002 (archived: Add PWA screenshots, iOS launch art and icon cleanup); PWA-003 (completed: Make the install gate deterministic and bound the account bo); QA-003 (completed: Keep the UI-surface capture and verification harness green); QA-004 (completed: Add a hidden Level Preview route for dev and QA); QA-005 (completed: Build a 1-500 level progression gallery for review); GOV-001 (completed: Keep the in-app Guide in sync with game and UI changes); GOV-002 (completed: Govern the UI rework as single-owner integrator waves with a); GOV-003 (completed: Add the Mazer owner project-board export); GOV-004 (archived, superseded: Retire the previous project board and refresh this one from ); GOV-005 (archived: Visual proof discipline: PR template line and repo pointer l); REPO-HYGIENE-001 (completed: Mazer leftovers cleanup); GOV-006 (completed: Run the message-inventory guard in CI); GOV-007 (archived: Generated work report and work ledger); GOV-008 (archived: Run the brand tests in CI); GOV-009 (completed: Stabilise load-sensitive tests: PR #489 merged); QA-007 (archived, superseded: The level preview jump list now offers 218 instead of 268: m); QA-008 (archived: Add ladder-end checkpoints 283 and 288 to the level preview); GOV-010 (archived, superseded: Board updates by event log and milestone fold, not per PR); PWA-006 (archived: Trim dev pages from the precache and decide update behaviour); PWA-007 (archived: Install gate always on for browser access); GOV-011 (archived: Run the owner export checks inside board apply); QA-009 (archived: One ordered phone check list that closes several cards); DEBT-002 (archived: Stop publishing constant formMode and invalidFields in menu ); QA-010 (archived: Make the online counter measurement check stable); GOV-014 (archived: Capture owed for wave 3A and a Wave 0C capture script); QA-011 (archived: Player-reachable route to levels 60, 100 and 190 for checks); QA-012 (completed: Point QA scripts at the Menu button instead of the old icons); PWA-012 (completed: Correct the update path note on when the mode select and not); PWA-013 (completed: A second chunk failure after a recovery reload offers Update); DATA-005 (completed: Endless checkpoint store: a failed read must not let a later); DATA-006 (completed: Rating prompt record: a failed read falls back to a fresh re); DATA-012 (completed: Account-follow for dark mode, floating anchor, rating prompt); DATA-013 (completed: Mail read-state account storage); DATA-011 (completed: Tips follow the account and tip cards stay until Got it).

## Method and limits

- Card list: `git show origin/main:config/mazer-owner-work-registry.json` (405 cards). Card-to-code evidence: every commit on origin/main since 2026-10-01 whose message names the card id (board-fold commits excluded); a commit older than the live stamp is live.
- Buckets: first a rule pass over board status and card text (lab/default-off, SQL not applied, deployed, device check), then hand overrides from code greps, the Phone Checks page, the ledger and Zac's asks. Rows with a spot-verification entry were read in code; other rows trust the card text plus commit mentions.
- "merged+deployed (headless only)" means no phone row proves it. "device-checked" means a Phone Checks row Zac marked OK maps to it (strong title matches only; weaker matches stay NEEDS-DEVICE).
- Not verified: nothing here was checked on a real phone; Supabase live state was not read (DB applied/not-applied comes from repo docs and board text); FawxzzyWeb side of account delete was not read.
- Old July-November packets in docs/ops (cross-viewport, legacy follow-on packets) are historical and carry no open item beyond the cards above.
