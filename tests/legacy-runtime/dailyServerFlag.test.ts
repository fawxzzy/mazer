import { describe, expect, it } from 'vitest';
import { DAILY_SERVER_BUILD_DEFAULT, DAILY_SERVER_STORAGE_KEY, resolveDailyServerFlag } from '../../src/legacy-runtime/dailyServerFlag';

// Lane DAILY-CLIENT (2026-12-20): the daily server switch is OFF by default (the SQL is not applied), remembers on/off,
// and the in-memory stub exists only in a dev build.
const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, map, removeItem: (k) => { map.delete(k); }, setItem: (k, v) => { map.set(k, v); } };
};

describe('daily server flag', () => {
  it('is off by default in every build', () => {
    expect(DAILY_SERVER_BUILD_DEFAULT).toBe(false);
    expect(resolveDailyServerFlag()).toEqual({ mode: 'off', preset: 'fresh' });
    expect(resolveDailyServerFlag({ dev: true, search: '' }).mode).toBe('off');
  });

  it('?dailyServer=on turns it on and remembers it; ?dailyServer=off clears it', () => {
    const storage = memory();
    expect(resolveDailyServerFlag({ search: '?dailyServer=on', storage }).mode).toBe('live');
    expect(storage.map.get(DAILY_SERVER_STORAGE_KEY)).toBe('on');
    expect(resolveDailyServerFlag({ search: '', storage }).mode).toBe('live');
    expect(resolveDailyServerFlag({ search: 'dailyServer=off', storage }).mode).toBe('off');
    expect(storage.map.has(DAILY_SERVER_STORAGE_KEY)).toBe(false);
  });

  it('the stub is dev-only and never stored; a production build ignores it', () => {
    const storage = memory();
    expect(resolveDailyServerFlag({ dev: true, search: '?dailyServer=stub&dailyStub=poor', storage })).toEqual({ mode: 'stub', preset: 'poor' });
    expect(storage.map.size).toBe(0);
    expect(resolveDailyServerFlag({ dev: false, search: '?dailyServer=stub', storage }).mode).toBe('off');
    expect(resolveDailyServerFlag({ dev: true, search: '?dailyServer=stub&dailyStub=bogus' }).preset).toBe('fresh');
  });

  it('a throwing storage never breaks the switch', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(resolveDailyServerFlag({ search: '?dailyServer=on', storage: broken }).mode).toBe('live');
    expect(resolveDailyServerFlag({ storage: broken }).mode).toBe('off');
  });
});
