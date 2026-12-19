import { describe, expect, it, vi } from 'vitest';
import { SHARE_CHIP_MIN_MS, SHARE_CHIP_MS, ShareResultPresenter } from '../../src/render/shareResultPresenter';
import type { ShareCardModel } from '../../src/ui/shareCard/shareCardModel';

// The presenter only reads width / height / start / goal from the maze (par is planned by the injected planner).
const maze = { goal: { x: 4, y: 4 }, height: 5, start: { x: 0, y: 0 }, width: 5 } as never;

const harness = (par = 8) => {
  const chips: { level: number; visible: boolean; destroyed: boolean; tap: () => void }[] = [];
  const sheets: { model: ShareCardModel; closed: boolean; onClose?: () => void }[] = [];
  const planPar = vi.fn(() => par);
  const presenter = new ShareResultPresenter({
    loadSheet: async () => ({
      mountShareChip: (level: number, onTap: () => void) => {
        const chip = { destroyed: false, level, tap: onTap, visible: false };
        chips.push(chip);
        return {
          destroy: () => { chip.destroyed = true; },
          element: {} as HTMLButtonElement,
          setVisible: (v: boolean) => { chip.visible = v; }
        };
      },
      mountShareSheet: (model: ShareCardModel, options?: { onClose?: () => void }) => {
        const sheet = { closed: false, model, onClose: options?.onClose };
        sheets.push(sheet);
        return { close: () => { sheet.closed = true; }, layer: {} as HTMLElement, ready: Promise.resolve() };
      }
    }),
    planPar: planPar as never
  });
  return { chips, planPar, presenter, sheets };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const clear = (p: ShareResultPresenter, level: number, moves: number, scope = 'guest', timeMs = 12_000) => {
  p.install({ keys: [], level, maze, scope });
  for (let i = 1; i <= moves; i += 1) p.step({ x: Math.min(4, i), y: 0 });
  p.complete({ stars: null, timeMs });
};

const next = (p: ShareResultPresenter, level: number) => p.install({ keys: [], level, maze, scope: 'guest' });

describe('ShareResultPresenter', () => {
  it('has no result until a level is cleared; the result holds level, moves and recorded time', () => {
    const { presenter } = harness();
    presenter.install({ keys: [], level: 3, maze, scope: 'guest' });
    presenter.step({ x: 1, y: 0 });
    expect(presenter.hasResult()).toBe(false);
    expect(presenter.cardModel()).toBeNull();
    presenter.step({ x: 2, y: 0 });
    presenter.complete({ stars: null, timeMs: 9_500 });
    expect(presenter.hasResult()).toBe(true);
    const card = presenter.cardModel()!;
    expect(card.title).toBe('Level 3');
    expect(card.movesText).toBe('2 moves');
    expect(card.timeText).toBe('0:09.5');
  });

  it('a restart zeroes the move count, steps after the clear are not counted', () => {
    const { presenter } = harness();
    presenter.install({ keys: [], level: 4, maze, scope: 'guest' });
    presenter.step({ x: 1, y: 0 });
    presenter.restart();
    presenter.step({ x: 1, y: 0 });
    presenter.complete({ stars: null, timeMs: 1_000 });
    presenter.step({ x: 2, y: 0 });
    expect(presenter.cardModel()!.movesText).toBe('1 move');
  });

  it('plans par lazily, once, and reuses the star rating when it exists', () => {
    const { planPar, presenter } = harness(2);
    clear(presenter, 5, 2);
    expect(planPar).not.toHaveBeenCalled();
    expect(presenter.cardModel()!.badge).toBe('Shortest route');
    presenter.cardModel();
    expect(planPar).toHaveBeenCalledTimes(1);
    presenter.install({ keys: [], level: 6, maze, scope: 'guest' });
    presenter.complete({ stars: { moves: 7, par: 7, stars: 3 }, timeMs: 1 });
    const rated = presenter.cardModel()!;
    expect(rated.movesText).toBe('7 moves');
    expect(rated.stars).toBe(3);
    expect(planPar).toHaveBeenCalledTimes(1);
  });

  it('drops the result when the account scope changes (no cross-account leak)', () => {
    const { presenter } = harness();
    clear(presenter, 7, 3, 'user:a');
    presenter.install({ keys: [], level: 8, maze, scope: 'user:a' });
    expect(presenter.hasResult()).toBe(true);
    presenter.install({ keys: [], level: 1, maze, scope: 'guest' });
    expect(presenter.hasResult()).toBe(false);
  });

  it('clear() (menu demo) keeps the last result for the menu row but records nothing new', () => {
    const { presenter } = harness();
    clear(presenter, 2, 1);
    presenter.clear();
    presenter.complete({ stars: null, timeMs: 1 });
    expect(presenter.describe().lastLevel).toBe(2);
  });

  it('the chip comes only after every 10th level', async () => {
    const { chips, presenter } = harness();
    for (const level of [9, 11, 19]) {
      clear(presenter, level, 1);
      presenter.frame({ nowMs: 0, overlayUp: false });
    }
    await flush();
    expect(chips).toHaveLength(0);
    clear(presenter, 10, 1);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    // Not on the cleared level's goal frame: only once the next level is in play.
    expect(chips).toHaveLength(0);
    next(presenter, 11);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    expect(chips.map((c) => c.level)).toEqual([10]);
  });

  it('the chip waits while a first-time tip or overlay is up, then fades after its visible time', async () => {
    const { chips, presenter } = harness();
    clear(presenter, 20, 1);
    next(presenter, 21);
    presenter.holdChip(true);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    expect(chips).toHaveLength(0);
    presenter.holdChip(false);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    presenter.frame({ nowMs: 16, overlayUp: false });
    expect(chips[0]!.visible).toBe(true);
    presenter.frame({ nowMs: 32, overlayUp: true });
    expect(chips[0]!.visible).toBe(false);
    // Time under an overlay is not spent: 100 s later the chip is back.
    presenter.frame({ nowMs: 100_000, overlayUp: false });
    expect(chips[0]!.visible).toBe(true);
    let now = 100_000;
    while (now < 100_000 + SHARE_CHIP_MS + 500) {
      now += 200;
      presenter.frame({ nowMs: now, overlayUp: false });
    }
    expect(chips[0]!.destroyed).toBe(true);
    expect(presenter.describe().chipLevel).toBeNull();
  });

  it('the chip waits, unspent, while the board builds or takes itself apart (no flash over the level intro)', async () => {
    const { chips, presenter } = harness();
    clear(presenter, 40, 1);
    next(presenter, 41);
    presenter.frame({ boardBusy: true, nowMs: 0, overlayUp: false });
    await flush();
    let now = 0;
    while (now < SHARE_CHIP_MS + 1_000) {
      now += 200;
      presenter.frame({ boardBusy: true, nowMs: now, overlayUp: false });
    }
    expect(chips.every((c) => !c.visible)).toBe(true);
    expect(presenter.describe().chipLevel).toBe(40);
    presenter.frame({ boardBusy: false, nowMs: now + 16, overlayUp: false });
    await flush();
    presenter.frame({ boardBusy: false, nowMs: now + 32, overlayUp: false });
    expect(chips.at(-1)!.visible).toBe(true);
  });

  it('a move hides the chip only after it was seen for the minimum time', async () => {
    const { chips, presenter } = harness();
    clear(presenter, 30, 1);
    presenter.install({ keys: [], level: 31, maze, scope: 'guest' });
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    presenter.frame({ nowMs: 16, overlayUp: false });
    presenter.step({ x: 1, y: 0 });
    expect(chips[0]!.destroyed).toBe(false);
    let now = 16;
    while (now < SHARE_CHIP_MIN_MS + 100) {
      now += 200;
      presenter.frame({ nowMs: now, overlayUp: false });
    }
    presenter.step({ x: 2, y: 0 });
    expect(chips[0]!.destroyed).toBe(true);
  });

  it('tapping the chip pauses the run and opens the sheet for the cleared level', async () => {
    const { chips, presenter, sheets } = harness();
    const onChipTap = vi.fn();
    presenter.onChipTap = onChipTap;
    clear(presenter, 10, 2);
    next(presenter, 11);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    chips[0]!.tap();
    await flush();
    expect(onChipTap).toHaveBeenCalledTimes(1);
    expect(chips[0]!.destroyed).toBe(true);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]!.model.title).toBe('Level 10');
    expect(presenter.isSheetOpen()).toBe(true);
  });

  it('open() opens one sheet at a time and nothing without a result', async () => {
    const { presenter, sheets } = harness();
    await expect(presenter.open()).resolves.toBe(false);
    clear(presenter, 12, 1);
    const first = presenter.open();
    await expect(presenter.open()).resolves.toBe(false);
    await expect(first).resolves.toBe(true);
    expect(sheets).toHaveLength(1);
    sheets[0]!.onClose?.();
    expect(presenter.isSheetOpen()).toBe(false);
    presenter.destroy();
    await expect(presenter.open()).resolves.toBe(false);
  });

  // Review-fix 2026-12-19 (PR #874 HOLD, P2): the chip must open the level it names.
  it('a clear that is not a 10th level spends a queued chip that never showed (no "Share level 10" opening L11)', async () => {
    const { chips, presenter, sheets } = harness();
    clear(presenter, 10, 1);
    next(presenter, 11);
    // An overlay is up the whole of L11, so the chip never shows; then L11 is cleared.
    presenter.frame({ nowMs: 0, overlayUp: true });
    await flush();
    clear(presenter, 11, 1);
    expect(presenter.describe().chipLevel).toBeNull();
    next(presenter, 12);
    presenter.frame({ nowMs: 16, overlayUp: false });
    await flush();
    expect(chips).toHaveLength(0);
    expect(presenter.needsFrame()).toBe(false);
    // The pause row still shares the latest clear.
    await presenter.open();
    expect(sheets[0]!.model.title).toBe('Level 11');
  });

  it('a clear destroys a chip that was mounted but hidden, and every chip tap opens the level on its label', async () => {
    const { chips, presenter, sheets } = harness();
    clear(presenter, 10, 1);
    next(presenter, 11);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    presenter.frame({ nowMs: 16, overlayUp: true });
    expect(chips[0]!.visible).toBe(false);
    clear(presenter, 11, 1);
    expect(chips[0]!.destroyed).toBe(true);
    // L20 queues a fresh chip whose tap opens L20.
    clear(presenter, 20, 1);
    next(presenter, 21);
    presenter.frame({ nowMs: 32, overlayUp: false });
    await flush();
    expect(chips.map((c) => c.level)).toEqual([10, 20]);
    chips[1]!.tap();
    await flush();
    expect(sheets.map((s) => s.model.title)).toEqual(['Level 20']);
  });

  it('needsFrame() is false while idle, so the scene skips frame() and its input object', async () => {
    const { presenter } = harness();
    expect(presenter.needsFrame()).toBe(false);
    clear(presenter, 9, 1);
    expect(presenter.needsFrame()).toBe(false);
    clear(presenter, 10, 1);
    expect(presenter.needsFrame()).toBe(true);
    next(presenter, 11);
    presenter.frame({ nowMs: 0, overlayUp: false });
    await flush();
    presenter.frame({ nowMs: 100, overlayUp: false });
    for (let t = 200; t <= SHARE_CHIP_MS + 600; t += 200) presenter.frame({ nowMs: t, overlayUp: false });
    expect(presenter.needsFrame()).toBe(false);
    presenter.destroy();
    expect(presenter.needsFrame()).toBe(false);
  });

  it('a sheet chunk that will not load dims the pause row for the session (no dead tap)', async () => {
    const presenter = new ShareResultPresenter({
      loadSheet: () => Promise.reject(new Error('chunk failed')),
      planPar: (() => 4) as never
    });
    presenter.install({ keys: [], level: 3, maze, scope: 'guest' });
    presenter.complete({ stars: null, timeMs: 1 });
    expect(presenter.shareAvailable()).toBe(true);
    await expect(presenter.open()).resolves.toBe(false);
    expect(presenter.hasResult()).toBe(true);
    expect(presenter.shareAvailable()).toBe(false);
  });
});
