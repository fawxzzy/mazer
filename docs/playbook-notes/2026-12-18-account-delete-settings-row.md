# 2026-12-18 - Delete account row in Settings (option A), default off

- WHAT changed:
  - `src/legacy-runtime/legacySettingsSheetPlan.ts`: an `account-delete` danger-outline action row (`BEGIN_ACCOUNT_DELETE`) after the last setting and before the build stamp, only when the caller passes `accountDeleteRow` and only in the main-menu Settings (never on pause).
  - `src/legacy-runtime/legacyAccountDelete.ts`: row description copy, `resolveAccountDeleteConfirmView` (Keep my account / Continue to delete, then Keep my account / Go to account page) and a 600 ms ghost-tap guard (`ACCOUNT_DELETE_STEP_DELAY_MS`, the Reset progress arm delay).
  - `src/scenes/MenuScene.ts`: paints the confirm card as a sub-view of the Settings sheet (like the Guide), passes `accountDeleteRow` only when signed in and the gate is on, and hands off with `window.location.assign` to the account page. Back, open and close reset the card.
  - Message inventory test + doc: the row description is pinned; the two delete routes now say they are painted (signed in, gate on).
- WHY it changed: Zac 2026-12-18 picked option A from `docs/ops/privacy-delete-20261218/README.md` (minimum age 13, Delete account as a Settings row, two-tap confirm, hand-off to /account).
- Rule: Mazer never draws an account screen and never deletes anything (MAZER-UI-100 / MAZER-ACCT-043); the password proof and typed confirmation stay on the account host.
- Rule: `ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT` stays `false` until the FawxzzyWeb Mazer Privacy text is deployed; turning the row on is that one line. Until then only the per-load `?lab=accountdelete` shows it.
- Pattern: a destructive step whose button sits in the same spot in both phases needs a settle delay after each phase change, or a fast double tap walks straight through.
- Evidence: plan tests (absent by default, never on pause, position/style/separation, reachable at 320-1280), confirm-view tests (labels, ghost-tap delay, full walk); emulated chrome + webkit captures at 390x844 and 320x568 with the gate off and on; real synthetic taps proved the row opens the card, a fast danger tap is ignored, Keep returns to Settings, and the second tap lands on account.fawxzzy.com/account?app=mazer.
- Status: source only, nothing merged or deployed, nothing checked on a real phone.
