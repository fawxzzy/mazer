/**
 * Is the login-streak SQL (docs/ops/sql-proposals/mazer-streak-login-20261227) live? True only after
 * mazer_streak_login_v1 answered a good state this session; false again if it answers "missing" (rolled back).
 *
 * Player-facing copy that is only true once that SQL is applied (the Streak tab caption, empty line, note and Help
 * answer say "signed in"; the board still ranks Daily finishes until the apply) reads this, so a deploy that lands
 * before the SQL never overstates. Before the first answer it is false: the old Daily wording shows.
 */
let live = false;

export const isLegacyStreakLoginLive = (): boolean => live;

export const setLegacyStreakLoginLive = (value: boolean): void => {
  live = value;
};

export const resetLegacyStreakLoginLiveForTests = (): void => {
  live = false;
};
