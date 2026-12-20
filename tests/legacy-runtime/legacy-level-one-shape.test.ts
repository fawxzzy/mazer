/**
 * Level 1 redo, option C (Zac's pick 2026-12-18; `?level1=bend` or the build default): the pure rules. Flag parsing
 * (unknown or no flag = the build default, which is still today), the removed compare-only lab values, which profiles the
 * flag may touch (corridor only), the bend cells on every board orientation, the generated maze (solvable, border ring
 * wall, route = solution path, default unchanged), the guide plan and the board cell mapper.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle.ts';
import {
  createEmptyLegacyProgressionState,
  resolveLegacyMazeGenerationProfileForProgression
} from '../../src/legacy-runtime/legacyProgression.ts';
import { createLegacyMaze, normalizeLegacyMazeGenerationProfile, resolveLegacyPlayableShortestPath } from '../../src/legacy-runtime/legacyMaze.ts';
import {
  LEGACY_LEVEL_ONE_BUILD_DEFAULT,
  LEGACY_LEVEL_ONE_PICKED_VARIANT,
  LEGACY_LEVEL_ONE_VARIANTS,
  applyLegacyLevelOneShape,
  isLegacyLevelOneWordless,
  resolveLegacyCorridorShapeCells,
  resolveLegacyCorridorStepOver,
  resolveLegacyLevelOneShape,
  resolveLegacyLevelOneVariant
} from '../../src/legacy-runtime/legacyLevelOneShape.ts';
import {
  LEGACY_LEVEL_ONE_GUIDE_AHEAD,
  LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS,
  LEGACY_LEVEL_ONE_GUIDE_STAGGER_MS,
  hasLegacyLevelOneGuideBeenLearned,
  resolveLegacyLevelOneGuideCells,
  resolveLegacyLevelOneGuideDelayMs,
  resolveLegacyLevelOneGuideIndex
} from '../../src/legacy-runtime/legacyLevelOneGuidePlan.ts';
import {
  LEGACY_LEVEL_ONE_GUIDE_LIT_MS,
  resolveLegacyLevelOneGuideAngle,
  resolveLegacyLevelOneGuideCss
} from '../../src/render/legacyLevelOneGuide.ts';
import { resolveTextCardCellMapper } from '../../src/render/textCardPlacement.ts';

const BOARDS: ReadonlyArray<readonly [number, number]> = [[27, 45], [29, 29], [41, 25], [35, 35], [25, 41], [21, 37], [60, 60]];
const key = (cell: { x: number; y: number }): string => `${cell.x},${cell.y}`;

describe('build default and pick: the default is the pick since 2026-12-20 (Zac R4)', () => {
  it('the build default is the pick, C (the bend with the wordless guide); ?level1=today is the way back', () => {
    expect(LEGACY_LEVEL_ONE_BUILD_DEFAULT).toBe('bend');
    expect(LEGACY_LEVEL_ONE_BUILD_DEFAULT).toBe(LEGACY_LEVEL_ONE_PICKED_VARIANT);
    expect(LEGACY_LEVEL_ONE_PICKED_VARIANT).toBe('bend');
    expect([...LEGACY_LEVEL_ONE_VARIANTS]).toEqual(['today', 'bend']);
  });

  it('no flag follows the build default, whatever it is (the flip is one constant)', () => {
    expect(resolveLegacyLevelOneVariant('')).toBe(LEGACY_LEVEL_ONE_BUILD_DEFAULT);
    expect(resolveLegacyLevelOneVariant('', 'bend')).toBe('bend');
    expect(resolveLegacyLevelOneVariant('', 'today')).toBe('today');
    expect(resolveLegacyLevelOneVariant('?level1=today', 'bend')).toBe('today');
    expect(resolveLegacyLevelOneVariant('?level1=bend', 'today')).toBe('bend');
    expect(applyLegacyLevelOneShape({ layout: 'corridor' as const }, '', 'bend')).toEqual({ layout: 'corridor', corridorShape: 'bend' });
  });
});

describe('flag parsing: bend and today win, anything else is the build default', () => {
  it.each([
    [undefined, 'bend'], [null, 'bend'], ['', 'bend'], ['?', 'bend'], ['?level1=', 'bend'], ['?level1=nope', 'bend'],
    ['?level1=BEND', 'bend'], ['level1=bend', 'bend'], ['?x=1&level1=bend', 'bend'], ['?level1= bend ', 'bend'],
    ['?level1=today', 'today'], ['?level1=TODAY', 'today'], ['?level=today', 'bend'],
    // The compare-only lab values of the options page were removed with the pick: they read as no flag.
    ['?level1=guide', 'bend'], ['?level1=fork', 'bend']
  ] as const)('%s -> %s', (search, expected) => {
    expect(resolveLegacyLevelOneVariant(search)).toBe(expected);
  });

  it('reads a URLSearchParams; the removed values fall back to a flipped default too', () => {
    expect(resolveLegacyLevelOneVariant(new URLSearchParams('level1=bend'))).toBe('bend');
    expect(resolveLegacyLevelOneVariant('?level1=guide', 'today')).toBe('today');
    expect(resolveLegacyLevelOneVariant('?level1=guide', 'bend')).toBe('bend');
    expect(resolveLegacyLevelOneVariant('?level1=fork', 'bend')).toBe('bend');
  });

  it('only today keeps the text card; bend reshapes the line and adds the guide', () => {
    expect(LEGACY_LEVEL_ONE_VARIANTS.map(isLegacyLevelOneWordless)).toEqual([false, true]);
    expect(LEGACY_LEVEL_ONE_VARIANTS.map(resolveLegacyLevelOneShape)).toEqual(['straight', 'bend']);
  });
});

describe('the removed lab values stay removed (repo rule: compare-only flags go with the pick)', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

  it('no source file names ?level1=guide or ?level1=fork, and no corridor shape is a fork', () => {
    const offenders = walk('src')
      .filter((path) => /\.(ts|tsx|js|mjs|html)$/.test(path))
      .filter((path) => /level1=(guide|fork)\b|corridorShape\s*[:=]+\s*'fork'|'bend'\s*\|\s*'fork'/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('applyLegacyLevelOneShape touches only the corridor profile, only for bend', () => {
  const corridor = { layout: 'corridor' as const };
  const other = { layout: undefined, journeyLegs: 3 };

  it('returns the same object when nothing changes', () => {
    expect(applyLegacyLevelOneShape(corridor, '', 'today')).toBe(corridor);
    expect(applyLegacyLevelOneShape(corridor, '?level1=today')).toBe(corridor);
    expect(applyLegacyLevelOneShape(corridor, '?level1=wat', 'today')).toBe(corridor);
    // With the default now the bend, no flag (or an unknown one) reshapes the corridor.
    expect(applyLegacyLevelOneShape(corridor, '')).toEqual({ layout: 'corridor', corridorShape: 'bend' });
    expect(applyLegacyLevelOneShape(corridor, '?level1=wat')).toEqual({ layout: 'corridor', corridorShape: 'bend' });
    expect(applyLegacyLevelOneShape(other, '')).toBe(other);
    expect(applyLegacyLevelOneShape(other, '?level1=bend')).toBe(other);
    expect(applyLegacyLevelOneShape(other, '', 'bend')).toBe(other);
    expect(applyLegacyLevelOneShape({}, '?level1=bend')).toEqual({});
  });

  it('adds the shape to a corridor profile and nothing else', () => {
    expect(applyLegacyLevelOneShape(corridor, '?level1=bend')).toEqual({ layout: 'corridor', corridorShape: 'bend' });
  });

  it('normalisation keeps the shape only on a corridor and only for a known value', () => {
    expect(normalizeLegacyMazeGenerationProfile({ layout: 'corridor', corridorShape: 'bend' }).corridorShape).toBe('bend');
    expect('corridorShape' in normalizeLegacyMazeGenerationProfile({ layout: 'corridor' })).toBe(false);
    expect('corridorShape' in normalizeLegacyMazeGenerationProfile({ corridorShape: 'bend' } as never)).toBe(false);
    expect('corridorShape' in normalizeLegacyMazeGenerationProfile({ layout: 'corridor', corridorShape: 'fork' } as never)).toBe(false);
    expect('corridorShape' in normalizeLegacyMazeGenerationProfile({ layout: 'corridor', corridorShape: 'zig' } as never)).toBe(false);
  });
});

describe('resolveLegacyCorridorShapeCells', () => {
  it('step-over grows with the board and stays 2..5', () => {
    expect(resolveLegacyCorridorStepOver(5)).toBe(2);
    expect(resolveLegacyCorridorStepOver(27)).toBe(5);
    expect(resolveLegacyCorridorStepOver(200)).toBe(5);
    expect([9, 13, 17].map(resolveLegacyCorridorStepOver)).toEqual([2, 3, 4]);
  });

  describe.each(BOARDS)('%i x %i', (width, height) => {
    it('bend: one-tile steps, no repeats, inside the border ring, ends at the long-axis ends, exactly two turns', () => {
      const { route } = resolveLegacyCorridorShapeCells(width, height, 'bend');
      expect(route.length).toBeGreaterThan(Math.max(width, height) - 3);
      const seen = new Set<string>();
      route.forEach((cell, index) => {
        expect(cell.x).toBeGreaterThanOrEqual(1);
        expect(cell.y).toBeGreaterThanOrEqual(1);
        expect(cell.x).toBeLessThanOrEqual(width - 2);
        expect(cell.y).toBeLessThanOrEqual(height - 2);
        expect(seen.has(key(cell))).toBe(false);
        seen.add(key(cell));
        if (index > 0) {
          const before = route[index - 1]!;
          expect(Math.abs(cell.x - before.x) + Math.abs(cell.y - before.y)).toBe(1);
        }
      });
      const horizontal = height <= width;
      expect(horizontal ? route[0]!.x : route[0]!.y).toBe(1);
      expect(horizontal ? route.at(-1)!.x : route.at(-1)!.y).toBe((horizontal ? width : height) - 2);
      // A step-over has two turns: the cross coordinate changes in one run only.
      const turns = route.slice(2).filter((cell, i) => {
        const a = route[i]!; const b = route[i + 1]!;
        return (b.x - a.x) !== (cell.x - b.x) || (b.y - a.y) !== (cell.y - b.y);
      }).length;
      expect(turns).toBe(2);
    });

    it('straight is the plain line along the longer axis', () => {
      const { route } = resolveLegacyCorridorShapeCells(width, height, 'straight');
      expect(route).toHaveLength(Math.max(width, height) - 2);
    });
  });

  it('a board too small for the shape falls back to the straight line', () => {
    for (const [w, h] of [[9, 9], [7, 7], [8, 8], [5, 5]] as const) {
      expect(resolveLegacyCorridorShapeCells(w, h, 'bend')).toEqual(resolveLegacyCorridorShapeCells(w, h, 'straight'));
    }
  });
});

describe('createLegacyMaze with a corridor shape', () => {
  const SEEDS = [1, 7, 42, 1337, 4294967295];

  it('no shape is byte-for-byte the straight line (default unchanged)', () => {
    for (const [w, h] of BOARDS) {
      const plain = createLegacyMaze(w, h, 3, undefined, { layout: 'corridor' });
      const straight = createLegacyMaze(w, h, 3, undefined, { layout: 'corridor', corridorShape: undefined });
      expect(straight.grid).toEqual(plain.grid);
      expect(plain.solutionPath).toHaveLength(Math.max(plain.width, plain.height) - 2);
      expect(plain.solutionPath.every((cell) => cell.x === plain.start.x || cell.y === plain.start.y)).toBe(true);
    }
  });

  it.each(BOARDS)('bend is solvable, seed independent, has no dead end, and the route is the solution (%i x %i)', (w, h) => {
    const first = createLegacyMaze(w, h, SEEDS[0]!, undefined, { layout: 'corridor', corridorShape: 'bend' });
    for (const seed of SEEDS) {
      const maze = createLegacyMaze(w, h, seed, undefined, { layout: 'corridor', corridorShape: 'bend' });
      expect(maze.grid).toEqual(first.grid);
      const cells = resolveLegacyCorridorShapeCells(maze.width, maze.height, 'bend');
      expect(maze.solutionPath.map(key)).toEqual(cells.route.map(key));
      expect(maze.start).toEqual(cells.route[0]);
      expect(maze.goal).toEqual(cells.route.at(-1));
      expect(resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal).path.length).toBe(cells.route.length);
      // Floor = the route, nothing else (no wrong turn to take); the border ring is wall.
      expect(maze.grid.flat().filter(Boolean).length).toBe(cells.route.length);
      for (let x = 0; x < maze.width; x += 1) {
        expect(maze.grid[0]![x]).toBe(false);
        expect(maze.grid[maze.height - 1]![x]).toBe(false);
      }
      for (let y = 0; y < maze.height; y += 1) {
        expect(maze.grid[y]![0]).toBe(false);
        expect(maze.grid[y]![maze.width - 1]).toBe(false);
      }
    }
  });
});

describe('the runtime path keeps the shape (stub pass, retries, level 2+)', () => {
  const track = (level: number) => ({ ...createEmptyLegacyProgressionState().tracks.player, level: String(level), targetComplexity: 8 + (level - 1) * 4 });

  it('bend survives createLegacyRuntimeMazeForMode: same floors, no retries', () => {
    for (const target of [8, 120]) {
      const maze = createLegacyRuntimeMazeForMode('play', 25, 41, { layout: 'corridor', corridorShape: 'bend' }, { targetComplexity: target });
      const cells = resolveLegacyCorridorShapeCells(maze.width, maze.height, 'bend');
      expect(maze.generation?.profile?.corridorShape).toBe('bend');
      expect(maze.generation?.selection?.pressureRetryUsed).toBe(false);
      expect(maze.generation?.selection?.adaptiveRetryUsed).toBe(false);
      expect(maze.grid.flat().filter(Boolean)).toHaveLength(cells.route.length);
      expect(maze.solutionPath.map(key)).toEqual(cells.route.map(key));
    }
  });

  it('the flag (and a flipped default) changes level 1 only: levels 2+ never carry a shape', () => {
    for (const level of [1, 2, 3, 8, 30]) {
      const base = resolveLegacyMazeGenerationProfileForProgression(track(level));
      for (const flagged of [applyLegacyLevelOneShape(base, '?level1=bend'), applyLegacyLevelOneShape(base, '', 'bend')]) {
        if (level === 1) expect(flagged).toMatchObject({ layout: 'corridor', corridorShape: 'bend' });
        else expect(flagged).toBe(base);
      }
      // Migration safety (default flipped 2026-12-20): with no flag, level 1 is the bend and every saved level 2+ is untouched,
      // so a player with progress never meets the new corridor; the way back stays.
      if (level === 1) expect(applyLegacyLevelOneShape(base, '')).toMatchObject({ layout: 'corridor', corridorShape: 'bend' });
      else expect(applyLegacyLevelOneShape(base, '')).toBe(base);
      expect(applyLegacyLevelOneShape(base, '?level1=today')).toBe(base);
    }
  });
});

describe('guide plan', () => {
  const route = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0 }));

  it('finds the player on the route, -1 off it', () => {
    expect(resolveLegacyLevelOneGuideIndex(route, { x: 5, y: 0 })).toBe(5);
    expect(resolveLegacyLevelOneGuideIndex(route, { x: 5, y: 3 })).toBe(-1);
    expect(resolveLegacyLevelOneGuideIndex(route, null)).toBe(-1);
    expect(resolveLegacyLevelOneGuideIndex(route, undefined)).toBe(-1);
  });

  it('lights the tiles after the player, nearest first, capped, empty off the route', () => {
    expect(resolveLegacyLevelOneGuideCells(route, 0)).toEqual(route.slice(1, 1 + LEGACY_LEVEL_ONE_GUIDE_AHEAD));
    expect(resolveLegacyLevelOneGuideCells(route, 17)).toEqual(route.slice(18));
    expect(resolveLegacyLevelOneGuideCells(route, 19)).toEqual([]);
    expect(resolveLegacyLevelOneGuideCells(route, -1)).toEqual([]);
    expect(resolveLegacyLevelOneGuideCells(route, 99)).toEqual([]);
    expect(resolveLegacyLevelOneGuideCells(route, 0, 3)).toHaveLength(3);
    expect(resolveLegacyLevelOneGuideCells(route, 0, -2)).toEqual([]);
  });

  it('is learned only after the player has walked the route by themselves (never from standing still)', () => {
    expect(hasLegacyLevelOneGuideBeenLearned(0)).toBe(false);
    expect(hasLegacyLevelOneGuideBeenLearned(-1)).toBe(false);
    expect(hasLegacyLevelOneGuideBeenLearned(LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS - 1)).toBe(false);
    expect(hasLegacyLevelOneGuideBeenLearned(LEGACY_LEVEL_ONE_GUIDE_SEEN_STEPS)).toBe(true);
  });

  it('staggers the light away from the player', () => {
    expect(resolveLegacyLevelOneGuideDelayMs(0)).toBe(0);
    expect(resolveLegacyLevelOneGuideDelayMs(3)).toBe(3 * LEGACY_LEVEL_ONE_GUIDE_STAGGER_MS);
    expect(resolveLegacyLevelOneGuideDelayMs(-4)).toBe(0);
  });
});

describe('guide presenter pure parts', () => {
  it('turns a down-pointing chevron towards the next tile', () => {
    const at = { x: 5, y: 5 };
    expect(resolveLegacyLevelOneGuideAngle(at, { x: 5, y: 6 })).toBe(0);
    expect(resolveLegacyLevelOneGuideAngle(at, { x: 5, y: 4 })).toBe(180);
    expect(resolveLegacyLevelOneGuideAngle(at, { x: 6, y: 5 })).toBe(-90);
    expect(resolveLegacyLevelOneGuideAngle(at, { x: 4, y: 5 })).toBe(90);
  });

  it('css: one named animation, lit for a bounded share of the period, no words', () => {
    const css = resolveLegacyLevelOneGuideCss();
    expect(css).toContain('@keyframes mazer-l1-guide');
    expect(css).not.toMatch(/content\s*:/);
    expect(LEGACY_LEVEL_ONE_GUIDE_LIT_MS).toBeGreaterThan(0);
  });
});

describe('textCardPlacement cell mapper', () => {
  const scene = {
    mode: 'play',
    maze: { grid: [[true]], goal: { x: 0, y: 0 } },
    boardTileLayer: { tileSize: 20, snappedOrigin: { x: 10, y: 50 } },
    boardZoomContainer: { getWorldTransformMatrix: () => ({ transformPoint: (x: number, y: number) => ({ x, y }) }) },
    resolveBoardTileBackingScale: () => 1,
    layout: { width: 200 }
  };

  it('maps a cell to page px through the canvas box, and reports the tile size on screen', () => {
    const mapper = resolveTextCardCellMapper(scene as never, { left: 5, top: 7, width: 400 })!;
    expect(mapper.scale).toBe(2);
    expect(mapper.cellPx).toBeCloseTo(40);
    const a = mapper.toPage({ x: 0, y: 0 });
    const b = mapper.toPage({ x: 2, y: 1 });
    expect(b.x - a.x).toBeCloseTo(80);
    expect(b.y - a.y).toBeCloseTo(40);
  });

  it('is null when there is no board to read (not in play, no maze, no layout)', () => {
    const box = { left: 0, top: 0, width: 200 };
    expect(resolveTextCardCellMapper(null, box)).toBeNull();
    expect(resolveTextCardCellMapper({ ...scene, mode: 'menu' } as never, box)).toBeNull();
    expect(resolveTextCardCellMapper({ ...scene, maze: null } as never, box)).toBeNull();
    expect(resolveTextCardCellMapper({ ...scene, layout: { width: 0 } } as never, box)).toBeNull();
  });
});
