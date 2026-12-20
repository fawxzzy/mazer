/**
 * The age check sheet's rules (README decision 6 = option A: a NEUTRAL screen). Pure: no DOM, no network.
 *
 * Neutral means the screen never hints at the answer that lets a player in: the month and year lists start on a placeholder
 * (no default), there is no "I am 13+" tick box, and the same Continue button answers every combination. A player under the
 * minimum age gets one calm message; nothing is stored for them (the server keeps only a "13 or older" yes).
 *
 * Month precision only, so the check is on the safe side: someone born in month M of year Y turns 13 during month M of Y+13,
 * and is counted as 13 only once that month is over. A player who turns 13 this very month can continue next month.
 */
import { LEGACY_MIN_AGE } from './legacyMinAgeCopy';

export const LEGACY_AGE_GATE_MONTHS: readonly string[] = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'
]);

/** Oldest birth year offered. */
export const LEGACY_AGE_GATE_YEAR_SPAN = 100;

export interface LegacyAgeGateAnswer {
  /** 1..12, or null while nothing is picked. */
  readonly month: number | null;
  readonly year: number | null;
}

export type LegacyAgeGateDecision = 'incomplete' | 'at-least-minimum' | 'under-minimum';

/** `now` is injected so tests (and the preview) never depend on the clock. */
export const resolveLegacyAgeGateDecision = (answer: LegacyAgeGateAnswer, now: Date): LegacyAgeGateDecision => {
  const { month, year } = answer;
  if (month === null || year === null || !Number.isInteger(month) || !Number.isInteger(year) || month < 1 || month > 12) return 'incomplete';
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (year > currentYear || year < currentYear - LEGACY_AGE_GATE_YEAR_SPAN) return 'incomplete';
  // Months lived at the start of the current month, counting the birth month as not yet complete.
  const monthsOld = ((currentYear - year) * 12) + (currentMonth - month);
  return monthsOld > LEGACY_MIN_AGE * 12 ? 'at-least-minimum' : 'under-minimum';
};

/** The years the list offers, newest first (the current year down to the span). */
export const listLegacyAgeGateYears = (now: Date): readonly number[] => {
  const top = now.getUTCFullYear();
  const years: number[] = [];
  for (let year = top; year >= top - LEGACY_AGE_GATE_YEAR_SPAN; year -= 1) years.push(year);
  return years;
};
