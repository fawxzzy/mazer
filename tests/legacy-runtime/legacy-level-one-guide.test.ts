/**
 * Level 1 redo presenter, option C (Zac's pick 2026-12-18): the wordless guide replaces the
 * text hint by default (build default flipped to the pick on 2026-12-20, Zac R4); `?level1=today` brings the text hint back. Account rule: the "seen" mark is the account control-hint record (both input classes) and the
 * guide never writes a device key; with no record it is an in-memory mark for the page only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LEGACY_CONTROL_HINT_CLASSES } from '../../src/legacy-runtime/legacyControlHint.ts';
import { setLegacyFirstTimeHintListener } from '../../src/legacy-runtime/legacyFirstTimeHintSignal.ts';
import {
  setLegacyControlHintRecordProvider,
  type LegacyControlHintRecord
} from '../../src/legacy-runtime/legacyControlHintRecordBridge.ts';
import { LEGACY_LEVEL_ONE_GUIDE_ELEMENT_ID } from '../../src/render/legacyLevelOneGuide.ts';
import { LEGACY_CONTROL_HINT_ELEMENT_ID, installLegacyControlHint } from '../../src/render/legacyControlHintOverlay.ts';

interface FakeNode {
  id: string;
  textContent: string;
  style: Record<string, string> & { setProperty?: (k: string, v: string) => void };
  children: FakeNode[];
  attrs: Map<string, string>;
  tag: string;
  setAttribute(k: string, v: string): void;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  remove(): void;
}

const ROUTE = Array.from({ length: 14 }, (_, i) => ({ x: 1 + i, y: 2 }));

const makePage = (search: string, desktop = false) => {
  const stored = new Map<string, string>();
  const writes: string[] = [];
  const body: FakeNode[] = [];
  const head: FakeNode[] = [];
  let now = 0;
  let tick: () => void = () => undefined;
  const node = (tag: string): FakeNode => {
    const n: FakeNode = {
      tag, id: '', textContent: '', children: [], attrs: new Map(),
      style: { setProperty: (k: string, v: string) => { n.style[k] = v; } } as FakeNode['style'],
      setAttribute: (k, v) => { n.attrs.set(k, v); },
      append: (...nodes) => { n.children.push(...nodes); },
      replaceChildren: (...nodes) => { n.children = [...nodes]; },
      remove: () => {
        for (const list of [body, head]) { const at = list.indexOf(n); if (at >= 0) list.splice(at, 1); }
      }
    };
    return n;
  };
  const win = {
    location: { search },
    localStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => { writes.push(k); stored.set(k, v); },
      removeItem: (k: string) => { stored.delete(k); }
    },
    document: {
      body: { append: (n: FakeNode) => { body.push(n); } },
      head: { append: (n: FakeNode) => { head.push(n); } },
      getElementById: (id: string) => [...body, ...head].find((n) => n.id === id) ?? null,
      createElement: (tag: string) => node(tag),
      createElementNS: (_ns: string, tag: string) => node(tag)
    },
    navigator: desktop
      ? { maxTouchPoints: 0, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }
      : { maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (iPhone; Mobile)' },
    matchMedia: (q: string) => ({ matches: desktop ? /pointer: fine|hover: hover/.test(q) : /pointer: coarse/.test(q) }),
    performance: { now: () => now },
    requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
    setInterval: (fn: () => void) => { tick = fn; return 1; },
    clearInterval: () => undefined,
    setTimeout: (fn: () => void) => { fn(); return 1; },
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  };
  const scene = {
    mode: 'play',
    overlay: 'none',
    progressionState: { tracks: { player: { level: '1' } } },
    player: { ...ROUTE[0]! },
    maze: { grid: [[true]], goal: ROUTE.at(-1)!, solutionPath: ROUTE },
    boardTileLayer: { tileSize: 20, snappedOrigin: { x: 0, y: 0 } },
    boardZoomContainer: { getWorldTransformMatrix: () => ({ transformPoint: (x: number, y: number) => ({ x, y }) }) },
    resolveBoardTileBackingScale: () => 1,
    layout: { width: 400 }
  };
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400 }) };
  const dispose = installLegacyControlHint(win as never, { scene: { getScene: () => scene }, canvas } as never);
  /** Polls until the maze has held still and the start beat has passed. */
  const settle = (): void => {
    for (let i = 0; i < 8; i += 1) tick();
    now += 1500;
    tick();
  };
  const layer = (): FakeNode | undefined => body.find((n) => n.id === LEGACY_LEVEL_ONE_GUIDE_ELEMENT_ID);
  const walkTo = (index: number): void => { scene.player = { ...ROUTE[index]! }; tick(); };
  return { stored, writes, body, scene, dispose, tick, settle, layer, walkTo, hint: () => body.find((n) => n.id === LEGACY_CONTROL_HINT_ELEMENT_ID) };
};

const setRecord = () => {
  const seen = new Set<string>();
  const markSeen = vi.fn((cls: string) => { seen.add(cls); });
  const record = { isSeen: (cls: string) => seen.has(cls), markSeen } as unknown as LegacyControlHintRecord;
  setLegacyControlHintRecordProvider(() => record);
  return { seen, markSeen };
};

afterEach(() => { setLegacyControlHintRecordProvider(null as never); });

describe('the wordless guide replaces the text hint only behind the flag', () => {
  it('?level1=bend: a layer of chevrons, no text hint, no words', () => {
    const page = makePage('?level1=bend');
    page.settle();
    const layer = page.layer()!;
    expect(layer).toBeDefined();
    expect(layer.attrs.get('aria-hidden')).toBe('true');
    expect(layer.style.pointerEvents).toBe('none');
    expect(layer.children).toHaveLength(8);
    // No word anywhere in the layer: every descendant is an svg chevron with no text.
    const walk = (n: FakeNode): FakeNode[] => [n, ...n.children.flatMap(walk)];
    expect(walk(layer).every((n) => n.textContent === '')).toBe(true);
    expect(page.hint()).toBeUndefined();
    page.dispose();
    expect(page.layer()).toBeUndefined();
  });

  it('no flag, an unknown one, or a removed lab value: the guide (the build default is the pick)', () => {
    for (const search of ['', '?level1=nope', '?level1=guide', '?level1=fork']) {
      const page = makePage(search);
      page.settle();
      expect(page.layer()).toBeDefined();
      expect(page.hint()).toBeUndefined();
      page.dispose();
    }
  });

  it('?level1=today: the old text hint path, no guide layer', () => {
    const page = makePage('?level1=today');
    page.settle();
    expect(page.layer()).toBeUndefined();
    page.dispose();
  });

  it('turns each chevron towards the next tile (horizontal route: all point right)', () => {
    const page = makePage('?level1=bend');
    page.settle();
    const dots = page.layer()!.children;
    expect(dots.every((dot) => dot.style['--r'] === '-90deg')).toBe(true);
  });

  it('stays dark until the maze has held still, then lights ahead of the player only', () => {
    const page = makePage('?level1=bend');
    page.tick();
    page.tick();
    expect(page.layer()).toBeUndefined();
    page.settle();
    expect(page.layer()).toBeDefined();
  });
});

describe('seen = the account record, never a device key', () => {
  it('after four tiles walked it marks both input classes on the account record, then goes away', () => {
    const { markSeen, seen } = setRecord();
    const page = makePage('?level1=bend');
    page.settle();
    page.walkTo(2);
    expect(markSeen).not.toHaveBeenCalled();
    page.walkTo(4);
    expect([...seen].sort()).toEqual([...LEGACY_CONTROL_HINT_CLASSES].sort());
    expect(page.layer()).toBeUndefined();
    expect(page.writes).toEqual([]);
    page.walkTo(0);
    page.tick();
    expect(page.layer()).toBeUndefined();
  });

  it('standing still never counts as learning', () => {
    const { markSeen } = setRecord();
    const page = makePage('?level1=bend');
    page.settle();
    for (let i = 0; i < 20; i += 1) page.tick();
    expect(markSeen).not.toHaveBeenCalled();
    expect(page.layer()).toBeDefined();
  });

  it('an already-seen account (any class) shows nothing, with no walking at all', () => {
    const { seen } = setRecord();
    seen.add('touch');
    const page = makePage('?level1=bend');
    page.settle();
    expect(page.layer()).toBeUndefined();
    expect(page.writes).toEqual([]);
  });

  it('with no account record (preview, first-time system off) the mark is in memory and writes no device key', () => {
    const page = makePage('?level1=bend');
    page.settle();
    page.walkTo(5);
    expect(page.layer()).toBeUndefined();
    page.walkTo(0);
    page.settle();
    expect(page.layer()).toBeUndefined();
    expect(page.writes).toEqual([]);
    expect(page.stored.has('mazer.tutorial.acks:device')).toBe(false);
  });

  it('only on level 1 in play with no overlay', () => {
    setRecord();
    const page = makePage('?level1=bend');
    page.scene.progressionState.tracks.player.level = '2';
    page.settle();
    expect(page.layer()).toBeUndefined();
    page.scene.progressionState.tracks.player.level = '1';
    page.scene.overlay = 'pause';
    page.settle();
    expect(page.layer()).toBeUndefined();
  });

  it('a level-1 player in a Daily try (the scene plays level 100) gets no guide and no text hint (se10, 2026-12-28)', () => {
    setRecord();
    const page = makePage('?level1=bend');
    // MenuScene#resolveLegacyPlayedLevel: the Daily's level while a try runs, the player's own level otherwise.
    Object.assign(page.scene, { resolveLegacyPlayedLevel: () => '100' });
    page.settle();
    expect(page.layer()).toBeUndefined();
    expect(page.hint()).toBeUndefined();
    Object.assign(page.scene, { resolveLegacyPlayedLevel: () => '1' });
    page.settle();
    expect(page.layer()).toBeDefined();
  });

  it('a player off the route gets no light pointing the wrong way', () => {
    setRecord();
    const page = makePage('?level1=bend');
    page.settle();
    page.scene.player = { x: 3, y: 5 };
    page.tick();
    page.tick();
    expect(page.layer()?.children.length ?? 0).toBe(0);
  });
});

describe('migration safety with the default on (no flag in the URL)', () => {
  it('a player who already saw the old hint (account marker set) gets no guide on level 1', () => {
    const { seen } = setRecord();
    seen.add('touch');
    const page = makePage('');
    page.settle();
    expect(page.layer()).toBeUndefined();
    expect(page.hint()).toBeUndefined();
    expect(page.writes).toEqual([]);
  });

  it('a player past level 1 (saved progress) gets no guide on any later level', () => {
    setRecord();
    for (const level of ['2', '3', '17', '600']) {
      const page = makePage('');
      page.scene.progressionState.tracks.player.level = level;
      page.settle();
      expect(page.layer()).toBeUndefined();
      page.dispose();
    }
  });

  it('a brand-new player (no marker, level 1) gets the guide and nothing is written to the device', () => {
    setRecord();
    const page = makePage('');
    page.settle();
    expect(page.layer()).toBeDefined();
    expect(page.writes).toEqual([]);
  });
});

describe('C stays wordless: the guide never sends the text card ack', () => {
  it('walking the guide to learned never emits the control-hint-dismissed signal (no "Reach these" ring under C)', () => {
    const heard = vi.fn();
    const unregister = setLegacyFirstTimeHintListener(heard);
    try {
      setRecord();
      const page = makePage('?level1=bend');
      page.settle();
      page.walkTo(5);
      expect(page.layer()).toBeUndefined();
      page.dispose();
      expect(heard).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
});
