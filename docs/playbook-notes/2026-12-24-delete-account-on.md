# 2026-12-24 - Delete account row turned on (build default true)

- WHAT changed:
  - `src/legacy-runtime/legacyAccountDelete.ts`: `ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT` false -> true. The signed-in main-menu Settings sheet now shows the Delete account row (option A, two-tap confirm, hand-off to the account page). The `?lab=accountdelete` word still forces it on when the default is off.
  - `tests/legacy-runtime/legacy-account-delete.test.ts`, message inventory test + doc, settings-sheet-plan test title: default-on wording and assertions.
  - `tests/legacy-runtime/build-default-flags-sweep.test.ts` (new): every `*_BUILD_DEFAULT` in src is listed with its expected value; a flag that ships off must carry a reason. Only `DAILY_SERVER_BUILD_DEFAULT` is off (daily SQL not applied).
  - `content/updates/entries/2026-12-24-a.json`: release message for the row.
- WHY it changed: the 2026-12-18 rule said the flag stays false until the FawxzzyWeb Mazer Privacy text is deployed. Read-only probe 2026-12-24: https://fawxzzy.com/legal/mazer/privacy is live and says players can delete the account themselves on the account page; the account host answers 200. Backend (`account_delete_self` -> `delete_account_v2`) is live per the 2026-11-16 apply.
- Rule: Mazer never deletes anything; the password proof and typed confirmation stay on the account host.
- Rule: a build-default flag that ships off needs a written reason in the sweep test; a new flag fails that test until listed.
- Not changed: the support address is still the Gmail one (fawxzzy.com has no mail routing yet); the guide lists top-right icons, not Settings contents, so it has no delete line.
- Status: source only until merged and deployed; nothing checked on a real phone. Delete itself was not run (no production account was created or deleted).
