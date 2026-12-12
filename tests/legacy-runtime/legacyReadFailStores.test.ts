import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  LEGACY_ENDLESS_CHECKPOINT_STORAGE_KEY,
  createLegacyEndlessCheckpointStore,
  loadLegacyEndlessCheckpoint,
  parseLegacyEndlessCheckpointRecord
} from '../../src/legacy-runtime/legacyEndlessCheckpointStore';
import {
  HAZARD_EXPOSURE_STORAGE_KEY,
  createHazardOnboarding,
  readHazardExposureRecordChecked
} from '../../src/legacy-runtime/legacyHazardOnboarding';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import {
  LEGACY_RATING_PROMPT_SETTLE_MS,
  LEGACY_RATING_PROMPT_STORAGE_PREFIX,
  createLegacyRatingPromptGate,
  readLegacyRatingPromptRecord,
  readLegacyRatingPromptRecordChecked,
  type LegacyRatingPromptFrame,
  type LegacyRatingPromptStep
} from '../../src/legacy-runtime/legacyRatingPrompt';
import { readLegacyStorageItem } from '../../src/legacy-runtime/legacyStorageRead';
import { addMailCleared, mailClearedKey, readMailCleared, resetMailClearedMemory } from '../../src/ui/mail/mailClearedStorage';
import { mailSeenKey, readMailSeen, resetMailSeenMemory, writeMailSeen } from '../../src/ui/mail/mailSeenStorage';
import { EXAMPLE_TUTORIAL_REGISTRY } from '../../src/tutorial/exampleTutorials.ts';
import { buildTutorialAckStorageKey, createTutorialAckStore, serializeTutorialAcks } from '../../src/tutorial/index.ts';
import type { TutorialToken } from '../../src/tutorial/index.ts';

// Read-fail stores (MAZER-DATA-005 / MAZER-DATA-006, same class as the coin store in #828): a storage wrapper whose
// read FAILS (getItem throws) must not fall back to an empty record and then write it over what the browser still
// holds. Every case below is the same sequence: stored record present, getItem throws, work happens, setItem spy
// must never run and the stored bytes must be unchanged. The matching "nothing stored yet" control proves a normal
// first read still starts a fresh record and writes it.

/** Map-backed storage whose reads can be switched to throw while writes keep working (the unsafe combination). */
const flakyStorage = (seed: Record<string, string> = {}) => {
  const data = new Map(Object.entries(seed));
  const control = { failReads: false };
  const setItem = vi.fn((key: string, value: string) => { data.set(key, value); });
  const storage = {
    getItem: (key: string): string | null => {
      if (control.failReads) throw new Error('denied');
      return data.get(key) ?? null;
    },
    setItem
  };
  return { control, data, setItem, storage };
};

describe('readLegacyStorageItem', () => {
  test('tells a stored value, an absent value and a failed read apart', () => {
    const flaky = flakyStorage({ k: 'v' });
    expect(readLegacyStorageItem(flaky.storage, 'k')).toEqual({ ok: true, raw: 'v' });
    expect(readLegacyStorageItem(flaky.storage, 'missing')).toEqual({ ok: true, raw: null });
    flaky.control.failReads = true;
    expect(readLegacyStorageItem(flaky.storage, 'k')).toEqual({ ok: false });
  });
});

describe('endless checkpoint store (MAZER-DATA-005)', () => {
  const key = LEGACY_ENDLESS_CHECKPOINT_STORAGE_KEY;
  const seedStored = () => {
    const seedStorage = flakyStorage();
    const seeded = createLegacyEndlessCheckpointStore(seedStorage.storage, { fallbackRunId: 'stored-run' });
    expect(seeded.apply({ event: 'start', eventId: 's1' })).toMatchObject({ outcome: 'applied', persisted: true });
    return seedStorage.data.get(key) as string;
  };

  test('a failed read keeps events in memory, reports persisted=false and never calls setItem', () => {
    const stored = seedStored();
    const flaky = flakyStorage({ [key]: stored });
    flaky.control.failReads = true;
    const store = createLegacyEndlessCheckpointStore(flaky.storage, { fallbackRunId: 'fresh-run' });
    expect(store.getLoadResult()).toMatchObject({
      persistBlocked: true, reason: 'read-failed', status: 'storage-unavailable', writeBlocked: false
    });
    // Player-facing behaviour is unchanged: the events still apply in memory.
    expect(store.apply({ event: 'start', eventId: 'a' })).toMatchObject({ outcome: 'applied', persisted: false });
    expect(store.apply({ event: 'complete', eventId: 'b' })).toMatchObject({ outcome: 'applied', persisted: false });
    expect(store.getRecord().sequence).toBe(2);
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(key)).toBe(stored);
    expect(parseLegacyEndlessCheckpointRecord(flaky.data.get(key)).record?.runId).toBe('stored-run');
  });

  test('control: an empty (absent) record is not a failed read and still persists as before', () => {
    const flaky = flakyStorage();
    const load = loadLegacyEndlessCheckpoint(flaky.storage, { fallbackRunId: 'fresh-run' });
    expect(load).toMatchObject({ persistBlocked: false, status: 'empty', writeBlocked: false });
    const store = createLegacyEndlessCheckpointStore(flaky.storage, { fallbackRunId: 'fresh-run' });
    expect(store.apply({ event: 'start', eventId: 'a' })).toMatchObject({ outcome: 'applied', persisted: true });
    expect(flaky.setItem).toHaveBeenCalledTimes(1);
    expect(parseLegacyEndlessCheckpointRecord(flaky.data.get(key)).record?.runId).toBe('fresh-run');
  });

  test('a newer-schema payload is persist-blocked too, and a corrupt one is still recoverable', () => {
    const future = flakyStorage({ [key]: JSON.stringify({ record: {}, schemaVersion: 2 }) });
    expect(loadLegacyEndlessCheckpoint(future.storage, { fallbackRunId: 'r' })).toMatchObject({ persistBlocked: true, writeBlocked: true });
    const corrupt = flakyStorage({ [key]: '{bad' });
    expect(loadLegacyEndlessCheckpoint(corrupt.storage, { fallbackRunId: 'r' })).toMatchObject({ persistBlocked: false, status: 'recovered-corrupt' });
  });
});

describe('rating prompt record (MAZER-DATA-006)', () => {
  const SETTLE = LEGACY_RATING_PROMPT_SETTLE_MS;
  const userKey = `${LEGACY_RATING_PROMPT_STORAGE_PREFIX}user-a`;
  const harness = (storage: ReturnType<typeof flakyStorage>['storage']) => {
    const gate = createLegacyRatingPromptGate({ storage: () => storage });
    let now = 0;
    const base: Omit<LegacyRatingPromptFrame, 'nowMs'> = {
      authResolved: true, level: '1', onMainMenu: true, sandbox: false, surfaceIdle: true, userId: 'user-a'
    };
    const frame = (patch: Partial<LegacyRatingPromptFrame> = {}): LegacyRatingPromptStep => {
      now += 16;
      return gate.poll({ ...base, nowMs: now, ...patch });
    };
    const enterMenu = (patch: Partial<LegacyRatingPromptFrame> = {}): LegacyRatingPromptStep[] => {
      frame({ ...patch, onMainMenu: false });
      const offers: LegacyRatingPromptStep[] = [];
      for (let elapsed = 0; elapsed <= SETTLE * 3; elapsed += 16) {
        const step = frame(patch);
        if (step.action === 'offer') offers.push(step);
      }
      return offers;
    };
    return { enterMenu, gate };
  };
  const stored = JSON.stringify({ dismissedAtLevel: 50, peakLevel: 73, submitted: true });

  test('a failed read, then a close and a saved rating in the same session, never write over the stored record', () => {
    const flaky = flakyStorage({ [userKey]: stored });
    flaky.control.failReads = true;
    const h = harness(flaky.storage);
    // Memory keeps this session consistent: the popup is offered once (the stored state is unknown), then stays closed.
    expect(h.enterMenu({ level: '120' })).toHaveLength(1);
    h.gate.markClosed({ highestLevel: 120, shown: true, userId: 'user-a' });
    expect(h.enterMenu({ level: '121' })).toEqual([]);
    h.gate.markSubmitted('user-a');
    expect(h.enterMenu({ level: '400' })).toEqual([]);
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(userKey)).toBe(stored);
    expect(readLegacyRatingPromptRecord(flaky.storage, 'user-a')).toEqual({ dismissedAtLevel: 50, peakLevel: 73, submitted: true });
  });

  test('once reads work again the further-along facts merge and writes resume', () => {
    const notYetRated = JSON.stringify({ dismissedAtLevel: 50, peakLevel: 73, submitted: false });
    const flaky = flakyStorage({ [userKey]: notYetRated });
    flaky.control.failReads = true;
    const h = harness(flaky.storage);
    h.enterMenu({ level: '120' });
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    h.gate.markClosed({ highestLevel: 120, shown: true, userId: 'user-a' });
    expect(flaky.setItem).toHaveBeenCalled();
    expect(JSON.parse(flaky.data.get(userKey) as string)).toMatchObject({ dismissedAtLevel: 120, submitted: false });
  });

  test('control: a first read with no stored record still starts a fresh record and writes it', () => {
    const flaky = flakyStorage();
    const h = harness(flaky.storage);
    expect(h.enterMenu({ level: '50' })).toHaveLength(1);
    expect(JSON.parse(flaky.data.get(userKey) as string)).toMatchObject({ dismissedAtLevel: null, peakLevel: 50, submitted: false });
    expect(readLegacyRatingPromptRecordChecked(flaky.storage, 'user-a')).toMatchObject({ readFailed: false });
  });

  test('the checked read flags only a thrown read: garbage and a missing key are readable', () => {
    const garbage = flakyStorage({ [userKey]: '{nope' });
    expect(readLegacyRatingPromptRecordChecked(garbage.storage, 'user-a').readFailed).toBe(false);
    expect(readLegacyRatingPromptRecordChecked(null, 'user-a').readFailed).toBe(false);
    garbage.control.failReads = true;
    expect(readLegacyRatingPromptRecordChecked(garbage.storage, 'user-a').readFailed).toBe(true);
  });
});

describe('hazard exposure record (same class, layer is lab-only)', () => {
  const SATURATION = GEOMETRY_BUDGET_SATURATION_LEVEL;
  const storedRecord = '{"v":1,"stage":1,"introsShown":["shard"],"tierPipThrough":0}';

  test('a failed read still shows the moment but never writes over the stored record', () => {
    const flaky = flakyStorage({ [HAZARD_EXPOSURE_STORAGE_KEY]: storedRecord });
    flaky.control.failReads = true;
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => flaky.storage, saturationLevel: SATURATION })!;
    expect(live.levelStart(10).introCard).not.toBeNull();
    live.levelCleared(10);
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(HAZARD_EXPOSURE_STORAGE_KEY)).toBe(storedRecord);
    expect(readHazardExposureRecordChecked(flaky.storage)).toMatchObject({ readFailed: false });
  });

  test('control: nothing stored yet still marks the intro and writes the record', () => {
    const flaky = flakyStorage();
    const live = createHazardOnboarding({ enabled: true, resolveStorage: () => flaky.storage, saturationLevel: SATURATION })!;
    expect(live.levelStart(10).introCard).not.toBeNull();
    expect(flaky.setItem).toHaveBeenCalled();
    expect(flaky.data.get(HAZARD_EXPOSURE_STORAGE_KEY)).toContain('"introsShown":["shard"]');
  });
});

describe('tutorial acknowledgements', () => {
  const welcome = EXAMPLE_TUTORIAL_REGISTRY.tokens.find((token) => token.id === 'example.welcome') as TutorialToken;
  const key = buildTutorialAckStorageKey('acct-1');
  const storedAcks = serializeTutorialAcks({ 'example.first-goal': { revision: 1, count: 2, firstAckedAt: 'a', lastAckedAt: 'b' } });

  test('a failed read keeps the acknowledgement in this session and never writes over the stored record', () => {
    const flaky = flakyStorage({ [key]: storedAcks });
    flaky.control.failReads = true;
    const store = createTutorialAckStore({ storage: { ...flaky.storage, removeItem: vi.fn() }, accountId: 'acct-1' });
    expect(store.acknowledge(welcome)).toEqual({ changed: true, persisted: false });
    expect(store.isAcknowledged(welcome)).toBe(true);
    expect(store.diagnostics()).toMatchObject({ storageError: true, unpersisted: true });
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(key)).toBe(storedAcks);
  });

  test('control: with working storage the acknowledgement persists next to the stored ones', () => {
    const flaky = flakyStorage({ [key]: storedAcks });
    const store = createTutorialAckStore({ storage: { ...flaky.storage, removeItem: vi.fn() }, accountId: 'acct-1' });
    expect(store.acknowledge(welcome)).toEqual({ changed: true, persisted: true });
    expect(Object.keys(store.snapshot()).sort()).toEqual(['example.first-goal', 'example.welcome']);
  });
});

describe('mail markers', () => {
  beforeEach(() => { resetMailClearedMemory(); resetMailSeenMemory(); });

  test('cleared ids: a failed read never writes over the stored list, and the session still sees the new id', () => {
    const key = mailClearedKey('u1');
    const storedList = JSON.stringify({ ids: ['2026-12-01-a'] });
    const flaky = flakyStorage({ [key]: storedList });
    flaky.control.failReads = true;
    const cleared = addMailCleared('u1', ['2026-12-05-a'], flaky.storage);
    expect([...cleared]).toEqual(['2026-12-05-a']);
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(key)).toBe(storedList);
    // Reads work again: stored and session ids merge, and the next add writes the union.
    expect([...readMailCleared('u1', flaky.storage)].sort()).toEqual(['2026-12-01-a', '2026-12-05-a']);
    addMailCleared('u1', ['2026-12-08-a'], flaky.storage);
    expect(JSON.parse(flaky.data.get(key) as string).ids.sort()).toEqual(['2026-12-01-a', '2026-12-05-a', '2026-12-08-a']);
  });

  test('seen markers: a failed read never writes over the stored markers', () => {
    const key = mailSeenKey('u1');
    const storedSeen = JSON.stringify({ updatesSeenThrough: '2026-12-08-a', casesSeenThrough: null });
    const flaky = flakyStorage({ [key]: storedSeen });
    flaky.control.failReads = true;
    const state = writeMailSeen('u1', { updatesSeenThrough: '2026-12-01-a', casesSeenThrough: null }, flaky.storage);
    expect(state.updatesSeenThrough).toBe('2026-12-01-a');
    expect(flaky.setItem).not.toHaveBeenCalled();
    flaky.control.failReads = false;
    expect(flaky.data.get(key)).toBe(storedSeen);
    expect(readMailSeen('u1', flaky.storage).updatesSeenThrough).toBe('2026-12-08-a');
  });

  test('control: with nothing stored, both still write', () => {
    const flaky = flakyStorage();
    addMailCleared('u1', ['2026-12-05-a'], flaky.storage);
    writeMailSeen('u1', { updatesSeenThrough: '2026-12-05-a', casesSeenThrough: null }, flaky.storage);
    expect(flaky.setItem).toHaveBeenCalledTimes(2);
  });
});
