/**
 * Every player-visible line of the daily Enter / Try Again flow (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20), in one
 * place. Each number that depends on the retry cost or the cap is built from src/legacy-runtime/dailyRetryContract.ts,
 * and tests/ui/dailyTryCopy.test.ts greps every surface (this file's output, the ops doc, the player-message inventory)
 * for the same cost and cap, so a contract change cannot leave stale words behind.
 *
 * Notices are calm in-flow lines (info / success banners), never red text. Pure: no DOM.
 */
import { DAILY_RANK_FINAL_UTC, DAILY_RANK_GATE_ON, DAILY_RANK_MIN_ACCOUNT_DAYS, dailyHoldPlaceCoins, type DailyPlaceFacts } from '../../legacy-runtime/dailyCoinRules';
import {
  DAILY_ENTER_LABEL,
  DAILY_MAX_PAID_RETRIES,
  DAILY_MAX_TRIES_PER_DAY,
  DAILY_RETRY_COST_COINS,
  DAILY_RETRY_COST_TAG,
  DAILY_TRY_AGAIN_LABEL
} from '../../legacy-runtime/dailyRetryContract';
import type { DailyTryNoticeKind, DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import { formatDailyTime } from './dailyShare';

export const ordinal = (n: number): string => {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

const coins = (n: number): string => `${n} ${n === 1 ? 'coin' : 'coins'}`;

export const DAILY_TRY_COPY = {
  enter: DAILY_ENTER_LABEL,
  tryAgain: DAILY_TRY_AGAIN_LABEL,
  costTag: DAILY_RETRY_COST_TAG,
  tryAgainAria: `${DAILY_TRY_AGAIN_LABEL} for ${coins(DAILY_RETRY_COST_COINS)}`,
  enterHint: `Your first try today is free. The clock starts when you tap ${DAILY_ENTER_LABEL}.`,
  loading: 'Checking today’s maze…',
  sampleFinish: 'Sample finish',
  sampleSlow: 'Sample slow finish',
  thisTry: 'This try',
  bestToday: 'Best today',
  newBest: 'New best today',
  bestKept: 'Your best try still counts',
  tryEnded: 'This try ended without a finish',
  /** Finished, but the account has no username: the board lists names. Profile is where the leaderboard gate sends players. */
  unrankedNoName: 'Today’s board lists players with a username. Choose one in Profile, then a faster try can make the board.',
  /** Finished with a username, still not listed (new or unconfirmed account, a name added after this try, or hidden). */
  unrankedNamed: DAILY_RANK_GATE_ON
    ? `Your finish counts, but not on today’s board. To make it, a try needs a confirmed email, an account ${DAILY_RANK_MIN_ACCOUNT_DAYS} days old and your username set before the try.`
    : 'Your finish counts, but not on today’s board. To make it, a try needs your username set before the try.',
  done: 'Done',
  shareLabel: 'Share your result',
  shareHint: 'Tap the picture to share',
  helpTitle: `How does ${DAILY_TRY_AGAIN_LABEL} work?`,
  helpLines: [
    'Your first try each day is free.',
    `When a try ends, ${DAILY_TRY_AGAIN_LABEL} starts a new try for ${coins(DAILY_RETRY_COST_COINS)}.`,
    `You get ${DAILY_MAX_PAID_RETRIES} paid tries a day, so ${DAILY_MAX_TRIES_PER_DAY} tries in all.`,
    'Only your best finished try counts: the fastest time, then the fewest moves.',
    'Coins spent on a try are never refunded, even when the new try is slower.'
  ]
} as const;

/** The play scene (dailyPlayView.ts): the board, the keys line, the move buttons and the finish status. */
export const DAILY_PLAY_COPY = {
  boardLabel: 'Daily maze. Move with the arrow keys or W A S D, swipe on the board, or use the buttons.',
  padLabel: 'Move buttons',
  sending: 'Sending your finish…',
  resendHint: 'Your finish did not get through yet. Your try is still running.',
  resend: 'Send again',
  timedOut: 'Time ran out on this try.',
  unavailableTitle: 'The daily maze is not open yet',
  unavailableHint: 'Come back soon. Nothing was started and no try was used.',
  signInOpening: 'Opening sign-in…',
  back: 'Back'
} as const;

/**
 * The screen a player sees when the daily server could not be used, by WHY (the session's `localReason`). Every line says
 * what is true now: the Daily is open, so only `closed` (the function is missing or the server answered something
 * unreadable) says "not open yet". A guest and an ended session are asked to sign in (the app's own sign-in); offline
 * says so. Calm in-flow text, never red. Every one except the guest sign-in invite also says nothing was started and no try was used (a guest never had a try to lose).
 */
export type DailyUnavailableKind = 'sign-in' | 'session' | 'offline' | 'closed';

export interface DailyUnavailableCopy {
  readonly title: string;
  readonly hint: string;
  /** The one primary action (the app's sign-in), or null when there is nothing to tap but Back. */
  readonly action: string | null;
}

export const DAILY_UNAVAILABLE_COPY: Readonly<Record<DailyUnavailableKind, DailyUnavailableCopy>> = {
  closed: { action: null, hint: DAILY_PLAY_COPY.unavailableHint, title: DAILY_PLAY_COPY.unavailableTitle },
  offline: {
    action: null,
    hint: 'Check your connection, then open the Daily again. Nothing was started and no try was used.',
    title: 'Can’t reach the daily maze'
  },
  session: {
    action: 'Sign in',
    hint: 'Sign in again to play the Daily. Your tries, coins and streak go with your account. Nothing was started and no try was used.',
    title: 'Your session ended'
  },
  'sign-in': {
    action: 'Sign in',
    hint: 'One new maze every day, the same for every player. Your tries, coins and streak go with your account.',
    title: 'Sign in to play the Daily'
  }
};

/** Why the session could not use the server, as the screen to show. No reason (the server flag is off) is `closed`. */
export const dailyUnavailableKind = (reason: DailyTrySnapshot['localReason'] | undefined): DailyUnavailableKind => {
  switch (reason) {
    case 'guest': return 'sign-in';
    case 'account': return 'session';
    case 'network': return 'offline';
    default: return 'closed';
  }
};

export interface DailyPlayHudFacts {
  readonly keysHeld: number;
  readonly keysTotal: number;
  readonly litCount: number;
  readonly switchesTotal: number;
  readonly moves: number;
}
/** The line above the board: keys, switches and moves so far. */
export const dailyPlayHudLine = (f: DailyPlayHudFacts): string => (
  [
    f.keysTotal > 0 ? `Keys ${f.keysHeld}/${f.keysTotal}` : null,
    f.switchesTotal > 0 ? `Switches ${f.litCount}/${f.switchesTotal}` : null,
    `${f.moves} ${f.moves === 1 ? 'move' : 'moves'}`
  ].filter((part): part is string => part !== null).join(' · ')
);

export const dailyTryOfLine = (tryNo: number): string => `Try ${tryNo} of ${DAILY_MAX_TRIES_PER_DAY}`;
export const dailyBalanceLine = (spendable: number): string => `You have ${coins(spendable)}`;
export const dailyTimeLeftLine = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `Time left ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
export const dailyRetriesLeftLine = (left: number): string => (
  left === 1 ? '1 paid try left today' : `${left} paid tries left today`
);
export const dailyRunLine = (ms: number, moves: number | null): string => (
  moves === null ? formatDailyTime(ms) : `${formatDailyTime(ms)} · ${moves} moves`
);
export const dailyCoinsEarnedLine = (n: number): string => `+${coins(n)}`;
/**
 * Ties share a rank number (the server ranks them alike), so the line is the rank as sent. Today's board is never settled
 * (the contract freezes only closed days), so today's rank is a live "right now" rank; a settled day says "finished".
 */
export const dailyRankLine = (rank: number, finishers: number, settled: boolean): string => (
  settled
    ? `You finished ${ordinal(rank)} of ${finishers.toLocaleString('en-US')}`
    : `Right now you are ${ordinal(rank)} of ${finishers.toLocaleString('en-US')}`
);

/**
 * The offer under the place line (Zac 2026-12-24): what holding today's place pays, and when. Only for a rank-eligible
 * account in a paid band on a day that is not settled yet; null otherwise (no line, never "0 coins"). The amounts and the
 * payout time (live audit 2026-12-26: it named midnight UTC, but places are final and paid 3 h 10 min after the day ends,
 * credited by the Daily screen's own state call; DAILY_RANK_FINAL_UTC, never a typed time) are dailyCoinRules.ts, pinned
 * to the applied SQL.
 */
export const dailyHoldPlaceLine = (facts: DailyPlaceFacts): string | null => {
  const n = dailyHoldPlaceCoins(facts);
  return n > 0
    ? `Hold this place to earn ${coins(n)}. Places lock at ${DAILY_RANK_FINAL_UTC} after the day ends; the coins are yours the next time you open the Daily.`
    : null;
};

/**
 * The line a finisher with no place on today's board sees instead of the place line (live audit 2026-12-26: a named but new
 * account was told the board "lists players with a username", which it has). The server sends `hasUsername` (the account
 * NOW) and `rankEligible` (fixed for the try when it was recorded), so a name alone never promises a rank. No self row (the
 * board answered without one) reads like no username would be wrong, so it gets the neutral named line.
 */
export const dailyUnrankedLine = (self: { readonly hasUsername: boolean } | null): string => (
  self !== null && !self.hasUsername ? DAILY_TRY_COPY.unrankedNoName : DAILY_TRY_COPY.unrankedNamed
);

/** Why the Try Again button is off, or the note beside it. */
export const dailyNotEnoughLine = (have: number): string => `${DAILY_TRY_AGAIN_LABEL} costs ${coins(DAILY_RETRY_COST_COINS)}. You have ${coins(have)}.`;
export const DAILY_CAP_LINE = `You used all ${DAILY_MAX_TRIES_PER_DAY} tries today. A new maze comes tomorrow.`;
export const DAILY_ALREADY_BEST_LINE = 'Your best try is 1st today. A new try only counts if it is faster.';

/** The calm line for an action that did not go through. */
export const dailyNoticeLine = (kind: DailyTryNoticeKind, spendable: number | null): string => {
  switch (kind) {
    case 'not-enough-coins': return spendable === null ? `${DAILY_TRY_AGAIN_LABEL} costs ${coins(DAILY_RETRY_COST_COINS)}.` : dailyNotEnoughLine(spendable);
    case 'retry-cap': return DAILY_CAP_LINE;
    case 'no-first-try': return 'Play your free try first.';
    case 'wrong-day': return 'A new day started. This is today’s maze.';
    case 'maze-version': return 'Update the app to play today’s maze.';
    case 'network': return 'Could not reach the server. Tap again; you are never charged twice for one tap.';
    case 'account': return 'Sign in again to play the daily maze.';
    case 'unavailable': return 'The daily maze is not open yet.';
    case 'stale': return 'That try already ended. This is your latest try.';
    case 'kept': return 'That finish could not be checked. Your try is still running.';
    case 'payload':
    case 'bad-answer':
    default: return 'Something went wrong. Please try again in a moment.';
  }
};
