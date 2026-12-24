import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  TUTORIAL_CARD_COPY,
  TUTORIAL_BUILD_DEFAULT_ON,
  TUTORIAL_LAB_STORAGE_KEY,
  TUTORIAL_SAVED_PROGRESS_KEY,
  TUTORIAL_PREVIEW_LEVEL,
  TUTORIAL_SEED,
  TUTORIAL_TAB_DONE_KEY,
  buildTutorialSandboxSearch,
  enableTutorialLab,
  markTutorialTabDone,
  resolveTutorialHandAnchor,
  resolveTutorialInstallButton,
  resolveTutorialLabState,
  shouldShowTutorialHand,
  shouldStartBrowserTutorial,
  type TutorialStorage
} from '../../src/legacy-runtime/legacyBrowserTutorialLab';
import {
  holdBrowserTutorialAtGoal,
  isBrowserTutorialActive,
  resetBrowserTutorialHoldForTests,
  startBrowserTutorialHold
} from '../../src/legacy-runtime/legacyBrowserTutorialHold';
import { LEGACY_PROGRESSION_STORAGE_KEY } from '../../src/legacy-runtime/legacyProgression';
import { isLegacyLevelPreviewRoute, resolveLegacyLevelPreviewLevel } from '../../src/legacy-runtime/legacyLevelPreview';

const memoryStorage = (): TutorialStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); }
  };
};

const ON = { enabled: true, tabDone: false };

describe('browser tutorial switch (default ON since 2026-12-20, Zac pick R3)', () => {
  test('on with no URL and nothing stored (a first-time browser visitor)', () => {
    expect(TUTORIAL_BUILD_DEFAULT_ON).toBe(true);
    expect(resolveTutorialLabState({ search: '', storage: memoryStorage(), session: memoryStorage() })).toEqual({ enabled: true, tabDone: false, auto: false, freezeMs: null });
    expect(resolveTutorialLabState()).toMatchObject({ enabled: true });
  });

  test('migration: a device that already holds saved progress (a returning player) never gets the default tutorial', () => {
    expect(TUTORIAL_SAVED_PROGRESS_KEY).toBe(LEGACY_PROGRESSION_STORAGE_KEY);
    const storage = memoryStorage();
    storage.setItem(TUTORIAL_SAVED_PROGRESS_KEY, '{"tracks":{"player":{"level":42}}}');
    expect(resolveTutorialLabState({ search: '', storage, session: memoryStorage() })).toMatchObject({ enabled: false });
    // The reading never writes anything.
    expect([...storage.data.keys()]).toEqual([TUTORIAL_SAVED_PROGRESS_KEY]);
    // An explicit ask still replays it (QA, or a returning player who wants to see it).
    expect(resolveTutorialLabState({ search: '?lab=tutorial', storage, session: memoryStorage() })).toMatchObject({ enabled: true });
    expect(storage.data.get(TUTORIAL_LAB_STORAGE_KEY)).toBe('1');
  });

  test('an unreadable or blocked storage still plays it for a first-time visitor (nothing to say otherwise)', () => {
    const broken: TutorialStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveTutorialLabState({ search: '', storage: broken, session: broken })).toMatchObject({ enabled: true });
    expect(resolveTutorialLabState({ search: '?lab=off', storage: broken, session: broken })).toMatchObject({ enabled: false });
  });

  test('?lab=tutorial remembers the switch and clears this tab\'s done mark (replay); ?lab=off clears it', () => {
    const storage = memoryStorage();
    const session = memoryStorage();
    markTutorialTabDone(session);
    expect(resolveTutorialLabState({ search: '?lab=tutorial', storage, session })).toMatchObject({ enabled: true, tabDone: false });
    expect(storage.data.get(TUTORIAL_LAB_STORAGE_KEY)).toBe('1');
    expect(session.data.has(TUTORIAL_TAB_DONE_KEY)).toBe(false);
    markTutorialTabDone(session);
    expect(resolveTutorialLabState({ search: '', storage, session })).toMatchObject({ enabled: true, tabDone: true });
    expect(resolveTutorialLabState({ search: '?lab=off', storage, session })).toMatchObject({ enabled: false, tabDone: false });
    // Off is remembered as '0' (with the default on, a cleared key would turn it back on).
    expect(storage.data.get(TUTORIAL_LAB_STORAGE_KEY)).toBe('0');
    expect(resolveTutorialLabState({ search: '', storage, session })).toMatchObject({ enabled: false });
    expect(resolveTutorialLabState({ search: '?lab=tutorial', storage, session })).toMatchObject({ enabled: true });
  });

  test('rides next to other labs, and QA params count only while on', () => {
    const storage = memoryStorage();
    storage.setItem(TUTORIAL_LAB_STORAGE_KEY, '0');
    expect(resolveTutorialLabState({ search: '?tutAuto=1&tutFreeze=1400', storage })).toMatchObject({ enabled: false, auto: false, freezeMs: null });
    expect(resolveTutorialLabState({ search: '?lab=daily&lab=tutorial&tutAuto=1&tutFreeze=1400', storage })).toMatchObject({ enabled: true, auto: true, freezeMs: 1400 });
    expect(resolveTutorialLabState({ search: '?tutFreeze=-3', storage }).freezeMs).toBeNull();
  });

  test('a throwing storage never breaks boot', () => {
    const broken: TutorialStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveTutorialLabState({ search: '?lab=tutorial', storage: broken, session: broken })).toMatchObject({ enabled: true, tabDone: false });
    expect(() => enableTutorialLab(broken, broken)).not.toThrow();
  });

  test('the phone unlock turns the lab on and forgets the done mark', () => {
    const storage = memoryStorage();
    const session = memoryStorage();
    markTutorialTabDone(session);
    enableTutorialLab(storage, session);
    expect(resolveTutorialLabState({ search: '', storage, session })).toMatchObject({ enabled: true, tabDone: false });
  });
});

describe('when the tutorial replaces the gate-first boot', () => {
  const base = { lab: ON, gateRuns: true, gateWouldBlock: true, accountReturnPending: false };
  test('only with the lab on, in a blocked browser tab, once per tab, with nothing account-shaped on the URL', () => {
    expect(shouldStartBrowserTutorial(base)).toBe(true);
    expect(shouldStartBrowserTutorial({ ...base, lab: { enabled: false, tabDone: false } })).toBe(false);
    expect(shouldStartBrowserTutorial({ ...base, lab: { enabled: true, tabDone: true } })).toBe(false);
    expect(shouldStartBrowserTutorial({ ...base, gateRuns: false })).toBe(false);
    // The installed app (gate resolves at once) never sees it.
    expect(shouldStartBrowserTutorial({ ...base, gateWouldBlock: false })).toBe(false);
    // An OAuth callback / ?notice= / ?accountAction= keeps the gate first (a tab never exchanges a callback).
    expect(shouldStartBrowserTutorial({ ...base, accountReturnPending: true })).toBe(false);
  });

  test('the sandbox URL is a Level Preview route (no session, no writes) and keeps the visitor\'s params', () => {
    const search = buildTutorialSandboxSearch('?lab=tutorial&utm=x');
    expect(isLegacyLevelPreviewRoute(search)).toBe(true);
    expect(resolveLegacyLevelPreviewLevel(search)).toBe(TUTORIAL_PREVIEW_LEVEL);
    const params = new URLSearchParams(search);
    expect(params.get('seed')).toBe(String(TUTORIAL_SEED));
    expect(params.get('lab')).toBe('tutorial');
    expect(params.get('utm')).toBe('x');
    expect(new URLSearchParams(buildTutorialSandboxSearch('?previewLevel=9&mazeSeed=3')).get('previewLevel')).toBe('9');
    expect(new URLSearchParams(buildTutorialSandboxSearch('?previewLevel=9&mazeSeed=3')).has('seed')).toBe(false);
  });
});

describe('card button per platform (one button)', () => {
  test('a browser that can install opens its own sheet; iOS says Add to Home Screen; the rest show the steps', () => {
    expect(resolveTutorialInstallButton({ canPrompt: true, platform: 'android' })).toEqual({ label: TUTORIAL_CARD_COPY.install, action: 'prompt' });
    expect(resolveTutorialInstallButton({ canPrompt: true, platform: 'desktop-chromium' }).action).toBe('prompt');
    expect(resolveTutorialInstallButton({ canPrompt: false, platform: 'ios' })).toEqual({ label: TUTORIAL_CARD_COPY.addToHomeScreen, action: 'steps' });
    expect(resolveTutorialInstallButton({ canPrompt: false, platform: 'android' })).toEqual({ label: TUTORIAL_CARD_COPY.install, action: 'steps' });
    expect(resolveTutorialInstallButton({ canPrompt: false, platform: 'ios-in-app' }).action).toBe('steps');
    expect(resolveTutorialInstallButton({ canPrompt: false, platform: 'desktop-safari' }).action).toBe('steps');
  });

  test('the card keeps Zac\'s picked copy: three reasons, the account row included', () => {
    expect(TUTORIAL_CARD_COPY.kicker).toBe('Star reached');
    expect(TUTORIAL_CARD_COPY.title).toBe('That is Mazer.');
    expect(TUTORIAL_CARD_COPY.why).toHaveLength(3);
    expect(TUTORIAL_CARD_COPY.why).toContain('Progress follows your account');
  });
});

describe('ghost finger anchor', () => {
  const input = { viewportWidth: 1280, viewportHeight: 720, player: { x: 300, y: 200 }, unit: { x: 1, y: 0 }, reach: 60 };
  test('a phone swipes in the thumb zone', () => {
    expect(resolveTutorialHandAnchor({ ...input, coarsePointer: true })).toEqual({ x: 640, y: 720 * 0.68 });
  });
  test('a mouse/keyboard device swipes from the player down the route, not mid-screen', () => {
    const anchor = resolveTutorialHandAnchor({ ...input, coarsePointer: false });
    // The swipe starts at anchor - unit * reach / 2: exactly the player.
    expect(anchor.x - input.unit.x * input.reach * 0.5).toBe(input.player.x);
    expect(anchor.y - input.unit.y * input.reach * 0.5).toBe(input.player.y);
  });
});

describe('scene hold: the level never advances before install', () => {
  afterEach(() => resetBrowserTutorialHoldForTests());

  test('not started (installed app, returning player, ?lab=off): the scene finishes the level as before', () => {
    expect(isBrowserTutorialActive()).toBe(false);
    expect(holdBrowserTutorialAtGoal()).toBe(false);
  });

  test('on: every goal arrival is held, the hand-off fires once, a throwing listener still holds', () => {
    const listener = vi.fn(() => { throw new Error('overlay broke'); });
    startBrowserTutorialHold(listener);
    expect(isBrowserTutorialActive()).toBe(true);
    expect(holdBrowserTutorialAtGoal()).toBe(true);
    expect(holdBrowserTutorialAtGoal()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('MenuScene hides the pause menu level-jump rows while the tutorial runs (a visitor must not jump levels)', () => {
    const scene = readFileSync(resolve(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8');
    expect(scene).toContain("levelPreview: context === 'pause' && this.levelPreviewLevel !== null && !isBrowserTutorialActive()");
  });

  test('MenuScene asks the hold BEFORE recording the clear or building the next maze', () => {
    const scene = readFileSync(resolve(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8');
    const arrival = scene.indexOf('if (nextStep.reachedGoal && this.shards?.goalLocked !== true) {');
    expect(arrival).toBeGreaterThan(0);
    const hold = scene.indexOf('holdBrowserTutorialAtGoal()', arrival);
    expect(hold).toBeGreaterThan(arrival);
    expect(hold).toBeLessThan(scene.indexOf("this.recordMazeCycleCompletion('play')", arrival));
    expect(hold).toBeLessThan(scene.indexOf('this.schedulePlayResetReturn()', arrival));
  });
});

describe('boot wiring keeps MAZER-PWA-007', () => {
  const main = readFileSync(resolve(__dirname, '../../src/boot/main.ts'), 'utf8');
  test('the tutorial decision is made before the gate, and the gate still runs before any account step', () => {
    const prep = main.indexOf('prepareBrowserTutorialBoot(window');
    const gate = main.indexOf('await runMazerInstallGate(document');
    expect(prep).toBeGreaterThan(0);
    expect(prep).toBeLessThan(gate);
    expect(main).toMatch(/if \(installGateRuns && !browserTutorial\.start\) \{/);
    expect(main).toMatch(/accountReturnPending: oauthCallbackRequested \|\| authReturnNotice !== null \|\| accountAction !== null/);
  });
});

describe('ghost finger yields to every sheet', () => {
  test('draws only in play with no overlay; Settings, Guide, Pause and the rest hide it', () => {
    expect(shouldShowTutorialHand({ mode: 'play', overlay: 'none' })).toBe(true);
    expect(shouldShowTutorialHand({ mode: 'play' })).toBe(true);
    for (const overlay of ['options', 'pause', 'auth', 'confirm-progression-reset', 'leaderboard', 'mode-select']) {
      expect(shouldShowTutorialHand({ mode: 'play', overlay })).toBe(false);
    }
    expect(shouldShowTutorialHand({ mode: 'menu', overlay: 'none' })).toBe(false);
  });

  test('the overlay frame loop asks the helper and the scene view carries the overlay field', () => {
    const src = readFileSync(resolve(__dirname, '../../src/render/browserTutorialOverlay.ts'), 'utf8');
    expect(src).toMatch(/if \(s && shouldShowTutorialHand\(s\) && s\.maze/);
    expect(src).toMatch(/interface SceneLike \{\s+mode\?: string;\s+overlay\?: string;/);
  });
});
