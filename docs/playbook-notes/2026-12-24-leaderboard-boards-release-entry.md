# 2026-12-24 - Release entry for the Streak and Coins boards; stale age line removed

- WHAT changed: new entry `2026-12-24-c` (Leaderboard Level, Streak and Coins tabs; Streak ranks the best-ever streak; Coins counts all coins earned). Entry `2026-12-20-p` loses its third line ("a birth month and year check comes later"), because entry `2026-12-24-b` says the age check is built.
- WHY: #905 shipped the tabs with an entry (`2026-12-20-n`) whose id sorts BEFORE the newest live id (`2026-12-24-a`), so a player whose Mail marker is at `-a` is never told. The age line in `-p` contradicted `-b`. The Daily board and the daily maze are deliberately not named (flags off, nothing to play).
- Rule: a release entry id must sort after the newest id live at deploy time, or players with a marker never see it. Use `cli.mjs new` on the day you write it, never a back-dated id.
- Rule: editing a shipped entry is allowed (the catalog is rebuilt from the files, no rule forbids it); readers who already opened it keep their marker, new readers get the corrected text.
