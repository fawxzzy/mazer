// Coin pickups (MAZER-ECON-002 coin slice): the pure plan (legacyCoinPlan.ts), the live run + farm guard (legacyCoinRun.ts)
// and the balance store (legacyCoinStore.ts). Real generated boards, the same job MenuScene builds for play.
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import {
  COIN_ABSOLUTE_CAP,
  COIN_COUNT_CURVE,
  COIN_FIRST_LEVEL,
  COIN_MAX_FLOOR_SHARE,
  cappedCoinCount,
  coinCountForLevel,
  planLegacyCoins,
  resolveCoinEligibleCells
} from '../../src/legacy-runtime/legacyCoinPlan';
import { createLegacyCoinRun } from '../../src/legacy-runtime/legacyCoinRun';
import { COIN_LEDGER_MAX, COIN_STORE_UNREADABLE_SUFFIX, createLegacyCoinStore, parseCoinStoreRecord, resolveCoinStoreKey } from '../../src/legacy-runtime/legacyCoinStore';
import { resolveLegacyGatedKeyReservedCells } from '../../src/legacy-runtime/legacyGatedKeyPlan';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
/** Coins placed on the seed-7 phone board at L5 / 13 / 30 / 60 / 100 / 200 (the curve's ask, less the floor cap on small boards). */
const SEED7_PLACED = [2, 2, 3, 4, 5, 7];

const playBoard = (level: number, k = 0): LegacyMazeSnapshot => {
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot;
  return applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
};

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); }
  };
};

describe('coin count curve (Scarce, Zac 2026-12-11)', () => {
  test('none below level 2; one on level 2', () => {
    expect(coinCountForLevel(0)).toBe(0);
    expect(coinCountForLevel(1)).toBe(0);
    expect(coinCountForLevel(COIN_FIRST_LEVEL)).toBe(1);
  });

  test('the picked anchors: 2 / 2 / 3 / 4 / 5 / 7 / 14 at L5 / 13 / 30 / 60 / 100 / 200 / 999', () => {
    expect(COIN_COUNT_CURVE).toEqual({ base: 1, k: 0.42 });
    expect([5, 13, 30, 60, 100, 200, 999].map((l) => coinCountForLevel(l))).toEqual([2, 2, 3, 4, 5, 7, 14]);
  });

  test('the count never drops as the level climbs and stays under the absolute cap', () => {
    let last = 0;
    for (let level = 2; level <= 1200; level += 1) {
      const count = coinCountForLevel(level);
      expect(count).toBeGreaterThanOrEqual(last);
      expect(count).toBeLessThanOrEqual(COIN_ABSOLUTE_CAP);
      last = count;
    }
  });

  test('the floor cap holds a small board to its share, the absolute cap holds a huge one', () => {
    expect(cappedCoinCount(200, 20)).toBe(Math.floor(20 * COIN_MAX_FLOOR_SHARE));
    expect(cappedCoinCount(2, 0)).toBe(0);
    expect(cappedCoinCount(10_000_000, 100_000)).toBe(COIN_ABSOLUTE_CAP);
  });

  test('seed 7 on the phone board (the capture seed): the placed counts per level are pinned', () => {
    const placed = [5, 13, 30, 60, 100, 200].map((level) => {
      const maze = applyLegacyGatedKeys(
        runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, 7)) as LegacyMazeSnapshot,
        { mode: 'play', level, hazardLayerOn: true }
      );
      const keys = installShardsLikePlay(maze, level).run.describe().cells;
      return planLegacyCoins(maze, { level, avoid: keys }).coins.length;
    });
    expect(placed).toEqual(SEED7_PLACED);
  });
});
describe('coin plan on real boards', () => {
  test('level 1 has no coins; level 2 does', () => {
    expect(planLegacyCoins(playBoard(1), { level: 1 }).coins).toHaveLength(0);
    expect(planLegacyCoins(playBoard(2), { level: 2 }).coins.length).toBeGreaterThan(0);
  });

  test('deterministic: the same board and level give the same coins; a higher level asks for more', () => {
    const maze = playBoard(30);
    const a = planLegacyCoins(maze, { level: 30 });
    const b = planLegacyCoins(maze, { level: 30 });
    expect(b).toEqual(a);
    expect(planLegacyCoins(maze, { level: 999 }).wanted).toBeGreaterThan(a.wanted);
  });

  test.each([2, 10, 12, 30, 61, 100, 200])('level %i: coins avoid the start, star, keys, Switches, wrap mouths and the HUD; stay reachable and spaced', (level) => {
    for (let k = 0; k < 6; k += 1) {
      const maze = playBoard(level, k);
      const { run } = installShardsLikePlay(maze, level);
      const keys = run.describe().cells;
      const plan = planLegacyCoins(maze, { level, avoid: keys });
      const reserved = resolveLegacyGatedKeyReservedCells(maze, maze.grid as boolean[][], maze.bleedGates ?? []);
      const { cells } = resolveCoinEligibleCells(maze, keys);
      const eligible = new Set(cells);
      const seen = new Set<number>();
      for (const coin of plan.coins) {
        expect(maze.grid[coin.y]![coin.x]).toBe(true);
        expect(reserved.has(coin.index)).toBe(false);
        expect(eligible.has(coin.index)).toBe(true);
        expect(keys.some((key) => key.x === coin.x && key.y === coin.y)).toBe(false);
        expect(seen.has(coin.index)).toBe(false);
        seen.add(coin.index);
      }
      for (const a of plan.coins) {
        for (const b of plan.coins) {
          if (a !== b) expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(plan.spacing);
        }
      }
      expect(plan.coins.length).toBeLessThanOrEqual(Math.max(1, Math.floor(eligible.size * COIN_MAX_FLOOR_SHARE)));
      expect(plan.coins.length).toBeLessThanOrEqual(COIN_ABSOLUTE_CAP);
    }
  });

  test('sweep L2..L200: no coin cell is a start, star, key, Switch tile, wrap border or wrap mouth (measured against the board, not the reserved set)', () => {
    const levels = [2, 3, 5, 8, 12, 14, 20, 30, 31, 45, 61, 80, 100, 150, 200];
    let switchBoards = 0;
    let coinsChecked = 0;
    for (const level of levels) {
      for (let k = 0; k < 4; k += 1) {
        const maze = playBoard(level, k);
        const { run } = installShardsLikePlay(maze, level);
        const keys = run.describe().cells;
        const gates = maze.bleedGates ?? [];
        if (gates.length > 0) switchBoards += 1;
        // Independent of resolveLegacyGatedKeyReservedCells: the Switch tile, the wrap's border cells and the in-board mouths.
        const forbidden = new Set<string>([`${maze.start.x},${maze.start.y}`, `${maze.goal.x},${maze.goal.y}`]);
        for (const key of keys) forbidden.add(`${key.x},${key.y}`);
        for (const gate of gates) {
          forbidden.add(`${gate.x},${gate.y}`);
          // A wrap runs along a row (horizontal) or column (vertical): its two board-edge cells and the cell beside each are mouths.
          const edge = gate.axis === 'horizontal'
            ? [{ x: 0, y: gate.line }, { x: maze.width - 1, y: gate.line }]
            : [{ x: gate.line, y: 0 }, { x: gate.line, y: maze.height - 1 }];
          for (const cell of edge) forbidden.add(`${cell.x},${cell.y}`);
        }
        const plan = planLegacyCoins(maze, { level, avoid: keys });
        for (const coin of plan.coins) {
          coinsChecked += 1;
          expect(forbidden.has(`${coin.x},${coin.y}`), `L${level} k${k} coin ${coin.x},${coin.y}`).toBe(false);
        }
      }
    }
    // The sweep really covered Switch levels and a real number of coins (not an empty pass).
    expect(switchBoards).toBeGreaterThan(4);
    expect(coinsChecked).toBeGreaterThan(120);
  });

  test('about half the coins sit off the shortest route when enough off-route floor exists', () => {
    const maze = playBoard(100);
    const plan = planLegacyCoins(maze, { level: 100 });
    const off = plan.coins.filter((coin) => !coin.onRoute).length;
    expect(off).toBeGreaterThanOrEqual(Math.floor(plan.coins.length / 2));
  });

  test('the plan never moves the maze: the generated board is byte-identical with and without a coin plan', () => {
    const maze = playBoard(30);
    const before = JSON.stringify({ grid: maze.grid, start: maze.start, goal: maze.goal, gates: maze.bleedGates });
    planLegacyCoins(maze, { level: 30 });
    expect(JSON.stringify({ grid: maze.grid, start: maze.start, goal: maze.goal, gates: maze.bleedGates })).toBe(before);
  });

  test('a coin never sits in a pocket only a Switch opens', () => {
    for (let k = 0; k < 20; k += 1) {
      const maze = playBoard(61, k);
      if ((maze.bleedGates?.length ?? 0) === 0) continue;
      const plan = planLegacyCoins(maze, { level: 61 });
      const { cells } = resolveCoinEligibleCells(maze);
      const open = new Set(cells);
      for (const coin of plan.coins) expect(open.has(coin.index)).toBe(true);
    }
  });
});

describe('coin store', () => {
  test('round trip: bank, reload, balance and ids survive', () => {
    const storage = memoryStorage();
    const first = createLegacyCoinStore({ storage, scope: 'guest' });
    expect(first.bank('L2:1:5', 2)).toBe(true);
    expect(first.bank('L2:1:9', 2)).toBe(true);
    const second = createLegacyCoinStore({ storage, scope: 'guest' });
    expect(second.balance()).toBe(2);
    expect(second.isBanked('L2:1:5')).toBe(true);
    expect(second.levelCount(2)).toBe(2);
    expect(storage.data.has(resolveCoinStoreKey('guest'))).toBe(true);
    expect(resolveCoinStoreKey('user:abc')).toBe('mazer.coins.v1:user:abc');
  });

  test('idempotent: the same event id banks once', () => {
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    expect(store.bank('L2:1:5', 2)).toBe(true);
    expect(store.bank('L2:1:5', 2)).toBe(false);
    expect(store.balance()).toBe(1);
  });

  test('scopes do not share a balance', () => {
    const storage = memoryStorage();
    createLegacyCoinStore({ storage, scope: 'guest' }).bank('a', 2);
    expect(createLegacyCoinStore({ storage, scope: 'user:1' }).balance()).toBe(0);
  });

  test('storage that throws never throws into play: memory-only, persisted false', () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    const store = createLegacyCoinStore({ storage: throwing, scope: 'guest' });
    expect(store.persisted).toBe(false);
    expect(store.bank('x', 3)).toBe(true);
    expect(store.balance()).toBe(1);
    expect(store.persisted).toBe(false);
  });

  test('malformed or foreign-version data reads as empty', () => {
    for (const raw of ['', 'not json', '{"v":2}', '{"v":1,"base":-1,"ledger":[],"levels":{},"seq":0}', '{"v":1,"base":0,"ledger":[{"id":1}],"levels":{},"seq":0}', 'null']) {
      expect(parseCoinStoreRecord(raw).base).toBe(0);
      expect(parseCoinStoreRecord(raw).ledger).toHaveLength(0);
    }
  });

  test('one bad part of a readable record is dropped on its own; the good parts and the balance are kept (review #823)', () => {
    const raw = JSON.stringify({
      v: 1,
      base: 40,
      seq: 2,
      levels: { 2: 2, 3: 'x', 5: -1 },
      ledger: [
        { id: 'L2:1:5', kind: 'grant', amount: 1, level: 2, seq: 1 },
        { id: 1 },
        { id: 'L2:1:5', kind: 'grant', amount: 1, level: 2, seq: 1 },
        { id: 'L2:1:9', kind: 'grant', amount: 1, level: 2, seq: 7 },
        null
      ]
    });
    const record = parseCoinStoreRecord(raw);
    expect(record.base).toBe(40);
    expect(record.ledger.map((e) => e.id)).toEqual(['L2:1:5', 'L2:1:9']);
    expect(record.levels).toEqual({ 2: 2 });
    // seq stays above every kept event, so the next bank never reuses one.
    expect(record.seq).toBe(7);
    // A bad base reads as 0 without wiping the events.
    const badBase = parseCoinStoreRecord(JSON.stringify({ v: 1, base: 'nope', seq: 1, levels: {}, ledger: [{ id: 'a', kind: 'grant', amount: 1, level: 2, seq: 1 }] }));
    expect(badBase.base).toBe(0);
    expect(badBase.ledger).toHaveLength(1);
    // Through the store: the balance survives the bad entries and the next bank adds to it.
    const storage = memoryStorage();
    storage.setItem(resolveCoinStoreKey('guest'), raw);
    const store = createLegacyCoinStore({ storage, scope: 'guest' });
    expect(store.balance()).toBe(42);
    expect(store.bank('L3:1:1', 3)).toBe(true);
    expect(createLegacyCoinStore({ storage, scope: 'guest' }).balance()).toBe(43);
  });

  test('a record unreadable as a whole is copied aside once before the first overwrite (review #823)', () => {
    const storage = memoryStorage();
    const key = resolveCoinStoreKey('guest');
    const aside = `${key}${COIN_STORE_UNREADABLE_SUFFIX}`;
    storage.setItem(key, '{"v":9,"base":500}');
    const store = createLegacyCoinStore({ storage, scope: 'guest' });
    expect(store.balance()).toBe(0);
    expect(storage.data.get(aside)).toBe('{"v":9,"base":500}');
    store.bank('L2:1:1', 2);
    // A later unreadable record never replaces the first copy.
    storage.setItem(key, 'garbage');
    createLegacyCoinStore({ storage, scope: 'guest' });
    expect(storage.data.get(aside)).toBe('{"v":9,"base":500}');
    // A readable or absent record makes no copy.
    const clean = memoryStorage();
    createLegacyCoinStore({ storage: clean, scope: 'guest' }).bank('x', 2);
    createLegacyCoinStore({ storage: clean, scope: 'guest' });
    expect(clean.data.has(aside)).toBe(false);
  });

  test('the ledger folds into base past its cap and the balance stays exact', () => {
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    for (let i = 0; i < COIN_LEDGER_MAX + 25; i += 1) store.bank(`e${i}`, 2);
    expect(store.balance()).toBe(COIN_LEDGER_MAX + 25);
  });
});

describe('coin run and farm guard', () => {
  test('a pickup banks the coin once and removes it', () => {
    const maze = playBoard(12);
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    const run = createLegacyCoinRun();
    const shown = run.install(maze, { level: 12, store });
    expect(shown).toBeGreaterThan(0);
    const first = run.coins[0]!;
    const pickup = run.noteArrival(first);
    expect(pickup?.banked).toBe(true);
    expect(pickup?.balance).toBe(1);
    expect(run.coins).toHaveLength(shown - 1);
    expect(run.noteArrival(first)).toBeNull();
  });

  test('every cell of a multi-step move counts: arrival noted per cell takes every coin on the path', () => {
    const maze = playBoard(30);
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    const run = createLegacyCoinRun();
    run.install(maze, { level: 30, store });
    const all = [...run.coins];
    for (const coin of all) run.noteArrival({ x: coin.x, y: coin.y });
    expect(run.coins).toHaveLength(0);
    expect(store.balance()).toBe(all.length);
  });

  test('Reset level (same maze, same seed): taken coins stay taken', () => {
    const maze = playBoard(12);
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    const run = createLegacyCoinRun();
    const total = run.install(maze, { level: 12, store });
    run.noteArrival(run.coins[0]!);
    run.restart();
    expect(run.coins).toHaveLength(total - 1);
    expect(store.balance()).toBe(1);
  });

  test('reload on the same maze shows only the unbanked coins', () => {
    const maze = playBoard(12);
    const storage = memoryStorage();
    const run = createLegacyCoinRun();
    const total = run.install(maze, { level: 12, store: createLegacyCoinStore({ storage, scope: 'guest' }) });
    run.noteArrival(run.coins[0]!);
    const again = createLegacyCoinRun();
    expect(again.install(maze, { level: 12, store: createLegacyCoinStore({ storage, scope: 'guest' }) })).toBe(total - 1);
  });

  test('a re-seeded maze at the same level (rotation) is held to the level quota: no farming', () => {
    const storage = memoryStorage();
    const mazeA = playBoard(30, 0);
    const mazeB = playBoard(30, 1);
    const runA = createLegacyCoinRun();
    const total = runA.install(mazeA, { level: 30, store: createLegacyCoinStore({ storage, scope: 'guest' }) });
    for (const coin of [...runA.coins]) runA.noteArrival(coin);
    const store = createLegacyCoinStore({ storage, scope: 'guest' });
    expect(store.balance()).toBe(total);
    const runB = createLegacyCoinRun();
    runB.install(mazeB, { level: 30, store });
    expect(runB.coins.length).toBeLessThanOrEqual(Math.max(0, runB.planned!.coins.length - total));
    for (const coin of [...runB.coins]) runB.noteArrival(coin);
    expect(store.balance()).toBeLessThanOrEqual(Math.max(total, runB.planned!.coins.length));
  });

  test('level 1 installs nothing and a failing plan ships without coins', () => {
    const store = createLegacyCoinStore({ storage: memoryStorage(), scope: 'guest' });
    const run = createLegacyCoinRun();
    expect(run.install(playBoard(1), { level: 1, store })).toBe(0);
    expect(run.install({} as never, { level: 5, store })).toBe(0);
  });
});
