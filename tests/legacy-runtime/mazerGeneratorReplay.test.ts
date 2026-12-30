import { describe, expect, it } from 'vitest';
import { DAILY_MODE_CONFIG, ENDLESS_MODE_CONFIG, DAILY_MODE_SIZE_BY_WEEKDAY, mazerMazeFingerprint } from '../../src/legacy-runtime/mazerGeneratorModes';
import {
  MAZER_MAX_MOVES_ABSOLUTE,
  MAZER_PINNED_ASPECT_RATIO,
  buildMazerPlayableMaze,
  mazerMaxMoves,
  resolveMazerPinnedGeneration,
  verifyMazerSubmission
} from '../../src/legacy-runtime/mazerGeneratorReplay';
import { resolveMazerModeInputs } from '../../src/legacy-runtime/mazerGeneratorModes';
import { clientFinishFor, routeLegs, weekDays } from './mazerFinishHelper';

// The server side of the Mazer Generator contract: the maze re-derived from (day, salt, try) with the Daily mode config alone, and
// the move list walked with the game's own step. These tests run the same module the Edge Function bundle carries.
const SALT = '0123456789abcdef';
const key = (day: string, tryNo = 1, salt = SALT) => ({ day, salt, tryNo });

describe('mazerGeneratorReplay: the pinned build', () => {
  it('pins every viewport input: a square board at the level\'s own scale, no growth, no HUD keep-out', () => {
    for (const day of weekDays('2027-01-04')) {
      const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(day))!;
      const pinned = resolveMazerPinnedGeneration(inputs);
      expect(pinned.aspectRatio).toBe(MAZER_PINNED_ASPECT_RATIO);
      expect(pinned.profile.gridGrowth).toBeUndefined();
      expect(pinned.profile.hudKeepOut).toBeUndefined();
      expect(pinned.seed).toBe(inputs.seed);
    }
  });

  it('the week builds the ladder\'s square boards, the same maze every time, a different one per salt', () => {
    const days = weekDays('2027-01-04');
    const sizes = days.map((day) => buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day))!.maze.width);
    expect(sizes).toEqual([...DAILY_MODE_SIZE_BY_WEEKDAY]);
    for (const day of days) {
      const a = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day))!;
      const b = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day))!;
      expect(a.maze.width).toBe(a.maze.height);
      expect(a.fingerprint).toBe(b.fingerprint);
      expect(a.fingerprint).toBe(mazerMazeFingerprint(a.maze));
      expect(a.fingerprint).toMatch(/^[0-9a-f]{32}$/);
      expect(a.shards.count).toBeGreaterThan(0);
    }
    const other = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(days[0] as string, 1, 'fedcba9876543210'))!;
    expect(other.fingerprint).not.toBe(buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(days[0] as string))!.fingerprint);
  });

  it('a mode that fixes nothing (Endless) has no key-derived maze', () => {
    expect(buildMazerPlayableMaze(ENDLESS_MODE_CONFIG, key('2027-01-04'))).toBeNull();
    expect(verifyMazerSubmission({ clientFingerprint: 'a'.repeat(32), config: ENDLESS_MODE_CONFIG, key: key('2027-01-04'), moves: 'R' })).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });
});

describe('mazerGeneratorReplay: real client finishes are verified', () => {
  it.each([
    ...weekDays('2027-01-04'),
    ...weekDays('2027-03-01')
  ])('%s: walk start -> keys in order -> end star', (day) => {
    const finish = clientFinishFor(key(day, 1 + (Date.parse(day) % 4)));
    const verdict = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day, finish.body.tryNo), moves: finish.moves });
    expect(verdict).toMatchObject({ fingerprint: finish.body.fingerprint, kind: 'verified', moves: finish.moves.length });
  });
});

describe('mazerGeneratorReplay: tampered finishes are refused with the v1 verdicts', () => {
  const day = '2027-01-06';
  const finish = clientFinishFor(key(day));
  const verify = (moves: string, clientFingerprint = finish.body.fingerprint) => verifyMazerSubmission({ clientFingerprint, config: DAILY_MODE_CONFIG, key: key(day), moves });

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
    const play = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day))!;
    // The start tile's own wall side: one letter that the step refuses is a blocked move at index 0.
    const blocked = (['U', 'D', 'L', 'R'] as const).map((letter) => verify(letter)).find((verdict) => verdict.kind === 'rejected' && verdict.reason === 'blocked');
    expect(blocked).toBeDefined();
    const tooLong = 'R'.repeat(mazerMaxMoves(play.maze) + 1);
    expect(verify(tooLong)).toMatchObject({ kind: 'rejected', reason: 'too-long' });
  });

  it('a route that skips the keys never finishes: the end star stays locked until every key is taken', () => {
    const scratch = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key(day))!;
    expect(scratch.shards.count).toBeGreaterThan(0);
    const leg = routeLegs(scratch.maze, scratch.maze.start, scratch.maze.goal);
    expect(leg).not.toBeNull();
    expect(verify((leg as { moves: string }).moves)).toMatchObject({ kind: 'rejected', reason: 'not-finished' });
  });

  it('the move cap never exceeds the database cap (mazer_daily_record_v1 c_max_moves = 5000)', () => {
    expect(MAZER_MAX_MOVES_ABSOLUTE).toBe(5000);
    for (const size of DAILY_MODE_SIZE_BY_WEEKDAY) expect(mazerMaxMoves({ height: size, width: size })).toBeLessThanOrEqual(5000);
  });

  it('a finish from another try, day or salt is a different maze (fingerprint client fault), never a rejection', () => {
    const otherSalt = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day, 1, 'fedcba9876543210'), moves: finish.moves });
    expect(otherSalt).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
    const otherDay = verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key('2027-01-07'), moves: finish.moves });
    expect(otherDay).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
  });
});
