import { describe, expect, test } from 'vitest';
import { isTestModeEnabled, resolveTestModeRequest } from '../../src/testHarness/testModeGate';

const SEARCHES = ['?testmode=menu', '?testmode=daily-fresh&mock=error', '?testmode=menu&flag.dailyServer=on', 'testmode=menu', '?testmode=MENU&clock=2026-12-28'];

describe('test mode gate: off for players by construction', () => {
  test.each([false, undefined, null, 'true', 1, 0, '1', {}])('dev=%s never enables test mode, whatever the URL says', (dev) => {
    for (const search of SEARCHES) {
      expect(resolveTestModeRequest({ dev, search })).toBeNull();
      expect(isTestModeEnabled({ dev, search })).toBe(false);
    }
  });

  test('dev=true needs a well-formed scenario id', () => {
    expect(resolveTestModeRequest({ dev: true, search: '' })).toBeNull();
    expect(resolveTestModeRequest({ dev: true, search: '?testmode=' })).toBeNull();
    expect(resolveTestModeRequest({ dev: true, search: '?testmode=../etc' })).toBeNull();
    expect(resolveTestModeRequest({ dev: true, search: '?other=1' })).toBeNull();
  });

  test('dev=true reads scenario, mock preset, clock and flag.* params', () => {
    expect(resolveTestModeRequest({ dev: true, search: '?testmode=Daily-Fresh&mock=slow&clock=2026-12-28&flag.dailyServer=stub' })).toEqual({
      clock: '2026-12-28',
      flags: { dailyServer: 'stub' },
      mockPreset: 'slow',
      scenarioId: 'daily-fresh'
    });
  });
});
