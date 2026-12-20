// MAZER-CHAL-001 PR 3 (UI, lab only): the daily maze lab switch. Build default OFF: players see no change.
//
// Look A "Card" (Zac's pick 2026-12-18): four stat tiles, full-width Start, Top 100; the finished state is a big time,
// a place line, the done image, a coin banner and Share / Done. The done image is B "Place ring" (Zac's pick
// 2026-12-18, src/ui/daily/dailyDoneImage.ts); the route / ticket candidates and the on-screen emoji grid are gone.
//
// Ways in (all lab, none player-visible):
//  - URL: `?lab=daily` turns the lab on and remembers it in localStorage (`mazer.lab.daily.v1`), `?lab=off` clears it.
//    The retired `?lab=daily-done-0..3` links from the done-image round still turn it on. Other labs ride the same URL
//    as repeated `lab` params. Per-load only (never stored): `dailyOpen=start|top|out` opens the daily screen at boot in
//    that state, `dailyStreak=N` sets the sample streak.
//  - In the installed app (a home-screen app cannot take a URL): tap the locked Daily card in the mode selector
//    DAILY_LAB_UNLOCK_TAPS times within DAILY_LAB_UNLOCK_WINDOW_MS. The installed app keeps its own storage, so the
//    switch is remembered there. The lab screen has a "Lab off" button.
//
// Pure: no Phaser, no DOM globals. Every storage access is inside try/catch.

export const DAILY_LAB_QUERY_PARAM = 'lab';
export const DAILY_LAB_QUERY_ON = 'daily';
export const DAILY_LAB_QUERY_OFF = 'off';
export const DAILY_LAB_STORAGE_KEY = 'mazer.lab.daily.v1';
export const DAILY_LAB_OPEN_PARAM = 'dailyOpen';
export const DAILY_LAB_STREAK_PARAM = 'dailyStreak';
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

/** Sample states the lab can show (no server yet: the SQL is not applied). */
export type DailyLabView = 'start' | 'top' | 'out';
export const DAILY_LAB_VIEWS: readonly DailyLabView[] = ['start', 'top', 'out'];

export type DailyLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface DailyLabState {
  readonly enabled: boolean;
  /** Per-load: open the daily screen at boot in this state (null = do not open). */
  readonly openView: DailyLabView | null;
  /** Per-load sample streak override (null = the default sample). */
  readonly streak: number | null;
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
}

/** Full resolution; remembers the switch when the URL asks. Off unless the URL or the stored switch says on. */
export const resolveDailyLabState = (options: DailyLabResolveOptions = {}): DailyLabState => {
  const params = toParams(options.search);
  const labs = params.getAll(DAILY_LAB_QUERY_PARAM);
  let enabled = readDailyLabStored(options.storage);
  if (labs.includes(DAILY_LAB_QUERY_OFF)) {
    writeDailyLabStored(options.storage, false);
    enabled = false;
  } else if (labs.some((value) => value === DAILY_LAB_QUERY_ON || DAILY_LAB_LEGACY_QUERY_ON.includes(value))) {
    // Always rewrite, so a done-image-round value in storage becomes the plain switch.
    writeDailyLabStored(options.storage, true);
    enabled = true;
  }
  const openRaw = params.get(DAILY_LAB_OPEN_PARAM);
  const openView = enabled && (DAILY_LAB_VIEWS as readonly string[]).includes(openRaw ?? '') ? (openRaw as DailyLabView) : null;
  const streakRaw = params.get(DAILY_LAB_STREAK_PARAM);
  const streakNum = streakRaw !== null && /^\d{1,3}$/.test(streakRaw) ? Number(streakRaw) : null;
  return { enabled, openView, streak: enabled ? streakNum : null };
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
