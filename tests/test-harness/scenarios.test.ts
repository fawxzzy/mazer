import { describe, expect, test } from 'vitest';
import { FLAG_OVERRIDES } from '../../src/testHarness/flagOverrides';
import { MOCK_SERVER_PRESETS } from '../../src/testHarness/mockSupabaseTransport';
import { TEST_SCENARIOS, findTestScenario } from '../../src/testHarness/scenarios';

describe('test scenario registry', () => {
  test('ids are unique, URL-safe and findable', () => {
    const ids = TEST_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
      expect(findTestScenario(id)?.id).toBe(id);
    }
    expect(findTestScenario('does-not-exist')).toBeNull();
  });

  test('mock presets and flags exist in their registries, with allowed values', () => {
    for (const s of TEST_SCENARIOS) {
      expect(MOCK_SERVER_PRESETS).toContain(s.mock);
      for (const name of Object.keys(s.flags ?? {})) {
        expect(FLAG_OVERRIDES.some((r) => r.name === name), `${s.id}: unknown flag ${name}`).toBe(true);
      }
      expect(s.title.length).toBeGreaterThan(5);
    }
  });

  test('covers the screens the emulation rule names', () => {
    const ids = TEST_SCENARIOS.map((s) => s.id);
    for (const id of ['menu', 'mode-select', 'daily-fresh', 'daily-finish', 'signed-out', 'age-gate', 'level-30', 'playthrough', 'mode-parity']) expect(ids).toContain(id);
  });
});
