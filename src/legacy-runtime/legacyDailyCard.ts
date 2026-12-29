// The Daily card in the mode selector (picks D3-A, 2026-12-20): it carries what the old middle "Daily maze" start screen
// showed (today's size, the streak, the countdown to the next maze) so ONE tap on the card starts today's maze. Pure: the
// clock and the streak come in. The streak is the menu badge's own account streak (legacyAccountStreakDay.ts); with none
// known the chip is left out (never 0, never a made-up number).
import { dailyDateKeyForInstant, dailySizeForDate } from './dailyMazeCore';
import { DAILY_TIME_WORDING_DEFAULT, resolveDailyTimeChip, type DailyTimeWording } from './frontDoorBoxes';

export interface DailyCardFacts {
  readonly nowMs: number;
  /** The account streak the menu badge shows, or null. */
  readonly streak: number | null;
}

export interface DailyCardStat {
  readonly label: string;
  readonly value: string;
}

const MS_PER_DAY = 86_400_000;

/** Time until the daily maze changes (00:00 UTC): "5h 12m" (never negative). */
export const formatDailyCountdown = (nowMs: number): string => {
  const left = Math.max(0, MS_PER_DAY - (((nowMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY));
  const total = Math.floor(left / 1000);
  return `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`;
};

/** The card's chips: Size, Streak (only when known), New maze in. */
export const buildDailyCardStats = (facts: DailyCardFacts): readonly DailyCardStat[] => {
  const size = dailySizeForDate(dailyDateKeyForInstant(facts.nowMs));
  const stats: DailyCardStat[] = [{ label: 'Size', value: `${size} x ${size}` }];
  if (facts.streak !== null && facts.streak >= 1) {
    stats.push({ label: 'Streak', value: `${facts.streak} ${facts.streak === 1 ? 'day' : 'days'}` });
  }
  stats.push({ label: 'New maze in', value: formatDailyCountdown(facts.nowMs) });
  return stats;
};

/**
 * Daily redo (flag `dailyRedo`, Zac 2026-12-28): no Size and no Streak chip, only the time left (one row, like Endless).
 * Zac 2026-12-29: as hours:minutes in the Level chip's glyph look ("ENDS 08:59" by default; `?dailyTime=time|bare` for the
 * preview's other wordings, frontDoorBoxes.ts).
 */
export const buildDailyRedoCardStats = (facts: DailyCardFacts, wording: DailyTimeWording = DAILY_TIME_WORDING_DEFAULT): readonly DailyCardStat[] => [
  resolveDailyTimeChip(facts.nowMs, wording)
];
