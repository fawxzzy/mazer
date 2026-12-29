import { describe, expect, test } from 'vitest';
import { FLAG_OVERRIDES, applyFlagOverrides, findFlagOverride, isFlagValueAllowed } from '../../src/testHarness/flagOverrides';

describe('flag overrides', () => {
  test('names are unique and every row names a source file', () => {
    expect(new Set(FLAG_OVERRIDES.map((r) => r.name)).size).toBe(FLAG_OVERRIDES.length);
    for (const row of FLAG_OVERRIDES) expect(row.source).toMatch(/^src\//);
  });

  test('value rules: enum, int, any', () => {
    expect(isFlagValueAllowed(findFlagOverride('dailyServer')!, 'stub')).toBe(true);
    expect(isFlagValueAllowed(findFlagOverride('dailyServer')!, 'live')).toBe(false);
    expect(isFlagValueAllowed(findFlagOverride('previewLevel')!, '30')).toBe(true);
    expect(isFlagValueAllowed(findFlagOverride('previewLevel')!, 'x')).toBe(false);
    expect(isFlagValueAllowed(findFlagOverride('tileStyle')!, '')).toBe(false);
  });

  test('unknown names and disallowed values are rejected, never guessed', () => {
    const params = new URLSearchParams();
    const result = applyFlagOverrides(params, { dailyServer: 'stub', nope: '1', previewLevel: 'abc' });
    expect(result.rejected.sort()).toEqual(['nope=1', 'previewLevel=abc']);
    expect(params.get('dailyServer')).toBe('stub');
    expect(params.has('nope')).toBe(false);
  });

  test('an append flag takes a comma list: one repeated param per value, no duplicates', () => {
    const params = new URLSearchParams('lab=daily');
    applyFlagOverrides(params, { lab: 'daily,streak' });
    expect(params.getAll('lab')).toEqual(['daily', 'streak']);
  });
});
