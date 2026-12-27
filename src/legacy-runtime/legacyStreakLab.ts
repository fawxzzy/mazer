// Play streak badge + daily claim: which of three modes this load runs in (Zac 2026-12-19: streaks ON once the S2 proposal
// docs/ops/sql-proposals/mazer-streak-claim-20261219 is applied).
//
// Zac's picks 2026-12-18: the streak symbol is C "Star spark" (a four-point star that grows with the day count) and the
// streak coins are B "tap to claim" with no border around the coin and "+N" (src/ui/streak, legacyStreakBadge.ts).
//
// Modes:
//  - `live`   (STREAK_BUILD_DEFAULT = true): the badge shows the signed-in account's REAL server streak
//             (legacyStreakSync.ts). Guests, Level Preview, `?accountSync=off`, or a server without the three functions
//             (the SQL not applied yet, or rolled back) = no badge at all. Never sample data.
//  - `sample` (demos only): `?lab=streak` plus a per-load sample param, `streakDay=N` (0 = a broken streak, 1..999)
//             and/or `streakClaim=off` (the coin already claimed). The claim then only flips the screen: no call, no coin.
//  - `off`:   `?lab=off` (this load), or a build with STREAK_BUILD_DEFAULT = false and no lab switch.
//
// Claim (bug 2026-12-27, the "+ coin" stayed forever): by default the menu collects a waiting coin itself and shows "+N"
// for a few seconds (STREAK_LAB_COIN_PARAM below); `?streakCoin=tap` brings back the coin that waits for a tap.
//
// `?lab=streak` alone still remembers the SWITCH in localStorage (`mazer.lab.streak.v1`); the switch now means "on" (live,
// even in a build whose default is off), never sample data, so a device that once opened a demo link never keeps showing a
// fake streak. `?lab=off` clears the switch. Other labs ride the same URL as repeated `lab` params. Sample params are
// per-load only (never stored).
//
// Coins: a sample claim pays nothing. A live claim is paid by the server into the spendable balance once the payout SQL is
// applied (Zac 2026-12-19 "Pay out on tap", replaces README decision 3); the client only pulls the balance after the claim
// (legacyStreakCoinPayout.ts) and never adds the coins itself.
//
// Pure: no Phaser, no DOM globals. Every storage access is inside try/catch.

/** Build switch: true = every signed-in player sees their real server streak (no badge until the server answers). */
export const STREAK_BUILD_DEFAULT = true;

export const STREAK_LAB_QUERY_PARAM = 'lab';
export const STREAK_LAB_QUERY_ON = 'streak';
export const STREAK_LAB_QUERY_OFF = 'off';
export const STREAK_LAB_STORAGE_KEY = 'mazer.lab.streak.v1';
export const STREAK_LAB_DAY_PARAM = 'streakDay';
export const STREAK_LAB_CLAIM_PARAM = 'streakClaim';
export const STREAK_LAB_STORED_ON = 'on';
/**
 * How the daily coin is collected (bug 2026-12-27, the "+ coin" stayed forever): `auto` (default) = the first sight of the
 * menu with a claim waiting collects it and shows "+N" for a few seconds; `tap` (`?streakCoin=tap`, this load only) = the
 * 2026-12-18 tap-to-claim coin that waits on screen until it is tapped. Both pay through the same server claim.
 */
export const STREAK_LAB_COIN_PARAM = 'streakCoin';
export type StreakClaimMode = 'auto' | 'tap';
export const STREAK_CLAIM_MODE_DEFAULT: StreakClaimMode = 'auto';
/** Sample streak when the URL gives none (a 7-day streak, the "Day 7-13" look). */
export const STREAK_LAB_DEFAULT_DAY = 7;
export const STREAK_LAB_MAX_DAY = 999;

export type StreakLabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type StreakMode = 'off' | 'live' | 'sample';

export interface StreakLabState {
  /** The badge is built at all (mode is not `off`). */
  readonly enabled: boolean;
  readonly mode: StreakMode;
  /** Per-load sample streak day (0 = broken). Used in `sample` mode only. */
  readonly day: number;
  /** Per-load sample: a daily coin is waiting to be claimed. `sample` mode only (false otherwise). */
  readonly claimReady: boolean;
  /** How the daily coin is collected (`auto` unless `?streakCoin=tap`). Live and sample alike. */
  readonly claimMode: StreakClaimMode;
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
  readonly buildDefault?: boolean;
}

/** Full resolution; remembers the switch when the URL asks. Sample data only with `?lab=streak` AND a sample param. */
export const resolveStreakLabState = (options: StreakLabResolveOptions = {}): StreakLabState => {
  const params = toParams(options.search);
  const labs = params.getAll(STREAK_LAB_QUERY_PARAM);
  let switchOn = readStreakLabStored(options.storage);
  let forcedOff = false;
  let urlOn = false;
  if (labs.includes(STREAK_LAB_QUERY_OFF)) {
    writeStreakLabStored(options.storage, false);
    switchOn = false;
    forcedOff = true;
  } else if (labs.includes(STREAK_LAB_QUERY_ON)) {
    writeStreakLabStored(options.storage, true);
    switchOn = true;
    urlOn = true;
  }
  const dayRaw = params.get(STREAK_LAB_DAY_PARAM);
  const claimRaw = params.get(STREAK_LAB_CLAIM_PARAM);
  const dayNum = dayRaw !== null && /^\d{1,3}$/.test(dayRaw) ? Number(dayRaw) : null;
  const day = dayNum === null ? STREAK_LAB_DEFAULT_DAY : Math.min(STREAK_LAB_MAX_DAY, dayNum);
  // Sample data needs the lab in THIS url plus a sample param: a stored switch alone never shows a fake streak.
  const sample = urlOn && (dayRaw !== null || claimRaw !== null);
  const mode: StreakMode = forcedOff
    ? 'off'
    : sample
      ? 'sample'
      : (switchOn || (options.buildDefault ?? STREAK_BUILD_DEFAULT)) ? 'live' : 'off';
  // A broken streak has nothing to claim.
  const claimReady = mode === 'sample' && day > 0 && claimRaw !== 'off';
  const claimMode: StreakClaimMode = params.get(STREAK_LAB_COIN_PARAM) === 'tap' ? 'tap' : STREAK_CLAIM_MODE_DEFAULT;
  return { claimMode, claimReady, day, enabled: mode !== 'off', mode };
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
