# Mazer: device-only vs account stores (MAZER-DATA-012, 2026-12-17)

Every browser-storage key the game code reads or writes, and where it lives. "Account" means the value follows the signed-in
account to other devices. "Device" means it stays on this browser on purpose. Source scan: `src/**` (localStorage,
sessionStorage and `*_KEY` constants), 2026-12-17, origin/main 5e926368 plus this PR.

## How the four new settings follow the account

No SQL change. They reuse the live `mazer_seen_sync_v1` marker set (revision 1..1000, max-merge, never removed) under a
`pref.*` id namespace. Code: `src/legacy-runtime/legacyPreferenceSync.ts` (pure rules and controller),
`legacyPreferenceSyncStores.ts` (adapters over the real device stores), `legacyPreferenceSceneBridge.ts` (per-scene
poll and notify), `legacyPreferenceApply.ts` (what a pulled change does).

| Setting | Wire id | Rule |
| --- | --- | --- |
| Dark mode | `pref.dark.g<generation>.<on\|off>` | Highest (generation, revision) wins; a tie goes to the default (`off`). A local change is written at account version + 1. |
| Floating anchor | `pref.anchor.g<generation>.<on\|off>` | Same; default `on`. |
| Last mode | `pref.mode.g<generation>.<mode token>` | Same; default `endless`. |
| Rating prompt rated | `pref.rated` at revision 1 | Grow-only flag: once rated anywhere, rated everywhere. |
| Rating prompt dismissed level | `pref.rdis`, revision = level (clamped to 1000) | Max wins. |
| Shard unlock notice seen | `pref.shard` at revision 1 | Grow-only flag. |
| Colour-blind mode (lab) | `pref.cb.g<generation>.<on\|off>` | Same as dark mode; default `off`. Same marker channel, no SQL. |
| Colour-blind question asked | `pref.cbask` at revision 1 | Grow-only flag: answered anywhere, never asked again. |

First sign-in merge (deterministic, no data loss): with no kept base for this account on this device, the account wins where
it holds a value; otherwise a non-default device value is pushed up. Later syncs: a local change since the last agreement
wins, otherwise the account value is adopted. A pulled value is written only if the device value is unchanged since it was
read, and a push counts as confirmed only if the answer holds the marker at that revision. The per-account agreement base is
kept on the device at `mazer.prefsync.v1:user:<id>`.

Offline-first: the device store is always the source the game reads. The account sync is quiet, throttled (20 s), backs off
(2 s to 5 min with jitter) and stops on the same codes as the coin sync. Guests, previews and `?accountSync=off` never call
the server.

Isolation from first-time sync: `pref.*` ids are ignored by `legacyFirstTimeSync` (`SEEN_SYNC_PREFERENCE_ID_PATTERN`), so a
setting marker can never be mistaken for a guide or "met" marker. Pinned by tests.

## Inventory

| Key (localStorage unless noted) | File | What | Class | Notes |
| --- | --- | --- | --- | --- |
| `mazer.dark-mode.v1` | legacyDarkModePreference.ts | Dark mode | **Account (new)** | Pulled change reloads the page once (theme is read at boot), bounded to one per 30 s. |
| `mazer.floating-anchor.v1` | legacyFloatingAnchorPreference.ts | Floating anchor | **Account (new)** | Applied live, no reload. |
| `mazer.last-mode.v1` (auth-scoped) | legacyMenuModeFollow.ts | Last played mode | **Account (new)** | Per signed-in user on the device. |
| `mazer.ratingPrompt.v1:<userId>` | legacyRatingPrompt.ts | Rated flag, dismissed level | **Account (new)** | Unreadable record is never overwritten. |
| `mazer.shard.unlock-notice.seen.v1` | legacyShardNoticeStore.ts | Shard notice seen | **Account (new)** | See risks in the PR body. |
| `mazer.colour-blind.v1:user:<id>` | legacyColourBlindPreference.ts | Colour-blind mode on/off | **Account (cache only, 2026-12-18)** | Per-account cache the sync overwrites; a guest has none. The boot reads it for the stored session's account; a pulled change or an account switch reloads once (bounded, same as dark mode). The old device-wide `mazer.colour-blind.v1` is removed at boot, never read. |
| `mazer.colour-blind-asked.v1:user:<id>` | legacyColourBlindPreference.ts | Post-sign-in question answered | **Account (cache only, 2026-12-18)** | The question waits until the page has read the account (`accountRead`), so a new device never asks twice; no account read, no question. Old device-wide key removed at boot. |
| `mazer.prefsync.v1:user:<id>` | legacyPreferenceSync.ts | Per-account agreement base | Device | Bookkeeping for the merge; never synced. |
| `mazer.prefsync.reload.v1` (sessionStorage) | legacyPreferenceApply.ts | Reload guard | Device | Session only. |
| `mazer.coins.v1`, `mazer.coins.sync.v1` | legacyCoinStore.ts, legacyCoinSync.ts | Coins and their sync state | Account (already) | RPC `mazer_coin_sync_v1`. |
| `mazer.firsttime.seen.v1`, `.epoch.v1`, `.replay.v1/.v2`, `.sync.v1` | legacyFirstTimeStore.ts, legacyFirstTimeSync.ts | "Show tips again", guide-viewed, met markers | Account (already) | RPC `mazer_seen_sync_v1`. |
| `mazer.game-toggles.v1` (+ `soundDefaultOnV1`) | legacyGameTogglePreferences.ts | Sound, haptics, speed and other toggles | Account (already) | Synced through the profile `settings` JSON. |
| `mazer.progression.v1`, `mazer.remote-account-sync.v1`, `mazer.remote-completion-outbox.v1` | legacyProgression.ts, legacyRemoteProgression.ts | Levels, completions, outbox | Account (already) | Server progression tables. |
| `mazer.endless-checkpoint.v1` | legacyEndlessCheckpointStore.ts | Endless run checkpoint | Device | A resumable in-progress run; not meaningful on another device. |
| `mazer.attempt-seed.v1` | legacyAttemptSeed.ts | Retry seed | Device | Per-attempt, short lived. |
| `mazer.hazard-exposure.v1` | legacyHazardOnboarding.ts | Hazard onboarding exposure | Device | Lab flag area (`?lab=hazards`, frozen). |
| `mazer.lab.*` (`firsttime`, `hazards`, `help`, `update-ready`) | legacy*Flag.ts, legacyUpdateReady.ts | Lab flags | Device | Developer switches. `mazer.lab.colourblind.v1` retired 2026-12-18: `?lab=colourblind` is per load and the account value carries the mode. |
| `mazer.cycle-telemetry.v1` | mazeCycleTelemetry.ts | Maze cycle history | Device | Diagnostics only. |
| `mazer.tutorial.acks:device` | tutorialAckStore.ts, legacyControlHintOverlay.ts | Level-1 control hint ack (legacy) | Account since 2026-12-18 (MAZER-DATA-014 lane "hint sync") | The hint's seen flag is now two markers in the first-time record, `level-1.controls.touch` / `.keys` (one per input class, because the copy depends on touch vs keys), over `mazer_seen_sync_v1`; no SQL. This device key is adopted once into that record (flag `mazer.firsttime.hint-adopted.v1`) and is read only where the first-time system is off (`?lab=off`) or on a Level Preview route. It was the last device-only first-time flag. |
| `mazer.watch-pass.preferences.v1` | settings/preferences.ts | Watch-pass preferences | Device | Not part of the four settings; follow-up candidate, not synced. |
| `mazer-install-surface-dismissed-v1` | boot/installSurface.ts | Install banner dismissed | Device | Depends on this browser's install state. |
| `mazer.staleChunkReload.v1`, `mazer:localhost-sw-reset:v1` | boot/staleChunkRecovery.ts, boot/main.ts | Reload guards | Device | Per-browser recovery bookkeeping. |
| `mazer.auth.*`, `sb-...-auth-token` | legacyAccountPortal.ts, legacyAuth.ts, legacySignedOutHandoff.ts, legacyHostSignOut.ts, legacyOAuthRefresh.ts | Sign-in session, OAuth state, sign-out handoff | Device | Credentials and sign-in plumbing never go through the marker set. |
| `mazer.menu.*` diagnostics | scenes/diagnostics/* | Menu diagnostics | Device | Diagnostics only. |

## Same-class sweep

Root cause class: a player-facing choice kept only in this browser's storage, so a second device starts from defaults.

| Spot | File | Same bug? | Action |
| --- | --- | --- | --- |
| Dark mode | legacyDarkModePreference.ts | Yes | Fixed here. |
| Floating anchor | legacyFloatingAnchorPreference.ts | Yes | Fixed here. |
| Last played mode | legacyMenuModeFollow.ts | Yes | Fixed here. |
| Rating prompt state | legacyRatingPrompt.ts | Yes | Fixed here; without it a rated player is asked again on each new device. |
| Shard unlock notice | legacyShardNoticeStore.ts | Yes | Fixed here. |
| Game toggles (sound, haptics, speed) | legacyGameTogglePreferences.ts | No | Already synced through profile `settings`. |
| Show tips again / guide viewed | legacyFirstTimeSync.ts | No | Already synced; now explicitly guarded against `pref.*`. |
| Coins | legacyCoinSync.ts | No | Already synced. |
| Tutorial acks / level-1 control hint | tutorialAckStore.ts, legacyControlHintOverlay.ts | Yes | Fixed 2026-12-18: account-wide marker per input class (`legacyControlHintAccountRecord.ts`); Show tips again and Reset replay it. The old device key is still read while the first-time record is unavailable (first-time cards off / `?lab=off`, Level Preview, or the first-time host not loaded yet: bridge provider null), and is adopted once per device behind `mazer.firsttime.hint-adopted.v1`. The ack store has no other live token. |
| Watch-pass preferences | settings/preferences.ts | Yes, minor | Left; not one of the four named settings. Follow-up card candidate. |
| Colour-blind mode + asked marker | legacyColourBlindPreference.ts | Yes (device-wide cache: guest kept a value, second account inherited it, a new device could ask twice) | Fixed 2026-12-18: per-account cache, guest none, question waits for the account read, retired keys purged. Regression: tests/reset/legacy-colour-blind-account-only.test.ts. |
| Colour-blind lab memory | colourBlindLab.ts | Yes (dev switch remembered per device) | Fixed 2026-12-18: per load only; key purged. |
| Dark mode, floating anchor | legacyDarkModePreference.ts, legacyFloatingAnchorPreference.ts | Partly: synced, but the cache is device-wide, so a guest keeps the last value and a second account on the browser starts from it until its sync lands | Follow-up: per-account cache like colour-blind mode. Changes live guest behaviour (guests would lose dark mode), so it needs Zac's call. |
| Shard notice seen | legacyShardNoticeStore.ts | Partly: device-wide flag, a second account inherits "seen" | Follow-up with the dark-mode card (scoping it re-shows the notice for unsynced accounts). |
| Mail read/unread state | legacyMailSync.ts, mailSource.ts | Yes | Fixed by MAZER-DATA-013 (SQL applied 2026-12-17, `docs/ops/sql-proposals/mazer-mail-state-20261217/`). The "Clear" set stays device-only on purpose. |
| Endless checkpoint, telemetry, lab flags, install banner, auth plumbing | see table | No | Device-only on purpose. |

Regression test for the pattern: `tests/reset/legacy-preference-account-sync.test.ts` pins the wire ids against the server
regex, the mode-token coverage, the first-time guard and the MenuScene call sites.
