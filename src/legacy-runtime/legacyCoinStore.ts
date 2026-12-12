/**
 * Coin balance (MAZER-ECON-002, coin slice): a local, versioned, append-only record of the coins a player took.
 *
 * Key `mazer.coins.v1:<scope>`, the scope convention of `mazer.firsttime.seen.v1` (`user:<id>` or `guest`, from
 * resolveLegacyAuthStorageScope). Device-local only: no server ledger, no spending, no shop (the later economy slices read
 * this shape).
 *
 * Shape (compatible with docs/architecture/MAZER-OFFLINE-SYNC-CONTRACT.md section 3, tier 3): the balance is DERIVED from an
 * append-only event ledger of grants, each with a client-generated event id, so replaying the same id is a no-op and two
 * devices can merge by union of ids. The ledger keeps its newest LEDGER_MAX events; older ones are folded into `base` so
 * `balance = base + sum(ledger amounts)` always holds.
 *
 * Farm guard (see legacyCoinRun.ts for the rule): a coin banks once by its event id AND a level never banks more coins than
 * its plan holds (`levels[L]`), so a rotated or re-seeded maze at the same level cannot be milked.
 *
 * Every storage call is inside try/catch: a failure keeps the session working from memory and never throws into play.
 * `?previewLevel=N` hands this store the scene's in-memory sandbox storage, so a preview run writes nothing to the device.
 */

export const COIN_STORE_KEY_BASE = 'mazer.coins.v1';
export const COIN_STORE_VERSION = 1;
/** Newest ledger events kept; older ones fold into `base`. */
export const COIN_LEDGER_MAX = 400;

export interface CoinStoreStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CoinLedgerEvent {
  readonly id: string;
  readonly kind: 'grant';
  readonly amount: number;
  readonly level: number;
  /** Per-account sequence, ascending. */
  readonly seq: number;
}

export interface CoinStoreRecord {
  readonly v: typeof COIN_STORE_VERSION;
  /** Coins folded out of the ledger tail. */
  readonly base: number;
  readonly ledger: readonly CoinLedgerEvent[];
  /** Coins banked per level (the farm-guard quota). */
  readonly levels: Readonly<Record<string, number>>;
  readonly seq: number;
}

export const resolveCoinStoreKey = (scope: string): string => `${COIN_STORE_KEY_BASE}:${scope}`;

const EMPTY: CoinStoreRecord = Object.freeze({ v: COIN_STORE_VERSION, base: 0, ledger: Object.freeze([]), levels: Object.freeze({}), seq: 0 });

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Parses a stored record; anything malformed (or another version) reads as empty. Never throws. */
export const parseCoinStoreRecord = (raw: string | null | undefined): CoinStoreRecord => {
  if (typeof raw !== 'string' || raw.length === 0) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<CoinStoreRecord> | null;
    if (value === null || typeof value !== 'object' || value.v !== COIN_STORE_VERSION) return EMPTY;
    if (!isCount(value.base) || !isCount(value.seq) || !Array.isArray(value.ledger)) return EMPTY;
    const ledger: CoinLedgerEvent[] = [];
    for (const event of value.ledger as unknown[]) {
      const e = event as Partial<CoinLedgerEvent> | null;
      if (e === null || typeof e !== 'object' || typeof e.id !== 'string' || e.kind !== 'grant' || !isCount(e.amount) || !isCount(e.level) || !isCount(e.seq)) return EMPTY;
      ledger.push({ id: e.id, kind: 'grant', amount: e.amount, level: e.level, seq: e.seq });
    }
    const levels: Record<string, number> = {};
    const rawLevels = value.levels;
    if (rawLevels === null || typeof rawLevels !== 'object') return EMPTY;
    for (const [key, count] of Object.entries(rawLevels as Record<string, unknown>)) {
      if (!isCount(count)) return EMPTY;
      levels[key] = count;
    }
    return { v: COIN_STORE_VERSION, base: value.base, ledger, levels, seq: value.seq };
  } catch {
    return EMPTY;
  }
};

export interface LegacyCoinStore {
  readonly storageKey: string;
  balance(): number;
  isBanked(id: string): boolean;
  /** Coins banked on `level` so far (the quota the plan's count is checked against). */
  levelCount(level: number): number;
  /** Banks one coin once. Returns false when the id was already banked (an idempotent replay). */
  bank(id: string, level: number, amount?: number): boolean;
  /** True while the last write reached storage (false = memory only, e.g. storage throws or is full). */
  readonly persisted: boolean;
}

export interface LegacyCoinStoreOptions {
  /** The scene's storage (the Level Preview sandbox in preview). Omit = memory only. */
  readonly storage?: CoinStoreStorage | null;
  /** `user:<id>` or `guest`. */
  readonly scope: string;
}

export const createLegacyCoinStore = (options: LegacyCoinStoreOptions): LegacyCoinStore => {
  const storageKey = resolveCoinStoreKey(options.scope);
  const storage = options.storage ?? null;
  let record: CoinStoreRecord = EMPTY;
  let persisted = storage !== null;
  if (storage !== null) {
    try {
      record = parseCoinStoreRecord(storage.getItem(storageKey));
    } catch {
      persisted = false;
    }
  }
  const sum = (r: CoinStoreRecord): number => r.ledger.reduce((total, e) => total + e.amount, r.base);
  const ids = new Set(record.ledger.map((e) => e.id));
  return {
    storageKey,
    get persisted() { return persisted; },
    balance: () => sum(record),
    isBanked: (id) => ids.has(id),
    levelCount: (level) => record.levels[String(Math.floor(level))] ?? 0,
    bank: (id, level, amount = 1) => {
      if (typeof id !== 'string' || id.length === 0 || ids.has(id) || !isCount(amount) || amount <= 0) return false;
      const lvl = Math.max(0, Math.floor(level));
      let ledger = [...record.ledger, { id, kind: 'grant' as const, amount, level: lvl, seq: record.seq + 1 }];
      let base = record.base;
      if (ledger.length > COIN_LEDGER_MAX) {
        const folded = ledger.slice(0, ledger.length - COIN_LEDGER_MAX);
        base += folded.reduce((total, e) => total + e.amount, 0);
        ledger = ledger.slice(ledger.length - COIN_LEDGER_MAX);
        // An id folded out of the tail stays banked for the session; the per-level quota keeps a replay from re-granting it.
      }
      record = { v: COIN_STORE_VERSION, base, ledger, levels: { ...record.levels, [String(lvl)]: (record.levels[String(lvl)] ?? 0) + amount }, seq: record.seq + 1 };
      ids.add(id);
      if (storage !== null) {
        try {
          storage.setItem(storageKey, JSON.stringify(record));
          persisted = true;
        } catch {
          persisted = false;
        }
      }
      return true;
    }
  };
};
