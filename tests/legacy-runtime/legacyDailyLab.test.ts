import { describe, expect, it, vi } from 'vitest';
import {
  createDailyLabTapCounter,
  DAILY_LAB_BUILD_DEFAULT,
  DAILY_LAB_STORAGE_KEY,
  DAILY_LAB_STORED_ON,
  DAILY_LAB_UNLOCK_TAPS,
  DAILY_LAB_UNLOCK_WINDOW_MS,
  resolveDailyLabState,
  type DailyLabStorage
} from '../../src/legacy-runtime/legacyDailyLab';
import { applyDailyLabToModeSelectItems, bindDailyLabUnlock, DAILY_LAB_MODE_ID } from '../../src/legacy-runtime/legacyDailyLabHost';
import { buildLegacyModeSelectItems } from '../../src/legacy-runtime/legacyModeSelectPlan';

// MAZER-CHAL-001 PR 3: the daily maze lab switch is OFF by default, so players see no change.
const memoryStorage = (): DailyLabStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); }
  };
};

// The legacy switch cases below run with the build default forced OFF so they keep testing the URL / storage logic.
const resolveOff = (options: Parameters<typeof resolveDailyLabState>[0] = {}) => resolveDailyLabState({ buildDefault: false, ...options });

describe('daily lab build default (the go-live switch)', () => {
  it('ships ON since the 2026-12-25 go-live: no storage, no URL means on', () => {
    expect(DAILY_LAB_BUILD_DEFAULT).toBe(true);
    expect(resolveDailyLabState({ search: '', storage: memoryStorage() }).enabled).toBe(true);
    expect(resolveDailyLabState({ search: '?lab=off', storage: memoryStorage() }).enabled).toBe(false);
  });
  it('a build default of ON enables it for everyone, and ?lab=off still turns it off for that load (and clears the stored switch)', () => {
    const storage = memoryStorage();
    expect(resolveDailyLabState({ buildDefault: true, search: '', storage }).enabled).toBe(true);
    storage.setItem(DAILY_LAB_STORAGE_KEY, DAILY_LAB_STORED_ON);
    expect(resolveDailyLabState({ buildDefault: true, search: '?lab=off', storage }).enabled).toBe(false);
    expect(storage.getItem(DAILY_LAB_STORAGE_KEY)).toBeNull();
  });
});

describe('daily lab switch', () => {
  it('is off with no query and nothing stored (the build default players get)', () => {
    expect(resolveOff({ search: '', storage: memoryStorage() })).toEqual({ enabled: false, openView: null });
    expect(resolveOff()).toMatchObject({ enabled: false });
  });

  it('turns on from ?lab=daily and remembers it, so the next plain load stays on', () => {
    const storage = memoryStorage();
    expect(resolveOff({ search: '?lab=daily', storage })).toEqual({ enabled: true, openView: null });
    expect(storage.data.get(DAILY_LAB_STORAGE_KEY)).toBe(DAILY_LAB_STORED_ON);
    expect(resolveOff({ search: '', storage })).toMatchObject({ enabled: true });
  });

  it('the retired done-image round still turns it on: ?lab=daily-done-N links and stored look values', () => {
    for (const value of ['daily-done-0', 'daily-done-1', 'daily-done-2', 'daily-done-3']) {
      const storage = memoryStorage();
      expect(resolveOff({ search: `?lab=${value}`, storage }).enabled).toBe(true);
      expect(storage.data.get(DAILY_LAB_STORAGE_KEY)).toBe(DAILY_LAB_STORED_ON);
    }
    // An installed app that stored a look in #858 cannot take a URL: it stays on, and ?lab=daily rewrites the value.
    for (const look of ['grid', 'route', 'medal', 'ticket']) {
      const storage = memoryStorage();
      storage.data.set(DAILY_LAB_STORAGE_KEY, look);
      expect(resolveOff({ search: '', storage }).enabled).toBe(true);
      resolveOff({ search: '?lab=daily', storage });
      expect(storage.data.get(DAILY_LAB_STORAGE_KEY)).toBe(DAILY_LAB_STORED_ON);
    }
  });

  it('rides next to other labs and ?lab=off clears it', () => {
    const storage = memoryStorage();
    expect(resolveOff({ search: '?lab=hazards&lab=daily', storage })).toMatchObject({ enabled: true });
    expect(resolveOff({ search: '?lab=off', storage })).toMatchObject({ enabled: false });
    expect(storage.data.has(DAILY_LAB_STORAGE_KEY)).toBe(false);
  });

  it('reads the per-load open view only while the switch is on (dailyOpen=start is the old name of top)', () => {
    expect(resolveOff({ search: '?dailyOpen=top', storage: memoryStorage() })).toMatchObject({ enabled: false, openView: null });
    expect(resolveOff({ search: '?lab=daily&dailyOpen=out', storage: memoryStorage() })).toMatchObject({ openView: 'out' });
    expect(resolveOff({ search: '?lab=daily&dailyOpen=start', storage: memoryStorage() })).toMatchObject({ openView: 'top' });
    expect(resolveOff({ search: '?lab=daily&dailyOpen=nope', storage: memoryStorage() })).toMatchObject({ openView: null });
  });

  it('has no second streak counter: a dailyStreak param is ignored, the account streak is the only one', () => {
    const state = resolveOff({ search: '?lab=daily&dailyStreak=5', storage: memoryStorage() }) as unknown as Record<string, unknown>;
    expect(state.streak).toBeUndefined();
  });

  it('ignores junk stored values and storage that throws', () => {
    const storage = memoryStorage();
    storage.data.set(DAILY_LAB_STORAGE_KEY, 'yes');
    expect(resolveOff({ search: '', storage }).enabled).toBe(false);
    storage.data.set(DAILY_LAB_STORAGE_KEY, '');
    expect(resolveOff({ search: '', storage }).enabled).toBe(false);
    const broken: DailyLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveOff({ search: '?lab=daily', storage: broken })).toMatchObject({ enabled: true });
    expect(resolveOff({ search: '', storage: broken }).enabled).toBe(false);
  });
});

describe('daily lab unlock taps', () => {
  it('unlocks on the Nth tap inside the window and drops old taps', () => {
    const count = createDailyLabTapCounter();
    for (let i = 0; i < DAILY_LAB_UNLOCK_TAPS - 1; i += 1) expect(count(i * 100)).toBe(false);
    expect(count(700)).toBe(true);
    // Reset after an unlock; slow taps never add up.
    const slow = createDailyLabTapCounter();
    for (let i = 0; i < DAILY_LAB_UNLOCK_TAPS * 2; i += 1) expect(slow(i * (DAILY_LAB_UNLOCK_WINDOW_MS / 2))).toBe(false);
  });

  it('counts only taps on the locked Daily card', () => {
    let listener: ((event: Event) => void) | null = null;
    const rail = { addEventListener: (_: string, fn: (event: Event) => void) => { listener = fn; }, removeEventListener: vi.fn() } as unknown as HTMLElement;
    const tapOn = (modeId: string): void => listener!({ target: { closest: () => ({ dataset: { modeId } }) } } as unknown as Event);
    const onUnlocked = vi.fn();
    let locked = true;
    let now = 0;
    bindDailyLabUnlock(rail, () => locked, onUnlocked, () => now);
    for (let i = 0; i < DAILY_LAB_UNLOCK_TAPS; i += 1) { now += 100; tapOn('endless'); }
    expect(onUnlocked).not.toHaveBeenCalled();
    for (let i = 0; i < DAILY_LAB_UNLOCK_TAPS; i += 1) { now += 100; tapOn(DAILY_LAB_MODE_ID); }
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    locked = false;
    for (let i = 0; i < DAILY_LAB_UNLOCK_TAPS; i += 1) { now += 100; tapOn(DAILY_LAB_MODE_ID); }
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });
});

describe('mode selector items with the lab', () => {
  it('passes the items through untouched while off and makes Daily playable while on', () => {
    const items = buildLegacyModeSelectItems({ level: 3 });
    const daily = items.find((item) => item.id === DAILY_LAB_MODE_ID);
    expect(daily).toBeDefined();
    expect(daily!.playable).toBe(false);
    expect(applyDailyLabToModeSelectItems(items, { enabled: false })).toBe(items);
    // Without flag `dailyRedo` (the old Daily screen is gone, 2026-12-29) the card stays Coming soon.
    expect(applyDailyLabToModeSelectItems(items, { enabled: true })).toBe(items);
    const on = applyDailyLabToModeSelectItems(items, { enabled: true }, undefined, true);
    expect(on.find((item) => item.id === DAILY_LAB_MODE_ID)!.playable).toBe(true);
    expect(on.filter((item) => item.id !== DAILY_LAB_MODE_ID)).toEqual(items.filter((item) => item.id !== DAILY_LAB_MODE_ID));
  });

  it('the Daily card shows size, the account streak and the countdown (flag dailyRedo: countdown only)', () => {
    const items = buildLegacyModeSelectItems({ level: 3 });
    const nowMs = Date.UTC(2026, 11, 20, 18, 30, 0);
    const card = (streak: number | null) => applyDailyLabToModeSelectItems(items, { enabled: true }, { nowMs, streak }, true)
      .find((item) => item.id === DAILY_LAB_MODE_ID)!;
    // Flag `dailyRedo`: the card keeps only the countdown (no size, no streak line, whatever the account streak is).
    expect(card(4).stats.map((s) => s.label)).toEqual(['Ends']);
    expect(card(4).stats.find((s) => s.label === 'Ends')!.value).toBe('05:30');
    expect(card(null).stats.map((s) => s.label)).toEqual(['Ends']);
  });
});
