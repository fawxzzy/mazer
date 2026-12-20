import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountDailyLab } from '../../src/ui/daily/dailyLabMount';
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
    attrs: {}, children: [], className: '', dataset: {}, listeners: {}, removed: false,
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
    const handle = mountDailyLab({ doc, loadShareSheet, now: () => NOW, onClose, readStreak: () => streak, view: 'top' });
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
      doc, loadShareSheet: async () => { throw new Error('offline'); }, now: () => NOW, onClose, readStreak: () => 2, view: 'top'
    });
    const share = walk(handle.layer as unknown as FakeNode).find((n) => n.dataset.dailyAction === 'share')!;
    click(share);
    await flush();
    expect(handle.isClosed()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});
