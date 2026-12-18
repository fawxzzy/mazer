# 2026-12-18 - Privacy lane: account-delete entry gate (default off), public-contact guard, FawxzzyWeb privacy patch

- WHAT changed:
  - `src/legacy-runtime/legacyAccountDelete.ts`: pure gate (`ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT = false`, per-load `?lab=accountdelete`), the only hand-off URL (`buildMazerAccountPortalUrl('account')`), confirm copy and a two-tap state machine. Not wired into MenuScene or Settings yet (options first).
  - `tests/legacy-runtime/public-contact-guard.test.ts`: no shipped file may carry a mailbox except `HELP_CONTACT_EMAIL`; an `it.todo` marks the pending fawxzzy.com swap.
  - `docs/ops/privacy-delete-20261218/`: findings, decisions, the exact FawxzzyWeb patch (privacy text lives there) and the contact-swap list.
- WHY it changed: Zac 2026-12-18 asked for a minimum-age section, public leaderboard names line, in-app delete and a fawxzzy.com contact instead of Gmail.
- Rule: the delete backend already exists on the account host; Mazer only hands off, so no SQL is needed and nothing is deleted from Mazer code.
- Rule: a public contact address is typed once (`HELP_CONTACT_EMAIL`); a guard test scans shipped files so a second copy fails CI.
- Failure Mode: the guard first flagged `qa@mazer.local` and `level-preview@mazer.local` (internal fixture identities); `.local` is excluded as not a mailbox.
- Status: source only, nothing merged or deployed, no screen drawn, nothing checked on a phone. The contact swap is blocked on a real fawxzzy.com mailbox (no MX record).
