/**
 * Key onboarding and moments (HAZ-008 intro card, the Guide Key row, the Key audio event). Pulse Gate,
 * Sentry and Hunter (and their tier pips) were removed on 2026-12-24: the Key is the only unit left.
 *
 * Everything that decides is pure and lives here: which card a level start shows, what is marked shown,
 * whether the Guide lists the Key row, and the guarded read/write of the local exposure record. The scene
 * only asks at level start / clear and draws what it gets (src/render/hazardMomentRenderer.ts).
 *
 * The exposure STAGE (and its storage key) keeps its old name: Key counts and the lock roll still read it,
 * so mazes stay a pure function of (seed, level, stage).
 */

import {
  HAZARD_EXPOSURE_KIND_ORDER,
  HAZARD_LIVE_UNIT_KINDS,
  advanceHazardExposureOnClear,
  allocateHazardUnitsForRecord,
  mergeHazardExposureRecords,
  parseHazardExposureRecord,
  resolveHazardExposureStage,
  serializeHazardExposureRecord,
  toHazardScheduleLevel,
  type HazardAllocation,
  type HazardExposureRecord,
  type HazardUnitKind
} from '../mazer-core/hazards';
import {
  resolveLegacyGuideHazardRow,
  type LegacyGuideHazardKind,
  type LegacyGuideHazardRowId
} from './legacyGuideContent';
import { readLegacyStorageItem } from './legacyStorageRead';

/**
 * The hazard kind type, re-exported so the first-time cards (slices 7 and 8) can name a kind without importing the
 * hazard graph themselves (tests/core/hazards/source-boundary.test.ts keeps that list to the hazard lane's own files).
 */
export type { HazardUnitKind };

/** Local storage key (auth-scoped by the scene like the game toggles). Never part of the account settings JSON. */
export const HAZARD_EXPOSURE_STORAGE_KEY = 'mazer.hazard-exposure.v1';

/**
 * Kinds drawn in play today AND live in the schedule (HAZARD_LIVE_UNIT_KINDS: the shard alone since manifest v3). The Pulse Gate, Sentry and
 * Hunter are removed; H8 wired the shard. Order does not matter (everything below
 * re-sorts by the schedule).
 */
export const HAZARD_ONBOARDING_LIVE_KINDS: readonly HazardUnitKind[] = Object.freeze(
  HAZARD_LIVE_UNIT_KINDS.filter((kind) => kind === 'shard')
);

/** How long a card stays up if the player does not move first (the first move dismisses the card). */
export const HAZARD_INTRO_CARD_SHOW_MS = 4500;

export interface HazardIntroCardModel {
  readonly kind: HazardUnitKind;
  /** The Guide glyph (same id as the kind's Guide row). */
  readonly glyph: LegacyGuideHazardRowId;
  /** The kind's Guide row heading and text: one source for the card and the Guide. */
  readonly heading: string;
  readonly text: string;
}

export interface HazardLevelMoments {
  readonly level: number;
  readonly allocation: HazardAllocation | null;
  readonly introCard: HazardIntroCardModel | null;
}

const NO_MOMENTS = (level: number): HazardLevelMoments => ({ level, allocation: null, introCard: null });

const isLive = (kind: HazardUnitKind, liveKinds: readonly HazardUnitKind[]): boolean => liveKinds.includes(kind);

export const buildHazardIntroCard = (kind: HazardUnitKind): HazardIntroCardModel => {
  const row = resolveLegacyGuideHazardRow(kind as LegacyGuideHazardKind);
  return { kind, glyph: row.id, heading: row.heading, text: row.text };
};

export interface ResolveHazardLevelMomentsOptions {
  readonly enabled: boolean;
  readonly level: unknown;
  readonly record: HazardExposureRecord;
  readonly saturationLevel: number;
  readonly liveKinds?: readonly HazardUnitKind[];
  /**
   * Kinds whose first-time moment belongs to the first-time card registry (R5 of
   * docs/design/MAZER-FIRST-TIME-CARDS-SPEC-2026-11-26.md; legacyFirstTimeHost.ts fires them on first touch). Their intro
   * card is never returned, so it is neither shown nor marked in `introsShown`. Empty or absent = today's behaviour.
   */
  readonly registryOwnedKinds?: readonly HazardUnitKind[];
}

/**
 * What a level start shows. Show-once: a card only for a first encounter whose card was never shown.
 * Pure and allocation-light
 * (one allocator call), so the card model is ready in the same frame the level starts. A registry-owned kind's
 * first encounter shows no intro card.
 */
export const resolveHazardLevelMoments = (options: ResolveHazardLevelMomentsOptions): HazardLevelMoments => {
  const level = toHazardScheduleLevel(options.level);
  if (!options.enabled) {
    return NO_MOMENTS(level);
  }
  const liveKinds = options.liveKinds ?? HAZARD_ONBOARDING_LIVE_KINDS;
  const allocation = allocateHazardUnitsForRecord(options.record, level, options.saturationLevel);
  const intro = allocation.firstEncounter;
  const introCard = intro !== null
    && isLive(intro, liveKinds)
    && !options.record.introsShown.includes(intro)
    && options.registryOwnedKinds?.includes(intro) !== true
    ? buildHazardIntroCard(intro)
    : null;
  return { level, allocation, introCard };
};

/** The record after a level start showed `moments` (same object when nothing was shown). */
export const markHazardMomentsShown = (
  record: HazardExposureRecord,
  moments: HazardLevelMoments
): HazardExposureRecord => {
  if (moments.introCard === null) {
    return record;
  }
  return mergeHazardExposureRecords(record, {
    v: record.v,
    stage: record.stage,
    introsShown: [moments.introCard.kind],
    tierPipThrough: 0
  });
};

/**
 * Kinds the Guide lists: met (stage reached or card shown) AND live, in schedule order. Empty while
 * the layer is off, so the Guide sheet keeps LEGACY_GUIDE_ROWS exactly.
 */
export const resolveHazardGuideKinds = (
  record: HazardExposureRecord,
  options: { enabled: boolean; liveKinds?: readonly HazardUnitKind[] }
): LegacyGuideHazardKind[] => {
  if (!options.enabled) {
    return [];
  }
  const liveKinds = options.liveKinds ?? HAZARD_ONBOARDING_LIVE_KINDS;
  return HAZARD_EXPOSURE_KIND_ORDER.flatMap((kind, index) => (
    kind === 'shard' && isLive(kind, liveKinds) && (index < record.stage || record.introsShown.includes(kind)) ? [kind] : []
  ));
};

export type HazardExposureStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Guarded read that also says when storage threw (`readFailed`): the stored record is then unknown, not empty,
 * and a caller must not write over it.
 */
export const readHazardExposureRecordChecked = (
  storage: HazardExposureStorage | null | undefined
): { readonly readFailed: boolean; readonly record: HazardExposureRecord } => {
  if (!storage) {
    return { readFailed: false, record: parseHazardExposureRecord(null) };
  }
  const read = readLegacyStorageItem(storage, HAZARD_EXPOSURE_STORAGE_KEY);
  return read.ok
    ? { readFailed: false, record: parseHazardExposureRecord(read.raw) }
    : { readFailed: true, record: parseHazardExposureRecord(null) };
};

/** Guarded read: no storage, a throwing storage or a bad value all give the empty record. */
export const readHazardExposureRecord = (storage: HazardExposureStorage | null | undefined): HazardExposureRecord => (
  readHazardExposureRecordChecked(storage).record
);

/** Guarded write of the canonical form. Returns false when nothing could be written. */
export const writeHazardExposureRecord = (
  storage: HazardExposureStorage | null | undefined,
  record: HazardExposureRecord
): boolean => {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(HAZARD_EXPOSURE_STORAGE_KEY, serializeHazardExposureRecord(record));
    return true;
  } catch {
    return false;
  }
};

export interface HazardOnboardingOptions {
  readonly enabled: boolean;
  /** Called on every read/write so a sign-in or Level Preview switch picks the right scope. */
  readonly resolveStorage: () => HazardExposureStorage | null | undefined;
  readonly saturationLevel: number;
  readonly liveKinds?: readonly HazardUnitKind[];
  /** See ResolveHazardLevelMomentsOptions.registryOwnedKinds (the scene passes them while first-time cards are on). */
  readonly registryOwnedKinds?: readonly HazardUnitKind[];
}

export interface HazardOnboarding {
  /**
   * Resolves and marks the level-start moments (writes the record only when something shows). An intro whose kind is
   * in `withheldKinds` is neither shown nor marked (e.g. the shard hint on a level whose shards did not place), so it
   * still shows the first time that kind really appears.
   */
  levelStart(level: unknown, options?: { readonly withheldKinds?: readonly HazardUnitKind[] }): HazardLevelMoments;
  /** Advances the stage on a first-encounter clear; never lowers it. */
  levelCleared(level: unknown): void;
  /** The stage to build `level` with (for the overlay's `exposureStage`). */
  exposureStageFor(level: unknown): number;
  guideKinds(): LegacyGuideHazardKind[];
  record(): HazardExposureRecord;
}

/** Null while the layer is off: the scene then has no onboarding object at all. */
export const createHazardOnboarding = (options: HazardOnboardingOptions): HazardOnboarding | null => {
  if (!options.enabled) {
    return null;
  }
  const liveKinds = options.liveKinds ?? HAZARD_ONBOARDING_LIVE_KINDS;
  const read = (): HazardExposureRecord => readHazardExposureRecord(options.resolveStorage());
  const write = (next: HazardExposureRecord): void => {
    writeHazardExposureRecord(options.resolveStorage(), next);
  };
  // A read that threw leaves the stored record unknown: the moment still shows this time, but nothing is written over it.
  const readForWrite = (): { readonly record: HazardExposureRecord; readonly save: (next: HazardExposureRecord) => void } => {
    const { readFailed, record } = readHazardExposureRecordChecked(options.resolveStorage());
    return { record, save: readFailed ? () => undefined : write };
  };
  return {
    levelStart(level, startOptions) {
      const { record, save } = readForWrite();
      const resolved = resolveHazardLevelMoments({
        enabled: true,
        level,
        record,
        saturationLevel: options.saturationLevel,
        liveKinds,
        registryOwnedKinds: options.registryOwnedKinds
      });
      const withheld = resolved.introCard !== null && startOptions?.withheldKinds?.includes(resolved.introCard.kind) === true;
      const moments = withheld ? { ...resolved, introCard: null } : resolved;
      const next = markHazardMomentsShown(record, moments);
      if (next !== record) {
        save(next);
      }
      return moments;
    },
    levelCleared(level) {
      const { record, save } = readForWrite();
      const next = advanceHazardExposureOnClear(record, { clearedLevel: level, saturationLevel: options.saturationLevel });
      if (next !== record) {
        save(next);
      }
    },
    exposureStageFor(level) {
      return resolveHazardExposureStage(read(), level);
    },
    guideKinds() {
      return resolveHazardGuideKinds(read(), { enabled: true, liveKinds });
    },
    record() {
      return read();
    }
  };
};
