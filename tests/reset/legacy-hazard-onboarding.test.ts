import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  HAZARD_CATALOGUE_SCHEDULE,
  createEmptyHazardExposureRecord,
  type HazardExposureRecord
} from '../../src/mazer-core/hazards';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import { LEGACY_DEFAULTS } from '../../src/legacy-runtime/legacyDefaults';
import { pickLegacyGameTogglePreferences } from '../../src/legacy-runtime/legacyGameTogglePreferences';
import {
  LEGACY_GUIDE_HAZARD_ROWS,
  LEGACY_GUIDE_ROWS,
  buildLegacyGuideSheetModel
} from '../../src/legacy-runtime/legacyGuideContent';
import {
  HAZARD_EXPOSURE_STORAGE_KEY,
  HAZARD_ONBOARDING_LIVE_KINDS,
  createHazardOnboarding,
  readHazardExposureRecord,
  resolveHazardGuideKinds,
  resolveHazardLevelMoments,
  writeHazardExposureRecord,
  type HazardExposureStorage
} from '../../src/legacy-runtime/legacyHazardOnboarding';
import { HAZARD_AUDIO_EVENTS, resolveHazardAudioSound } from '../../src/legacy-runtime/legacyHazardAudioEvents';
import { LEGACY_SOUND_EFFECT_TONES } from '../../src/legacy-runtime/legacySoundEffects';

const SATURATION = GEOMETRY_BUDGET_SATURATION_LEVEL;
const ALL_KINDS = ['pulseGate', 'sentry', 'hunter', 'shard'] as const;
const MANIFEST = JSON.parse(readFileSync(join(process.cwd(), 'docs/contracts/mazer-hazard-schedule.v1.json'), 'utf8')) as {
  contact: { consequence: string; hunterBurnoutContacts: number };
  kinds: { hunter: { speedDivisorAtIntro: number }; shard: { locksStar: boolean } };
};

const memoryStorage = (): HazardExposureStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    }
  };
};

const record = (patch: Partial<HazardExposureRecord> = {}): HazardExposureRecord => ({
  ...createEmptyHazardExposureRecord(),
  ...patch
});

describe('hazard Guide rows (slice H6, HAZ-008 copy source)', () => {
  test('the Guide lists the Key only (Pulse Gate, Sentry and Hunter rows were removed 2026-12-24)', () => {
    expect(HAZARD_CATALOGUE_SCHEDULE.map((entry) => entry.unit)).toContain('shard');
    expect(LEGACY_GUIDE_HAZARD_ROWS.map((row) => row.kind)).toEqual(['shard']);
    expect(LEGACY_GUIDE_HAZARD_ROWS.map((row) => row.id)).toEqual(['hazard-shard']);
    for (const row of LEGACY_GUIDE_HAZARD_ROWS) {
      expect(row.icon.glyph).toBe(row.id);
      // Rich-text skin (2026-11-27): Pulse Gate and Shard draw with the board painters (icon registry); the
      // enemies have no board look yet, so their icons stay Guide-local.
      expect(row.icon.status, row.id).toBe('shared-with-board');
      expect(row.heading.length, row.id).toBeLessThanOrEqual(12);
      expect(row.text.length, row.id).toBeLessThanOrEqual(90);
    }
  });

  test('the copy only claims what the signed manifest says', () => {
    const text = (kind: string): string => LEGACY_GUIDE_HAZARD_ROWS.find((row) => row.kind === kind)!.text;
    expect(MANIFEST.kinds.shard.locksStar).toBe(true);
    expect(text('shard')).toMatch(/star stays locked/);
  });

  test('guide snapshot: rows with no hazard kinds are the unchanged LEGACY_GUIDE_ROWS (same array)', () => {
    expect(buildLegacyGuideSheetModel('menu').rows).toBe(LEGACY_GUIDE_ROWS);
    expect(buildLegacyGuideSheetModel('pause', { hazardKinds: [] }).rows).toBe(LEGACY_GUIDE_ROWS);
  });

  test('guide snapshot: met hazard kinds are appended after the base rows, in schedule order', () => {
    const rows = buildLegacyGuideSheetModel('menu', { hazardKinds: ['shard'] }).rows;
    expect(rows.map((row) => row.id)).toEqual([...LEGACY_GUIDE_ROWS.map((row) => row.id), 'hazard-shard']);
    expect(rows.slice(-1).map((row) => [row.heading, row.text])).toMatchInlineSnapshot(`
      [
        [
          "Key",
          "Take the keys in order. The star stays locked until you do.",
        ],
      ]
    `);
  });
});

describe('level moments: the Key intro card', () => {
  test('flag off: no onboarding object, no moments, no Guide rows, no storage touched', () => {
    const storage = memoryStorage();
    let reads = 0;
    expect(createHazardOnboarding({ enabled: false, resolveStorage: () => { reads += 1; return storage; }, saturationLevel: SATURATION })).toBeNull();
    expect(reads).toBe(0);
    for (const level of [1, 10, 20, 35, 36, 51, 60, 200]) {
      const moments = resolveHazardLevelMoments({ enabled: false, level, record: record(), saturationLevel: SATURATION });
      expect(moments.introCard).toBeNull();
      expect(moments.allocation).toBeNull();
    }
    expect(resolveHazardGuideKinds(record({ stage: 1, introsShown: ['shard'] }), { enabled: false })).toEqual([]);
  });

  test('the card shows once on the intro level of the live kind (the shard, level 10) and carries the Guide copy', () => {
    const onboarding = createHazardOnboarding({ enabled: true, resolveStorage: memoryStorage, saturationLevel: SATURATION });
    expect(onboarding).not.toBeNull();
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION })!;
    const shardRow = LEGACY_GUIDE_HAZARD_ROWS.find((row) => row.kind === 'shard')!;
    expect(live.levelStart(9).introCard).toBeNull();
    const first = live.levelStart(10);
    expect(first.introCard).toEqual({ kind: 'shard', glyph: 'hazard-shard', heading: shardRow.heading, text: shardRow.text });
    expect(live.record().introsShown).toEqual(['shard']);
    expect(live.levelStart(10).introCard).toBeNull();
    expect(live.guideKinds()).toEqual(['shard']);
  });

  test('the live game never builds or announces a Pulse Gate, Sentry or Hunter, whatever the stored record says', () => {
    expect([...HAZARD_ONBOARDING_LIVE_KINDS]).toEqual(['shard']);
    for (const level of [10, 20, 35, 36, 51, 66, 100, 150, 300]) {
      const moments = resolveHazardLevelMoments({ enabled: true, level, record: record({ stage: 1 }), saturationLevel: SATURATION });
      expect(moments.allocation).toMatchObject({ gates: 0, sentries: 0, hunters: 0 });
      expect(moments.introCard === null || moments.introCard.kind === 'shard').toBe(true);
    }
    // A v2-era record that says the player met the gates and enemies: the Guide still lists only the shard.
    const veteran = record({ stage: 1, introsShown: ['pulseGate', 'sentry', 'hunter', 'shard'] as never });
    expect(resolveHazardGuideKinds(veteran, { enabled: true })).toEqual(['shard']);
  });

  test('kinds that are not drawn get no card and no Guide row, but the stage still advances on schedule', () => {
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, liveKinds: [] })!;
    // Through the shard entry level (10, manifest v3).
    for (let level = 1; level <= 10; level += 1) {
      live.levelStart(level);
      live.levelCleared(level);
    }
    expect(live.record().stage).toBe(1);
    expect(live.record().introsShown).toEqual([]);
    expect(live.guideKinds()).toEqual([]);
    const all = resolveHazardGuideKinds(live.record(), { enabled: true, liveKinds: [...ALL_KINDS] });
    expect(all).toEqual(['shard']);
  });

  test('a migrated player behind the schedule sees the shard card on the first level they play', () => {
    const behind = resolveHazardLevelMoments({ enabled: true, level: 99, record: record({ stage: 0 }), saturationLevel: SATURATION });
    expect(behind.introCard?.kind).toBe('shard');
    expect(behind.allocation).toMatchObject({ firstEncounter: 'shard', shards: 1 });
    const met = resolveHazardLevelMoments({ enabled: true, level: 99, record: record({ stage: 1, introsShown: ['shard'] }), saturationLevel: SATURATION });
    expect(met.introCard).toBeNull();
  });

  test('R5 (first-time cards on): no intro card for the registry-owned shard, and nothing is marked in introsShown', () => {
    const owned = ['pulseGate', 'shard'] as const;
    // Without the option (cards off): the old card at the first lock level, L10.
    expect(resolveHazardLevelMoments({ enabled: true, level: 10, record: record(), saturationLevel: SATURATION }).introCard?.kind)
      .toBe('shard');
    // With it: no card; the allocation (what the maze builds) has the same first encounter.
    const shard = resolveHazardLevelMoments({ enabled: true, level: 10, record: record(), saturationLevel: SATURATION, registryOwnedKinds: owned });
    expect(shard.introCard).toBeNull();
    expect(shard.allocation?.firstEncounter).toBe('shard');
    // A kind the registry does not own keeps its card.
    expect(resolveHazardLevelMoments({
      enabled: true, level: 10, record: record(), saturationLevel: SATURATION, registryOwnedKinds: []
    }).introCard?.kind).toBe('shard');
    // Through createHazardOnboarding: nothing written at the intro level, so introsShown keeps meaning "had the old card".
    const storage = memoryStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => storage, saturationLevel: SATURATION, registryOwnedKinds: owned })!;
    expect(live.levelStart(10).introCard).toBeNull();
    expect(storage.data.has(HAZARD_EXPOSURE_STORAGE_KEY)).toBe(false);
    expect(live.record().introsShown).toEqual([]);
    // The stage still advances on the clear, so the Guide row appears from then on.
    live.levelCleared(10);
    expect(live.guideKinds()).toEqual(['shard']);
  });

  test('a level-start model resolves well inside one frame (16 ms), even for a long-time player', () => {
    const rec = record({ stage: 1, introsShown: ['shard'], tierPipThrough: 36 });
    const startedAt = performance.now();
    for (let index = 0; index < 200; index += 1) {
      resolveHazardLevelMoments({ enabled: true, level: 51, record: rec, saturationLevel: SATURATION });
      resolveHazardLevelMoments({ enabled: true, level: 10, record: record(), saturationLevel: SATURATION });
    }
    const perCall = (performance.now() - startedAt) / 400;
    expect(perCall).toBeLessThan(4);
  });
});

describe('exposure storage', () => {
  test('reads and writes are guarded: missing, throwing or garbage storage gives the empty record', () => {
    const throwing: HazardExposureStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); }
    };
    expect(readHazardExposureRecord(null)).toEqual(createEmptyHazardExposureRecord());
    expect(readHazardExposureRecord(throwing)).toEqual(createEmptyHazardExposureRecord());
    expect(writeHazardExposureRecord(throwing, record({ stage: 1 }))).toBe(false);
    expect(writeHazardExposureRecord(undefined, record({ stage: 1 }))).toBe(false);
    const garbage = memoryStorage();
    garbage.setItem(HAZARD_EXPOSURE_STORAGE_KEY, '{not json');
    expect(readHazardExposureRecord(garbage)).toEqual(createEmptyHazardExposureRecord());
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => throwing, saturationLevel: SATURATION })!;
    expect(() => live.levelStart(10)).not.toThrow();
    expect(() => live.levelCleared(10)).not.toThrow();
  });

  test('the record is written in canonical form under its own key', () => {
    const storage = memoryStorage();
    expect(writeHazardExposureRecord(storage, record({ stage: 1, introsShown: ['shard'] }))).toBe(true);
    expect(storage.data.get(HAZARD_EXPOSURE_STORAGE_KEY)).toBe('{"v":1,"stage":1,"introsShown":["shard"],"tierPipThrough":0}');
  });

  test('exposure is never part of the synced game-toggle settings', () => {
    const keys = Object.keys(pickLegacyGameTogglePreferences(LEGACY_DEFAULTS));
    expect(keys.some((key) => /hazard|exposure|intro|tier/i.test(key))).toBe(false);
    expect(Object.keys(LEGACY_DEFAULTS).some((key) => /hazard|exposure/i.test(key))).toBe(false);
  });

  test('the live kinds list only names real kinds', () => {
    for (const kind of HAZARD_ONBOARDING_LIVE_KINDS) {
      expect(ALL_KINDS).toContain(kind);
    }
  });
});

describe('hazard audio events', () => {
  test('every event maps to an existing, gentle sound kind', () => {
    expect(Object.keys(HAZARD_AUDIO_EVENTS).sort()).toEqual(['hazard.shard.collected']);
    for (const event of Object.keys(HAZARD_AUDIO_EVENTS) as Array<keyof typeof HAZARD_AUDIO_EVENTS>) {
      const tones = LEGACY_SOUND_EFFECT_TONES[resolveHazardAudioSound(event)];
      expect(tones.length, event).toBeGreaterThan(0);
      expect(Math.max(...tones.map((tone) => tone.gain)), event).toBeLessThanOrEqual(0.03);
    }
  });
});
