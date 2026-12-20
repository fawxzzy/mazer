WHAT changed: Mail is now on the shared sheet shell like Help. The Mail card is the same hairline mint card (no neon glow, no kicker), hangs from the shell frame variables (`--mazer-sheet-*`), and exits with the shell's back arrow (class `mazer-mail__sheet-back`, drawn from the same Beacon numbers as Help's) that closes Mail and reopens the Menu dropdown. The shared DOM-sheet hooks (`LegacyDomSheetShellHooks`, `resolveLegacyDomSheetShellMount`) now live in `src/legacy-runtime/legacyDomSheetShell.ts`; Help's launcher and Mail's hook both use them, and MenuScene only supplies `resolveLegacyMailSheetShell()`. Mail content, the unread logic, the update catalog and the mail SQL are untouched.

WHY it changed: Zac (2026-12-20) asked the Mail menu to match the other dropdown menus: same sheet, back arrow to the Menu with the dropdown open, same spacing, type and tokens.

Rule: a sheet opened from the Menu dropdown (Mail, Profile page excepted, Leaderboard, Settings, Help, Guide) takes its frame from the shell and exits with the shell back arrow that reopens the dropdown.

Pattern: DOM sheets take `LegacyDomSheetShellHooks` (accent, header control, safe area, viewport, `onBack`) and call `resolveLegacyDomSheetShellMount`; the mount sets the frame variables and the back button, the sheet builder omits its own Close when `shell` is on.

Failure Mode: Mail's Close used to leave the Menu dropdown shut (the back path was never wired for it); on the shell Close is gone and back always reopens the dropdown. Off the shell (a non-menu mode) Mail keeps a Close button in its foot, with the same restyled card.

Decision: Help's inline shell code in MenuScene was left as is (a source-pin test pins those lines and MenuScene is hot); only the shared types and the mount helper moved. No Mail update message was added in this lane (brief: catalog copy untouched); the deploy step needs a Mail entry or a silent reason.

Evidence: see PR body (phone-shot before/after at 390x844 and 412x915, chromium and webkit, back-arrow round trip).

Status: source change, PR open, not merged or deployed.
