// Play streak badge + streak coin claim (lab only, build default OFF: players see no change).
//
// Zac's picks 2026-12-18: the streak symbol is C "Star spark" (a four-point star that grows with the day count) and the
// streak coins are B "tap to claim" with no border around the coin and "+N" (src/ui/streak, legacyStreakBadge.ts).
//
// Why a lab: no login streak or claim exists in the game yet (the only streak is the daily-maze lab's). The real streak
// and the claim are account data, so they need a server table and three client functions; those are a SQL PROPOSAL (not applied,
// docs/ops/sql-proposals/mazer-streak-claim-20261219). Until it is applied and wired, the badge shows SAMPLE data and
// the claim only changes what is on screen: it never pays a coin, and nothing about the streak is kept on the device.
//
// Ways in (all lab, none player-visible):
//  - URL: `?lab=streak` turns the lab on and remembers the SWITCH in localStorage (`mazer.lab.streak.v1`), `?lab=off`
//    clears it. Other labs ride the same URL as repeated `lab` params. Per-load only (never stored): `streakDay=N`
//    (0 = a broken streak, 1..999) sets the sample day, `streakClaim=off` starts with the coin already claimed.
//
// Pure: no Phaser, no DOM globals. Every storage access is inside try/catch.

export const STREAK_LAB_QUERY_PARAM = 'lab';
export const STREAK_LAB_QUERY_ON = 'streak';
export const STREAK_LAB_QUERY_OFF = 'off';
export const STREAK_LAB_STORAGE_KEY = 'mazer.lab.streak.v1';
export const STREAK_LAB_DAY_PARAM = 'streakDay';
export const STREAK_LAB_CLAIM_PARAM = 'streakClaim';
export const STREAK_LAB_STORED_ON = 'on';
/** Sample streak when the URL gives none (a 7-day streak, the "Day 7-13" look). */
export const STREAK_LAB_DEFAULT_DAY = 7;
export const STREAK_LAB_MAX_DAY = 999;

export type StreakLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface StreakLabState {
  readonly enabled: boolean;
  /** Per-load sample streak day (0 = broken). */
  readonly day: number;
  /** Per-load sample: a daily coin is waiting to be claimed. */
  readonly claimReady: boolean;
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

export const readStreakLabStored = (storage?: StreakLabStorage | null): boolean => {
  if (!storage) return false;
  try {
    return storage.getItem(STREAK_LAB_STORAGE_KEY) === STREAK_LAB_STORED_ON;
  } catch {
    return false;
  }
};

export const writeStreakLabStored = (storage: StreakLabStorage | null | undefined, on: boolean): void => {
  if (!storage) return;
  try {
    if (on) storage.setItem(STREAK_LAB_STORAGE_KEY, STREAK_LAB_STORED_ON);
    else storage.removeItem(STREAK_LAB_STORAGE_KEY);
  } catch {
    // Not remembered; this load still honours the query.
  }
};

export interface StreakLabResolveOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: StreakLabStorage | null;
}

/** Full resolution; remembers the switch when the URL asks. Off unless the URL or the stored switch says on. */
export const resolveStreakLabState = (options: StreakLabResolveOptions = {}): StreakLabState => {
  const params = toParams(options.search);
  const labs = params.getAll(STREAK_LAB_QUERY_PARAM);
  let enabled = readStreakLabStored(options.storage);
  if (labs.includes(STREAK_LAB_QUERY_OFF)) {
    writeStreakLabStored(options.storage, false);
    enabled = false;
  } else if (labs.includes(STREAK_LAB_QUERY_ON)) {
    writeStreakLabStored(options.storage, true);
    enabled = true;
  }
  const dayRaw = params.get(STREAK_LAB_DAY_PARAM);
  const dayNum = dayRaw !== null && /^\d{1,3}$/.test(dayRaw) ? Number(dayRaw) : null;
  const day = dayNum === null ? STREAK_LAB_DEFAULT_DAY : Math.min(STREAK_LAB_MAX_DAY, dayNum);
  const claimReady = params.get(STREAK_LAB_CLAIM_PARAM) !== 'off';
  // A broken streak has nothing to claim.
  return { claimReady: enabled && day > 0 && claimReady, day, enabled };
};

/** Reads the real window (guarded); off in node. */
export const resolveStreakLabStateFromWindow = (): StreakLabState => {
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
  return resolveStreakLabState({ search, storage });
};
