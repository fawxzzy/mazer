# Play streak: real account wiring, build default on (2026-12-19)

- Decision: `STREAK_BUILD_DEFAULT = true` (src/legacy-runtime/legacyStreakLab.ts). Modes: `live` (default; the signed-in account's server state through `mazer_streak_state_v1` / `play_v1` / `claim_v1`), `sample` (only `?lab=streak&streakDay=N` or `&streakClaim=off` in this URL), `off` (`?lab=off`, this load only; also clears the stored switch).
- Rule: a stored lab switch never shows sample data; sample needs the URL params on this load, so no device can show a made-up streak.
- Rule: the streak sync never lowers or invents a streak. Same-day answers merge upward only; any stop (missing function PGRST202 / 42883, account mismatch 28000, bad payload 22023, transport throw) drops the state and the badge hides. Network errors back off with jitter and re-send a play that is still owed. Claims are never retried automatically.
- Decision: the claim pays no spendable coins (SQL README decision 3); the server keeps them in `claimed_coins_total` only. The release message says so.
- Pattern: one play call per finished level (MenuScene `firstGoalArrival`), coalesced while a call is in flight; the server makes it idempotent per UTC day, so the client never reads its own clock for the streak.
- Failure Mode: a menu left open across UTC midnight shows yesterday's state until the next refresh (menu re-entry, online event, or a finished level).
