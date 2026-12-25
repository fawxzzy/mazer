/**
 * MAZER-CHAL-001 PR 3 (lab only): opens the in-game daily RESULTS screen (src/ui/daily/dailyLabMount.ts, loaded on demand
 * so the boot bundle does not grow) and makes the mode selector's Daily card playable while the lab switch is on
 * (legacyDailyLab.ts). One tap on the card goes straight in (picks D3-A, 2026-12-20: no middle start screen); the card
 * itself shows today's size, the account streak and the countdown (legacyDailyCard.ts). With the switch off nothing here changes what a player sees: the Daily card stays
 * "Coming soon" and no chunk loads. No Phaser, no scene state.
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
import { readAccountStreakDay } from './legacyAccountStreakDay';
import { buildDailyCardStats, type DailyCardFacts } from './legacyDailyCard';
import type { LegacyModeSelectItem } from './legacyModeSelectPlan';

type DailyLabMountModule = { mountDailyLab: (options: DailyLabMountOptions) => DailyLabMountHandle };

export const DAILY_LAB_MODE_ID = 'daily';
export const DAILY_LAB_TAGLINE = 'Lab preview: one new maze every day';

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
  facts: DailyCardFacts = { nowMs: Date.now(), streak: readAccountStreakDay() }
): readonly LegacyModeSelectItem[] => (
  lab.enabled
    ? items.map((item) => (item.id === DAILY_LAB_MODE_ID ? { ...item, playable: true, stats: buildDailyCardStats(facts), tagline: DAILY_LAB_TAGLINE } : item))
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
    return createDailyStubServer({ preset: flag.preset });
  }
  const { createDailyServerSupabaseTransport } = await import('./dailyServerClient');
  return createDailyServerSupabaseTransport();
};

/**
 * Flag `dailyServer` (dailyServerFlag.ts, build default OFF): when on, the screen talks to the daily server. The session
 * is the capability probe: a guest, a missing function (SQL not applied) or a failed first read falls back to today's
 * sample screen. Off: null, and nothing new loads.
 */
const prepareDailyServer = async (options: OpenDailyLabOptions): Promise<DailyLabServerOptions | null> => {
  const dev = isDevBuild();
  const flag = options.serverFlag ?? resolveDailyServerFlag({ dev, search: typeof window !== 'undefined' ? window.location.search : '', storage: readStorage() });
  if (flag.mode === 'off') return null;
  try {
    const transport = await (options.loadTransport ?? defaultTransport)(flag);
    const { createDailyTrySession } = await import('./dailyTrySession');
    const session = createDailyTrySession({
      onSpent: (userId) => {
        // A paid retry went through: pull the account's coin balance (never a local deduction).
        void import('./legacyCoinSync').then(({ findLegacyCoinAccountSync }) => findLegacyCoinAccountSync(userId)?.sync()).catch(() => undefined);
      },
      transport
    });
    void session.load();
    return { dev, session, stub: flag.mode === 'stub' };
  } catch {
    return null;
  }
};

/** Opens the daily lab screen (no-op while it is already up). Resolves false when the chunk could not load. */
export const openDailyLab = async (options: OpenDailyLabOptions = {}): Promise<boolean> => {
  if (isDailyLabOpen()) return true;
  try {
    const [{ mountDailyLab }, server] = await Promise.all([
      (options.loadMount ?? (() => import('../ui/daily/dailyLabMount')))(),
      prepareDailyServer(options)
    ]);
    if (isDailyLabOpen()) return true;
    mounted = mountDailyLab({
      ...(server ? { server } : {}),
      allowSample: !DAILY_LAB_BUILD_DEFAULT,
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
