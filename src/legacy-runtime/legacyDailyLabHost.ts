/**
 * MAZER-CHAL-001 PR 3 (on by default since the 2026-12-25 go-live): opens the in-game daily screen (src/ui/daily/dailyLabMount.ts, loaded on demand
 * so the boot bundle does not grow) and makes the mode selector's Daily card playable while the lab switch is on
 * (legacyDailyLab.ts). One tap on the card goes straight in (picks D3-A, 2026-12-20: no middle start screen); the card
 * itself shows today's size, the account streak and the countdown (legacyDailyCard.ts). A guest who taps it lands on the
 * "Sign in to play the Daily" screen (sign-in button = the app's own hand-off). With the switch off (`?lab=off`) the Daily
 * card stays "Coming soon" and no chunk loads; `?lab=off` and `?dailyServer=off` act for ONE browser load only. No Phaser, no scene state.
 */
import type { DailyLabMountHandle, DailyLabMountOptions, DailyLabServerOptions } from '../ui/daily/dailyLabMount';
import { resolveDailyServerFlag, type DailyServerFlag } from './dailyServerFlag';
import type { DailyServerTransport } from './dailyServerClient';
import {
  DAILY_LAB_BUILD_DEFAULT,
  createDailyLabTapCounter,
  resolveDailyLabStateFromWindow,
  writeDailyLabStored,
  type DailyLabState,
  type DailyLabView
} from './legacyDailyLab';
import { beginMazerOAuthAuthorization } from './legacyAccountPortal';
import { readAccountStreakDay } from './legacyAccountStreakDay';
import { buildDailyCardStats, buildDailyRedoCardStats, type DailyCardFacts } from './legacyDailyCard';
import { resolveDailyTimeWording } from './frontDoorBoxes';
import { resolveDailyRedoEnterAction, resolveDailyRedoFlagFromWindow, resolveDailySizePreviewLadder } from './dailyRedo';
import type { LegacyModeSelectItem } from './legacyModeSelectPlan';
import { resolveLegacyOAuthFailureCopy } from './legacyPlayerMessage';

type DailyLabMountModule = { mountDailyLab: (options: DailyLabMountOptions) => DailyLabMountHandle };

export const DAILY_LAB_MODE_ID = 'daily';
export const DAILY_LAB_TAGLINE = 'One new maze every day';

let mounted: DailyLabMountHandle | null = null;

const readStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * The selector's entries with the lab applied: Daily playable while the switch is on (with its size, streak and countdown
 * chips), untouched otherwise. `facts` defaults to the real clock and the menu badge's account streak.
 */
export const applyDailyLabToModeSelectItems = (
  items: readonly LegacyModeSelectItem[],
  lab: Pick<DailyLabState, 'enabled'>,
  facts: DailyCardFacts = { nowMs: Date.now(), streak: readAccountStreakDay() },
  /** Flag `dailyRedo`: the card keeps only the countdown (no size, no streak). */
  redo = false
): readonly LegacyModeSelectItem[] => (
  lab.enabled
    ? items.map((item) => (item.id === DAILY_LAB_MODE_ID
      ? { ...item, playable: true, stats: redo ? buildDailyRedoCardStats(facts, resolveDailyTimeWording(typeof window === 'undefined' ? '' : window.location.search)) : buildDailyCardStats(facts), tagline: DAILY_LAB_TAGLINE }
      : item))
    : items
);

export const isDailyLabOpen = (): boolean => mounted !== null && !mounted.isClosed();

export interface OpenDailyLabOptions {
  readonly view?: DailyLabView;
  readonly onClose?: () => void;
  /** Test seam. */
  readonly loadMount?: () => Promise<DailyLabMountModule>;
  /** Test seam: the `dailyServer` flag (default: the URL, this app's storage and the build). */
  readonly serverFlag?: DailyServerFlag;
  /** Test seam: the server connection for the flag's mode (default: the stub in DEV, else the live auth client). */
  readonly loadTransport?: (flag: DailyServerFlag) => Promise<DailyServerTransport>;
  /** Test seam: the app's sign-in (default: the same OAuth hand-off the menu's Sign in button runs). */
  readonly signIn?: () => Promise<string | null>;
  /** Flag `dailyRedo`: one tap starts the try, full-screen Endless look, one popup at the finish (shares the selector's session). */
  readonly redo?: boolean;
}

const isDevBuild = (): boolean => {
  try {
    return import.meta.env.DEV === true;
  } catch {
    return false;
  }
};

/** The connection for the flag: the fake server only inside a DEV build (never in a production bundle's path). */
const defaultTransport = async (flag: DailyServerFlag): Promise<DailyServerTransport> => {
  if (flag.mode === 'stub' && import.meta.env.DEV) {
    const { createDailyStubServer } = await import('./dailyStubServer');
    // Size (dailyRedo.ts): the fake server builds the redo's proposed ladder, or `dailySize=N` on every weekday (DEV + stub only).
    const ladder = resolveDailySizePreviewLadder({ dev: true, redo: resolveDailyRedoFlagFromWindow(), search: typeof window !== 'undefined' ? window.location.search : '' });
    return createDailyStubServer({ preset: flag.preset, sizeLadder: ladder });
  }
  const { createDailyServerSupabaseTransport } = await import('./dailyServerClient');
  return createDailyServerSupabaseTransport();
};

/** Pulls the account's coin balance after the server moved it (a paid retry, a finish payout). Best effort, never throws. */
const pullAccountCoins = (userId: string): void => {
  void import('./legacyCoinSync').then(({ findLegacyCoinAccountSync }) => findLegacyCoinAccountSync(userId)?.sync()).catch(() => undefined);
};

/**
 * Flag `dailyServer` (dailyServerFlag.ts, build default ON since the 2026-12-25 go-live): when on, the screen talks to the daily server. The session
 * is the capability probe: a guest, a missing function (SQL rolled back) or a failed first read falls back to `local`, which
 * the mount shows as a reason screen (sign in, offline, not open yet), or as sample data only for a tester (`allowSample`). Off: null, and nothing new loads.
 */
const prepareDailyServer = async (options: OpenDailyLabOptions): Promise<DailyLabServerOptions | null> => {
  const dev = isDevBuild();
  const flag = options.serverFlag ?? resolveDailyServerFlag({ dev, search: typeof window !== 'undefined' ? window.location.search : '', storage: readStorage() });
  if (flag.mode === 'off') return null;
  try {
    const transport = await (options.loadTransport ?? defaultTransport)(flag);
    const { createDailyTrySession } = await import('./dailyTrySession');
    const session = createDailyTrySession({
      // A paid retry went through, or a finish paid coins: pull the account's coin balance (never a local change).
      onEarned: pullAccountCoins,
      onSpent: pullAccountCoins,
      transport
    });
    void session.load();
    return { dev, session, stub: flag.mode === 'stub' };
  } catch {
    return null;
  }
};

/**
 * The "Sign in to play the Daily" button: the SAME hand-off the menu's Sign in button and the leaderboard's Sign in run
 * (beginMazerOAuthAuthorization, no continuation: the player lands back on the menu). Resolves with the app's own calm
 * failure line when it could not start, or null (the page is leaving for the account host).
 */
const defaultSignIn = async (): Promise<string | null> => {
  const result = await beginMazerOAuthAuthorization(undefined, { continueTo: null });
  return result.status === 'failed' ? resolveLegacyOAuthFailureCopy(result.category) : null;
};

/**
 * Flag `dailyRedo`: ONE session per page load shared by the selector (its Enter / "Pay N to try again" label) and the play
 * layer, so the label and the try always read the same server state. Re-read (`load`, read-only) on every selector open.
 */
let redoServer: Promise<DailyLabServerOptions | null> | null = null;
export const prepareDailyRedoServer = (options: OpenDailyLabOptions = {}): Promise<DailyLabServerOptions | null> => {
  if (redoServer === null) {
    redoServer = prepareDailyServer(options).then((server) => {
      if (server === null) redoServer = null;
      return server;
    });
  }
  return redoServer;
};
/** A Daily try the game itself plays (redo v2, dailyGameRun.ts): the shared session and today's attempt. */
export interface DailyRedoGameTry {
  readonly server: DailyLabServerOptions;
  readonly day: string;
  readonly salt: string;
  readonly tryNo: number;
}

/**
 * Flag `dailyRedo`: one tap on Enter (or "Pay N to try again") starts or resumes today's try on the server and hands it
 * to the game. Null when the shipped Daily screen must handle the tap instead (signed out, offline, no tries left).
 */
export const startDailyRedoGameTry = async (options: OpenDailyLabOptions = {}): Promise<DailyRedoGameTry | null> => {
  const server = await prepareDailyRedoServer(options);
  if (server === null) return null;
  // The game builds the Daily with the Endless generator (dailyGameRun.ts), but the live server still replays every finish
  // against the Daily core's own maze (supabase/functions/mazer-daily-submit/verify.ts) and would record a fair route as
  // rejected and keep the paid retry. Until the server proposal in the PR lands, the redo game path plays on the fake
  // server only; on the live server the shipped Daily screen handles the tap (no try is started).
  if (!server.stub) return null;
  const session = server.session;
  if (session.snapshot().mode === 'loading' || session.snapshot().busy) await session.load();
  const act = resolveDailyRedoEnterAction(session.snapshot());
  if (act === 'enter') await session.enter();
  else if (act === 'retry') await session.retry();
  else if (act !== 'resume') return null;
  const attempt = session.snapshot().attempt;
  return attempt ? { day: attempt.day, salt: attempt.salt, server, tryNo: attempt.tryNo } : null;
};

/** Test seam: forget the shared redo session. */
export const resetDailyRedoServer = (): void => {
  redoServer = null;
};

/** Opens the daily lab screen (no-op while it is already up). Resolves false when the chunk could not load. */
export const openDailyLab = async (options: OpenDailyLabOptions = {}): Promise<boolean> => {
  if (isDailyLabOpen()) return true;
  try {
    const [{ mountDailyLab }, server] = await Promise.all([
      (options.loadMount ?? (() => import('../ui/daily/dailyLabMount')))(),
      options.redo ? prepareDailyRedoServer(options) : prepareDailyServer(options)
    ]);
    if (isDailyLabOpen()) return true;
    mounted = mountDailyLab({
      ...(server ? { server } : {}),
      allowSample: !DAILY_LAB_BUILD_DEFAULT,
      signIn: options.signIn ?? defaultSignIn,
      onClose: () => {
        mounted = null;
        options.onClose?.();
      },
      onLabOff: () => {
        mounted = null;
        // Reload WITHOUT the query (a ?lab=daily left in the URL would turn the switch straight back on), so the selector
        // rebuilds with Daily locked again.
        try {
          window.location.replace(window.location.pathname);
        } catch {
          options.onClose?.();
        }
      },
      storage: readStorage(),
      view: options.view ?? 'top'
    });
    return true;
  } catch {
    return false;
  }
};

/**
 * The in-app way in for the installed app (no URL): DAILY_LAB_UNLOCK_TAPS taps on the locked Daily card turn the
 * switch on (remembered in this app's own storage) and open the screen. Returns the listener's remover.
 */
export const bindDailyLabUnlock = (rail: HTMLElement, isDailyLocked: () => boolean, onUnlocked: () => void, nowMs: () => number = () => Date.now()): (() => void) => {
  const count = createDailyLabTapCounter();
  const listener = (event: Event): void => {
    const hit = (event.target as Element | null)?.closest?.('.mms-item') as HTMLElement | null | undefined;
    if (!hit || hit.dataset.modeId !== DAILY_LAB_MODE_ID || !isDailyLocked()) return;
    if (!count(nowMs())) return;
    writeDailyLabStored(readStorage(), true);
    onUnlocked();
  };
  rail.addEventListener('click', listener);
  return () => rail.removeEventListener('click', listener);
};

/** Boot: resolves (and remembers) the switch from the URL; `dailyOpen=top|out` opens the results at once. */
export const installDailyLabBoot = (): void => {
  const lab = resolveDailyLabStateFromWindow();
  if (lab.enabled && lab.openView !== null) {
    void openDailyLab({ view: lab.openView });
  }
};
