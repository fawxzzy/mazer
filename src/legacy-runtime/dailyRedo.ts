/**
 * Daily redo (Zac's playtest 2026-12-28), flag `dailyRedo`, build default ON (Daily live, 2026-12-30; `?dailyRedo=off` turns it off for a load). Only acts while both Daily flags are on
 * (`lab=daily`, `dailyServer`): with it on, the mode-select Daily card shows only the countdown, its Enter button reads
 * "Pay N to try again" once today's free run is used, one tap starts the try (no second Enter screen), the try plays on a
 * full-screen board in the Endless look, and the finish freezes the board with one results popup.
 *
 * Switch it for a preview with `?dailyRedo=on` (remembered on the device, like `dailyServer`; `?dailyRedo=off` clears it).
 * With it off nothing here runs and the Daily flow is exactly the shipped one. Coins, rank and the server rules are untouched:
 * the same session (dailyTrySession.ts) and the same RPCs carry every try.
 *
 * Size (Zac's pick 2026-12-28: "start the Daily at the size Endless reaches at level 100"): the Daily mode config's weekday
 * ladder (mazerGeneratorModes.ts DAILY_MODE_SIZE_BY_WEEKDAY, 31..37). The server re-derives the maze from the same config
 * (src/legacy-runtime/mazerGeneratorReplay.ts, bundled into the Edge Function; package
 * docs/ops/sql-proposals/mazer-generator-server-20261230/), so the size is the same on every device and on the server. In a
 * DEV build on the fake server (`dailyServer=stub`) `dailySize=N` pins every weekday to N for a preview; nothing reaches production.
 */
import { DAILY_RETRY_COST_COINS } from './dailyRetryContract';
import { DAILY_MODE_SIZE_BY_WEEKDAY } from './mazerGeneratorModes';
import type { DailyTrySnapshot } from './dailyTrySession';

export const DAILY_REDO_BUILD_DEFAULT = true;
export const DAILY_REDO_QUERY_PARAM = 'dailyRedo';
export const DAILY_REDO_STORAGE_KEY = 'mazer.lab.dailyRedo.v1';
export const DAILY_SIZE_PREVIEW_PARAM = 'dailySize';

export const DAILY_REDO_ENTER_LABEL = 'Enter';
export const dailyRedoPayLabel = (cost: number): string => `Pay ${cost} to try again`;
export const DAILY_REDO_PAY_LABEL = dailyRedoPayLabel(DAILY_RETRY_COST_COINS);
export const DAILY_REDO_NO_TRIES_LABEL = 'No tries left today';
export const DAILY_REDO_HOME_LABEL = 'Return home';
export const DAILY_REDO_SHARE_LABEL = 'Share';

/**
 * Endless at level 100 (legacyBoardScale.ts resolveLegacyBoardScaleForLevelRule3, size rule 3): scale 30.9459, i.e. about
 * 958 cells spread over the screen's aspect (21 x 45 on a 390 x 844 phone, 23 x 41 on a 375 x 667 one). The Daily keeps each
 * device's own board shape (Zac 2026-12-29, Option A), consistent per device; the ladder below is the board SCALE in
 * square-equivalent terms: the same scale on a square is 31 x 31 (odd, the core's lattice), 961 cells.
 */
export const DAILY_REDO_START_SIZE = 31;
/**
 * The Daily's weekday ladder (Mon..Sun): the Daily mode config's own (mazerGeneratorModes.ts), 31 at the start and 37 at the
 * end. Kept under this name for the preview helpers below; it is the SAME array, so the DEV `dailySize=N` preview moves both.
 */
export const DAILY_REDO_SIZE_BY_WEEKDAY: readonly number[] = DAILY_MODE_SIZE_BY_WEEKDAY;
/** The sizes `dailySize=N` accepts (odd, as the core's lattice needs). */
export const DAILY_SIZE_PREVIEW_MIN = 15;
export const DAILY_SIZE_PREVIEW_MAX = 41;

interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const params = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  try {
    return new URLSearchParams(typeof search === 'string' ? search.replace(/^\?/, '') : '');
  } catch {
    return new URLSearchParams();
  }
};

export interface DailyRedoFlagOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: Storage | null;
  readonly buildDefault?: boolean;
}

export const resolveDailyRedoFlag = (options: DailyRedoFlagOptions = {}): boolean => {
  const asked = params(options.search).get(DAILY_REDO_QUERY_PARAM);
  try {
    if (asked === 'on') {
      options.storage?.setItem(DAILY_REDO_STORAGE_KEY, 'on');
      return true;
    }
    if (asked === 'off') {
      options.storage?.removeItem(DAILY_REDO_STORAGE_KEY);
      return false;
    }
    if (options.storage?.getItem(DAILY_REDO_STORAGE_KEY) === 'on') return true;
  } catch {
    // Storage blocked: this load still honours the query.
    if (asked === 'on') return true;
    if (asked === 'off') return false;
  }
  return options.buildDefault ?? DAILY_REDO_BUILD_DEFAULT;
};

const readWindowStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

export const resolveDailyRedoFlagFromWindow = (): boolean => resolveDailyRedoFlag({
  search: typeof window !== 'undefined' ? window.location.search : '',
  storage: readWindowStorage()
});

export interface DailyRedoPlayAction {
  readonly label: string;
  readonly disabled: boolean;
  /** The word the mode select's button canvas draws (it otherwise always draws ENTER, or SOON when disabled). */
  readonly glyph: string;
}

const freeRunUsed = (s: DailyTrySnapshot): boolean => s.triesUsed > 0 && s.attempt === null;

/** The mode-select Daily button: "Enter" until today's free run is used, then "Pay N to try again". */
export const resolveDailyRedoPlayAction = (s: DailyTrySnapshot | null): DailyRedoPlayAction => {
  const action = (label: string, disabled: boolean): DailyRedoPlayAction => ({ disabled, glyph: label.toUpperCase(), label });
  if (s === null || s.mode !== 'server' || !freeRunUsed(s)) return action(DAILY_REDO_ENTER_LABEL, false);
  if (s.retriesLeft <= 0) return action(DAILY_REDO_NO_TRIES_LABEL, true);
  const cost = s.retryCost ?? DAILY_RETRY_COST_COINS;
  return action(dailyRedoPayLabel(cost), s.spendable !== null && s.spendable < cost);
};

/**
 * The snapshot the mode-select button should read. A re-load blanks the session to `mode: 'loading'` (tries 0), which
 * flashed "Enter" on a day whose free run is used before "Pay N to try again" came back: keep the last server
 * state through a re-load instead.
 */
export const keepDailyRedoSnapshot = (previous: DailyTrySnapshot | null, next: DailyTrySnapshot): DailyTrySnapshot => (
  next.mode === 'loading' && previous !== null && previous.mode === 'server' ? previous : next
);

/** The Daily try the player would play next, as the server announced it (salt early): enough to build its maze before Enter. */
export interface DailyUpcomingInfo {
  readonly day: string;
  readonly tryNo: number;
  readonly salt: string;
}

/**
 * The next Daily try's day, number and salt, or null while unknown. A running try answers with its own salt (a resume
 * plays the same maze); otherwise the announced `upcoming` of the state answer. Read-only: nothing starts, nothing is spent.
 */
export const resolveDailyUpcomingTry = (s: DailyTrySnapshot | null): DailyUpcomingInfo | null => {
  if (s === null || s.mode !== 'server' || s.day === null) return null;
  if (s.attempt !== null) return { day: s.attempt.day, salt: s.attempt.salt, tryNo: s.attempt.tryNo };
  return s.upcoming === null ? null : { day: s.day, salt: s.upcoming.salt, tryNo: s.upcoming.tryNo };
};

export type DailyRedoEnterAction = 'enter' | 'retry' | 'resume' | 'wait' | 'none';

/** What one tap on the Daily button does. `none`: the old screen handles it (sign in, offline, day used up). */
export const resolveDailyRedoEnterAction = (s: DailyTrySnapshot | null): DailyRedoEnterAction => {
  if (s === null || s.mode === 'loading' || s.busy) return 'wait';
  if (s.mode !== 'server') return 'none';
  if (s.attempt !== null) return 'resume';
  if (s.triesUsed === 0) return 'enter';
  if (s.retriesLeft <= 0) return 'none';
  return 'retry';
};

export interface DailySizePreviewOptions {
  readonly search?: string | URLSearchParams | null;
  readonly dev: boolean;
  /** Flag `dailyRedo` is on for this load. */
  readonly redo?: boolean;
}

/**
 * The weekday ladder the fake server's maze is built from (DEV build, `dailyServer=stub` only), else null (the live
 * ladder). `dailySize=N` (odd, 15..41) pins every weekday to N; otherwise the redo plays the proposed ladder.
 */
export const resolveDailySizePreviewLadder = (options: DailySizePreviewOptions): readonly number[] | null => {
  if (!options.dev) return null;
  const p = params(options.search);
  if (p.get('dailyServer') !== 'stub') return null;
  const asked = Number(p.get(DAILY_SIZE_PREVIEW_PARAM));
  if (Number.isInteger(asked) && asked % 2 === 1 && asked >= DAILY_SIZE_PREVIEW_MIN && asked <= DAILY_SIZE_PREVIEW_MAX) {
    return Array.from({ length: 7 }, () => asked);
  }
  return options.redo === true ? DAILY_REDO_SIZE_BY_WEEKDAY : null;
};

/** Writes a preview ladder over the core's weekday ladder in place (DEV + fake server only; the caller checks). */
export const applyDailySizePreviewLadder = (target: readonly number[], ladder: readonly number[]): void => {
  (target as number[]).splice(0, target.length, ...ladder);
};

/** The results menu moves the board only when it covers more than this share of the board (Zac 2026-12-29, pick B). */
export const DAILY_RESULTS_SHIFT_MIN_COVER = 0.5;

export interface DailyResultsShiftInput {
  /** The board's top and bottom on screen, before any shift (same unit as the rest). */
  readonly boardTop: number;
  readonly boardBottom: number;
  /** The bottom edge of the goal tile the player stands on, and one tile's height (the margin kept above the menu). */
  readonly goalBottom: number;
  readonly tile: number;
  /** The results menu's top edge, or null when it is not up. */
  readonly panelTop: number | null;
}

/**
 * Daily results menu, Zac 2026-12-29 pick B ("board shifts up"): how far the board moves up so the menu covers less of it.
 * Over half the board covered: it moves up to its top margin (no row cropped), and never more than the menu overlaps it.
 * At half or less it stays put unless the menu would sit on the goal tile (then just far enough to clear it). The goal tile
 * the player stands on always stays above the menu, which may crop the top rows of a board whose goal is low.
 * Pure: numbers in, pixels (>= 0) out.
 */
export const resolveDailyResultsBoardShift = (i: DailyResultsShiftInput): number => {
  if (i.panelTop === null) return 0;
  const height = i.boardBottom - i.boardTop;
  const overlap = Math.max(0, i.boardBottom - Math.max(i.panelTop, i.boardTop));
  if (height <= 0) return 0;
  const goalNeeds = Math.max(0, i.goalBottom + i.tile - i.panelTop);
  // The menu covers half the board or less: the board stays put, unless the menu would sit on the goal tile (iPad, a big
  // maze whose goal is low); then it moves just enough to clear the goal.
  if (overlap / height <= DAILY_RESULTS_SHIFT_MIN_COVER) return Math.round(Math.min(overlap, goalNeeds));
  const room = Math.max(0, i.boardTop);
  return Math.round(Math.min(overlap, Math.max(Math.min(room, overlap), goalNeeds)));
};
