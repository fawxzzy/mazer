import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { StreakBadgePresenter } from '../../src/render/streakBadgePresenter';
import type { StreakBadgeHandle, StreakBadgeProps } from '../../src/ui/streak/streakBadge';

const HEADER = { height: 844, hudHeight: 61, hudTop: 0, sizeScale: 0.78, titleReserveHeight: 46, titleX: 195, titleY: 31, width: 390 };

const fakeBadge = () => {
  const calls: string[] = [];
  const mounted: StreakBadgeProps[] = [];
  const updates: StreakBadgeProps[] = [];
  const handle: StreakBadgeHandle = {
    destroy: () => { calls.push('destroy'); },
    element: {} as HTMLElement,
    setVisible: (visible) => { calls.push(visible ? 'show' : 'hide'); },
    update: (props) => { updates.push(props); }
  };
  const loadBadge = vi.fn(async () => ({ mountStreakBadge: (props: StreakBadgeProps) => { mounted.push(props); return handle; } }));
  return { calls, loadBadge, mounted, updates };
};
const flush = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe('StreakBadgePresenter (lab, sample data)', () => {
  test('loads the chunk only once it is asked to show, mounts with the slot and the sample', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 7 }, { loadBadge: f.loadBadge });
    expect(f.loadBadge).not.toHaveBeenCalled();
    presenter.frame({ header: HEADER, visible: false });
    expect(f.loadBadge).not.toHaveBeenCalled();
    presenter.frame({ header: HEADER, visible: true });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(f.loadBadge).toHaveBeenCalledTimes(1);
    expect(f.mounted).toHaveLength(1);
    expect(f.mounted[0]).toMatchObject({ claimCoins: 3, claimReady: true, day: 7, slot: { height: 44, left: 33, top: 9 } });
  });

  test('tapping the coin only flips the screen: it is claimed once, nothing is paid or stored', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 7 }, { loadBadge: f.loadBadge });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    f.mounted[0]!.onClaim?.();
    f.mounted[0]!.onClaim?.();
    presenter.frame({ header: HEADER, visible: true });
    expect(f.updates.at(-1)?.claimReady).toBe(false);
    expect(presenter.describe()).toEqual({ claimReady: false, claims: 1, day: 7, shown: true });
  });

  test('hides when the menu title is not showing, shows again after; a destroyed presenter is inert', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: false, day: 0 }, { loadBadge: f.loadBadge });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    presenter.frame({ header: HEADER, visible: false });
    presenter.frame({ header: HEADER, visible: true });
    expect(f.calls).toEqual(['hide', 'show']);
    presenter.destroy();
    presenter.frame({ header: HEADER, visible: true });
    expect(f.calls.at(-1)).toBe('destroy');
    expect(f.updates).toHaveLength(1);
  });

  test('a chunk that will not load leaves the menu alone and tries again on a later frame', async () => {
    let fail = true;
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 3 }, {
      loadBadge: async () => {
        if (fail) throw new Error('offline');
        return f.loadBadge();
      }
    });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(presenter.describe().shown).toBe(false);
    fail = false;
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(f.mounted).toHaveLength(1);
  });
});

describe('streak badge wiring stays behind the lab switch', () => {
  const scene = readFileSync(resolve(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
  test('MenuScene builds the presenter only when the lab is on, and destroys it with the scene', () => {
    expect(scene).toMatch(/this\.streakBadge = streakLab\.enabled \? new StreakBadgePresenter\(streakLab\) : null;/);
    expect(scene).toContain('this.streakBadge?.destroy();');
    expect(scene).toMatch(/if \(this\.streakBadge\) \{\s*this\.drawLegacyStreakBadge\(\);/);
    // Menu only: never over play, an overlay or the sign-in gate.
    expect(scene).toContain("visible: this.mode === 'menu' && this.overlay === 'none' && !this.authGateLocked");
  });

  test('the presenter imports the dom chunk lazily only (never in the boot bundle)', () => {
    const source = readFileSync(resolve(__dirname, '../../src/render/streakBadgePresenter.ts'), 'utf8');
    expect(source).toContain("import('../ui/streak/streakBadge')");
    expect(source).not.toMatch(/^import [^t].*ui\/streak\/streakBadge'/m);
    expect(source).not.toMatch(/localStorage|sessionStorage|fetch\(|supabase/i);
  });
});
