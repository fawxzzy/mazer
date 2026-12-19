/**
 * Star ratings store (legacyLevelStars.ts): the best rating per level for ONE account scope (`user:<id>`, or `guest` for a
 * signed-out player), kept under `mazer.stars.v1:<scope>`. Stars belong to the account, never to the device: a signed-in
 * player's record is the account's (synced by legacyLevelStarsSync.ts).
 *
 * Two owner rules (Zac 2026-12-18):
 *  - Stars are KEPT when a player resets progress. The reset's local effects are an explicit list of key bases
 *    (legacyProgressionResetFlow.ts), this key is not on it (a test pins that), and the server reset only touches the
 *    progression tables, never mazer_level_stars.
 *  - On sign-in the guest (device) stars move to the account, best per level (moveGuestLevelStarsToAccount below): the
 *    account's record is only ever raised, never lowered, and the guest slot is emptied once the account holds the result.
 *
 * One record per level: { stars, bestMoves, par }. Merge rule (here and in the SQL): the better record wins whole, under a
 * total order: more stars, then fewer moves, then the lower par. Keeping the record whole (not a per-field max) keeps the
 * moves and the par that earned the stars together, so the card and the pause line never mix two runs.
 *
 * Every read and write is wrapped: a full or blocked storage leaves the game playing with no stars, never an error.
 */
import { LEVEL_STARS_MAX_LEVEL, LEVEL_STARS_MAX_MOVES, type LevelStarCount } from './legacyLevelStars';

export const LEVEL_STARS_STORAGE_PREFIX = 'mazer.stars.v1:';

export interface LevelStarRecord {
  readonly stars: LevelStarCount;
  readonly bestMoves: number;
  readonly par: number;
}

export type LevelStarsMap = ReadonlyMap<number, LevelStarRecord>;

export type LevelStarsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const levelStarsStorageKey = (scope: string): string => `${LEVEL_STARS_STORAGE_PREFIX}${scope}`;

const isWhole = (value: unknown, min: number, max: number): value is number => (
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
);

/** Pure: a record from any value, or null when it is not a valid one. */
export const parseLevelStarRecord = (value: unknown): LevelStarRecord | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!isWhole(v.stars, 1, 3) || !isWhole(v.bestMoves, 1, LEVEL_STARS_MAX_MOVES) || !isWhole(v.par, 1, LEVEL_STARS_MAX_MOVES)) return null;
  return { stars: v.stars as LevelStarCount, bestMoves: v.bestMoves, par: v.par };
};

export const isLevelStarsLevel = (level: unknown): level is number => isWhole(level, 1, LEVEL_STARS_MAX_LEVEL);

/** Pure: is `a` strictly better than `b` (the total order in the header)? */
export const isLevelStarRecordBetter = (a: LevelStarRecord, b: LevelStarRecord | null | undefined): boolean => {
  if (!b) return true;
  if (a.stars !== b.stars) return a.stars > b.stars;
  if (a.bestMoves !== b.bestMoves) return a.bestMoves < b.bestMoves;
  return a.par < b.par;
};

/** Pure: the stored text as a map (invalid entries dropped). */
export const parseLevelStarsMap = (text: string | null | undefined): Map<number, LevelStarRecord> => {
  const out = new Map<number, LevelStarRecord>();
  if (typeof text !== 'string' || text.length === 0) return out;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const levels = (raw as { levels?: unknown }).levels;
  if (levels === null || typeof levels !== 'object' || Array.isArray(levels)) return out;
  for (const [key, value] of Object.entries(levels as Record<string, unknown>)) {
    const level = Number(key);
    const record = parseLevelStarRecord(value);
    if (isLevelStarsLevel(level) && record) out.set(level, record);
  }
  return out;
};

export const serializeLevelStarsMap = (map: LevelStarsMap): string => {
  const levels: Record<string, LevelStarRecord> = {};
  for (const level of [...map.keys()].sort((a, b) => a - b)) {
    const r = map.get(level)!;
    levels[String(level)] = { stars: r.stars, bestMoves: r.bestMoves, par: r.par };
  }
  return JSON.stringify({ v: 1, levels });
};

/** Pure: the sum of the best stars per level. */
export const totalLevelStars = (map: LevelStarsMap): number => {
  let total = 0;
  for (const r of map.values()) total += r.stars;
  return total;
};

/** Pure: `base` raised by every better record in `incoming`. Returns the new map and the levels that changed. */
export const mergeLevelStarsMaps = (
  base: LevelStarsMap,
  incoming: Iterable<readonly [number, LevelStarRecord]>
): { readonly map: Map<number, LevelStarRecord>; readonly changed: readonly number[] } => {
  const map = new Map(base);
  const changed: number[] = [];
  for (const [level, record] of incoming) {
    if (!isLevelStarsLevel(level) || parseLevelStarRecord(record) === null) continue;
    if (isLevelStarRecordBetter(record, map.get(level))) {
      map.set(level, record);
      changed.push(level);
    }
  }
  return { map, changed };
};

/** The scope of a signed-out player's record. */
export const LEVEL_STARS_GUEST_SCOPE = 'guest';

/**
 * Sign-in: move the guest's stars into the account's record, best per level (the same total order as every other merge, so
 * an account star is never lowered and a re-run changes nothing). The guest record is emptied ONLY after the account
 * record holds everything that was better, so a failed write leaves the stars on the guest side, never nowhere. Returns the
 * levels the account gained or improved (empty when there was nothing to move, nothing better, or a write failed).
 * `userScope` must be `user:<id>`; anything else moves nothing.
 */
export const moveGuestLevelStarsToAccount = (storage: LevelStarsStorage | null | undefined, userScope: string): readonly number[] => {
  if (!storage || !userScope.startsWith('user:') || userScope.length === 'user:'.length) return [];
  try {
    const guestKey = levelStarsStorageKey(LEVEL_STARS_GUEST_SCOPE);
    const guest = parseLevelStarsMap(storage.getItem(guestKey));
    if (guest.size === 0) return [];
    const account = createLevelStarsStore(storage, userScope);
    const accountBefore = account.read();
    const { map, changed } = mergeLevelStarsMaps(accountBefore, guest);
    if (changed.length > 0) {
      const key = levelStarsStorageKey(userScope);
      storage.setItem(key, serializeLevelStarsMap(map));
      // A write that did not stick (storage that swallows it) must not cost the guest its stars.
      // Compare by value, not size: a dropped write that would only IMPROVE an existing level keeps the same size.
      if (mergeLevelStarsMaps(parseLevelStarsMap(storage.getItem(key)), map).changed.length > 0) return [];
    }
    storage.setItem(guestKey, serializeLevelStarsMap(new Map()));
    return changed;
  } catch {
    return [];
  }
};

export interface LevelStarsStore {
  readonly scope: string;
  read(): Map<number, LevelStarRecord>;
  /** Raises the stored records with `incoming`; returns the levels that changed (empty on a storage failure). */
  merge(incoming: Iterable<readonly [number, LevelStarRecord]>): readonly number[];
}

export const createLevelStarsStore = (storage: LevelStarsStorage | null | undefined, scope: string): LevelStarsStore => {
  const key = levelStarsStorageKey(scope);
  const read = (): Map<number, LevelStarRecord> => {
    if (!storage) return new Map();
    try {
      return parseLevelStarsMap(storage.getItem(key));
    } catch {
      return new Map();
    }
  };
  return {
    scope,
    read,
    merge(incoming) {
      if (!storage) return [];
      const { map, changed } = mergeLevelStarsMaps(read(), incoming);
      if (changed.length === 0) return [];
      try {
        storage.setItem(key, serializeLevelStarsMap(map));
      } catch {
        return [];
      }
      return changed;
    }
  };
};
