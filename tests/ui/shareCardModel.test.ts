import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHARE_CELL, SHARE_GRID_SIZE } from '../../src/ui/daily/dailyShare';
import {
  SHARE_CHIP_EVERY_LEVELS,
  SHARE_URL,
  buildLevelShareCard,
  shareChipShowsAfter,
  shareGridText,
  shareStarsGlyphs,
  squeezeShareRoute,
  type LevelShareResult
} from '../../src/ui/shareCard/shareCardModel';

const base: LevelShareResult = {
  goal: { x: 8, y: 12 },
  height: 13,
  level: 13,
  moves: 20,
  par: 16,
  route: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }],
  start: { x: 0, y: 0 },
  stars: null,
  timeMs: 42_300,
  width: 9
};

describe('share chip cadence (pick 2D: after every 10th level only)', () => {
  it('shows after L10, L20, L30 and never between', () => {
    expect(SHARE_CHIP_EVERY_LEVELS).toBe(10);
    const shown = Array.from({ length: 45 }, (_, i) => i + 1).filter(shareChipShowsAfter);
    expect(shown).toEqual([10, 20, 30, 40]);
  });

  it('rejects zero, negatives and non-integers', () => {
    for (const level of [0, -10, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(shareChipShowsAfter(level)).toBe(false);
    }
  });
});

describe('squeezeShareRoute', () => {
  it('maps a non-square board onto the 7 x 7 grid, start and goal win over visited', () => {
    const cells = squeezeShareRoute(9, 13, { x: 0, y: 0 }, { x: 8, y: 12 }, [{ x: 0, y: 0 }, { x: 4, y: 6 }, { x: 8, y: 12 }]);
    expect(cells).toHaveLength(SHARE_GRID_SIZE);
    expect(cells.every((row) => row.length === SHARE_GRID_SIZE)).toBe(true);
    expect(cells[0]![0]).toBe('start');
    expect(cells[6]![6]).toBe('goal');
    expect(cells[3]![3]).toBe('visited');
    expect(cells.flat().filter((c) => c === 'visited')).toHaveLength(1);
  });

  it('clamps points outside the board to the edge cells', () => {
    const cells = squeezeShareRoute(5, 5, { x: 0, y: 0 }, { x: 4, y: 4 }, [{ x: 99, y: -3 }]);
    expect(cells[0]![6]).toBe('visited');
  });
});

describe('buildLevelShareCard', () => {
  it('uses only the real values: level, recorded time, moves, and ends the text with the site', () => {
    const card = buildLevelShareCard(base);
    expect(card.title).toBe('Level 13');
    expect(card.ringBig).toBe('13');
    expect(card.ringSmall).toBe('LEVEL');
    expect(card.timeText).toBe('0:42.3');
    expect(card.movesText).toBe('20 moves');
    expect(card.badge).toBeNull();
    expect(card.gold).toBe(false);
    expect(card.stars).toBeNull();
    const lines = card.text.split('\n');
    expect(lines[0]).toBe('Mazer · Level 13');
    expect(lines[1]).toBe('0:42.3 · 20 moves');
    expect(lines.slice(2, 2 + SHARE_GRID_SIZE)).toHaveLength(SHARE_GRID_SIZE);
    expect(lines.at(-1)).toBe(SHARE_URL);
    expect(SHARE_URL).toBe('https://mazer.fawxzzy.com');
  });

  it('claims the shortest route only when moves <= par (and par is known)', () => {
    expect(buildLevelShareCard({ ...base, moves: 16 }).badge).toBe('Shortest route');
    expect(buildLevelShareCard({ ...base, moves: 16 }).gold).toBe(true);
    expect(buildLevelShareCard({ ...base, moves: 16 }).text.split('\n')[1]).toBe('0:42.3 · 16 moves · shortest route');
    expect(buildLevelShareCard({ ...base, moves: 17 }).badge).toBeNull();
    expect(buildLevelShareCard({ ...base, moves: 16, par: null }).badge).toBeNull();
    expect(buildLevelShareCard({ ...base, moves: 0, par: 0 }).badge).toBeNull();
  });

  it('adds stars only when a rating exists, clamped to 1..3', () => {
    const rated = buildLevelShareCard({ ...base, stars: 2 });
    expect(rated.stars).toBe(2);
    expect(rated.text.split('\n')[1]).toBe(`0:42.3 · 20 moves · ${shareStarsGlyphs(2)}`);
    expect(rated.alt).toContain('2 of 3 stars');
    expect(buildLevelShareCard({ ...base, stars: 7 }).stars).toBe(3);
    expect(buildLevelShareCard({ ...base, stars: 0 }).stars).toBe(1);
    expect(shareStarsGlyphs(1)).toBe('★☆☆');
  });

  it('says "1 move" in the singular', () => {
    expect(buildLevelShareCard({ ...base, moves: 1 }).movesText).toBe('1 move');
  });

  it('carries no account data: the text is only stats, the grid and the site', () => {
    const card = buildLevelShareCard(base);
    const allowed = new Set(Object.values(SHARE_CELL));
    const grid = card.text.split('\n').slice(2, 2 + SHARE_GRID_SIZE);
    for (const row of grid) {
      for (const glyph of Array.from(row)) expect(allowed.has(glyph)).toBe(true);
    }
    expect(shareGridText(card.cells)).toBe(grid.join('\n'));
    expect(card.text).not.toMatch(/@|user|guest/i);
  });

  // Review-fix 2026-12-19 (PR #874 HOLD, P1): the Mail entry promised "a picture of your time, moves and route" but the
  // picture never draws the route. Player copy may only name what the picture draws; the route lives in the share text.
  it('player copy never promises a route picture the card does not draw', () => {
    const root = resolve(__dirname, '../..');
    const imageSource = readFileSync(resolve(root, 'src/ui/shareCard/shareCardImage.ts'), 'utf8');
    const drawsRoute = /\bcells\b|\.route\b/.test(imageSource);
    const entry = JSON.parse(readFileSync(resolve(root, 'content/updates/entries/2026-12-19-b.json'), 'utf8')) as { lines: string[] };
    const pictureLines = entry.lines.filter((line) => /picture|image|card/i.test(line));
    expect(pictureLines.length).toBeGreaterThan(0);
    if (!drawsRoute) {
      for (const line of pictureLines) expect(line).not.toMatch(/route|path|shape|map/i);
    }
  });
});
