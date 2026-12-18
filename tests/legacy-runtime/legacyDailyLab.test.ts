import { describe, expect, it, vi } from 'vitest';
import {
  createDailyLabTapCounter,
  DAILY_DONE_LOOK_DEFAULT,
  DAILY_LAB_STORAGE_KEY,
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

describe('daily lab switch', () => {
  it('is off with no query and nothing stored (the build default players get)', () => {
    expect(resolveDailyLabState({ search: '', storage: memoryStorage() })).toEqual({ doneLook: DAILY_DONE_LOOK_DEFAULT, enabled: false, openView: null, streak: null });
    expect(resolveDailyLabState()).toMatchObject({ enabled: false });
  });

  it('turns on from ?lab=daily and remembers it, so the next plain load stays on', () => {
    const storage = memoryStorage();
    expect(resolveDailyLabState({ search: '?lab=daily', storage })).toMatchObject({ doneLook: 'route', enabled: true });
    expect(storage.data.get(DAILY_LAB_STORAGE_KEY)).toBe('route');
    expect(resolveDailyLabState({ search: '', storage })).toMatchObject({ enabled: true });
  });

  it('maps ?lab=daily-done-N to the done looks and keeps the pick', () => {
    const storage = memoryStorage();
    expect(resolveDailyLabState({ search: '?lab=daily-done-0', storage }).doneLook).toBe('grid');
    expect(resolveDailyLabState({ search: '?lab=daily-done-1', storage }).doneLook).toBe('route');
    expect(resolveDailyLabState({ search: '?lab=daily-done-2', storage }).doneLook).toBe('medal');
    expect(resolveDailyLabState({ search: '?lab=daily-done-3', storage }).doneLook).toBe('ticket');
    // A later plain ?lab=daily keeps the picked look.
    expect(resolveDailyLabState({ search: '?lab=daily', storage }).doneLook).toBe('ticket');
  });

  it('dailyLook shows a done look for one load without changing the remembered pick, and never turns the lab on', () => {
    const storage = memoryStorage();
    expect(resolveDailyLabState({ search: '?dailyLook=grid', storage })).toMatchObject({ enabled: false });
    expect(storage.data.has(DAILY_LAB_STORAGE_KEY)).toBe(false);
    expect(resolveDailyLabState({ search: '?lab=daily-done-3', storage }).doneLook).toBe('ticket');
    expect(resolveDailyLabState({ search: '?lab=daily&dailyLook=grid', storage }).doneLook).toBe('grid');
    expect(storage.data.get(DAILY_LAB_STORAGE_KEY)).toBe('ticket');
    expect(resolveDailyLabState({ search: '?dailyLook=nope', storage }).doneLook).toBe('ticket');
  });

  it('rides next to other labs and ?lab=off clears it', () => {
    const storage = memoryStorage();
    expect(resolveDailyLabState({ search: '?lab=hazards&lab=daily-done-2', storage })).toMatchObject({ doneLook: 'medal', enabled: true });
    expect(resolveDailyLabState({ search: '?lab=off', storage })).toMatchObject({ enabled: false });
    expect(storage.data.has(DAILY_LAB_STORAGE_KEY)).toBe(false);
  });

  it('reads the per-load open view and streak only while the switch is on', () => {
    expect(resolveDailyLabState({ search: '?dailyOpen=top&dailyStreak=5', storage: memoryStorage() })).toMatchObject({ enabled: false, openView: null, streak: null });
    expect(resolveDailyLabState({ search: '?lab=daily&dailyOpen=out&dailyStreak=0', storage: memoryStorage() })).toMatchObject({ openView: 'out', streak: 0 });
    expect(resolveDailyLabState({ search: '?lab=daily&dailyOpen=nope&dailyStreak=-1', storage: memoryStorage() })).toMatchObject({ openView: null, streak: null });
  });

  it('ignores junk stored values and storage that throws', () => {
    const storage = memoryStorage();
    storage.data.set(DAILY_LAB_STORAGE_KEY, 'on');
    expect(resolveDailyLabState({ search: '', storage }).enabled).toBe(false);
    const broken: DailyLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveDailyLabState({ search: '?lab=daily', storage: broken })).toMatchObject({ enabled: true });
    expect(resolveDailyLabState({ search: '', storage: broken }).enabled).toBe(false);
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
    const on = applyDailyLabToModeSelectItems(items, { enabled: true });
    expect(on.find((item) => item.id === DAILY_LAB_MODE_ID)!.playable).toBe(true);
    expect(on.filter((item) => item.id !== DAILY_LAB_MODE_ID)).toEqual(items.filter((item) => item.id !== DAILY_LAB_MODE_ID));
  });
});
