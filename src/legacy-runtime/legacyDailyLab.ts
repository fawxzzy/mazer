// MAZER-CHAL-001 PR 3 (UI, lab only): the daily maze lab switch. Build default OFF: players see no change.
//
// Look A "Card" (Zac's pick 2026-12-18): four stat tiles, full-width Start, Top 100; the finished state is a big time,
// a place line, a "done image", a coin banner and Share / Done. The done image is still open: three replacement looks
// ride the same lab (`route`, `medal`, `ticket`) next to today's emoji grid (`grid`).
//
// Ways in (all lab, none player-visible):
//  - URL: `?lab=daily` turns the lab on and remembers it in localStorage (`mazer.lab.daily.v1`), `?lab=daily-done-1|2|3`
//    does the same and also picks a done look, `?lab=off` clears it. Other labs ride the same URL as repeated `lab`
//    params. Per-load only (never stored): `dailyOpen=start|top|out` opens the daily screen at boot in that state,
//    `dailyStreak=N` sets the sample streak, `dailyLook=grid|route|medal|ticket` shows that done look for this load only
//    (the options page frames use it so a frame never changes the remembered pick).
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
export const DAILY_LAB_LOOK_PARAM = 'dailyLook';
export const DAILY_LAB_UNLOCK_TAPS = 7;
export const DAILY_LAB_UNLOCK_WINDOW_MS = 4_000;

/** The finished-state "done image". `grid` = the emoji share grid from the options round (today's look). */
export type DailyDoneLook = 'grid' | 'route' | 'medal' | 'ticket';
export const DAILY_DONE_LOOKS: readonly DailyDoneLook[] = ['grid', 'route', 'medal', 'ticket'];
/** `?lab=daily-done-N`: 1 route, 2 medal, 3 ticket, 0 the emoji grid. */
export const DAILY_DONE_LAB_VALUES: Readonly<Record<string, DailyDoneLook>> = Object.freeze({
  'daily-done-0': 'grid',
  'daily-done-1': 'route',
  'daily-done-2': 'medal',
  'daily-done-3': 'ticket'
});
/** The look the lab opens on before anyone picks (my recommendation). */
export const DAILY_DONE_LOOK_DEFAULT: DailyDoneLook = 'route';

/** Sample states the lab can show (no server yet: the SQL is not applied). */
export type DailyLabView = 'start' | 'top' | 'out';
export const DAILY_LAB_VIEWS: readonly DailyLabView[] = ['start', 'top', 'out'];

export type DailyLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface DailyLabState {
  readonly enabled: boolean;
  readonly doneLook: DailyDoneLook;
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

const isDoneLook = (value: unknown): value is DailyDoneLook => typeof value === 'string' && (DAILY_DONE_LOOKS as readonly string[]).includes(value);

/** Stored value: the done look (the switch is on whenever a valid look is stored). */
export const readDailyLabStored = (storage?: DailyLabStorage | null): DailyDoneLook | null => {
  if (!storage) return null;
  try {
    const value = storage.getItem(DAILY_LAB_STORAGE_KEY);
    return isDoneLook(value) ? value : null;
  } catch {
    return null;
  }
};

export const writeDailyLabStored = (storage: DailyLabStorage | null | undefined, look: DailyDoneLook | null): void => {
  if (!storage) return;
  try {
    if (look === null) storage.removeItem(DAILY_LAB_STORAGE_KEY);
    else storage.setItem(DAILY_LAB_STORAGE_KEY, look);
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
  let look = readDailyLabStored(options.storage);
  if (labs.includes(DAILY_LAB_QUERY_OFF)) {
    writeDailyLabStored(options.storage, null);
    look = null;
  } else {
    const picked = labs.map((value) => DAILY_DONE_LAB_VALUES[value]).find(isDoneLook);
    if (picked !== undefined) {
      look = picked;
      writeDailyLabStored(options.storage, look);
    } else if (labs.includes(DAILY_LAB_QUERY_ON)) {
      look = look ?? DAILY_DONE_LOOK_DEFAULT;
      writeDailyLabStored(options.storage, look);
    }
  }
  const enabled = look !== null;
  const openRaw = params.get(DAILY_LAB_OPEN_PARAM);
  const openView = enabled && (DAILY_LAB_VIEWS as readonly string[]).includes(openRaw ?? '') ? (openRaw as DailyLabView) : null;
  const streakRaw = params.get(DAILY_LAB_STREAK_PARAM);
  const streakNum = streakRaw !== null && /^\d{1,3}$/.test(streakRaw) ? Number(streakRaw) : null;
  const lookRaw = params.get(DAILY_LAB_LOOK_PARAM);
  const doneLook = enabled && isDoneLook(lookRaw) ? lookRaw : look ?? DAILY_DONE_LOOK_DEFAULT;
  return { doneLook, enabled, openView, streak: enabled ? streakNum : null };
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
