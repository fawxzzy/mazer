# 2026-12-25 - Guest copy: no account email, no "Follows your account"

- WHAT changed: (1) Help "Contact us" for a signed-out player (guest or tutorial) now says `Sign in to get a reply.` and shows the Contact us address, instead of "We'll reply to your account email."; a rejected guest send says `We can only reply to a signed-in account. Your message is still here.` (`src/ui/help/helpState.ts`, keyed on `draft.signedIn`). (2) The Settings Floating anchor line for a signed-out player ends `Lasts for this visit.` instead of `Follows your account.` (`legacySettingsSheetPlan.ts`, `legacyFloatingAnchorPreference.ts`). Signed-in copy is unchanged.
- WHY: 2026-12-25 new-player playthrough findings (guest Help promised a reply to an email that does not exist; guest Settings named an account that does not exist).
- Rule: copy that mentions the account or its email must be keyed on the real signed-in state; pins in tests/ui/help-state.test.ts and tests/reset/legacy-settings-sheet-plan.test.ts; inventory doc updated.
- Not changed: header mail icon spacing at 320 px. The envelope is part of the Menu toggle's hit target by design (menuDropdownButtons.ts), the gap measured about 12 px at 320 and 16 px at 390 with no overlap; moving it would change the look, so it stays a follow-up.
- Status: source only, not merged or deployed.
