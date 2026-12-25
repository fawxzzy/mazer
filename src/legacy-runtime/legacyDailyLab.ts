// MAZER-CHAL-001 PR 3: the daily maze switch. Build default ON since the 2026-12-25 go-live (owner word); `?lab=off` turns it off for a load.
//
// Look A "Card" (Zac's pick 2026-12-18); the picks of 2026-12-20 (D1-D4) removed its duplicates: the Daily card in the mode
// selector plays directly (size, streak and countdown on the card), so this screen is the RESULTS only (a big time, a place
// line, the done image that opens the one shared share sheet, a coin banner and Done); the Top 100 is the Daily tab of the
// leaderboard sheet; the streak is the menu badge's own account streak (legacyAccountStreakDay.ts). The done image is B "Place ring" (Zac's pick
// 2026-12-18, src/ui/daily/dailyDoneImage.ts); the route / ticket candidates and the on-screen emoji grid are gone.
//
// Ways in (the build default is on, so a player just taps the Daily card; these are the tester / off-switch ways):
//  - URL: `?lab=daily` turns the lab on and remembers it in localStorage (`mazer.lab.daily.v1`), `?lab=off` clears it.
//    The retired `?lab=daily-done-0..3` links from the done-image round still turn it on. Other labs ride the same URL
//    as repeated `lab` params. Per-load only (never stored): `dailyOpen=top|out` opens the daily results at boot in that
//    sample state (`start` is an old alias of `top`). The sample streak is `?lab=streak&streakDay=N`, the menu badge's own.
//  - In the installed app (a home-screen app cannot take a URL): tap the locked Daily card in the mode selector
//    DAILY_LAB_UNLOCK_TAPS times within DAILY_LAB_UNLOCK_WINDOW_MS. The installed app keeps its own storage, so the
//    switch is remembered there. The lab screen has a "Lab off" button.
//
// Pure: no Phaser, no DOM globals. Every storage access is inside try/catch.

/**
 * The build default of the daily switch: ON (go-live 2026-12-25, owner word). The daily play scene, results and share, the
 * top-100 leaderboard tab and the client coin rules (dailyCoinRules.ts, pinned to the applied SQL) are built; this and
 * DAILY_SERVER_BUILD_DEFAULT (dailyServerFlag.ts) flipped together (docs/ops/MAZER-DAILY-MAZE.md; the sweep test
 * tests/legacy-runtime/build-default-flags-sweep.test.ts fails if only one is on). `?lab=off` still turns it off for a load.
 */
export const DAILY_LAB_BUILD_DEFAULT = true;
export const DAILY_LAB_QUERY_PARAM = 'lab';
export const DAILY_LAB_QUERY_ON = 'daily';
export const DAILY_LAB_QUERY_OFF = 'off';
export const DAILY_LAB_STORAGE_KEY = 'mazer.lab.daily.v1';
export const DAILY_LAB_OPEN_PARAM = 'dailyOpen';
export const DAILY_LAB_UNLOCK_TAPS = 7;
export const DAILY_LAB_UNLOCK_WINDOW_MS = 4_000;

/** The stored switch value. */
export const DAILY_LAB_STORED_ON = 'on';
/**
 * Stored values written by the done-image round (#858 stored the picked look). Still read as "on", so a lab that was
 * on in an installed app (which cannot take a URL to turn it back on) stays on.
 */
export const DAILY_LAB_LEGACY_STORED_ON: readonly string[] = ['grid', 'route', 'medal', 'ticket'];
/** The done-image round's `?lab=daily-done-N` links: still turn the lab on (the look part is ignored). */
export const DAILY_LAB_LEGACY_QUERY_ON: readonly string[] = ['daily-done-0', 'daily-done-1', 'daily-done-2', 'daily-done-3'];

/** Sample result states the lab can show (lab tester only; the live Daily reads the server): 7th of the top 100, 412th outside it. */
export type DailyLabView = 'top' | 'out';
export const DAILY_LAB_VIEWS: readonly DailyLabView[] = ['top', 'out'];
/** `dailyOpen=start` was the middle start screen (removed, D3-A): it now opens the first results state. */
const DAILY_LAB_VIEW_ALIASES: Readonly<Record<string, DailyLabView>> = { start: 'top' };

export type DailyLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface DailyLabState {
  readonly enabled: boolean;
  /** Per-load: open the daily screen at boot in this state (null = do not open). */
  readonly openView: DailyLabView | null;
}

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

const isStoredOn = (value: unknown): boolean => value === DAILY_LAB_STORED_ON || (typeof value === 'string' && DAILY_LAB_LEGACY_STORED_ON.includes(value));

/** Stored switch: on for `on` (or a done-image-round value), off for anything else or no storage. */
export const readDailyLabStored = (storage?: DailyLabStorage | null): boolean => {
  if (!storage) return false;
  try {
    return isStoredOn(storage.getItem(DAILY_LAB_STORAGE_KEY));
  } catch {
    return false;
  }
};

export const writeDailyLabStored = (storage: DailyLabStorage | null | undefined, on: boolean): void => {
  if (!storage) return;
  try {
    if (on) storage.setItem(DAILY_LAB_STORAGE_KEY, DAILY_LAB_STORED_ON);
    else storage.removeItem(DAILY_LAB_STORAGE_KEY);
  } catch {
    // Not remembered; this load still honours the query.
  }
};

export interface DailyLabResolveOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: DailyLabStorage | null;
  /** Test seam; default DAILY_LAB_BUILD_DEFAULT. */
  readonly buildDefault?: boolean;
}

/** Full resolution; remembers the switch when the URL asks. Off unless the URL or the stored switch says on. */
export const resolveDailyLabState = (options: DailyLabResolveOptions = {}): DailyLabState => {
  const params = toParams(options.search);
  const labs = params.getAll(DAILY_LAB_QUERY_PARAM);
  let enabled = readDailyLabStored(options.storage) || (options.buildDefault ?? DAILY_LAB_BUILD_DEFAULT);
  if (labs.includes(DAILY_LAB_QUERY_OFF)) {
    writeDailyLabStored(options.storage, false);
    enabled = false;
  } else if (labs.some((value) => value === DAILY_LAB_QUERY_ON || DAILY_LAB_LEGACY_QUERY_ON.includes(value))) {
    // Always rewrite, so a done-image-round value in storage becomes the plain switch.
    writeDailyLabStored(options.storage, true);
    enabled = true;
  }
  const openRaw = params.get(DAILY_LAB_OPEN_PARAM);
  const openView = enabled
    ? ((DAILY_LAB_VIEWS as readonly string[]).includes(openRaw ?? '') ? (openRaw as DailyLabView) : (DAILY_LAB_VIEW_ALIASES[openRaw ?? ''] ?? null))
    : null;
  return { enabled, openView };
};

/** Reads the real window (guarded); off in node. */
export const resolveDailyLabStateFromWindow = (): DailyLabState => {
  let search: string | null = null;
  let storage: Storage | null = null;
  try {
    if (typeof window !== 'undefined') {
      search = window.location.search;
      storage = window.localStorage;
    }
  } catch {
    // No storage: the query still counts for this load.
  }
  return resolveDailyLabState({ search, storage });
};

/**
 * The in-app unlock: N taps on the locked Daily card inside the window. Returns true on the tap that unlocks (then
 * resets). Taps older than the window fall out.
 */
export const createDailyLabTapCounter = (taps = DAILY_LAB_UNLOCK_TAPS, windowMs = DAILY_LAB_UNLOCK_WINDOW_MS) => {
  let stamps: number[] = [];
  return (nowMs: number): boolean => {
    stamps = [...stamps.filter((t) => nowMs - t <= windowMs), nowMs];
    if (stamps.length >= taps) {
      stamps = [];
      return true;
    }
    return false;
  };
};
