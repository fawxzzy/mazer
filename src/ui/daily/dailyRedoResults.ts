/**
 * Daily redo (flag `dailyRedo`, Zac 2026-12-28): the ONE popup over the frozen finished board. Pure: the session snapshot
 * in, the lines and buttons out (the same result rules the shipped results card uses, dailyTryScreen.ts).
 */
import { DAILY_REDO_HOME_LABEL, resolveDailyRedoPlayAction, type DailyRedoPlayAction } from '../../legacy-runtime/dailyRedo';
import type { DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import { DAILY_TRY_COPY, dailyCoinsEarnedLine, dailyHoldPlaceLine, dailyRankLine, dailyRunLine, dailyUnrankedLine } from './dailyTryCopy';

export interface DailyRedoResults {
  /** "New best today", "Your best try still counts", "This try ended without a finish", or null. */
  readonly headline: string | null;
  /** The day's best (time and moves), or null when nothing finished yet. */
  readonly time: string | null;
  /** This try's own time when it was not the best. */
  readonly thisTry: string | null;
  readonly place: string | null;
  readonly placeNote: string | null;
  readonly coins: string | null;
  /** Share shows once the try has a place on today's board. */
  readonly share: boolean;
  readonly retry: DailyRedoPlayAction;
  readonly home: string;
}

export const DAILY_REDO_RESULTS_TITLE = 'Daily maze';

export const buildDailyRedoResults = (s: DailyTrySnapshot): DailyRedoResults => {
  const last = s.last;
  let headline: string | null = null;
  let thisTry: string | null = null;
  if ((last && last.status === 'rejected') || (!last && s.tryStatus === 'rejected')) headline = DAILY_TRY_COPY.tryEnded;
  else if (last && last.improved && last.tryNo > 1) headline = DAILY_TRY_COPY.newBest;
  else if (last && !last.improved && last.serverMs !== null) {
    headline = DAILY_TRY_COPY.bestKept;
    thisTry = `${DAILY_TRY_COPY.thisTry}: ${dailyRunLine(last.serverMs, last.moves)}`;
  }
  const self = s.board?.self ?? null;
  const ranked = s.board !== null && self !== null && self.rank !== null;
  const place = ranked ? dailyRankLine(self!.rank as number, s.board!.finishers, s.board!.settled) : (s.board && s.best ? dailyUnrankedLine(self) : null);
  const placeNote = ranked ? dailyHoldPlaceLine({ rank: self!.rank as number, rankEligible: self!.rankEligible, settled: s.board!.settled }) : null;
  const earned = last ? (last.coinsFinish ?? 0) + (last.coinsStreak ?? 0) : 0;
  return {
    coins: earned > 0 ? dailyCoinsEarnedLine(earned) : null,
    headline,
    home: DAILY_REDO_HOME_LABEL,
    place,
    placeNote,
    retry: resolveDailyRedoPlayAction(s),
    share: s.best !== null,
    thisTry,
    time: s.best ? dailyRunLine(s.best.serverMs, s.best.moves) : null
  };
};
