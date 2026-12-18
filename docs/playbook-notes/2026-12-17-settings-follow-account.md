# Settings follow the account (MAZER-DATA-012)

- WHAT changed: dark mode, the floating anchor, the last played mode, the rating prompt state (rated and dismissed level) and the shard notice flag now follow the signed-in account. They ride the live `mazer_seen_sync_v1` marker set under a `pref.*` id namespace, so no SQL changes. New modules: `legacyPreferenceSync.ts` (pure rules and controller), `legacyPreferenceSyncStores.ts`, `legacyPreferenceSceneBridge.ts`, `legacyPreferenceApply.ts`. `legacyFirstTimeSync.ts` now ignores `pref.*` ids. MenuScene has minimal hooks only.
- WHY it changed: a second device started from defaults and re-asked for a rating the player had already given.
- Rule: a new id namespace inside a shared marker set must be ignored by every other consumer of that set, and a test must pin it. First contact on a device: the account wins where it holds a value. Value settings use a Lamport-style version and ties go to the default; flags and levels only grow.
- Evidence: `tests/reset/legacy-preference-account-sync.test.ts` (wire ids checked against the server regex in the coin/seen sync migration, merge table, controller scenarios, gate, MenuScene call-site pins); inventory and sweep in `docs/ops/MAZER-DEVICE-VS-ACCOUNT-STORES-2026-12-17.md`.
- Status: source proof only. Not checked against the live database or on a real phone.
