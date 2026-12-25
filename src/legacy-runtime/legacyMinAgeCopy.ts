/**
 * The words for the minimum age (13) and for what is public on the leaderboard. ONE place: every surface imports these
 * constants, and tests/legacy-runtime/minAgeCopy.test.ts greps each surface for the same sentences so a copy edit cannot
 * make one screen say something else.
 *
 * Source of truth for the rule: the Mazer Privacy Policy on the account site (FawxzzyWeb `src/config/legal.ts`, "Children"
 * and "Leaderboard and your name"; Zac 2026-12-18). The age rule sentence is the policy's own words. These lines must say no
 * more than that policy does: the leaderboard returns only rank, username and score.
 *
 * Surfaces (the test names each one): Help rows `name` and `age`, the Leaderboard "You" row hint, the Leaderboard
 * "Choose a username" body, the age check sheet (src/ui/ageGate), and the sign-up and name fields on the account site
 * (FawxzzyWeb carries the same two sentences; its own test pins them).
 *
 * Pure: no Phaser, no DOM, no network.
 */

/** Minimum age to have a Mazer account (Zac 2026-12-18). */
export const LEGACY_MIN_AGE = 13;

/** The age rule, in the policy's own words. Same sentence on every surface. */
export const LEGACY_MIN_AGE_RULE = 'You must be at least 13 years old to have a Mazer account.';

/**
 * What is public, short enough for the one-line hint under the Leaderboard rows (about 40 characters; the hint line holds
 * about 50 at 320 px). Same sentence on every surface.
 */
export const LEGACY_PUBLIC_NAME_LINE = 'Only your username and score are public.';

/** What stays private. Used where there is room for a second sentence (the username gate body). */
export const LEGACY_NOT_PUBLIC_LINE = 'Your email address and age stay private.';

/** The age check sheet (a neutral screen: it never says which answer lets a player in). */
export const LEGACY_AGE_GATE_COPY = Object.freeze({
  title: 'Before you enter the maze',
  rule: LEGACY_MIN_AGE_RULE,
  question: 'When were you born?',
  monthLabel: 'Month',
  monthPlaceholder: 'Month',
  yearLabel: 'Year',
  yearPlaceholder: 'Year',
  keepsOnly: 'Mazer keeps only a yes. Your birth date is never saved.',
  confirm: 'Continue',
  later: 'Not now',
  saving: 'Saving...',
  /** An answer under the minimum age: nothing is stored, no retry is invited. */
  underTitle: 'Mazer is for players 13 and older',
  underBody: 'Nothing was saved. To remove this account, open Profile and choose Delete account.',
  underClose: 'Close',
  /** The save did not go through (offline, a server hiccup). A calm in-flow notice, never red text. */
  saveFailed: 'That did not save. Check your connection and try again.'
});

/**
 * The short hints under the Leaderboard "You" row when the saved name breaks the name rule (a name that predates the
 * rule; the SQL never re-checks saved names). One line each, 51 characters at most. They say the same thing as the full
 * sentences in LEGACY_NAME_REJECTION_COPY and the Help row `names`.
 */
export const LEGACY_NAME_SELF_HINT_COPY = Object.freeze({
  blocked: 'This name is not allowed. Pick another in Profile.',
  charset: 'Use 2-15 letters or numbers. Change it in Profile.',
  length: 'Use 2-15 letters or numbers. Change it in Profile.',
  letter: 'Add a letter to your name. Change it in Profile.',
  reserved: 'Name kept for the team. Pick another in Profile.'
});

/** The Help row about which names are allowed (the same rule as LEGACY_NAME_REJECTION_COPY, in one short answer). */
export const LEGACY_NAME_RULES_HELP_ANSWER = 'Use 2-15 letters or numbers. Some words and team names are not allowed.';
