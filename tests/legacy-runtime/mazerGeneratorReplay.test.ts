import { describe, expect, it } from 'vitest';
import { DAILY_MODE_CONFIG, ENDLESS_MODE_CONFIG, DAILY_MODE_SIZE_BY_WEEKDAY, mazerMazeFingerprint } from '../../src/legacy-runtime/mazerGeneratorModes';
import {
  MAZER_MAX_MOVES_ABSOLUTE,
  MAZER_SHAPE_BOUNDS,
  buildMazerPlayableMaze,
  mazerBoardCells,
  mazerMaxMoves,
  parseMazerDeviceShape,
  resolveMazerGeneration,
  resolveMazerLevelScale,
  verifyMazerSubmission
} from '../../src/legacy-runtime/mazerGeneratorReplay';
import { resolveMazerModeInputs } from '../../src/legacy-runtime/mazerGeneratorModes';
import { DEVICE_SHAPE_NAMES, clientFinishFor, deviceShapeFor, routeLegs, weekDays } from './mazerFinishHelper';

// The server side of the Mazer Generator contract (Option A, Zac 2026-12-29: each device keeps its own board shape): the maze
// re-derived from (day, salt, try) with the Daily mode config and the device shape the client sent, and the move list walked
// with the game's own step. These tests run the same module the Edge Function bundle carries.
const SALT = '0123456789abcdef';
const key = (day: string, tryNo = 1, salt = SALT) => ({ day, salt, tryNo });

describe('mazerGeneratorReplay: the shaped build', () => {
  it('the device shape only changes the board shape: seed, level, key stage and target complexity come from the day', () => {
    for (const day of weekDays('2027-01-04')) {
      const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(day))!;
      for (const name of DEVICE_SHAPE_NAMES) {
        const generation = resolveMazerGeneration(inputs, deviceShapeFor(key(day), name));
        expect(generation.seed).toBe(inputs.seed);
        expect(generation.exposureStage).toBe(inputs.exposureStage);
        expect(generation.targetComplexity).toBe(inputs.track.targetComplexity);
      }
    }
  });

  it('every screen shape builds a maze of its own shape, the same maze every time on that screen, a different one per salt', () => {
    const day = '2027-01-04';
    const prints = new Set<string>();
    for (const name of DEVICE_SHAPE_NAMES) {
      const shape = deviceShapeFor(key(day), name);
      const a = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), shape)!;
      const b = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), shape)!;
      expect(a.fingerprint).toBe(b.fingerprint);
      expect(a.fingerprint).toBe(mazerMazeFingerprint(a.maze));
      expect(a.fingerprint).toMatch(/^[0-9a-f]{32}$/);
      expect(a.shards.count).toBeGreaterThan(0);
      prints.add(a.fingerprint);
    }
    // Four screens, four boards: the shape is part of the maze (nothing forces one square).
    expect(prints.size).toBe(DEVICE_SHAPE_NAMES.length);
    const tall = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), deviceShapeFor(key(day), 'tall-phone'))!.maze;
    const wide = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), deviceShapeFor(key(day), 'desktop'))!.maze;
    expect(tall.height).toBeGreaterThan(tall.width);
    expect(wide.width).toBeGreaterThan(wide.height);
    const other = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day, 1, 'fedcba9876543210'), deviceShapeFor(key(day), 'tall-phone'))!;
    expect(other.fingerprint).not.toBe(buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), deviceShapeFor(key(day), 'tall-phone'))!.fingerprint);
  });

  it('the board grows with the weekday ladder on every screen shape (area follows the level scale squared)', () => {
    const days = weekDays('2027-01-04');
    const areas = days.map((day) => {
      const maze = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), deviceShapeFor(key(day), 'desktop'))!.maze;
      return maze.width * maze.height;
    });
    for (let i = 0; i < days.length; i += 1) {
      const size = DAILY_MODE_SIZE_BY_WEEKDAY[i] as number;
      expect(areas[i]).toBeGreaterThan(size * size * 0.8);
      expect(areas[i]).toBeLessThan(size * size * 1.5);
    }
  });

  it('a mode that fixes nothing (Endless) has no key-derived maze', () => {
    const shape = deviceShapeFor(key('2027-01-04'), 'tall-phone');
    expect(buildMazerPlayableMaze(ENDLESS_MODE_CONFIG, key('2027-01-04'), shape)).toBeNull();
    expect(verifyMazerSubmission({ clientFingerprint: 'a'.repeat(32), config: ENDLESS_MODE_CONFIG, key: key('2027-01-04'), moves: 'R', shape })).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });
});

describe('mazerGeneratorReplay: real client finishes are verified, on every screen shape', () => {
  it.each(
    [...weekDays('2027-01-04'), ...weekDays('2027-03-01')].map((day, i) => [day, DEVICE_SHAPE_NAMES[i % DEVICE_SHAPE_NAMES.length] as string] as const)
  )('%s on a %s screen: walk start -> keys in order -> end star', (day, name) => {
    const tryNo = 1 + (Date.parse(day) % 4);
    const finish = clientFinishFor(key(day, tryNo), deviceShapeFor(key(day, tryNo), name as (typeof DEVICE_SHAPE_NAMES)[number]));
    const verdict = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day, finish.body.tryNo), moves: finish.moves, shape: finish.body.shape });
    expect(verdict).toMatchObject({ fingerprint: finish.body.fingerprint, kind: 'verified', moves: finish.moves.length });
  });

  it('the shape survives the JSON the client sends (the server reads the parsed body)', () => {
    const day = '2027-01-05';
    const finish = clientFinishFor(key(day));
    const sent = JSON.parse(JSON.stringify(finish.body)) as typeof finish.body;
    const verdict = verifyMazerSubmission({ clientFingerprint: sent.fingerprint, config: DAILY_MODE_CONFIG, key: key(day), moves: sent.moves, shape: sent.shape });
    expect(verdict.kind).toBe('verified');
  });
});

describe('mazerGeneratorReplay: tampered finishes are refused with the v1 verdicts', () => {
  const day = '2027-01-06';
  const finish = clientFinishFor(key(day));
  const verify = (moves: string, clientFingerprint = finish.body.fingerprint, shape: unknown = finish.body.shape) => (
    verifyMazerSubmission({ clientFingerprint, config: DAILY_MODE_CONFIG, key: key(day), moves, shape })
  );

  it('an empty move list and a different fingerprint are client faults (the try is kept)', () => {
    expect(verify('')).toEqual({ fingerprint: null, kind: 'client-fault', reason: 'empty' });
    const flipped = (finish.body.fingerprint[0] === '0' ? '1' : '0') + finish.body.fingerprint.slice(1);
    expect(verify(finish.moves, flipped)).toEqual({ fingerprint: finish.body.fingerprint, kind: 'client-fault', reason: 'fingerprint' });
    expect(verify(finish.moves, 'f'.repeat(16))).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });

  it('a route that stops short, walks into a wall, uses a bad letter, runs on after the star or is too long is rejected', () => {
    expect(verify(finish.moves.slice(0, -1))).toMatchObject({ kind: 'rejected', reason: 'not-finished' });
    expect(verify(`${finish.moves}R`)).toMatchObject({ kind: 'rejected', reason: 'moves-after-goal' });
    expect(verify(`X${finish.moves}`)).toMatchObject({ kind: 'rejected', reason: 'bad-move' });
    const blocked = (['U', 'D', 'L', 'R'] as const).map((letter) => verify(letter)).find((verdict) => verdict.kind === 'rejected' && verdict.reason === 'blocked');
    expect(blocked).toBeDefined();
    expect(verify('R'.repeat(mazerMaxMoves(finish.play.maze) + 1))).toMatchObject({ kind: 'rejected', reason: 'too-long' });
  });

  it('a route that skips the keys never finishes: the end star stays locked until every key is taken', () => {
    const scratch = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), finish.body.shape)!;
    expect(scratch.shards.count).toBeGreaterThan(0);
    const leg = routeLegs(scratch.maze, scratch.maze.start, scratch.maze.goal);
    expect(leg).not.toBeNull();
    expect(verify((leg as { moves: string }).moves)).toMatchObject({ kind: 'rejected', reason: 'not-finished' });
  });

  it('the move cap never exceeds the database cap (mazer_daily_record_v1 c_max_moves = 5000)', () => {
    expect(MAZER_MAX_MOVES_ABSOLUTE).toBe(5000);
    for (const name of DEVICE_SHAPE_NAMES) {
      const maze = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), deviceShapeFor(key(day), name))!.maze;
      expect(mazerMaxMoves(maze)).toBeLessThanOrEqual(5000);
    }
  });

  it('a finish from another try, day or salt is a different maze (fingerprint client fault), never a rejection', () => {
    const otherSalt = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day, 1, 'fedcba9876543210'), moves: finish.moves, shape: finish.body.shape });
    expect(otherSalt).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
    const otherDay = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key('2027-01-07'), moves: finish.moves, shape: finish.body.shape });
    expect(otherDay).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });

  it('a finish claimed under a DIFFERENT shape than the maze was built with is a different maze (fingerprint client fault)', () => {
    // The player's maze is the tall phone's; claiming the desktop shape for it rebuilds another maze, so the fingerprint differs.
    expect(verify(finish.moves, finish.body.fingerprint, deviceShapeFor(key(day), 'desktop'))).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });
});

describe('mazerGeneratorReplay: the device shape is bounded (what the server can and cannot check)', () => {
  const day = '2027-01-06';
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(day))!;
  const levelScale = resolveMazerLevelScale(inputs.track);
  const good = deviceShapeFor(key(day), 'tall-phone');
  const parse = (shape: unknown) => parseMazerDeviceShape(shape, levelScale);

  it('accepts every screen shape and returns a clean copy', () => {
    for (const name of DEVICE_SHAPE_NAMES) expect(parse(deviceShapeFor(key(day), name))).toEqual(deviceShapeFor(key(day), name));
    expect(parse({ ...good, extra: 'ignored' })).toEqual(good);
    expect(parse({ ...good, gridGrowth: undefined, hudKeepOut: undefined })).toEqual({ ...good, gridGrowth: null, hudKeepOut: null });
  });

  it('refuses anything missing, malformed or outside the bounds, without throwing', () => {
    const bad: unknown[] = [
      null, undefined, 7, 'x', [], {},
      { ...good, aspectRatio: MAZER_SHAPE_BOUNDS.aspectMin - 0.01 },
      { ...good, aspectRatio: MAZER_SHAPE_BOUNDS.aspectMax + 0.01 },
      { ...good, aspectRatio: Number.NaN },
      { ...good, aspectRatio: '1' },
      { ...good, scale: levelScale * MAZER_SHAPE_BOUNDS.scaleMinShare - 0.01 },
      { ...good, scale: levelScale + 0.01 },
      { ...good, scale: Number.POSITIVE_INFINITY },
      { ...good, fraction: -0.01 },
      { ...good, fraction: 1.01 },
      { ...good, gridGrowth: { rows: MAZER_SHAPE_BOUNDS.growthMax + 1, cols: 0 } },
      { ...good, gridGrowth: { rows: -1, cols: 0 } },
      { ...good, gridGrowth: { rows: 2 } },
      { ...good, gridGrowth: 'big' },
      { ...good, hudKeepOut: 'all' },
      { ...good, hudKeepOut: Array.from({ length: MAZER_SHAPE_BOUNDS.keepOutRectsMax + 1 }, () => ({ cols: 1, left: 0, rows: 1, top: 0 })) },
      { ...good, hudKeepOut: [{ cols: MAZER_SHAPE_BOUNDS.keepOutCellsMax + 1, left: 0, rows: 1, top: 0 }] },
      // each rectangle is within its own cap but together they cover more than keepOutAreaMax
      { ...good, hudKeepOut: Array.from({ length: 3 }, (_, i) => ({ cols: MAZER_SHAPE_BOUNDS.keepOutCellsMax, left: 0, rows: Math.ceil(MAZER_SHAPE_BOUNDS.keepOutAreaMax / 3 / MAZER_SHAPE_BOUNDS.keepOutCellsMax) + 1, top: i * 10 })) },
      { ...good, hudKeepOut: [{ cols: MAZER_SHAPE_BOUNDS.keepOutCellsMax, left: 0, rows: Math.floor(MAZER_SHAPE_BOUNDS.keepOutAreaMax / MAZER_SHAPE_BOUNDS.keepOutCellsMax) + 1, top: 0 }] },
      { ...good, hudKeepOut: [{ cols: 0, left: 0, rows: 1, top: 0 }] },
      { ...good, hudKeepOut: [{ cols: 1, left: 0, rows: 1, top: MAZER_SHAPE_BOUNDS.keepOutOriginMax + 1 }] },
      { ...good, hudKeepOut: [null] }
    ];
    for (const shape of bad) expect(parse(shape)).toBeNull();
  });

  it('the cell estimate the server checks before building equals the board the generator builds, on every screen shape', () => {
    for (const name of DEVICE_SHAPE_NAMES) {
      const shape = deviceShapeFor(key(day), name);
      const maze = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day), shape)!.maze;
      expect(mazerBoardCells(resolveMazerGeneration(inputs, shape))).toBe(maze.width * maze.height);
      expect(maze.width * maze.height).toBeLessThan(MAZER_SHAPE_BOUNDS.cellsMax);
      expect(maze.width * maze.height).toBeGreaterThanOrEqual(MAZER_SHAPE_BOUNDS.cellsMin);
    }
  });

  it('the largest board the numbers alone allow is refused before it is built (client fault, no CPU spent); a real board is not', () => {
    const worst = { aspectRatio: MAZER_SHAPE_BOUNDS.aspectMin, fraction: 1, gridGrowth: { cols: MAZER_SHAPE_BOUNDS.growthMax, rows: MAZER_SHAPE_BOUNDS.growthMax }, hudKeepOut: null, scale: levelScale };
    expect(parse(worst)).not.toBeNull();
    expect(mazerBoardCells(resolveMazerGeneration(inputs, worst))).toBeGreaterThan(MAZER_SHAPE_BOUNDS.cellsMax);
    const started = performance.now();
    const verdict = verifyMazerSubmission({ clientFingerprint: 'a'.repeat(32), config: DAILY_MODE_CONFIG, key: key(day), moves: 'R', shape: worst });
    expect(verdict).toEqual({ fingerprint: null, kind: 'client-fault', reason: 'fingerprint' });
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('a board smaller than any real screen builds is refused before it is built too (the slow builds are the small forged ones)', () => {
    // 2027-01-04 is the smallest level of the Daily's size ladder (897 cells at the level's own scale); at the scale floor it builds fewer than cellsMin
    const smallDay = '2027-01-04';
    const smallInputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(smallDay))!;
    const smallScale = resolveMazerLevelScale(smallInputs.track);
    const real = { aspectRatio: 1, fraction: 0.6, gridGrowth: null, hudKeepOut: null, scale: smallScale };
    expect(mazerBoardCells(resolveMazerGeneration(smallInputs, real))).toBeGreaterThanOrEqual(MAZER_SHAPE_BOUNDS.cellsMin);
    const small = { ...real, scale: smallScale * MAZER_SHAPE_BOUNDS.scaleMinShare };
    expect(parseMazerDeviceShape(small, smallScale)).not.toBeNull();
    expect(mazerBoardCells(resolveMazerGeneration(smallInputs, small))).toBeLessThan(MAZER_SHAPE_BOUNDS.cellsMin);
    const started = performance.now();
    const verdict = verifyMazerSubmission({ clientFingerprint: 'a'.repeat(32), config: DAILY_MODE_CONFIG, key: key(smallDay), moves: 'R', shape: small });
    expect(verdict).toEqual({ fingerprint: null, kind: 'client-fault', reason: 'fingerprint' });
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('an out-of-bounds shape in a finish is a client fault, never a rejection: the try is kept', () => {
    const finish = clientFinishFor(key(day));
    for (const shape of [undefined, null, { ...good, scale: levelScale * 0.1 }, { ...good, aspectRatio: 9 }]) {
      expect(verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day), moves: finish.moves, shape })).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
    }
  });
});
