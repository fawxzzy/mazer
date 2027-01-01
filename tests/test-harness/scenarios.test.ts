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

  test('the coin shop is reachable in test mode as shipped (default on) and in preview: the Menu dropdown Shop row opens the sheet', () => {
    expect(findTestScenario('shop-preview')?.flags.shop).toBe('preview');
    expect(findTestScenario('shop-preview')?.drive).toEqual(['wait-menu', 'open-shop']);
    expect(findTestScenario('shop')?.flags).toEqual({});
    expect(findTestScenario('shop-offline')?.mock).toBe('offline');
    expect(findTestScenario('shop-accent-maze')?.drive).toEqual(['wait-menu', 'open-shop', 'shop-equip', 'close-shop', 'start-endless']);
  });

  test('covers the screens the emulation rule names', () => {
    const ids = TEST_SCENARIOS.map((s) => s.id);
    for (const id of ['menu', 'mode-select', 'daily-redo-finish', 'signed-out', 'age-gate', 'level-30', 'playthrough', 'mode-parity']) expect(ids).toContain(id);
  });

  test('daily redo (flag dailyRedo) is reachable in test mode: the steady picker, a played finish and the size preview', () => {
    for (const id of ['mode-select-redo', 'mode-select-redo-streak', 'daily-redo-pay', 'daily-redo-finish', 'daily-redo-size-31', 'daily-redo-size-37', 'daily-game-match', 'daily-game-match-motion', 'daily-same-engine']) {
      expect(findTestScenario(id)?.flags.dailyRedo, id).toBe('on');
    }
    expect(findTestScenario('mode-select-redo')?.drive).toContain('slide-modes');
    // Daily redo v2: Daily Enter runs the game's own play path, so the finish is played in the game, not a Daily screen.
    expect(findTestScenario('daily-redo-finish')?.drive).toEqual(['wait-menu', 'enter-timeline-daily', 'daily-game-finish']);
    expect(findTestScenario('daily-redo-finish')?.flags.runtimeDiagnostics).toBe('1');
    // The match proof: Endless Enter and Daily Enter frames compared outside the board, then the results menu.
    expect(findTestScenario('daily-game-match')?.drive).toEqual(['wait-menu', 'enter-timeline-endless', 'reload', 'wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'match-check', 'daily-game-finish', 'results-vs-menu']);
    // The same Enter in full motion (no match-check, so no reduced motion): the build-in compared from the QA hook.
    // Zac 2026-12-29: mode select vs main menu box check (needs the QA hook) (time left reads "ENDS 08:59", Zac 2026-12-29 pick).
    expect(findTestScenario('mode-select-frontdoor')?.drive).toEqual(['wait-menu', 'frontdoor-box-check']);
    expect(findTestScenario('mode-select-frontdoor')?.flags).toMatchObject({ dailyRedo: 'on', runtimeDiagnostics: '1' });
    expect(findTestScenario('daily-game-match-motion')?.drive).toEqual(['wait-menu', 'enter-timeline-endless', 'reload', 'wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'build-in-check', 'daily-game-finish']);
    // Same-engine proof (Zac 2026-12-28): the Daily try, then Endless at its seed and level, compared with no mask.
    expect(findTestScenario('daily-same-engine')?.drive).toEqual(['wait-menu', 'seed-exposure-daily-level', 'enter-timeline-daily', 'reload-as-endless', 'endless-preview-settled', 'same-engine-check']);
    expect(findTestScenario('daily-same-engine')?.flags.dailySize).toBe('31');
    // 31 = the Endless level-100 board (Zac's pick 2026-12-28); 37 = the top of the proposed ladder (level 166).
    expect(findTestScenario('daily-redo-size-31')?.flags.dailySize).toBe('31');
    expect(findTestScenario('daily-redo-size-37')?.flags.dailySize).toBe('37');
    // The rows are live, not pending: their source file exists on this branch.
    for (const name of ['dailyRedo', 'dailySize']) expect(FLAG_OVERRIDES.find((r) => r.name === name)?.pending, name).toBeUndefined();
  });
});
