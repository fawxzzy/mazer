import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { fitLegacyLeaderboardEllipsis, LEGACY_LEADERBOARD_ELLIPSIS } from '../../src/legacy-runtime/legacyLeaderboardNameFit';

const glyph = (s: string): number => s.length * 8;

describe('leaderboard name fit (layout C)', () => {
  test('a name that fits is returned unchanged', () => {
    expect(fitLegacyLeaderboardEllipsis('nova', glyph, 100)).toBe('nova');
  });

  test('a 15+ letter name ends in an ellipsis and fits the column', () => {
    const out = fitLegacyLeaderboardEllipsis('Abcdefghijklmnopqrstuvwxyz', glyph, 96);
    expect(out.endsWith(LEGACY_LEADERBOARD_ELLIPSIS)).toBe(true);
    expect(glyph(out)).toBeLessThanOrEqual(96);
    expect(out.length).toBeGreaterThan(3);
  });

  test('a column too narrow for one glyph still returns the ellipsis, never empty', () => {
    expect(fitLegacyLeaderboardEllipsis('Abcdefghijklmnop', glyph, 1)).toBe(LEGACY_LEADERBOARD_ELLIPSIS);
  });

  test('every leaderboard name painter in the scene opts into the ellipsis (same-class guard)', () => {
    const scene = readFileSync('src/scenes/MenuScene.ts', 'utf8').replace(/\r\n/g, '\n');
    const calls: string[] = [];
    let at = scene.indexOf('addLegacyLeaderboardText(');
    while (at >= 0) {
      const call = scene.slice(at, scene.indexOf(');', at));
      if (call.includes('usernameText')) {
        calls.push(call);
      }
      at = scene.indexOf('addLegacyLeaderboardText(', at + 1);
    }
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) {
      expect(call, call).toContain('ellipsis: true');
    }
  });
});
