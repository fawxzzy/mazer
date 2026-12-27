import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';
import { createDailyTryScreen, createDailyUnavailableScreen, dailyTimedOutView, resolveDailyTryScreenView } from '../../src/ui/daily/dailyTryScreen';
import { DAILY_TRY_COPY } from '../../src/ui/daily/dailyTryCopy';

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

const render = (s: DailyTrySnapshot, remainingMs: number | null = null, dev = true, playSlot: unknown = null, withShare = false) => {
  const handlers = { onDone: vi.fn(), onEnter: vi.fn(), onRetry: vi.fn(), onSample: vi.fn(), ...(withShare ? { onShare: vi.fn() } : {}) };
  const root = createDailyTryScreen({ dateLabel: 'Dec 20', dev, doc, handlers, playSlot: playSlot as HTMLElement | null, remainingMs, snapshot: s, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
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

  it('a production build has no sample buttons and holds the play scene instead of a "comes later" line', () => {
    const play = makeNode('div');
    play.dataset.dailyPlay = '';
    const { action, root } = render(snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' }), 1000, false, play);
    expect(action('sample-fast')).toBeUndefined();
    expect(text(root)).not.toMatch(/later update/);
    expect(walk(root)).toContain(play);
  });

  it('DEV keeps the sample shortcuts next to the play scene', () => {
    const play = makeNode('div');
    const { action, root } = render(snap({ attempt: ATTEMPT, triesUsed: 1, tryNo: 1, tryStatus: 'started' }), 1000, true, play);
    expect(action('sample-fast')).toBeDefined();
    expect(walk(root)).toContain(play);
  });

  it('ended view with a rank: the Place ring is the share button (gold in the top 100), a ring without a handler is not a button', () => {
    const board = { day: '2026-12-20', finishers: 1310, self: { moves: 61, rank: 7, rankEligible: true, serverMs: 52_300 }, settled: false };
    const { action, handlers, root } = render({ ...ENDED, board, streak: 3 }, null, false, null, true);
    const share = action('share')!;
    expect(share.tag).toBe('button');
    expect(share.attrs['aria-label']).toBe('Share your result');
    expect(text(root)).toContain('Tap the picture to share');
    for (const fn of share.listeners.click ?? []) fn({});
    expect(handlers.onShare).toHaveBeenCalledTimes(1);
    const ring = walk(root).find((n) => n.attrs['aria-label'] === 'Place 7 of 1310');
    expect(ring).toBeDefined();
    const plain = render({ ...ENDED, board }, null, false, null, false);
    expect(plain.action('share')).toBeUndefined();
    expect(walk(plain.root).some((n) => n.attrs['aria-label'] === 'Place 7 of 1310')).toBe(true);
  });

  describe('"Hold this place to earn N coins" and when it pays (Zac 2026-12-24; payout time: live audit 2026-12-26)', () => {
    const withSelf = (self: { rank: number | null; rankEligible: boolean }, settled = false) => ({
      day: '2026-12-20', finishers: 1310, self: { moves: 61, serverMs: 52_300, ...self }, settled
    });
    const holdLine = (board: ReturnType<typeof withSelf>): string | undefined => (
      text(render({ ...ENDED, board }, null, false, null, true).root).match(/Hold this place[^.]*?coins?/)?.[0]
    );

    it('shows the band coins for a rank-eligible player in a paid band, one line, after the place line', () => {
      expect(holdLine(withSelf({ rank: 1, rankEligible: true }))).toBe('Hold this place to earn 50 coins');
      expect(holdLine(withSelf({ rank: 3, rankEligible: true }))).toBe('Hold this place to earn 30 coins');
      expect(holdLine(withSelf({ rank: 7, rankEligible: true }))).toBe('Hold this place to earn 20 coins');
      expect(holdLine(withSelf({ rank: 100, rankEligible: true }))).toBe('Hold this place to earn 10 coins');
      const t = text(render({ ...ENDED, board: withSelf({ rank: 7, rankEligible: true }) }, null, false, null, true).root);
      expect(t.indexOf('Right now you are 7th')).toBeGreaterThanOrEqual(0);
      expect(t.indexOf('Hold this place')).toBeGreaterThan(t.indexOf('Right now you are 7th'));
      expect(t.match(/Hold this place/g)).toHaveLength(1);
      expect(t).toContain('Places lock at 03:10 UTC after the day ends; the coins are yours the next time you open the Daily.');
      expect(t).not.toContain('00:00 UTC');
    });

    it('never shows when the account is not rank-eligible, outside the paid places, unranked or the day is settled', () => {
      expect(holdLine(withSelf({ rank: 1, rankEligible: false }))).toBeUndefined();
      expect(holdLine(withSelf({ rank: 101, rankEligible: true }))).toBeUndefined();
      expect(holdLine(withSelf({ rank: 412, rankEligible: true }))).toBeUndefined();
      expect(holdLine(withSelf({ rank: null, rankEligible: true }))).toBeUndefined();
      expect(holdLine(withSelf({ rank: 5, rankEligible: true }, true))).toBeUndefined();
    });
  });

  it('no own rank: no ring and no share button', () => {
    const board = { day: '2026-12-20', finishers: 11, self: null, settled: false };
    const { action, root } = render({ ...ENDED, board }, null, false, null, true);
    expect(action('share')).toBeUndefined();
    expect(walk(root).some((n) => /^Place \d+ of|^Top \d+ percent/.test(n.attrs['aria-label'] ?? ''))).toBe(false);
  });

  it('the unavailable screen is calm, has one Back button and shows no result', () => {
    const onBack = vi.fn();
    const root = createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, onBack, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    expect(root.dataset.dailyView).toBe('unavailable');
    expect(text(root)).toContain('The daily maze is not open yet');
    expect(text(root)).not.toMatch(/Best today|Place|moves/);
    const back = walk(root).find((n) => n.dataset.dailyAction === 'done')!;
    for (const fn of back.listeners.click ?? []) fn({});
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  // Review 2026-12-25: a signed-out player is asked to sign in, never told the Daily is closed.
  it('the unavailable screen by reason: sign-in and session ask to sign in, offline says so, closed is "not open yet"', () => {
    const make = (kind?: 'sign-in' | 'session' | 'offline' | 'closed', onSignIn?: () => void, extra: { signInBusy?: boolean; notice?: string | null } = {}) =>
      createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, onBack: vi.fn(), ...(kind ? { kind } : {}), ...(onSignIn ? { onSignIn } : {}), ...extra, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    const guest = make('sign-in', vi.fn());
    expect(guest.dataset.dailyReason).toBe('sign-in');
    expect(text(guest)).toContain('Sign in to play the Daily');
    expect(text(guest)).not.toMatch(/not open yet|Come back soon/);
    expect(walk(guest).find((n) => n.dataset.dailyAction === 'sign-in')!.disabled).toBeFalsy();
    const session = make('session', vi.fn());
    expect(text(session)).toContain('Your session ended');
    expect(walk(session).some((n) => n.dataset.dailyAction === 'sign-in')).toBe(true);
    const offline = make('offline', vi.fn());
    expect(text(offline)).toContain('Can’t reach the daily maze');
    expect(walk(offline).some((n) => n.dataset.dailyAction === 'sign-in')).toBe(false);
    const closed = make(undefined, vi.fn());
    expect(closed.dataset.dailyReason).toBe('closed');
    expect(text(closed)).toContain('The daily maze is not open yet');
    expect(walk(closed).some((n) => n.dataset.dailyAction === 'sign-in')).toBe(false);
    // No handler wired: no dead button, Back stays.
    const bare = make('sign-in');
    expect(walk(bare).some((n) => n.dataset.dailyAction === 'sign-in')).toBe(false);
    expect(walk(bare).some((n) => n.dataset.dailyAction === 'done')).toBe(true);
  });

  it('showBack false leaves out the own Back button (the lab frame has one)', () => {
    const root = createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, kind: 'sign-in', onBack: vi.fn(), onSignIn: vi.fn(), showBack: false, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    expect(walk(root).some((n) => n.dataset.dailyAction === 'done')).toBe(false);
    expect(walk(root).some((n) => n.dataset.dailyAction === 'sign-in')).toBe(true);
  });

  it('the Sign in button calls its handler, shows "Opening sign-in" and is disabled while busy, and a notice is an info banner', () => {
    const onSignIn = vi.fn();
    const idle = createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, kind: 'sign-in', onBack: vi.fn(), onSignIn, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    for (const fn of walk(idle).find((n) => n.dataset.dailyAction === 'sign-in')!.listeners.click ?? []) fn({});
    expect(onSignIn).toHaveBeenCalledTimes(1);
    const busy = createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, kind: 'sign-in', onBack: vi.fn(), onSignIn, signInBusy: true, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    const button = walk(busy).find((n) => n.dataset.dailyAction === 'sign-in')!;
    expect(button.disabled).toBe(true);
    expect(text(busy)).toContain('Opening sign-in');
    const failed = createDailyUnavailableScreen({ dateLabel: 'Dec 20', doc, kind: 'sign-in', notice: 'Sign-in is unavailable right now.', onBack: vi.fn(), onSignIn, weekdayLabel: 'Sunday' }) as unknown as FakeNode;
    const note = walk(failed).find((n) => n.dataset.dailyNote === 'sign-in-failed')!;
    expect(text(note)).toContain('Sign-in is unavailable right now.');
    expect(note.dataset.tone).toBe('info');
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

  it('the live rank says "Right now"; an unplaced finisher gets the line for WHY (live audit 2026-12-26)', () => {
    const ranked = { hasUsername: true, moves: 61, rank: 5, rankEligible: true, serverMs: 52_300 };
    const board = { day: '2026-12-20', finishers: 11, self: ranked, settled: false };
    const unranked = (self: typeof ranked | null): string => {
      const nodes = walk(render({ ...ENDED, board: { ...board, self } }).root).filter((n) => n.className.includes('mazer-daily__unlisted'));
      expect(nodes).toHaveLength(1);
      return text(nodes[0]!);
    };
    const all = text(render({ ...ENDED, board }).root);
    expect(all).toContain('Right now you are 5th of 11');
    expect(all).not.toContain('not on today’s board');
    // No username: the board lists names, and Profile is where one is chosen.
    expect(unranked({ ...ranked, hasUsername: false, rank: null, rankEligible: false })).toBe(DAILY_TRY_COPY.unrankedNoName);
    // A username but still not listed (new / unconfirmed account, name added after the try): never "lists players with a username".
    const named = unranked({ ...ranked, rank: null, rankEligible: false });
    expect(named).toBe(DAILY_TRY_COPY.unrankedNamed);
    expect(named).not.toContain('lists players with a username');
    expect(named).toContain('7 days');
    // The board answered without a self row: the neutral named line, not a claim about a missing username.
    expect(unranked(null)).toBe(DAILY_TRY_COPY.unrankedNamed);
  });
});

describe('the Try Again help row is a full touch target', () => {
  it('its summary row is at least 44 px tall (audit 2026-12-25: it was 32 px)', () => {
    const css = readFileSync(resolve(__dirname, '../../src/ui/daily/dailyScreen.css'), 'utf8');
    const rule = css.match(/\.mazer-daily__help-title\s*\{([^}]*)\}/u)?.[1] ?? '';
    expect(rule).toMatch(/min-height:\s*var\(--mazer-token-touch-target-min,\s*44px\)/u);
    expect(rule).not.toMatch(/min-height:\s*\d+px/u);
  });
});
