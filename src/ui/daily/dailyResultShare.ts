import type { DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import type { ShareCardModel } from '../shareCard/shareCardModel';
import { buildDailyShareCard } from './dailyShareCard';
import { dailyShareText, formatDailyTime } from './dailyShare';

/**
 * The share card of the server screen's result (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24). Pure: the snapshot and, when
 * this session played the try, the maze and move list it came from.
 *
 * The card shows the day's BEST finish with the player's own rank (ties share it). The spoiler-free route grid in the share
 * text only goes in when the played route IS the best try (a finish that did not beat the best would otherwise show the wrong
 * route); after a reload nothing is known about the route, so the text is the head and the stats, never a made-up grid.
 */
export interface DailyPlayedTry {
  /** The played maze's size label (`WxH`, the Mazer Generator's maze is not always square). */
  readonly size: string;
  readonly hasSwitch: boolean;
  /** The spoiler-free route grid rows, or null (no grid is ever invented). */
  readonly grid: readonly string[] | null;
  readonly moves: string;
  readonly tryNo: number;
}

const headLine = (day: string, size: string | null, hasSwitch: boolean): string => (
  `Mazer Daily ${day}${size !== null ? ` · ${size}` : ''}${hasSwitch ? ' · Switch' : ''}`
);

/**
 * The snapshot as the screens show it: `streak` is the account's ONE login streak (the menu badge's number, picks D1-A;
 * Zac 2026-12-27 "the streak is a login streak, nothing else"), never the Daily server's back-to-back-finishes count.
 * That count still decides the Daily's own streak coins on the server; it is just never painted as "the streak".
 * Null (guest, no answer yet) = no streak row, never 0.
 */
export const withAccountLoginStreak = (s: DailyTrySnapshot, accountStreak: number | null): DailyTrySnapshot => (
  { ...s, streak: accountStreak !== null && accountStreak >= 1 ? Math.floor(accountStreak) : 0 }
);

/** The share text for the best finish; the grid only when `played` is the best try. */
export const buildDailyResultShareText = (s: DailyTrySnapshot, played: DailyPlayedTry | null): string | null => {
  const best = s.best;
  const self = s.board?.self ?? null;
  if (best === null || s.day === null) return null;
  const place = self?.rank ?? null;
  const playedIsBest = played !== null && s.last !== null && s.last.bestTryNo === played.tryNo && s.last.tryNo === played.tryNo;
  if (playedIsBest && played !== null) {
    return dailyShareText({ dateKey: s.day, grid: played.grid, hasSwitch: played.hasSwitch, moves: played.moves, place, size: played.size, streak: s.streak, timeMs: best.serverMs });
  }
  const stats = `${formatDailyTime(best.serverMs)}${best.moves !== null ? ` · ${best.moves} moves` : ''}${place ? ` · #${place}` : ''}`;
  const streak = s.streak > 1 ? `\n${s.streak}-day streak` : '';
  return `${headLine(s.day, played?.size ?? null, played?.hasSwitch ?? false)}\n${stats}${streak}`;
};

/** The ONE shared share card for the server screen, or null while there is nothing to share (no finish, or no rank). */
export const buildDailyResultShareCard = (s: DailyTrySnapshot, played: DailyPlayedTry | null): ShareCardModel | null => {
  const best = s.best;
  const self = s.board?.self ?? null;
  const text = buildDailyResultShareText(s, played);
  if (best === null || self === null || self.rank === null || s.board === null || text === null) return null;
  return buildDailyShareCard({
    field: Math.max(1, s.board.finishers),
    moves: best.moves ?? 0,
    rank: self.rank,
    shareText: text,
    streak: s.streak >= 1 ? s.streak : null,
    timeMs: best.serverMs
  });
};
