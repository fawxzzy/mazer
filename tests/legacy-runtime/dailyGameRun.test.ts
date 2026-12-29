import { describe, expect, it } from 'vitest';
import { buildDailyMaze, dailyStep, replayDailyMoves, solveDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import { createDailyGameRun, dailyMazeToGameMaze, DAILY_GAME_LEVEL_LABEL } from '../../src/legacy-runtime/dailyGameRun';
import { syncLegacyBleedGatePassOver } from '../../src/legacy-runtime/legacyBleedGateState';
import { applyLegacyGatedKeys, pinLegacyGatedKeys, resolveLegacyGatedKeyPinnedCells } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { advanceLegacyPlayStep } from '../../src/legacy-runtime/legacyPlayStep';
import { consumeLegacyGenerationRequest, createLegacyGenerationRequest } from '../../src/legacy-runtime/legacyGenerationLifecycle';

const DELTA: Record<string, [number, number]> = { D: [0, 1], L: [-1, 0], R: [1, 0], U: [0, -1] };
const DAYS = ['2026-12-28', '2026-12-29', '2026-12-31', '2027-01-02', '2027-01-03'];

describe('Daily try on the game engine (dailyGameRun.ts)', () => {
  it('labels the build-in "DAILY LEVEL"', () => {
    expect(DAILY_GAME_LEVEL_LABEL).toBe('DAILY LEVEL');
  });

  // 2026-12-28: the Daily maze has no `generation` block, so the build-in (which reads its draw stage from
  // maze.generation.executionPlan) was skipped and the board went straight to idle: no tile build, no "DAILY LEVEL".
  it('a precomputed maze without a generation block gets the request plan, so the same build-in runs', () => {
    const daily = dailyMazeToGameMaze(buildDailyMaze('2026-12-31'));
    expect(daily.generation).toBeUndefined();
    const request = createLegacyGenerationRequest({
      currentSeed: daily.seed, dueAtMs: 0, mode: 'play', precomputedMazeOverride: daily, reason: 'play-start', scale: 50, seedOverride: daily.seed
    });
    const consumed = consumeLegacyGenerationRequest(request, 50);
    expect(consumed.grid).toBe(daily.grid);
    expect(consumed.generation?.executionPlan).toBe(request.executionPlan);
    expect(consumed.generation?.executionPlan.find((stage) => stage.id === 6)?.executionKind).toBe('row-slice');
    expect(consumed.generation?.buildKind).toBe(request.buildKind);
    // a generated maze keeps its own block untouched
    const generated = consumeLegacyGenerationRequest(createLegacyGenerationRequest({ currentSeed: 7, dueAtMs: 0, mode: 'play', reason: 'play-start', scale: 50 }), 50);
    const again = consumeLegacyGenerationRequest({ ...request, precomputedMaze: generated }, 50);
    expect(again).toBe(generated);
  });

  it('turns the core maze into a game maze without touching the core grid', () => {
    const daily = buildDailyMaze('2026-12-31');
    const before = JSON.stringify(daily.grid);
    const maze = dailyMazeToGameMaze(daily);
    expect(JSON.stringify(daily.grid)).toBe(before);
    expect(maze.width).toBe(daily.size);
    expect(maze.bleedGates?.length).toBe(daily.switches.length);
    expect(maze.solutionPath[0]).toEqual(daily.start);
    expect(maze.solutionPath.at(-1)).toEqual(daily.goal);
  });

  it.each(DAYS)('plays the core solution through the game step and the server replay accepts it (%s)', (day) => {
    const daily = buildDailyMaze(day, 'ab12');
    const run = createDailyGameRun(daily, 1);
    const maze = run.maze;
    let player = { ...maze.start };
    let trail = [{ ...player }];
    let t = 0;
    for (const code of solveDailyMaze(daily) ?? '') {
      const [dx, dy] = DELTA[code]!;
      const step = advanceLegacyPlayStep({ deltaX: dx, deltaY: dy, maze, player, toggleTrailFade: false, trail });
      expect(step.moved).toBe(true);
      run.noteStep(player, step.player);
      player = step.player;
      trail = step.trail;
      t += 100;
      syncLegacyBleedGatePassOver(maze, player, trail, t);
    }
    expect(player).toEqual(daily.goal);
    expect(run.desynced()).toBe(false);
    expect(run.finished()).toBe(true);
    expect(replayDailyMoves(daily, run.moves()).ok).toBe(true);
  });

  it('a shut wrap blocks the game step exactly where the core blocks it', () => {
    const daily = buildDailyMaze('2026-12-31');
    const maze = dailyMazeToGameMaze(daily);
    const wrap = daily.switches[0]!.wrap;
    const inner = wrap.axis === 'horizontal' ? { x: 1, y: wrap.line } : { x: wrap.line, y: 1 };
    if (maze.grid[inner.y]?.[inner.x] !== true) return;
    const step = advanceLegacyPlayStep({ deltaX: wrap.axis === 'horizontal' ? -1 : 0, deltaY: wrap.axis === 'horizontal' ? 0 : -1, maze, player: inner, toggleTrailFade: false, trail: [inner] });
    expect(step.moved).toBe(false);
  });

  it('splits a diagonal step into the straight order the core accepts', () => {
    const daily = buildDailyMaze('2026-12-28');
    const run = createDailyGameRun(daily, 1);
    const route = solveDailyMaze(daily) ?? '';
    // Find the first corner on the route (two different letters in a row) and play it as one diagonal.
    const i = [...route].findIndex((c, k) => k > 0 && c !== route[k - 1] && DELTA[c]![0] !== DELTA[route[k - 1]!]![0] && DELTA[c]![1] !== DELTA[route[k - 1]!]![1]);
    expect(i).toBeGreaterThan(0);
    let at = { ...daily.start };
    for (const code of route.slice(0, i - 1)) {
      const next = dailyStep(daily.size, at.x, at.y, code)!;
      run.noteStep(at, next);
      at = next;
    }
    const mid = dailyStep(daily.size, at.x, at.y, route[i - 1]!)!;
    const end = dailyStep(daily.size, mid.x, mid.y, route[i]!)!;
    run.noteStep(at, end);
    expect(run.desynced()).toBe(false);
    expect(run.moves()).toBe(route.slice(0, i + 1));
  });

  it('pins the Daily keys: the game cut is skipped and the key layer ships the core keys', () => {
    const daily = buildDailyMaze('2026-12-31');
    const run = createDailyGameRun(daily, 1);
    pinLegacyGatedKeys(run.maze, run.keys);
    expect(applyLegacyGatedKeys(run.maze, { level: 120, mode: 'play' })).toBe(run.maze);
    expect(resolveLegacyGatedKeyPinnedCells(run.maze)).toEqual(daily.keys.map((k) => k.y * daily.size + k.x));
  });

  it('reset starts the move list again', () => {
    const daily = buildDailyMaze('2026-12-28');
    const run = createDailyGameRun(daily, 2);
    const code = (solveDailyMaze(daily) ?? '')[0]!;
    run.noteStep(daily.start, dailyStep(daily.size, daily.start.x, daily.start.y, code)!);
    expect(run.moves()).toBe(code);
    run.reset();
    expect(run.moves()).toBe('');
    expect(run.tryNo).toBe(2);
  });
});
