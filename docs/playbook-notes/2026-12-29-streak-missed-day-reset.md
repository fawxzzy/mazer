# Playbook note: streak missed-day reset on the client (2026-12-29)

WHAT: The menu streak badge and the Daily card chip no longer show a held streak after a full UTC day was missed. `streakCurrentOnClientDay` (pure, `src/legacy-runtime/legacyStreakSync.ts`) applies the server's own read rule (`last_play_day >= today - 1`, else 0) to an answer the client still holds, counting client days against client days so a skewed device clock changes nothing. `noteClientDay()`, called once per menu frame by `StreakBadgePresenter`, sends the owed login once when the client's UTC day changes while the app stays open (it used to wait until the player left and came back to the menu, so the stale number stayed and that day's login was not recorded). No SQL change.

WHY: Zac 2026-12-29: "Check whether the streak counter resets to 0 when a player hasn't logged in for 24 hours (missed a day). If it doesn't, add that." Server side it already did: the writes (`mazer_streak_login_v1`, `mazer_streak_play_v1`) restart a gap at 1 and the read (`mazer_streak_state_build_v1`) answers 0 after a missed day; live bodies were md5-checked against the scratch-tested proposal files. The client held its last answer with no day check.

Rule: any value the server derives from "today" (streak alive, claimable, played today) goes stale in a client that stays open over UTC midnight; a held day-relative answer needs a client-day check and a re-read on the day change.

Not changed: the streak leaderboard ranks the best-ever streak by design (owner design 2026-12-27); whether it should rank the current streak is an owner pick.

Evidence: `tests/legacy-runtime/legacyStreakSync.test.ts` "missed-day reset" (today unchanged, yesterday kept, 2 days ago 0, UTC midnight boundary, clock skew, session over two midnights sends one login, pre-login fallback re-reads) and `tests/render/streakBadgePresenter.test.ts` "missed-day reset" (menu open over two midnights shows day 1, not 6; fails without the fix).
