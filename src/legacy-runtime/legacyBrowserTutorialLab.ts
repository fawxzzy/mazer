// Browser-tab tutorial, look B "Guided + card" (Zac's pick 2026-12-18). Build default ON since 2026-12-20 (his pick R3):
// a first-time browser-tab visitor plays it. The installed app and a device that already holds saved progress never see
// it; `?lab=off` turns it off (remembered), `?lab=tutorial` turns it on and replays it.
//
// What it does when on: a browser-tab visitor (not the installed app) plays ONE tutorial maze before the Install screen.
// A ghost finger shows the swipe; on the star a card says "Star reached / That is Mazer." with three reasons and ONE
// button; that button leads to the real Install screen (MAZER-PWA-007 gate, unchanged). The maze runs in the Level
// Preview sandbox (`previewLevel`, in-memory storage, fixture identity, no account bootstrap, no auth client), so a tab
// still never holds a Mazer session and nothing is written to the account or the device. The level never advances: the
// scene holds the player on the star (legacyBrowserTutorialHold.ts) and the gate takes over.
//
// Switches:
//  - Default: ON, unless this device holds saved progress (TUTORIAL_SAVED_PROGRESS_KEY: a returning player).
//  - URL: `?lab=tutorial` turns it on, remembers '1' in localStorage (`mazer.lab.tutorial.v1`) and replays the
//    tutorial on this load; `?lab=off` remembers '0' (off; same switch word as the other labs). A stored value beats
//    the default either way.
//  - Phone, no URL typing: tap the app icon on the Install screen TUTORIAL_LAB_UNLOCK_TAPS times within
//    TUTORIAL_LAB_UNLOCK_WINDOW_MS. That turns the lab on and reloads into the tutorial.
//  - Once per tab: after the clear, `mazer.tutorial.tab-done.v1` in sessionStorage sends a reload straight to the gate.
//    (Anonymous visitor: tab memory only, never a device flag. A later account marker is the installed app's business.)
//  - Per load, QA only: `tutAuto=1` (a pilot walks the route to the star), `tutFreeze=<ms>` (holds the ghost finger).
//
// Pure: no Phaser, no DOM globals. Every storage access is inside try/catch.
import type { InstallUserAgentClass } from '../boot/installPolicy';

export const TUTORIAL_LAB_QUERY_PARAM = 'lab';
export const TUTORIAL_LAB_QUERY_ON = 'tutorial';
export const TUTORIAL_LAB_QUERY_OFF = 'off';
export const TUTORIAL_LAB_STORAGE_KEY = 'mazer.lab.tutorial.v1';
/** The build default: ON (Zac's pick R3, 2026-12-20). `?lab=off` still turns it off for this browser. */
export const TUTORIAL_BUILD_DEFAULT_ON = true;
/**
 * The key an existing player's device holds (legacyProgression.ts LEGACY_PROGRESSION_STORAGE_KEY). A browser tab never
 * writes it (the tutorial runs in the in-memory sandbox), so finding it means a returning player (for example an
 * installed copy that shares this browser's storage): the default never shows them the tutorial. A literal so this
 * module stays pure; a test pins it to the real key.
 */
export const TUTORIAL_SAVED_PROGRESS_KEY = 'mazer.progression.v1';
export const TUTORIAL_TAB_DONE_KEY = 'mazer.tutorial.tab-done.v1';
export const TUTORIAL_LAB_UNLOCK_TAPS = 7;
export const TUTORIAL_LAB_UNLOCK_WINDOW_MS = 4_000;
export const TUTORIAL_AUTO_PARAM = 'tutAuto';
export const TUTORIAL_FREEZE_PARAM = 'tutFreeze';
/**
 * The tutorial maze: the real generator at level-5 logic with a fixed seed, the maze Zac judged on the options page
 * (one bend-rich route that fits a phone). Level 1 is a straight corridor and teaches nothing about turning.
 */
export const TUTORIAL_PREVIEW_LEVEL = 5;
export const TUTORIAL_SEED = 7;

/** Copy for the card (option B). Claims match the shipped install copy ("even offline" is the gate's lead). */
export const TUTORIAL_CARD_COPY = Object.freeze({
  kicker: 'Star reached',
  title: 'That is Mazer.',
  lead: 'Every maze after this one is new, and each one asks a little more of you.',
  why: Object.freeze(['Full screen, no browser bars', 'Plays offline, anywhere', 'Progress follows your account']),
  install: 'Install Mazer',
  addToHomeScreen: 'Add to Home Screen'
});

export type TutorialStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

const safeGet = (storage: TutorialStorage | null | undefined, key: string): string | null => {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const safeSet = (storage: TutorialStorage | null | undefined, key: string, value: string | null): void => {
  if (!storage) return;
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Not remembered; this load still honours the query.
  }
};

export interface TutorialLabState {
  /** The lab switch (URL or remembered). */
  readonly enabled: boolean;
  /** This tab already cleared the tutorial (and no replay was asked for on this load). */
  readonly tabDone: boolean;
  /** Per load: the QA pilot walks the route. */
  readonly auto: boolean;
  /** Per load: hold the ghost finger at this point of its cycle (ms), for still captures. */
  readonly freezeMs: number | null;
}

export interface TutorialLabResolveOptions {
  readonly search?: string | URLSearchParams | null;
  /** localStorage: the lab switch. */
  readonly storage?: TutorialStorage | null;
  /** sessionStorage: this tab's "tutorial done" mark. */
  readonly session?: TutorialStorage | null;
}

/**
 * On unless the URL or the stored switch says off. With nothing stored the build default applies, and saved progress on
 * this device turns that default off. `?lab=tutorial` also clears this tab's done mark (replay).
 */
export const resolveTutorialLabState = (options: TutorialLabResolveOptions = {}): TutorialLabState => {
  const params = toParams(options.search);
  const labs = params.getAll(TUTORIAL_LAB_QUERY_PARAM);
  const stored = safeGet(options.storage, TUTORIAL_LAB_STORAGE_KEY);
  const returningPlayer = safeGet(options.storage, TUTORIAL_SAVED_PROGRESS_KEY) !== null;
  let enabled = stored === '1' || (stored !== '0' && TUTORIAL_BUILD_DEFAULT_ON && !returningPlayer);
  if (labs.includes(TUTORIAL_LAB_QUERY_OFF)) {
    safeSet(options.storage, TUTORIAL_LAB_STORAGE_KEY, '0');
    enabled = false;
  } else if (labs.includes(TUTORIAL_LAB_QUERY_ON)) {
    safeSet(options.storage, TUTORIAL_LAB_STORAGE_KEY, '1');
    safeSet(options.session, TUTORIAL_TAB_DONE_KEY, null);
    enabled = true;
  }
  const freezeRaw = params.get(TUTORIAL_FREEZE_PARAM);
  const freezeMs = enabled && freezeRaw !== null && /^\d{1,5}$/.test(freezeRaw) ? Number(freezeRaw) : null;
  return {
    enabled,
    tabDone: enabled && safeGet(options.session, TUTORIAL_TAB_DONE_KEY) === '1',
    auto: enabled && params.get(TUTORIAL_AUTO_PARAM) === '1',
    freezeMs
  };
};

export const markTutorialTabDone = (session: TutorialStorage | null | undefined): void => {
  safeSet(session, TUTORIAL_TAB_DONE_KEY, '1');
};

/** The phone way in: remember the switch and forget this tab's done mark, so the reload plays the tutorial. */
export const enableTutorialLab = (storage: TutorialStorage | null | undefined, session: TutorialStorage | null | undefined): void => {
  safeSet(storage, TUTORIAL_LAB_STORAGE_KEY, '1');
  safeSet(session, TUTORIAL_TAB_DONE_KEY, null);
};

export interface TutorialBootFacts {
  readonly lab: Pick<TutorialLabState, 'enabled' | 'tabDone'>;
  /** shouldRunMazerInstallGateForBoot(...) for this load. */
  readonly gateRuns: boolean;
  /** The live install state would block (a browser tab, not the installed app). */
  readonly gateWouldBlock: boolean;
  /** Any account hand-back on the URL (OAuth callback, ?notice=, ?accountAction=). Those keep today's gate-first path. */
  readonly accountReturnPending: boolean;
}

/**
 * The tutorial replaces the gate-first boot only when every fact agrees. Anything account-shaped on the URL keeps the
 * old order (gate first, then nothing: a tab never exchanges a callback), and the installed app never sees it.
 */
export const shouldStartBrowserTutorial = (facts: TutorialBootFacts): boolean => (
  facts.lab.enabled
  && !facts.lab.tabDone
  && facts.gateRuns
  && facts.gateWouldBlock
  && !facts.accountReturnPending
);

/** The sandbox URL the scene boots on: the visitor's query plus the preview level and seed (never overriding them). */
export const buildTutorialSandboxSearch = (search: string): string => {
  const params = toParams(search);
  if (!params.has('previewLevel')) params.set('previewLevel', String(TUTORIAL_PREVIEW_LEVEL));
  if (!params.has('seed') && !params.has('mazeSeed')) params.set('seed', String(TUTORIAL_SEED));
  const out = params.toString();
  return out.length > 0 ? `?${out}` : '';
};

/**
 * Whether the ghost finger may draw. It follows the scene's own overlay: Settings, the Guide list, Pause, Leaderboard and
 * every other sheet set the scene's `overlay` to something other than 'none', and the finger (a DOM canvas above the game canvas)
 * must not paint over them. An unreadable overlay (field missing) keeps today's behaviour: the finger shows.
 */
export const shouldShowTutorialHand = (facts: { readonly mode?: string; readonly overlay?: string | null }): boolean => (
  facts.mode === 'play' && (facts.overlay === undefined || facts.overlay === null || facts.overlay === 'none')
);

export type TutorialInstallAction = 'prompt' | 'steps';

export interface TutorialInstallButton {
  readonly label: string;
  /** `prompt`: the browser's own install sheet opens on the tap (Chrome, Edge, Android). `steps`: the Install screen
   *  with the platform steps (iOS Safari has no install API; in-app browsers must open a real browser first). */
  readonly action: TutorialInstallAction;
}

/** The card's ONE button, per platform. iOS says what the player will actually do there. */
export const resolveTutorialInstallButton = (state: { canPrompt: boolean; platform: InstallUserAgentClass }): TutorialInstallButton => {
  if (state.canPrompt) return { label: TUTORIAL_CARD_COPY.install, action: 'prompt' };
  if (state.platform === 'ios') return { label: TUTORIAL_CARD_COPY.addToHomeScreen, action: 'steps' };
  return { label: TUTORIAL_CARD_COPY.install, action: 'steps' };
};

export interface TutorialHandAnchorInput {
  /** `(pointer: coarse)`: a finger. */
  readonly coarsePointer: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** The player's centre on the page, and the unit step toward the next route cell. */
  readonly player: { x: number; y: number };
  readonly unit: { x: number; y: number };
  readonly reach: number;
}

/**
 * Where the ghost finger's swipe is centred. A phone swipes in the thumb zone (lower middle), where the thumb really is.
 * A mouse or keyboard has no thumb zone, so the swipe starts on the player and points down the route instead of
 * floating mid-screen.
 */
export const resolveTutorialHandAnchor = (input: TutorialHandAnchorInput): { x: number; y: number } => (
  input.coarsePointer
    ? { x: input.viewportWidth / 2, y: input.viewportHeight * 0.68 }
    : { x: input.player.x + input.unit.x * input.reach * 0.5, y: input.player.y + input.unit.y * input.reach * 0.5 }
);
