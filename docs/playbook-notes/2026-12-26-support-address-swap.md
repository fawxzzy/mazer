# 2026-12-26 - Player contact address is now support@fawxzzy.com

- WHAT changed: `HELP_CONTACT_EMAIL` (`src/ui/help/helpState.ts`) is `support@fawxzzy.com` (was the Gmail address). Cloudflare Email Routing forwards it to the owner inbox (rule Active, destination Verified, MX in place, checked 2026-12-26). The three pins (`tests/ui/help-state.test.ts`, `tests/ui/mail/mail-update-validator.test.ts`) follow, and the `it.todo` in `tests/legacy-runtime/public-contact-guard.test.ts` is now the real assertion.
- Release message: `content/updates/entries/2026-12-26-b.json` (entries may not carry an address, so it says "a new support address").
- STILL OPEN: FawxzzyWeb `legal.ts` privacy/terms text (and the privacy patch under `docs/ops/privacy-delete-20261218/`) still name the Gmail address; that swap lives in FawxzzyWeb. Historical notes (2026-11-28 help client, sql-proposals README) keep the old address on purpose.
- Rule: the address lives in ONE constant; `public-contact-guard.test.ts` fails on a second mailbox in shipped files.
