import { describe, expect, it } from 'vitest';
import { DAILY_SERVER_BUILD_DEFAULT, DAILY_SERVER_STORAGE_KEY, resolveDailyServerFlag } from '../../src/legacy-runtime/dailyServerFlag';

// Lane DAILY-CLIENT (2026-12-20): the daily server switch; ON by default since the 2026-12-25 go-live (the SQL is applied),
// ?dailyServer=off turns it off for a load, and the in-memory stub exists only in a dev build.
const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, map, removeItem: (k) => { map.delete(k); }, setItem: (k, v) => { map.set(k, v); } };
};

describe('daily server flag', () => {
  it('is on by default in every build, and ?dailyServer=off turns it off for that load', () => {
    expect(DAILY_SERVER_BUILD_DEFAULT).toBe(true);
    expect(resolveDailyServerFlag()).toEqual({ mode: 'live', preset: 'fresh' });
    expect(resolveDailyServerFlag({ dev: true, search: '' }).mode).toBe('live');
    expect(resolveDailyServerFlag({ search: '?dailyServer=off' }).mode).toBe('off');
    expect(resolveDailyServerFlag({ buildDefault: false }).mode).toBe('off');
  });

  it('?dailyServer=on turns it on and remembers it; ?dailyServer=off clears it', () => {
    const storage = memory();
    expect(resolveDailyServerFlag({ search: '?dailyServer=on', storage }).mode).toBe('live');
    expect(storage.map.get(DAILY_SERVER_STORAGE_KEY)).toBe('on');
    expect(resolveDailyServerFlag({ search: '', storage }).mode).toBe('live');
    expect(resolveDailyServerFlag({ search: 'dailyServer=off', storage }).mode).toBe('off');
    expect(storage.map.has(DAILY_SERVER_STORAGE_KEY)).toBe(false);
    // With the build default on, clearing the stored value leaves the default (live) for the next load.
    expect(resolveDailyServerFlag({ search: '', storage }).mode).toBe('live');
  });

  it('the stub is dev-only and never stored; a production build ignores it', () => {
    const storage = memory();
    expect(resolveDailyServerFlag({ dev: true, search: '?dailyServer=stub&dailyStub=poor', storage })).toEqual({ mode: 'stub', preset: 'poor' });
    expect(storage.map.size).toBe(0);
    // A production build ignores the stub and takes the build default (live), never the fake server.
    expect(resolveDailyServerFlag({ dev: false, search: '?dailyServer=stub', storage }).mode).toBe('live');
    expect(resolveDailyServerFlag({ dev: false, buildDefault: false, search: '?dailyServer=stub', storage }).mode).toBe('off');
    expect(resolveDailyServerFlag({ dev: true, search: '?dailyServer=stub&dailyStub=absent' })).toEqual({ mode: 'stub', preset: 'absent' });
    expect(resolveDailyServerFlag({ dev: true, search: '?dailyServer=stub&dailyStub=bogus' }).preset).toBe('fresh');
    for (const preset of ['session', 'offline'] as const) {
      expect(resolveDailyServerFlag({ dev: true, search: `?dailyServer=stub&dailyStub=${preset}` })).toEqual({ mode: 'stub', preset });
      expect(resolveDailyServerFlag({ dev: false, search: `?dailyServer=stub&dailyStub=${preset}` }).mode).toBe('live');
    }
  });

  it('a throwing storage never breaks the switch', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(resolveDailyServerFlag({ search: '?dailyServer=on', storage: broken }).mode).toBe('live');
    expect(resolveDailyServerFlag({ buildDefault: false, storage: broken }).mode).toBe('off');
  });
});
