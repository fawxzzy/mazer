/**
 * Daily maze server wiring switch (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20). Build default ON since the 2026-12-25 go-live;
 * with it off (`?dailyServer=off`) the daily screen makes no server call and shows the "not open yet" screen.
 *
 * It only matters while the daily switch is on (legacyDailyLab.ts, also on by default). The daily SQL (start / retry / state / leaderboard RPCs and
 * the submit Edge Function) was APPLIED 2026-12-24 (docs/ops/sql-proposals/mazer-daily-maze-20261220-v3), so `on` reaches the
 * live server. The daily PLAY scene (2026-12-24) was removed with the old Daily generator (2026-12-29, Mazer Generator refactor): Enter starts the server clock, the board
 * is played in the app, the move list goes to the server. The build default went ON at the owner go-live (2026-12-25), together
 * with DAILY_LAB_BUILD_DEFAULT (tests/legacy-runtime/build-default-flags-sweep.test.ts pins both).
 *
 *  - `?dailyServer=on`   wire the live server (through the capability probe), remembered in localStorage
 *                        (`mazer.lab.dailyServer.v1`) so an installed app keeps it.
 *  - `?dailyServer=off`  clear it.
 *  - `?dailyServer=stub` DEV builds only: an in-memory fake server (dailyStubServer.ts) for visual checks and tests;
 *                        `dailyStub=fresh|poor|cap|best|ended` picks its starting day; `unranked` (a username, not rank-eligible)
 *                        and `nameless` (no username) are an ended day with no place on the board (the unranked lines);
 *                        `dailyStub=absent|guest|session|offline|resend` are the failing modes, one per screen: every call missing (the
 *                        "not open yet" screen), a signed-out player ("Sign in to play the Daily"), an account the server refuses
 *                        (28000, "Your session ended"), a first read that gets no answer ("Can't reach the daily maze") and a first
 *                        finish that gets no answer (the "Send again" screen). Never stored, ignored in production.
 *
 * Pure: the search, storage and the DEV bit come in. Every storage access is inside try/catch.
 */
import type { DailyLabStorage } from './legacyDailyLab';

/** The build default: on (go-live 2026-12-25; the SQL is applied 2026-12-24). Flips together with DAILY_LAB_BUILD_DEFAULT (tests/legacy-runtime/build-default-flags-sweep.test.ts pins both). */
export const DAILY_SERVER_BUILD_DEFAULT = true;
export const DAILY_SERVER_QUERY_PARAM = 'dailyServer';
export const DAILY_SERVER_STORAGE_KEY = 'mazer.lab.dailyServer.v1';
export const DAILY_STUB_PRESET_PARAM = 'dailyStub';

export type DailyServerMode = 'off' | 'live' | 'stub';
export type DailyStubPreset = 'fresh' | 'poor' | 'cap' | 'best' | 'ended' | 'unranked' | 'nameless' | 'absent' | 'guest' | 'session' | 'offline' | 'resend';
export const DAILY_STUB_PRESETS: readonly DailyStubPreset[] = ['fresh', 'ended', 'poor', 'cap', 'best', 'unranked', 'nameless', 'absent', 'guest', 'session', 'offline', 'resend'];

export interface DailyServerFlag {
  readonly mode: DailyServerMode;
  /** The stub's starting day (stub mode only). */
  readonly preset: DailyStubPreset;
}

export interface DailyServerFlagOptions {
  readonly search?: string | URLSearchParams | null;
  readonly storage?: DailyLabStorage | null;
  /** import.meta.env.DEV: the stub exists only in dev builds. */
  readonly dev?: boolean;
  readonly buildDefault?: boolean;
}

const params = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  try {
    return new URLSearchParams(typeof search === 'string' ? search.replace(/^\?/, '') : '');
  } catch {
    return new URLSearchParams();
  }
};

const readStored = (storage?: DailyLabStorage | null): boolean => {
  try {
    return storage?.getItem(DAILY_SERVER_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
};

const writeStored = (storage: DailyLabStorage | null | undefined, on: boolean): void => {
  try {
    if (on) storage?.setItem(DAILY_SERVER_STORAGE_KEY, 'on');
    else storage?.removeItem(DAILY_SERVER_STORAGE_KEY);
  } catch {
    // Not remembered; this load still honours the query.
  }
};

/** Resolves the switch (and remembers `on` / `off` when the URL asks). */
export const resolveDailyServerFlag = (options: DailyServerFlagOptions = {}): DailyServerFlag => {
  const p = params(options.search);
  const asked = p.get(DAILY_SERVER_QUERY_PARAM);
  const presetRaw = p.get(DAILY_STUB_PRESET_PARAM) ?? '';
  const preset: DailyStubPreset = (DAILY_STUB_PRESETS as readonly string[]).includes(presetRaw) ? presetRaw as DailyStubPreset : 'fresh';
  if (asked === 'stub' && options.dev === true) return { mode: 'stub', preset };
  if (asked === 'off') writeStored(options.storage, false);
  if (asked === 'on') writeStored(options.storage, true);
  const on = asked === 'on' || (asked !== 'off' && (readStored(options.storage) || (options.buildDefault ?? DAILY_SERVER_BUILD_DEFAULT)));
  return { mode: on ? 'live' : 'off', preset };
};
