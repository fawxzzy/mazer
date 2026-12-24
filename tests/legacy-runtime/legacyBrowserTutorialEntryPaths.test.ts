// Entry-path matrix for the browser-tab tutorial (2026-12-24, lane "new-player landing").
//
// Symptom that started it: a clean-profile visit to a bare `/` of the live site landed in a maze (the address bar read
// `/?previewLevel=5&seed=7`) with no title screen and no streak badge. Measured root cause: not a bug and not an automation
// artifact. A clean browser profile IS a first-time visitor, and since 2026-12-20 (Zac's pick R3) a first-time visitor in a
// browser tab plays the tutorial maze (look B) before the Install screen. The maze is the Level Preview sandbox at level-5
// logic (TUTORIAL_PREVIEW_LEVEL, seed 7): the sandbox has no account, so there is no title screen and no streak badge by design.
//
// These tests drive the real `prepareBrowserTutorialBoot` (not just the pure helpers) with a fake window for every way a
// player can arrive, so the decision and its side effects stay pinned: who gets the tutorial, what is written (nothing),
// and that the visitor's own URL comes back at the clear. Real-browser counterpart (chromium + webkit, phone emulation,
// `?forceInstallGate=1` on a dev server because localhost skips the gate) is in the PR body.
import { beforeEach, describe, expect, test, vi } from 'vitest';

const surface = vi.hoisted(() => ({ standalone: false }));

vi.mock('../../src/boot/installSurface', async () => {
  const actual = await vi.importActual<typeof import('../../src/boot/installSurface')>('../../src/boot/installSurface');
  return {
    ...actual,
    getInstallSurfaceState: () => actual.resolveInstallSurfaceState({
      standalone: surface.standalone,
      installed: false,
      canPrompt: false,
      platform: 'ios'
    })
  };
});

import { prepareBrowserTutorialBoot } from '../../src/boot/browserTutorialBoot';
import {
  TUTORIAL_LAB_STORAGE_KEY,
  TUTORIAL_PREVIEW_LEVEL,
  TUTORIAL_SAVED_PROGRESS_KEY,
  TUTORIAL_SEED,
  TUTORIAL_TAB_DONE_KEY
} from '../../src/legacy-runtime/legacyBrowserTutorialLab';
import { isLegacyLevelPreviewRoute, resolveLegacyLevelPreviewLevel } from '../../src/legacy-runtime/legacyLevelPreview';

const ORIGIN = 'https://mazer.example';

const memoryStorage = (seed: Record<string, string> = {}) => {
  const data = new Map<string, string>(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => { data.delete(key); },
    setItem: (key: string, value: string) => { data.set(key, value); }
  };
};

interface Visit {
  readonly path: string;
  readonly local?: Record<string, string>;
  readonly session?: Record<string, string>;
  readonly gateRuns?: boolean;
  readonly accountReturnPending?: boolean;
}

const visit = (input: Visit) => {
  const local = memoryStorage(input.local);
  const session = memoryStorage(input.session);
  let href = `${ORIGIN}${input.path}`;
  const replaced: string[] = [];
  const win = {
    localStorage: local,
    sessionStorage: session,
    get location() {
      const url = new URL(href);
      return { href, search: url.search, pathname: url.pathname, hash: url.hash };
    },
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        href = new URL(url, href).href;
        replaced.push(url);
      }
    }
  };
  const boot = prepareBrowserTutorialBoot(win as unknown as Window, {
    gateRuns: input.gateRuns ?? true,
    accountReturnPending: input.accountReturnPending ?? false
  });
  return { boot, local, session, replaced, url: () => new URL(href) };
};

beforeEach(() => {
  surface.standalone = false;
});

describe('who plays the tutorial on arrival (browser tab, gate runs)', () => {
  test('a bare `/` from a clean profile starts it: sandbox URL, nothing stored, no account step', () => {
    const v = visit({ path: '/' });
    expect(v.boot.start).toBe(true);
    const url = v.url();
    expect(url.pathname).toBe('/');
    expect(url.searchParams.get('previewLevel')).toBe(String(TUTORIAL_PREVIEW_LEVEL));
    expect(url.searchParams.get('seed')).toBe(String(TUTORIAL_SEED));
    // The route is the no-write Level Preview sandbox: no account bootstrap, no auth client, so no title screen or streak badge.
    expect(isLegacyLevelPreviewRoute(url.search)).toBe(true);
    expect(resolveLegacyLevelPreviewLevel(url.search)).toBe(TUTORIAL_PREVIEW_LEVEL);
    expect(v.local.data.size).toBe(0);
    expect(v.session.data.size).toBe(0);
  });

  test('`/?x=1` and a path with a hash keep the visitor\'s own parts and add only the sandbox pair', () => {
    const v = visit({ path: '/?x=1#top' });
    expect(v.boot.start).toBe(true);
    const url = v.url();
    expect(url.searchParams.get('x')).toBe('1');
    expect(url.hash).toBe('#top');
    expect(url.searchParams.get('previewLevel')).toBe(String(TUTORIAL_PREVIEW_LEVEL));
    expect(v.replaced).toHaveLength(1);
  });

  test('reloading mid-tutorial (the address bar still holds the sandbox pair) plays it again, same URL', () => {
    const v = visit({ path: `/?previewLevel=${TUTORIAL_PREVIEW_LEVEL}&seed=${TUTORIAL_SEED}` });
    expect(v.boot.start).toBe(true);
    expect(v.url().search).toBe(`?previewLevel=${TUTORIAL_PREVIEW_LEVEL}&seed=${TUTORIAL_SEED}`);
  });

  test('the clear marks only THIS tab done and puts the visitor\'s URL back', () => {
    const v = visit({ path: '/?x=1' });
    v.boot.finish();
    expect(v.url().pathname + v.url().search).toBe('/?x=1');
    expect([...v.session.data.keys()]).toEqual([TUTORIAL_TAB_DONE_KEY]);
    expect(v.local.data.size).toBe(0);
  });

  test('the same tab after the clear goes straight to the gate (no second tutorial)', () => {
    const v = visit({ path: '/', session: { [TUTORIAL_TAB_DONE_KEY]: '1' } });
    expect(v.boot.start).toBe(false);
    expect(v.replaced).toHaveLength(0);
  });
});

describe('who never gets it (the page keeps its gate-first boot and its own URL)', () => {
  test.each([
    ['a returning player (saved progress on this device)', { path: '/', local: { [TUTORIAL_SAVED_PROGRESS_KEY]: '{"tracks":{"player":{"level":3}}}' } }],
    ['?lab=off', { path: '/?lab=off' }],
    ['a remembered off switch', { path: '/', local: { [TUTORIAL_LAB_STORAGE_KEY]: '0' } }],
    ['an account hand-back on the URL (OAuth callback, ?notice=, ?accountAction=)', { path: '/?notice=expired', accountReturnPending: true }],
    ['local development (the gate does not run on localhost)', { path: '/', gateRuns: false }]
  ] as const)('%s', (_name, input: Visit) => {
    const v = visit(input);
    expect(v.boot.start).toBe(false);
    expect(v.replaced).toHaveLength(0);
    expect(v.url().search).toBe(new URL(`${ORIGIN}${input.path}`).search);
  });

  test('the installed app (standalone) never plays it and never has its URL rewritten', () => {
    surface.standalone = true;
    const v = visit({ path: '/' });
    expect(v.boot.start).toBe(false);
    expect(v.replaced).toHaveLength(0);
    expect(v.url().search).toBe('');
  });

  test('?lab=off written on this load is remembered, and nothing else is written', () => {
    const v = visit({ path: '/?lab=off' });
    expect([...v.local.data.entries()]).toEqual([[TUTORIAL_LAB_STORAGE_KEY, '0']]);
    expect(v.session.data.size).toBe(0);
  });
});
