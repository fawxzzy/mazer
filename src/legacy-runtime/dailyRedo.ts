/**
 * Daily redo (Zac's playtest 2026-12-28), flag `dailyRedo`, build default OFF. Only acts while both Daily flags are on
 * (`lab=daily`, `dailyServer`): with it on, the mode-select Daily card shows only the countdown, its Enter button reads
 * "Pay N to try again" once today's free run is used, one tap starts the try (no second Enter screen), the try plays on a
 * full-screen board in the Endless look, and the finish freezes the board with one results popup.
 *
 * Switch it for a preview with `?dailyRedo=on` (remembered on the device, like `dailyServer`; `?dailyRedo=off` clears it).
 * With it off nothing here runs and the Daily flow is exactly the shipped one. Coins, rank and the server rules are untouched:
 * the same session (dailyTrySession.ts) and the same RPCs carry every try.
 *
 * Size preview (item 7): the server replays every finish with its own copy of the maze core, so the size is pinned by the
 * server (the weekday ladder in dailyMazeCore.ts). `dailySize=N` only works in a DEV build on the fake server
 * (`dailyServer=stub`): it moves the fake server's day to a real weekday whose shipped size is N, so the preview maze is
 * the real generator at that size and nothing reaches production.
 */
import { DAILY_RETRY_COST_COINS } from './dailyRetryContract';
import type { DailyTrySnapshot } from './dailyTrySession';

export const DAILY_REDO_BUILD_DEFAULT = false;
export const DAILY_REDO_QUERY_PARAM = 'dailyRedo';
export const DAILY_REDO_STORAGE_KEY = 'mazer.lab.dailyRedo.v1';
export const DAILY_SIZE_PREVIEW_PARAM = 'dailySize';

export const DAILY_REDO_ENTER_LABEL = 'Enter';
export const dailyRedoPayLabel = (cost: number): string => `Pay ${cost} to try again`;
export const DAILY_REDO_PAY_LABEL = dailyRedoPayLabel(DAILY_RETRY_COST_COINS);
export const DAILY_REDO_NO_TRIES_LABEL = 'No tries left today';
export const DAILY_REDO_HOME_LABEL = 'Return home';
export const DAILY_REDO_SHARE_LABEL = 'Share';

/** Real days of the shipped weekday ladder (15,17,19,21,21,23,25) for each larger candidate size. */
export const DAILY_SIZE_PREVIEW_DATES: Readonly<Record<number, string>> = {
  21: '2026-12-31',
  23: '2027-01-02',
  25: '2027-01-03'
};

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
}

/** The fake-server day for `dailySize=N` (DEV build, `dailyServer=stub` only), else null. */
export const resolveDailySizePreviewDay = (options: DailySizePreviewOptions): string | null => {
  if (!options.dev) return null;
  const p = params(options.search);
  if (p.get('dailyServer') !== 'stub') return null;
  return DAILY_SIZE_PREVIEW_DATES[Number(p.get(DAILY_SIZE_PREVIEW_PARAM))] ?? null;
};
