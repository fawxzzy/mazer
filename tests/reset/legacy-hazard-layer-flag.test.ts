import { describe, expect, test } from 'vitest';
import {
  HAZARD_LAB_STORAGE_KEY,
  HAZARD_LAYER_BUILD_DEFAULT,
  resolveHazardLayerEnabled,
  resolveHazardLayerState
} from '../../src/legacy-runtime/legacyHazardLayerFlag';
import {
  buildLegacyLevelPreviewExitUrl,
  isLegacyLevelPreviewRoute,
  resolveLegacyLevelPreviewLevel
} from '../../src/legacy-runtime/legacyLevelPreview';

const memoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, String(value)); },
    removeItem: (key: string) => { map.delete(key); }
  };
};

const throwingStorage = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); }
};

describe('resolveHazardLayerEnabled (roadmap slice H1)', () => {
  test('the build default is on (H9, 2026-11-28) and the bare call is false outside a browser', () => {
    expect(HAZARD_LAYER_BUILD_DEFAULT).toBe(true);
    expect(resolveHazardLayerEnabled()).toBe(false);
    expect(resolveHazardLayerEnabled({})).toBe(false);
  });

  test('?lab=hazards turns it on, is remembered, and shows the LAB chip', () => {
    const storage = memoryStorage();
    const state = resolveHazardLayerState({ search: '?lab=hazards', storage });
    expect(state).toMatchObject({ enabled: true, source: 'lab', labChip: true });
    expect(storage.map.get(HAZARD_LAB_STORAGE_KEY)).toBe('1');
    // Next load, no query: still on from storage.
    expect(resolveHazardLayerState({ search: '', storage })).toMatchObject({ enabled: true, source: 'lab', labChip: true });
    expect(resolveHazardLayerEnabled({ search: '?runtimeDiagnostics=1', storage })).toBe(true);
  });

  test('?lab=off clears the remembered switch', () => {
    const storage = memoryStorage({ [HAZARD_LAB_STORAGE_KEY]: '1' });
    expect(resolveHazardLayerState({ search: '?lab=off', storage })).toMatchObject({ enabled: false, source: 'off', labChip: false });
    expect(storage.map.has(HAZARD_LAB_STORAGE_KEY)).toBe(false);
    expect(resolveHazardLayerEnabled({ search: '', storage })).toBe(false);
  });

  test('any other lab value or stored value leaves it off', () => {
    const storage = memoryStorage({ [HAZARD_LAB_STORAGE_KEY]: 'yes' });
    expect(resolveHazardLayerEnabled({ search: '?lab=enemies', storage })).toBe(false);
    expect(resolveHazardLayerEnabled({ search: '?lab=Hazards', storage })).toBe(false);
  });

  test('a build default of true wins and shows no LAB chip', () => {
    expect(resolveHazardLayerState({ buildDefault: true })).toMatchObject({ enabled: true, source: 'build', labChip: false });
  });

  test('blocked or throwing storage never throws: the query still works for this load, nothing is remembered', () => {
    expect(() => resolveHazardLayerState({ search: '', storage: throwingStorage })).not.toThrow();
    expect(resolveHazardLayerEnabled({ search: '', storage: throwingStorage })).toBe(false);
    expect(resolveHazardLayerState({ search: '?lab=hazards', storage: throwingStorage })).toMatchObject({ enabled: true, source: 'lab' });
    expect(resolveHazardLayerState({ search: '?lab=off', storage: throwingStorage }).enabled).toBe(false);
    expect(resolveHazardLayerEnabled({ search: '?lab=hazards', storage: null })).toBe(true);
  });
});

describe('the retired lab level jump (?lab=hazards&level=N) is not a route any more (removed 2026-12-20)', () => {
  test('level next to lab=hazards, alone or with lab=off is an ordinary route; previewLevel is unchanged', () => {
    for (const search of ['?lab=hazards&level=40', '?level=40', '?lab=off&level=40', '?lab=hazards']) {
      expect(isLegacyLevelPreviewRoute(search)).toBe(false);
      expect(resolveLegacyLevelPreviewLevel(search)).toBeNull();
    }
    expect(resolveLegacyLevelPreviewLevel('?previewLevel=7&lab=hazards&level=40')).toBe(7);
    expect(resolveLegacyLevelPreviewLevel('?previewLevel=7')).toBe(7);
    expect(resolveLegacyLevelPreviewLevel('')).toBeNull();
  });

  test('exit from a preview keeps the lab switch and any level param', () => {
    const exit = new URL(buildLegacyLevelPreviewExitUrl('https://mazer.fawxzzy.com/?lab=hazards&level=40&previewLevel=9&x=1'));
    expect(exit.searchParams.get('previewLevel')).toBeNull();
    expect(exit.searchParams.get('level')).toBe('40');
    expect(exit.searchParams.get('lab')).toBe('hazards');
    expect(exit.searchParams.get('x')).toBe('1');
  });
});
