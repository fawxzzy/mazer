import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDailyStubServer } from '../../src/legacy-runtime/dailyStubServer';
import { createDailyTrySession } from '../../src/legacy-runtime/dailyTrySession';
import { DAILY_LAB_SAMPLE_TAG, DAILY_LAB_SERVER_TAG, DAILY_LAB_STUB_TAG, mountDailyLab } from '../../src/ui/daily/dailyLabMount';
import type { createDailyPlayView, DailyPlayViewOptions } from '../../src/ui/daily/dailyPlayView';
import type { ShareCardModel } from '../../src/ui/shareCard/shareCardModel';

// Picks D4-A + D1-A (2026-12-20): tapping the result picture opens the ONE shared share sheet with the daily card in it
// (no daily-only Share button), and the streak on the screen is the menu badge's own number. The real-browser pass is
// in the PR; this pins the wiring with a small DOM stand-in (no jsdom in this repo).
interface FakeNode {
  tag: string; attrs: Record<string, string>; className: string; textContent: string; children: FakeNode[];
  dataset: Record<string, string>; listeners: Record<string, Array<(e: unknown) => void>>; type?: string; disabled?: boolean;
  scrollTop: number; removed: boolean;
}
const makeNode = (tag: string): FakeNode & Record<string, unknown> => {
  const node: FakeNode & Record<string, unknown> = {
    addEventListener: (name: string, fn: (e: unknown) => void) => { (node.listeners[name] ??= []).push(fn); },
    append: (...kids: FakeNode[]) => { node.children.push(...kids); },
    attrs: {}, children: [], className: '', dataset: {}, innerHTML: '', listeners: {}, removed: false,
    classList: { add: (...names: string[]) => { node.className = [node.className, ...names].filter(Boolean).join(' '); } },
    querySelector: (selector: string) => (selector === '[data-daily-time-left]'
      ? walk(node).find((n) => n !== node && n.dataset.dailyTimeLeft !== undefined) ?? null
      : null),
    remove: () => { node.removed = true; },
    replaceChildren: (...kids: FakeNode[]) => { node.children = [...kids]; },
    scrollTop: 0,
    setAttribute: (name: string, value: string) => { node.attrs[name] = value; },
    tag, textContent: ''
  };
  return node;
};
const fakeDoc = (): Document => ({
  body: makeNode('body'), createElement: makeNode, createElementNS: (_: string, tag: string) => makeNode(tag)
}) as unknown as Document;
const walk = (node: FakeNode): FakeNode[] => [node, ...node.children.flatMap(walk)];
const click = (node: FakeNode): void => { for (const fn of node.listeners.click ?? []) fn({}); };
const flush = async (): Promise<void> => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

const NOW = Date.UTC(2026, 11, 20, 15, 0, 0);

describe('daily lab mount: results, share through the shared sheet', () => {
  let doc: Document;
  beforeEach(() => {
    doc = fakeDoc();
    vi.stubGlobal('document', doc);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const setup = (streak: number | null) => {
    const mounted: Array<{ card: ShareCardModel; closed: boolean }> = [];
    const loadShareSheet = vi.fn(async () => ({
      mountShareSheet: (card: ShareCardModel) => {
        const entry = { card, closed: false };
        mounted.push(entry);
        return { close: () => { entry.closed = true; } } as never;
      }
    }));
    const onClose = vi.fn();
    const handle = mountDailyLab({ allowSample: true, doc, loadShareSheet, now: () => NOW, onClose, readStreak: () => streak, view: 'top' });
    const all = (): FakeNode[] => walk(handle.layer as unknown as FakeNode);
    const action = (name: string): FakeNode => all().find((n) => n.dataset.dailyAction === name)!;
    return { action, all, handle, loadShareSheet, mounted, onClose };
  };

  it('has ONE picture button (share) and ONE Done button: no daily-only Share button, no Top 100 board, no start view', () => {
    const { action, all } = setup(3);
    expect(action('share').tag).toBe('button');
    expect(action('share').attrs['aria-label']).toBe('Share your result');
    expect(all().filter((n) => n.dataset.dailyAction === 'share')).toHaveLength(1);
    expect(all().filter((n) => n.dataset.dailyAction === 'done')).toHaveLength(1);
    const words = all().map((n) => n.textContent).join(' | ');
    expect(words).not.toMatch(/Top 100|Start|Play today/);
    expect(words).toContain('Tap the picture to share');
    expect(all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('results');
  });

  it('tapping the picture opens the shared share sheet with the daily card (once, even on a double tap)', async () => {
    const { action, loadShareSheet, mounted } = setup(3);
    click(action('share'));
    click(action('share'));
    await flush();
    expect(loadShareSheet).toHaveBeenCalledTimes(1);
    expect(mounted).toHaveLength(1);
    expect(mounted[0]!.card).toMatchObject({ gold: true, ringBig: '#7', title: 'Daily maze' });
    expect(mounted[0]!.card.dots).toEqual({ label: '3-day streak', lit: 3, total: 7 });
    expect(mounted[0]!.card.text).toContain('Mazer Daily');
  });

  it('the streak on the card is the badge streak; none known means no streak row', async () => {
    const withStreak = setup(5);
    expect(withStreak.all().some((n) => n.textContent === '5-day streak')).toBe(true);
    const none = setup(null);
    expect(none.all().some((n) => /streak/i.test(n.textContent))).toBe(false);
    click(none.action('share'));
    await flush();
    expect(none.mounted[0]!.card.dots).toBeNull();
  });

  it('Done leaves and closes an open share sheet; closing the layer closes the sheet too', async () => {
    const a = setup(2);
    click(a.action('share'));
    await flush();
    click(a.action('done'));
    expect(a.onClose).toHaveBeenCalledTimes(1);
    expect(a.mounted[0]!.closed).toBe(true);
    expect(a.handle.isClosed()).toBe(true);
    const b = setup(2);
    click(b.action('share'));
    await flush();
    b.handle.close();
    expect(b.mounted[0]!.closed).toBe(true);
  });

  it('a share-sheet chunk that fails to load leaves the results screen alone', async () => {
    const onClose = vi.fn();
    const handle = mountDailyLab({
      allowSample: true, doc, loadShareSheet: async () => { throw new Error('offline'); }, now: () => NOW, onClose, readStreak: () => 2, view: 'top'
    });
    const share = walk(handle.layer as unknown as FakeNode).find((n) => n.dataset.dailyAction === 'share')!;
    click(share);
    await flush();
    expect(handle.isClosed()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});

// Lane DAILY-CLIENT (2026-12-20): with the `dailyServer` flag on, the same layer shows Enter / Try Again from the server
// session; a session that fell back (SQL not applied, guest) shows the sample screen exactly as before.
describe('daily lab mount: server mode (flag dailyServer)', () => {
  let doc: Document;
  beforeEach(() => {
    doc = fakeDoc();
    vi.stubGlobal('document', doc);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  /** A stand-in play view (no canvas in the fake DOM): records phases and lets the test "finish" the board. */
  const stubPlay = () => {
    const created: Array<{ options: DailyPlayViewOptions; element: FakeNode; phases: string[]; destroyed: boolean; finished: boolean; focused: number; locked: boolean }> = [];
    const create = ((options: DailyPlayViewOptions) => {
      const entry = { destroyed: false, element: makeNode('div') as FakeNode, finished: false, focused: 0, locked: false, options, phases: [] as string[] };
      entry.element.dataset.dailyPlay = '';
      created.push(entry);
      return {
        controller: { finished: () => entry.finished, setLocked: (on: boolean) => { entry.locked = on; } },
        destroy: () => { entry.destroyed = true; },
        element: entry.element,
        fit: () => undefined,
        focus: () => { entry.focused += 1; },
        setPhase: (phase: string) => { entry.phases.push(phase); }
      };
    }) as unknown as typeof createDailyPlayView;
    return { create, created };
  };

  const mount = async (stubOptions: Parameters<typeof createDailyStubServer>[0], stub = true, extra: { allowSample?: boolean; redo?: boolean; signIn?: () => Promise<string | null> } = {}) => {
    let clock = NOW;
    const play = stubPlay();
    const session = createDailyTrySession({ now: () => clock, transport: createDailyStubServer({ now: () => clock, ...stubOptions }) });
    await session.load();
    const ticks: Array<() => void> = [];
    const cleared: unknown[] = [];
    const handle = mountDailyLab({
      allowSample: true, ...extra, createPlayView: play.create, doc, now: () => clock, onClose: vi.fn(), readStreak: () => 2, view: 'top',
      server: { clearInterval: (id) => { cleared.push(id); }, dev: true, session, setInterval: (run) => { ticks.push(run); return 7; }, stub }
    });
    const all = (): FakeNode[] => walk(handle.layer as unknown as FakeNode);
    const action = (name: string): FakeNode | undefined => all().find((n) => n.dataset.dailyAction === name);
    const tag = (): string => all().find((n) => n.className === 'mazer-daily-lab__tag')?.textContent ?? '';
    return { action, advance: (ms: number) => { clock += ms; }, all, cleared, handle, play, session, tag, ticks };
  };

  describe('flag dailyRedo (Zac playtest 2026-12-28)', () => {
    it('one tap = the try: no Enter screen, the board in the Endless look, no lab bar', async () => {
      const m = await mount({ preset: 'fresh' }, true, { redo: true });
      await flush();
      expect(m.session.snapshot().attempt).not.toBeNull();
      expect(m.action('enter')).toBeUndefined();
      expect(m.all().some((n) => n.dataset.dailyView !== undefined)).toBe(false);
      expect(m.all().some((n) => n.className === 'mazer-daily-lab__bar')).toBe(false);
      expect(m.play.created).toHaveLength(1);
      expect(m.play.created[0]!.options.look).toBe('endless');
      expect(m.all()).toContain(m.play.created[0]!.element);
      expect(m.all().some((n) => n.dataset.dailyRedoPopup !== undefined)).toBe(false);
    });
    it('the finish freezes the same board under ONE popup: result, Share, "Pay 5 to try again", Return home', async () => {
      const m = await mount({ preset: 'fresh' }, true, { redo: true });
      await flush();
      const view = m.play.created[0]!;
      const attempt = m.session.snapshot().attempt!;
      const { buildDailyMaze, solveDailyMaze } = await import('../../src/legacy-runtime/dailyMazeCore');
      const route = solveDailyMaze(buildDailyMaze(attempt.day, attempt.salt))!;
      m.advance(40_000);
      view.finished = true;
      view.options.onFinish(route, 40_000);
      await flush();
      const popups = m.all().filter((n) => n.dataset.dailyRedoPopup !== undefined);
      expect(popups).toHaveLength(1);
      expect(view.destroyed).toBe(false);
      expect(view.locked).toBe(true);
      expect(m.all()).toContain(view.element);
      expect(m.action('share')).toBeDefined();
      expect(m.action('retry')!.textContent).toBe('Pay 5 to try again');
      expect(m.action('return-home')!.textContent).toBe('Return home');
      click(m.action('retry')!);
      await flush();
      expect(m.session.snapshot().tryNo).toBe(2);
      expect(m.play.created).toHaveLength(2);
      expect(view.destroyed).toBe(true);
    });
    it('Return home closes the layer', async () => {
      const m = await mount({ preset: 'fresh' }, true, { redo: true });
      await flush();
      click(m.action('home')!);
      expect(m.handle.isClosed()).toBe(true);
    });
    it('a guest still gets the shipped sign-in screen (redo only takes a server session)', async () => {
      const m = await mount({ guest: true }, true, { allowSample: false, redo: true, signIn: async () => null });
      await flush();
      expect(m.play.created).toHaveLength(0);
      expect(m.all().some((n) => n.dataset.dailyRedo !== undefined)).toBe(false);
    });
  });

  it('shows Enter with the fake-server tag and no sample State row', async () => {
    const m = await mount({ preset: 'fresh' });
    expect(m.tag()).toBe(DAILY_LAB_STUB_TAG);
    expect(m.action('enter')).toBeDefined();
    expect(m.all().some((n) => n.attrs['aria-label'] === 'State')).toBe(false);
    expect(m.all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('enter');
  });

  it('Enter re-renders into the running try; the tick updates the time left and closes it when time runs out', async () => {
    const m = await mount({ preset: 'fresh' });
    click(m.action('enter')!);
    await flush();
    expect(m.all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('running');
    m.advance(1000);
    m.ticks[0]!();
    const timer = m.all().find((n) => n.dataset.dailyTimeLeft !== undefined)!;
    expect(timer.textContent).toMatch(/^Time left \d+:\d\d$/);
    m.advance(60 * 60_000);
    m.ticks[0]!();
    expect(m.all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('ended');
    expect(m.action('retry')).toBeDefined();
  });

  it('the running try holds ONE persistent play view across re-renders; the sample route finish still works in DEV', async () => {
    const m = await mount({ preset: 'fresh' });
    click(m.action('enter')!);
    await flush();
    expect(m.play.created).toHaveLength(1);
    const first = m.play.created[0]!;
    expect(walk(m.handle.layer as unknown as FakeNode)).toContain(first.element);
    expect(first.phases.at(-1)).toBe('playing');
    expect(first.focused).toBe(1);
    // A tick-driven or snapshot re-render keeps the same view (no new board, no reset).
    m.advance(1000);
    m.ticks[0]!();
    click(m.action('sample-fast')!);
    await flush();
    expect(m.play.created).toHaveLength(1);
    expect(m.all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('ended');
    expect(first.destroyed).toBe(true);
  });

  it('reaching the goal hands the move list and the client time to the session', async () => {
    const m = await mount({ preset: 'fresh' });
    click(m.action('enter')!);
    await flush();
    const entry = m.play.created[0]!;
    const submit = vi.spyOn(m.session, 'submit');
    entry.finished = true;
    entry.options.onFinish('RRDD', 4321);
    expect(submit).toHaveBeenCalledWith('RRDD', 4321);
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('a new try (Try Again) builds a fresh play view; the old one is destroyed', async () => {
    const m = await mount({ preset: 'fresh' });
    click(m.action('enter')!);
    await flush();
    click(m.action('sample-fast')!);
    await flush();
    click(m.action('retry')!);
    await flush();
    expect(m.play.created).toHaveLength(2);
    expect(m.play.created[0]!.destroyed).toBe(true);
    expect(m.play.created[1]!.destroyed).toBe(false);
  });

  it('closing the layer destroys the play view', async () => {
    const m = await mount({ preset: 'fresh' });
    click(m.action('enter')!);
    await flush();
    m.handle.close();
    expect(m.play.created[0]!.destroyed).toBe(true);
  });

  it('the live server tag when not the stub; close stops the tick', async () => {
    const m = await mount({ preset: 'ended' }, false);
    expect(m.tag()).toBe(DAILY_LAB_SERVER_TAG);
    m.handle.close();
    expect(m.cleared).toEqual([7]);
  });

  it('with the lab tools off (the daily is live) a fallen-back session shows "not open yet", never sample results, and no lab bar tools', async () => {
    const m = await mount({ absent: true }, true, { allowSample: false });
    expect(m.all().find((n) => n.dataset.dailyView)!.dataset.dailyView).toBe('unavailable');
    expect(m.action('share')).toBeUndefined();
    expect(m.all().some((n) => n.className === 'mazer-daily-lab__tag')).toBe(false);
    expect(m.all().some((n) => n.dataset.dailyLab === 'off')).toBe(false);
    expect(m.all().some((n) => n.dataset.dailyLab === 'back')).toBe(true);
    expect(m.all().map((n) => n.textContent).join(' ')).not.toMatch(/412th|7th|Lab preview/);
  });

  it('a session that fell back (functions absent) shows the sample screen exactly as before', async () => {
    const m = await mount({ absent: true }, true, { allowSample: true });
    expect(m.session.snapshot().mode).toBe('local');
    expect(m.tag()).toBe(DAILY_LAB_SAMPLE_TAG);
    expect(m.all().some((n) => n.attrs['aria-label'] === 'State')).toBe(true);
    expect(m.action('share')).toBeDefined();
    expect(m.action('enter')).toBeUndefined();
  });

  // Review 2026-12-25 (P1, P2): the live Daily, with the lab tools off, for a guest and for the flag-off case.
  describe('allowSample off (the daily is live)', () => {
    const notSample = (m: { all: () => FakeNode[] }): void => {
      expect(m.all().some((n) => n.dataset.dailyAction === 'share')).toBe(false);
      expect(m.all().some((n) => n.className === 'mazer-daily-lab__tag')).toBe(false);
      expect(m.all().some((n) => n.attrs['aria-label'] === 'State')).toBe(false);
      expect(m.all().some((n) => n.dataset.dailyLab === 'off')).toBe(false);
      expect(m.all().map((n) => n.textContent).join(' ')).not.toMatch(/412th|7th|Lab preview/);
    };
    const words = (m: { all: () => FakeNode[] }): string => m.all().map((n) => n.textContent).join(' | ');
    const view = (m: { all: () => FakeNode[] }): FakeNode => m.all().find((n) => n.dataset.dailyView)!;
    const frameBack = (m: { all: () => FakeNode[] }): FakeNode | undefined => m.all().find((n) => n.dataset.dailyLab === 'back');

    it('a guest is asked to sign in, never told the Daily is "not open yet", and sees no sample data', async () => {
      const signIn = vi.fn(async () => null);
      const m = await mount({ guest: true }, true, { allowSample: false, signIn });
      expect(m.session.snapshot()).toMatchObject({ localReason: 'guest', mode: 'local' });
      expect(view(m).dataset.dailyView).toBe('unavailable');
      expect(view(m).dataset.dailyReason).toBe('sign-in');
      expect(words(m)).toContain('Sign in to play the Daily');
      expect(words(m)).not.toMatch(/not open yet|Come back soon/);
      expect(m.action('sign-in')).toBeDefined();
      // One Back on the screen: the frame's own (the card's duplicate is off).
      expect(frameBack(m)).toBeDefined();
      expect(m.action('done')).toBeUndefined();
      notSample(m);
      click(m.action('sign-in')!);
      expect(signIn).toHaveBeenCalledTimes(1);
    });

    it('the Sign in button waits while the hand-off starts, and a failure is one calm info line (never red), then it can be tried again', async () => {
      let finish: (notice: string | null) => void = () => undefined;
      const signIn = vi.fn(() => new Promise<string | null>((resolve) => { finish = resolve; }));
      const m = await mount({ guest: true }, true, { allowSample: false, signIn });
      click(m.action('sign-in')!);
      click(m.action('sign-in')!);
      expect(signIn).toHaveBeenCalledTimes(1);
      expect(m.action('sign-in')!.disabled).toBe(true);
      expect(words(m)).toContain('Opening sign-in');
      finish('Sign-in is unavailable right now. Try again in a minute.');
      await flush();
      expect(m.action('sign-in')!.disabled).toBe(false);
      const note = m.all().find((n) => n.dataset.dailyNote === 'sign-in-failed')!;
      expect(words(m)).toContain('Sign-in is unavailable right now');
      expect(note.dataset.tone).toBe('info');
      expect(m.all().some((n) => n.dataset.tone === 'error' || /error/.test(n.className))).toBe(false);
      click(m.action('sign-in')!);
      expect(signIn).toHaveBeenCalledTimes(2);
    });

    it('a sign-in call that throws still ends in a calm line and a usable button', async () => {
      const m = await mount({ guest: true }, true, { allowSample: false, signIn: async () => { throw new Error('boom'); } });
      click(m.action('sign-in')!);
      await flush();
      expect(m.action('sign-in')!.disabled).toBe(false);
      expect(words(m)).toContain('Sign-in could not start');
    });

    it('a guest with no sign-in wired still gets Back, no dead Sign in button', async () => {
      const m = await mount({ guest: true }, true, { allowSample: false });
      expect(m.action('sign-in')).toBeUndefined();
      expect(frameBack(m)).toBeDefined();
      expect(words(m)).toContain('Sign in to play the Daily');
    });

    it('Back leaves the guest screen', async () => {
      const m = await mount({ guest: true }, true, { allowSample: false, signIn: async () => null });
      click(frameBack(m)!);
      expect(m.handle.isClosed()).toBe(true);
    });

    it('?dailyServer=off (no server session at all) shows "not open yet", with no sign-in and no sample data', () => {
      const handle = mountDailyLab({ allowSample: false, doc, now: () => NOW, onClose: vi.fn(), readStreak: () => 2, signIn: async () => null, view: 'top' });
      const m = { all: (): FakeNode[] => walk(handle.layer as unknown as FakeNode) };
      expect(view(m).dataset.dailyView).toBe('unavailable');
      expect(view(m).dataset.dailyReason).toBe('closed');
      expect(words(m)).toContain('The daily maze is not open yet');
      expect(m.all().some((n) => n.dataset.dailyAction === 'sign-in')).toBe(false);
      notSample(m);
    });

    it('the mount default is safe: with no allowSample option a fallen-back session never shows sample results', async () => {
      const bare = mountDailyLab({ doc, now: () => NOW, onClose: vi.fn(), view: 'top' });
      const m = { all: (): FakeNode[] => walk(bare.layer as unknown as FakeNode) };
      expect(view(m).dataset.dailyView).toBe('unavailable');
      notSample(m);
      const stub = createDailyStubServer({ guest: true, now: () => NOW });
      const session = createDailyTrySession({ now: () => NOW, transport: stub });
      await session.load();
      const guest = mountDailyLab({ doc, now: () => NOW, onClose: vi.fn(), server: { dev: false, session, stub: true }, view: 'top' });
      const g = { all: (): FakeNode[] => walk(guest.layer as unknown as FakeNode) };
      expect(view(g).dataset.dailyReason).toBe('sign-in');
      notSample(g);
    });

    it('the sample screen appears only when a tester asks for it (allowSample true)', async () => {
      const m = await mount({ guest: true }, true, { allowSample: true });
      expect(m.tag()).toBe(DAILY_LAB_SAMPLE_TAG);
      expect(view(m).dataset.dailyView).toBe('results');
    });

    it('every fallback reason has words that match the live state (spot | reason | screen)', async () => {
      const stub = createDailyStubServer({ now: () => NOW, preset: 'fresh' });
      stub.dropNext(3);
      const session = createDailyTrySession({ now: () => NOW, transport: stub });
      await session.load();
      expect(session.snapshot().localReason).toBe('network');
      const handle = mountDailyLab({ allowSample: false, doc, now: () => NOW, onClose: vi.fn(), server: { dev: false, session, stub: true }, signIn: async () => null, view: 'top' });
      const offline = { all: (): FakeNode[] => walk(handle.layer as unknown as FakeNode) };
      expect(view(offline).dataset.dailyReason).toBe('offline');
      expect(words(offline)).toContain('Can’t reach the daily maze');
      expect(words(offline)).not.toMatch(/not open yet|Sign in/);
      expect(offline.all().some((n) => n.dataset.dailyAction === 'sign-in')).toBe(false);
      handle.close();
      const absent = await mount({ absent: true }, true, { allowSample: false });
      expect(absent.session.snapshot().localReason).toBe('unavailable');
      expect(view(absent).dataset.dailyReason).toBe('closed');
      expect(words(absent)).toContain('The daily maze is not open yet');
    });
  });
});
