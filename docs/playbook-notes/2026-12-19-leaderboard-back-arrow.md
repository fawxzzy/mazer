WHAT changed: the Leaderboard's header exit is now the shared sheet shell's back arrow (`drawSheetBackControl`, kind `back`) instead of the X, and it takes the same route as Settings (`backFromLegacyMenuSheet`): the sheet closes and the Menu dropdown reopens. Its accessible name is `Back`. QA scripts (`capture-leaderboard-sheet.mjs`, `verify-username-rename-live.mjs`) and the source-pin test follow.

WHY it changed: Zac tried build c8618fee3864 and asked the Leaderboard to use the same back arrow as Settings, no new arrow art.

Rule: a sheet opened from the Menu dropdown exits with the shell's back arrow that reopens the dropdown; the `close` (X) kind has no remaining user.

Pattern: reuse `createLegacyLeaderboardExitX(..., 'back', () => this.backFromLegacyMenuSheet())` for any sheet on the shell.

Failure Mode: none new; the old X test pin (`plan.exitLabel` call) had to change with the call.

Decision: Escape and the scrim tap still use handleBackAction (unchanged); the `close` kind stays in the shell for now (no user), removal is a follow-up.

Evidence: see PR body.

Status: source change, PR open, not merged or deployed.
