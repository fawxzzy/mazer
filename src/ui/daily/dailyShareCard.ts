import { SHARE_URL, type ShareCardModel } from '../shareCard/shareCardModel';
import { dailyBeatCopy, dailyPlaceRingFacts } from './dailyDoneImage';
import { formatDailyTime } from './dailyShare';

/**
 * The daily result as the ONE shared share card (picks D4-A, 2026-12-20): the same sheet and the same 1080 px card the
 * level share uses (src/ui/shareCard), with the daily done image B "Place ring" as its picture: a ring that fills by the
 * share of today's field you beat, your place in it ("#7 of 1,310" in the top 100, gold; "Top 32%" and "#412" outside it),
 * the "Faster than N%" line and the 7-day streak row. Pure: no DOM, no clock. The streak row only shows when the account
 * streak is known (null = no row, never a made-up streak).
 */
export interface DailyShareCardInput {
  readonly timeMs: number;
  readonly moves: number;
  /** Own place today (also outside the top 100) and everyone who finished. */
  readonly rank: number;
  readonly field: number;
  /** The account streak after today's finish (the menu badge's own number), or null when none is known. */
  readonly streak: number | null;
  /** The share text the daily already builds (dailyShareText): the card appends the site address. */
  readonly shareText: string;
}

const STREAK_DOTS = 7;

export const dailyStreakCaption = (streak: number): string => (
  streak >= 2 ? `${streak}-day streak` : 'Streak started'
);

export const buildDailyShareCard = (input: DailyShareCardInput): ShareCardModel => {
  const moves = Math.max(0, Math.floor(input.moves));
  const { beat, inTop, topPercent } = dailyPlaceRingFacts(input.rank, input.field);
  const field = Math.max(1, Math.floor(input.field));
  const rank = Math.min(Math.max(1, Math.floor(input.rank)), field);
  const timeText = formatDailyTime(input.timeMs);
  const movesText = `${moves} ${moves === 1 ? 'move' : 'moves'}`;
  const copy = dailyBeatCopy(input.rank, input.field);
  const faster = copy.badge;
  const streak = input.streak !== null && input.streak >= 1 ? Math.floor(input.streak) : null;
  const place = inTop ? `place ${rank} of ${field}` : `top ${topPercent} percent, place ${rank}`;
  return {
    alt: `Mazer daily maze: ${timeText}, ${movesText}, ${place}, ${copy.caption.toLowerCase()}${streak !== null ? `, ${dailyStreakCaption(streak).toLowerCase()}` : ''}`,
    badge: faster,
    cells: [],
    dots: streak === null ? null : { label: dailyStreakCaption(streak), lit: Math.min(STREAK_DOTS, streak), total: STREAK_DOTS },
    gold: inTop,
    movesText,
    ringBig: inTop ? `#${rank}` : `Top ${topPercent}%`,
    ringFill: beat,
    ringSmall: inTop ? `of ${field.toLocaleString('en-US')}` : `#${rank}`,
    stars: null,
    text: `${input.shareText}\n${SHARE_URL}`,
    timeText,
    title: 'Daily maze'
  };
};
