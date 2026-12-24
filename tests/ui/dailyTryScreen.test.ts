import { describe, expect, it, vi } from 'vitest';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';
import { createDailyTryScreen, dailyTimedOutView, resolveDailyTryScreenView } from '../../src/ui/daily/dailyTryScreen';

// Lane DAILY-CLIENT (2026-12-20): the daily screen with the server on. Pins: Enter first, then the running try on the
// server's clock, then Try Again with "-5" and the shared claim coin; notices are calm banners (never the error tone);
// a try whose time ran out is shown as ended with Try Again. Small DOM stand-in (no jsdom in this repo).
interface FakeNode {
  tag: string; attrs: Record<string, string>; className: string; textContent: string; children: FakeNode[]; innerHTML: string;
  dataset: Record<string, string>; listeners: Record<string, Array<(e: unknown) => void>>; disabled?: boolean; type?: string;
}
const makeNode = (tag: string): FakeNode & Record<string, unknown> => {
  const node: FakeNode & Record<string, unknown> = {
    addEventListener: (name: string, fn: (e: unknown) => void) => { (node.listeners[name] ??= []).push(fn); },
    append: (...kids: Array<FakeNode | string>) => { for (const k of kids) node.children.push(typeof k === 'string' ? { ...makeNode('#text'), textContent: k } : k); },
    appendChild: (kid: FakeNode) => { node.children.push(kid); return kid; },
    attrs: {}, children: [], className: '', dataset: {}, innerHTML: '', listeners: {},
    classList: { add: (...names: string[]) => { node.className = [node.className, ...names].filter(Boolean).join(' '); } },
    setAttribute: (name: string, value: string) => { node.attrs[name] = value; },
    tag, textContent: ''
  };
  return node;
};
const doc = { createElement: makeNode, createElementNS: (_: string, tag: string) => makeNode(tag) } as unknown as Document;
const walk = (node: FakeNode): FakeNode[] => [node, ...node.children.flatMap(walk)];
const text = (root: FakeNode): string => walk(root).map((n) => n.textContent).filter(Boolean).join(' | ');

const snap = (patch: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: null, board: null, busy: false, day: '2026-12-20', dayStatus: 'none', last: null, localReason: null,
  mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0, triesUsed: 0, tryNo: null, tryStatus: null,
  ...patch
});
const ATTEMPT = { day: '2026-12-20', deadlineMs: 600_000, retriesLeft: 3, retryCost: 5, salt: '', serverNowMs: 0, startedAtMs: 0, triesUsed: 1, tryNo: 1, tryStatus: 'started' as const };
const ENDED = snap({ best: { moves: 61, serverMs: 52_300 }, dayStatus: 'finished', triesUsed: 1, tryNo: 1, tryStatus: 'finished' });

const render = (s: DailyTrySnapshot, remainingMs: number | null = null, dev = true) => {
  const handlers = { onDone: vi.fn(), onEnter: vi.fn(), onRetry: vi.fn(), onSample: vi.fn() };
  const root = createDailyTryScreen({ dateLabel: 'Dec 20', dev, doc, handlers, remainingMs, snapshot: s, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
  const action = (name: string): FakeNode | undefined => walk(root).find((n) => n.dataset.dailyAction === name);
  return { action, handlers, root };
};

describe('daily try screen', () => {
  it('views: loading, enter, running, ended', () => {
    expect(resolveDailyTryScreenView(snap({ mode: 'loading' }))).toBe('loading');
    expect(resolveDailyTryScreenView(snap())).toBe('enter');
    expect(resolveDailyTryScreenView(snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' }))).toBe('running');
    expect(resolveDailyTryScreenView(ENDED)).toBe('ended');
  });

  it('enter view: the free-try hint, the balance and ONE Enter button that calls onEnter', () => {
    const { action, handlers, root } = render(snap());
    expect(text(root)).toContain('Your first try today is free.');
    expect(text(root)).toContain('You have 40 coins');
    const enter = action('enter')!;
    expect(enter.attrs['aria-label']).toBe('Enter');
    for (const fn of enter.listeners.click ?? []) fn({});
    expect(handlers.onEnter).toHaveBeenCalledTimes(1);
    expect(action('retry')).toBeUndefined();
  });

  it('running view: the try number and the time left, with the timer marker the mount ticks', () => {
    const { root } = render(snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' }), 125_000);
    expect(text(root)).toContain('Try 1 of 4');
    const timer = walk(root).find((n) => n.dataset.dailyTimeLeft !== undefined)!;
    expect(timer.textContent).toBe('Time left 2:05');
    expect(timer.attrs.role).toBe('timer');
  });

  it('a production build has no sample buttons and says the play screen comes later', () => {
    const { action, root } = render(snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' }), 1000, false);
    expect(action('sample-fast')).toBeUndefined();
    expect(text(root)).toContain('The daily play screen comes in a later update.');
  });

  it('ended view: the best time, Try Again with -5 and the shared claim coin, then Done', () => {
    const { action, root } = render(ENDED);
    expect(text(root)).toContain('Best today');
    const retry = action('retry')!;
    expect(retry.attrs['aria-label']).toBe('Try Again for 5 coins');
    const cost = walk(retry).find((n) => n.className === 'mazer-daily__cost')!;
    expect(cost.innerHTML).toContain('mzs-coin');
    expect(text(cost)).toContain('-5');
    expect(action('done')).toBeDefined();
  });

  it('a time that ran out shows the ended view with Try Again, not a clock at 0:00', () => {
    const running = snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' });
    expect(dailyTimedOutView(running, 0)).toMatchObject({ attempt: null, tryStatus: 'rejected' });
    expect(dailyTimedOutView(running, 5)).toBe(running);
    const { action, root } = render(running, 0);
    expect(action('retry')).toBeDefined();
    expect(text(root)).not.toContain('Time left 0:00');
  });

  it('every notice is a calm banner, never the error tone', () => {
    for (const kind of ['network', 'not-enough-coins', 'retry-cap', 'stale', 'account', 'unavailable'] as const) {
      const { root } = render({ ...ENDED, notice: { kind, spendable: 3 } });
      const banners = walk(root).filter((n) => n.dataset.dailyNote !== undefined);
      expect(banners.length).toBeGreaterThan(0);
      expect(walk(root).some((n) => /error/.test(n.className) || n.dataset.tone === 'error')).toBe(false);
    }
  });

  it('the live rank says "Right now"; no own row says the board lists usernames', () => {
    const board = { day: '2026-12-20', finishers: 11, self: { moves: 61, rank: 5, rankEligible: true, serverMs: 52_300 }, settled: false };
    expect(text(render({ ...ENDED, board }).root)).toContain('Right now you are 5th of 11');
    expect(text(render({ ...ENDED, board: { ...board, self: null } }).root)).toContain('Today’s board lists players with a username.');
  });
});
