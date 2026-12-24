/**
 * The daily try button's state (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20): "Enter" before the first try, then
 * "Try Again -5" (with the shared coin icon) once a try has ended. When it cannot be used, or there is something to know
 * before tapping, it comes with a calm in-flow line (never red text):
 *  - not enough coins: the line says the cost and what the player has (the server's `spendable`); the button is off.
 *  - cap reached (all tries used): the line says so; the button is off.
 *  - already best (the player's best try is 1st today): the line says a new try only counts if it is faster; the
 *    button stays ON (a paid try is still the player's call).
 * Pure: the session snapshot in, a plain model out.
 */
import { DAILY_MAX_TRIES_PER_DAY, DAILY_RETRY_COST_COINS } from '../../legacy-runtime/dailyRetryContract';
import type { DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import { DAILY_ALREADY_BEST_LINE, DAILY_CAP_LINE, DAILY_TRY_COPY, dailyNotEnoughLine } from './dailyTryCopy';

export type DailyTryButtonKind = 'enter' | 'try-again' | 'none';
export type DailyTryButtonReason = 'not-enough-coins' | 'cap' | 'already-best' | null;

export interface DailyTryButtonModel {
  readonly kind: DailyTryButtonKind;
  readonly label: string;
  /** "-5" beside the coin icon (Try Again only). */
  readonly costTag: string | null;
  readonly ariaLabel: string;
  readonly disabled: boolean;
  readonly reason: DailyTryButtonReason;
  /** The calm line under the button, or null. */
  readonly note: string | null;
}

const NONE: DailyTryButtonModel = { ariaLabel: '', costTag: null, disabled: true, kind: 'none', label: '', note: null, reason: null };

export const resolveDailyTryButton = (s: DailyTrySnapshot): DailyTryButtonModel => {
  if (s.mode !== 'server' || s.attempt !== null || s.tryStatus === 'started') return NONE;
  if (s.triesUsed === 0 || s.tryNo === null) {
    return { ariaLabel: DAILY_TRY_COPY.enter, costTag: null, disabled: s.busy, kind: 'enter', label: DAILY_TRY_COPY.enter, note: null, reason: null };
  }
  const base = { ariaLabel: DAILY_TRY_COPY.tryAgainAria, costTag: DAILY_TRY_COPY.costTag, kind: 'try-again' as const, label: DAILY_TRY_COPY.tryAgain };
  if (s.retriesLeft <= 0 || s.triesUsed >= DAILY_MAX_TRIES_PER_DAY) return { ...base, disabled: true, note: DAILY_CAP_LINE, reason: 'cap' };
  const cost = s.retryCost ?? DAILY_RETRY_COST_COINS;
  if (s.spendable !== null && s.spendable < cost) return { ...base, disabled: true, note: dailyNotEnoughLine(s.spendable), reason: 'not-enough-coins' };
  if (s.board?.self?.rank === 1) return { ...base, disabled: s.busy, note: DAILY_ALREADY_BEST_LINE, reason: 'already-best' };
  return { ...base, disabled: s.busy, note: null, reason: null };
};
