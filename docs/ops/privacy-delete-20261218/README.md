# Privacy lane 2026-12-18: children / minimum age, public leaderboard names, account delete, contact address

Source only. Nothing here is applied, deployed or merged. No SQL was written, applied or needs applying (see item 2).

## Where each thing lives

| Item | Owner | Where |
|---|---|---|
| Privacy policy text (and Terms) | FawxzzyWeb, not Mazer | `src/config/legal.ts` `legalCenter.documents.mazerPrivacy`; served at `account.fawxzzy.com/legal/mazer/privacy`. Mazer only links to it (`buildMazerLegalUrl`). |
| Delete account (backend + screen) | FawxzzyWeb + shared Supabase | account page `/account` Delete account row -> `account_api.account_delete_self` -> `account_private.delete_account_v2` (applied 2026-11-16, `DELETE_ACCOUNT_LIVE = true`, password proof + typed confirm). |
| In-app contact address | Mazer | ONE constant: `src/ui/help/helpState.ts` `HELP_CONTACT_EMAIL` (`support@fawxzzy.com`, swapped 2026-12-26 from the Gmail address approved 2026-11-28; Cloudflare Email Routing forwards it to the owner inbox). |

I did not edit FawxzzyWeb. The exact change is the patch next to this file.

## (a) Children / minimum age and (c) public leaderboard names

Ready as `fawxzzyweb-mazer-privacy-20261218.patch` (apply on FawxzzyWeb `origin/main` with `git apply`; touches `src/config/legal.ts`, `tests/presence-contract.test.mjs`, `tests/e2e/account-portal.spec.ts`, `docs/legal-center.md`, one Playbook note; Mazer Privacy version and date become `2026-12-18`). It adds:

- "Children": not directed to children under 13, must be at least 13, no knowing collection under 13, an account found to belong to a child is deleted on request.
- "Leaderboard and your name": the leaderboard is public, shows only rank, username and score, never email or account id (matches the `mazer.mazer_leaderboard_page` RPC output).
- A self-service deletion paragraph that matches what the account page really does.

Minimum age is **13**. It is not invented: the existing legal-facts record already states the "not directed to children under 13" posture, and the patch only writes it down. If Zac wants a different age (for example 16 for the EU), that is his call and the number appears in three places in the patch (`legal.ts`, the presence-contract claims, the Playbook note). The Terms were left alone; if they state any age they must agree (follow-up: check once the patch is applied).

## (b) In-app account delete

1. The backend already exists and is live, so there is **no SQL proposal and no Edge Function change**. Mazer tables reference `auth.users` with `ON DELETE CASCADE` (profiles, progression, AI progression and cycle receipts per the 2026-11-24 preimage; the feedback proposal states its cascade; mail, help and coin tables were not re-checked here), so deleting the account removes its Mazer data. The `delete_account_v2` manifest in FawxzzyWeb lists the FKs for re-applies: a follow-up for the FawxzzyWeb side is to confirm every Mazer table added since 2026-11-16 is listed (`docs/PLAYBOOK_NOTES.md` line 732 already notes one new table the manifest needs before its next apply). UNVERIFIED here: no database was read.
2. Owner rule MAZER-ACCT-043 / MAZER-UI-100: no account screens inside Mazer; Sign out and Reset progress live on the account host and hand back. Delete follows the same shape, so the Mazer side is only an entry that hands off to `/account` after a two-tap confirm (`src/legacy-runtime/legacyAccountDelete.ts`: gate, copy, hand-off URL, confirm state machine; pure, tested).
3. (Turned ON by default 2026-12-24, see `docs/playbook-notes/2026-12-24-delete-account-on.md`.) The entry was **default off** (`ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT = false`; only the per-load word `?lab=accountdelete` turns it on, nothing remembered). It is **not wired into the Settings sheet or MenuScene yet**: that is a visible, owner-rule-sensitive change, and the options-first rule says Zac picks the delete flow screens first. Proposed options for that page (not built): A) a Settings row "Delete account" -> confirm sheet -> account page; B) no Mazer row at all, a plain link "Delete your account" inside Help; C) keep it only on the account page and add a line in Help. Recommendation: A, because a player looking to delete expects to find it in Settings, and it adds no new account screen (it hands off).
4. Optional later: an `accountAction=account-deleted` hand-back so Mazer clears its local session when the host deleted the account (what Mazer does today after a host-side delete was not traced; UNVERIFIED). Needs a FawxzzyWeb change plus a closed-set entry in `legacyAccountActionHandoff.ts`; not built.

## (d) Contact address: fawxzzy.com instead of Gmail (Mazer side DONE 2026-12-26; FawxzzyWeb legal.ts text still to swap)

- The repo and docs name no fawxzzy.com support address, and `fawxzzy.com` has **no MX record** (checked 2026-12-18), so mail to any `@fawxzzy.com` address would bounce. I did not invent one.
- Needs from Zac: the address (for example `support@fawxzzy.com`) and mail routing for it (forwarding to his inbox). Then the swap is:
  1. `src/ui/help/helpState.ts`: change `HELP_CONTACT_EMAIL`; update the three pins that name the old address: `tests/ui/help-state.test.ts` (lines 234, 235, 557) and `tests/ui/mail/mail-update-validator.test.ts` (line 103).
  2. FawxzzyWeb `legal.ts`: the "Operator and contact" text and the deletion paragraph's fallback address (the patch uses the current Gmail there on purpose).
  3. Flip the `it.todo` in `tests/legacy-runtime/public-contact-guard.test.ts` into the real assertion `HELP_CONTACT_EMAIL` ends with `@fawxzzy.com`.
  4. Docs that mention the old address: `docs/ops/sql-proposals/mazer-help-requests-20261126/README.md`, `docs/playbook-notes/2026-11-28-help-client-ui.md` (history; leave).
- Regression guard shipped now: `tests/legacy-runtime/public-contact-guard.test.ts` fails if any shipped file (`src`, `public`, `index.html`, `vercel.json`) carries a mailbox other than the single constant, so a second typed copy cannot appear. The internal `@mazer.local` QA fixtures are excluded on purpose.

## Needs Zac

1. The support address and its mail routing (item d). Without it the policy and Help keep the Gmail address.
2. Apply the FawxzzyWeb patch (his repo; the privacy text is public, so his read first). Confirm age 13.
3. Pick the delete-entry option (A recommended) before any Mazer UI is drawn.

## Not verified

No real phone, no browser capture (no screen was drawn), no database read, no CI of the FawxzzyWeb patch in a full checkout (three policy tests passed in a scratch copy; two unrelated presence tests fail there only for missing copied files).
