// Star ratings in the play scene (picks CCBB, 2026-12-18): the presenter counts accepted moves, rates the first goal
// arrival, keeps the best record, shows the "Level N" + stars card (auto-hides, no tap) and the pause line. Plus source
// pins: the scene builds it only while the stars switch is on (on by default, `?stars=off`), counts a move only on an accepted step, and the card draws the stars row.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { LegacyInFlowNoticeHost } from '../../src/legacy-runtime/legacyInFlowNoticeHost';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { LEVEL_STARS_CARD_MS, LEVEL_STARS_NOTICE_KEY, LevelStarsPresenter } from '../../src/render/levelStarsPresenter';
import { createLevelStarsStore, levelStarsStorageKey } from '../../src/legacy-runtime/legacyLevelStarsStore';
import { createLegacyLevelStarsAccountSync } from '../../src/legacy-runtime/legacyLevelStarsSync';
import type { LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport';
import type { LevelStarsLineProps } from '../../src/ui/stars/levelStarsLine';
import type { InFlowNoticeProps } from '../../src/ui/notice/inFlowNotice';

const fakeNotices = () => {
  const shown: { key: string; props: InFlowNoticeProps }[] = [];
  const closed: (string | undefined)[] = [];
  const hidden: boolean[] = [];
  const host: LegacyInFlowNoticeHost = {
    show: (key, props) => { shown.push({ key, props }); },
    close: (key) => { closed.push(key); },
    isOpen: () => false,
    setHidden: (h) => { hidden.push(h); },
    destroy: () => undefined
  } as LegacyInFlowNoticeHost;
  return { host, shown, closed, hidden };
};

const memoryStorage = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};

// A straight corridor: par 6 from (1,0) to (7,0) (no wrap: both end columns are walls).
const corridor = {
  width: 9,
  height: 1,
  grid: [[false, true, true, true, true, true, true, true, false]],
  start: { x: 1, y: 0 },
  goal: { x: 7, y: 0 }
} as unknown as LegacyMazeSnapshot;

const header = { height: 844, hudHeight: 64, hudTop: 0, safeArea: 0, sizeScale: 1, width: 390 };
const flush = () => new Promise((r) => setTimeout(r, 0));

const build = () => {
  const notices = fakeNotices();
  const lines: LevelStarsLineProps[] = [];
  const visible: boolean[] = [];
  const presenter = new LevelStarsPresenter({
    notices: notices.host,
    resolveSync: () => null,
    loadLine: async () => ({
      mountLevelStarsLine: (props: LevelStarsLineProps) => {
        lines.push(props);
        return {
          update: (p: LevelStarsLineProps) => { lines.push(p); },
          setVisible: (v: boolean) => { visible.push(v); },
          destroy: () => undefined
        } as never;
      }
    })
  });
  const storage = memoryStorage();
  const install = (level = 13) => presenter.install({
    level,
    maze: corridor,
    keys: [],
    storage,
    scope: 'guest',
    account: { snapshot: null, preview: false }
  });
  return { presenter, notices, lines, visible, install };
};

describe('LevelStarsPresenter', () => {
  test('par from the real moves, the count, the rating, and the card "Level N" + stars that auto-hides', () => {
    const { presenter, notices, install } = build();
    install(13);
    expect(presenter.describe().par).toBe(6);
    for (let i = 0; i < 8; i += 1) presenter.step();
    const result = presenter.complete(false);
    expect(result).toEqual({ level: 13, moves: 8, par: 6, stars: 2 });
    expect(notices.shown).toHaveLength(1);
    const card = notices.shown[0]!;
    expect(card.key).toBe(LEVEL_STARS_NOTICE_KEY);
    expect(card.props.title).toBe('Level 13');
    expect(card.props.heading).toBe('Nice route');
    expect(card.props.headingStars).toBe(2);
    expect(card.props.body).toBe('8 moves · best route 6 · ★★★ at 7');
    expect(card.props.autoDismissMs).toBe(LEVEL_STARS_CARD_MS);
    // No tap: no action button on the card.
    expect((card.props as { action?: unknown }).action).toBeUndefined();
    // Only the first goal arrival rates; later moves do not count.
    presenter.step();
    expect(presenter.complete(false)).toBeNull();
    expect(presenter.describe().total).toBe(2);
  });

  test('the best record is kept: a worse run does not lower it; restart starts the count over', () => {
    const { presenter, install } = build();
    install(5);
    for (let i = 0; i < 6; i += 1) presenter.step();
    expect(presenter.complete(true)!.stars).toBe(3);
    install(5);
    presenter.step();
    presenter.restart();
    expect(presenter.describe().moves).toBe(0);
    for (let i = 0; i < 20; i += 1) presenter.step();
    expect(presenter.complete(true)!.stars).toBe(1);
    expect(presenter.describe().total).toBe(3);
  });

  test('the next level\'s first move closes the last card; overlays hide it without closing', () => {
    const { presenter, notices, install } = build();
    install(2);
    presenter.step();
    expect(notices.closed).toContain(LEVEL_STARS_NOTICE_KEY);
    presenter.frame({ header, pauseView: false, overlayUp: true, reducedMotion: false });
    expect(notices.hidden.at(-1)).toBe(true);
  });

  test('a board with no route gets no rating and no card', () => {
    const { presenter, notices } = build();
    presenter.install({
      level: 3,
      maze: { ...corridor, grid: [[false, true, false, true, true, true, true, true, false]] } as LegacyMazeSnapshot,
      keys: [],
      storage: null,
      scope: 'guest',
      account: { snapshot: null, preview: false }
    });
    presenter.step();
    expect(presenter.complete(false)).toBeNull();
    expect(notices.shown).toHaveLength(0);
  });

  test('the pause line loads lazily, shows only on the pause screen, short form at 359 px', async () => {
    const { presenter, lines, visible, install } = build();
    install(13);
    presenter.frame({ header, pauseView: true, overlayUp: true, reducedMotion: false });
    await flush();
    presenter.frame({ header, pauseView: true, overlayUp: true, reducedMotion: false });
    expect(presenter.describe().lineVisible).toBe(true);
    expect(lines.at(-1)!.short).toBe(false);
    presenter.frame({ header: { ...header, width: 359 }, pauseView: true, overlayUp: true, reducedMotion: false });
    expect(lines.at(-1)!.short).toBe(true);
    presenter.frame({ header, pauseView: false, overlayUp: false, reducedMotion: false });
    expect(visible.at(-1)).toBe(false);
    expect(presenter.describe().lineVisible).toBe(false);
  });
});

describe('source pins', () => {
  const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');

  test('MenuScene builds the presenter only while the stars switch is on and counts only accepted moves', () => {
    const scene = read('src/scenes/MenuScene.ts');
    expect(scene).toContain('this.levelStars = resolveLevelStarsEnabled(runtimeSearch) ? new LevelStarsPresenter() : null;');
    expect(scene).toContain('this.levelStars?.step();');
    expect(scene).toContain('this.levelStars?.complete(this.prefersLegacyReducedMotion()) ?? null;');
    expect(scene).toContain('this.levelStars?.restart();');
    expect(scene).toContain('this.levelStars?.destroy();');
  });

  test('the notice card draws the stars row with a spoken label', () => {
    const notice = read('src/ui/notice/inFlowNotice.ts');
    expect(notice).toContain("starsRow.setAttribute('role', 'img')");
    expect(notice).toContain('of 3 stars');
  });
});

describe('pause line fit (390 px overlap with the pause "?" control, 2026-12-18)', () => {
  // Minimal fake document: the long form is 172 px wide, the short form 99 px (measured in Chrome at 390 / 320).
  const fakeDoc = () => {
    const make = (tag: string): Record<string, unknown> => {
      const el: Record<string, unknown> & { children: Record<string, unknown>[]; attrs: Map<string, string> } = {
        tagName: tag, className: '', textContent: '', children: [], attrs: new Map(), dataset: {}, style: {}, isConnected: false
      } as never;
      const classes = new Set<string>();
      el.classList = { toggle: (n: string, on: boolean) => { if (on) classes.add(n); else classes.delete(n); }, contains: (n: string) => classes.has(n) };
      el.setAttribute = (k: string, v: string) => { el.attrs.set(k, v); };
      el.getAttribute = (k: string) => el.attrs.get(k) ?? null;
      el.append = (...c: Record<string, unknown>[]) => { el.children.push(...c); };
      el.replaceChildren = (...c: Record<string, unknown>[]) => { el.children.splice(0, el.children.length, ...c); };
      el.remove = () => undefined;
      el.getBoundingClientRect = () => {
        const left = Number.parseInt(String((el.style as Record<string, string>).left ?? '0'), 10);
        return { right: left + (classes.has('is-short') ? 99 : 172) };
      };
      return el;
    };
    const body = make('body');
    body.append = (root: Record<string, unknown>) => { root.isConnected = true; };
    return { createElement: make, body } as unknown as Document;
  };
  const base: LevelStarsLineProps = { level: 5, best: 3, total: 3, short: false, label: 'x', leftPx: 39, topPx: 13, heightPx: 36 };
  const text = (el: HTMLElement) => (el as unknown as { children: { textContent: string }[] }).children.map((c) => c.textContent).join(' ');

  test('the long form falls back to the short form when it would cross the pause controls', async () => {
    const { mountLevelStarsLine } = await import('../../src/ui/stars/levelStarsLine');
    const line = mountLevelStarsLine({ ...base, maxRightPx: 187 }, fakeDoc());
    expect(text(line.element)).toContain('L5');
    expect(text(line.element)).not.toContain('best');
    line.update({ ...base, maxRightPx: 400 });
    expect(text(line.element)).toContain('Level 5');
    expect(text(line.element)).toContain('best');
  });

  test('the presenter keeps the line left of the centre, where the pause controls begin', async () => {
    const { presenter, lines, install } = build();
    install(13);
    presenter.frame({ header, pauseView: true, overlayUp: true, reducedMotion: false });
    await flush();
    presenter.frame({ header, pauseView: true, overlayUp: true, reducedMotion: false });
    expect(lines.at(-1)!.maxRightPx).toBe(187);
  });
});

describe('the account function is not applied yet (default on for everyone, quiet fallback)', () => {
  test.each(['PGRST202', '42883', '28000', '22023'])('error %s: the sync stops quietly, the local rating, card and total still work', async (code) => {
    const calls: string[] = [];
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name) => { calls.push(name); return { data: null, error: { code, message: 'function does not exist' } }; }
    };
    let sync: ReturnType<typeof createLegacyLevelStarsAccountSync> | null = null;
    const notices = fakeNotices();
    const presenter = new LevelStarsPresenter({
      notices: notices.host,
      resolveSync: (input) => {
        sync = createLegacyLevelStarsAccountSync({
          userId: 'abc',
          transport,
          store: input.store,
          scheduler: { clearTimeout: () => undefined, now: () => 0, setTimeout: (callback) => { void Promise.resolve().then(callback); return 1; } }
        });
        return sync;
      },
      loadLine: async () => { throw new Error('no line'); }
    });
    const storage = memoryStorage();
    presenter.install({ level: 13, maze: corridor, keys: [], storage, scope: 'user:abc', account: { snapshot: null, preview: false } });
    await flush();
    await flush();
    expect(calls.length).toBeGreaterThan(0);
    expect(sync!.stoppedBy).not.toBeNull();
    for (let i = 0; i < 6; i += 1) presenter.step();
    expect(presenter.complete(true)).toEqual({ level: 13, moves: 6, par: 6, stars: 3 });
    expect(notices.shown).toHaveLength(1);
    expect(notices.shown[0]!.props.headingStars).toBe(3);
    expect(presenter.describe().total).toBe(3);
    expect(createLevelStarsStore(storage, 'user:abc').read().get(13)).toEqual({ stars: 3, bestMoves: 6, par: 6 });
  });
});

describe('sign-in: the guest stars move to the account when the presenter installs under the account scope', () => {
  test('best per level, the guest slot ends empty, the pause line total counts them, and a later reinstall changes nothing', () => {
    const storage = memoryStorage();
    createLevelStarsStore(storage, 'guest').merge([[3, { stars: 3, bestMoves: 7, par: 7 }], [13, { stars: 1, bestMoves: 40, par: 6 }]]);
    createLevelStarsStore(storage, 'user:abc').merge([[13, { stars: 2, bestMoves: 9, par: 6 }]]);
    const notices = fakeNotices();
    const presenter = new LevelStarsPresenter({ notices: notices.host, resolveSync: () => null, loadLine: async () => { throw new Error('no line'); } });
    presenter.install({ level: 13, maze: corridor, keys: [], storage, scope: 'user:abc', account: { snapshot: null, preview: false } });
    const account = createLevelStarsStore(storage, 'user:abc').read();
    expect(account.get(3)).toEqual({ stars: 3, bestMoves: 7, par: 7 });
    expect(account.get(13)).toEqual({ stars: 2, bestMoves: 9, par: 6 });
    expect(createLevelStarsStore(storage, 'guest').read().size).toBe(0);
    expect(presenter.describe().total).toBe(5);
    const before = storage.getItem(levelStarsStorageKey('user:abc'));
    presenter.install({ level: 14, maze: corridor, keys: [], storage, scope: 'user:abc', account: { snapshot: null, preview: false } });
    expect(storage.getItem(levelStarsStorageKey('user:abc'))).toBe(before);
  });

  test('a guest install never moves anything', () => {
    const storage = memoryStorage();
    createLevelStarsStore(storage, 'guest').merge([[3, { stars: 3, bestMoves: 7, par: 7 }]]);
    const presenter = new LevelStarsPresenter({ notices: fakeNotices().host, resolveSync: () => null });
    presenter.install({ level: 3, maze: corridor, keys: [], storage, scope: 'guest', account: { snapshot: null, preview: false } });
    expect(createLevelStarsStore(storage, 'guest').read().size).toBe(1);
  });
});
