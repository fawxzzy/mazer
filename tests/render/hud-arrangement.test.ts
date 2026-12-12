// Decision 3 (Zac 2026-12-11: "moving the key ui counter to be on the right side of the coin counter ... spawn in that tiny
// upper corner space like we did with the top right"). Shipped: coins on and the key pill right of the coin pill on the LEFT of the
// header, so the placement keep-out moves with it: the coarse corner zone is the top left and the measured footprint follows the
// pill. PRE_COIN (the key pill under the Menu button, no coin pill) is the layout before coins, pinned for comparison.
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { createShippedPlayJobInput, installShardsLikePlay } from '../../scripts/analysis/lib/shardPlacementSweep';
import { planLegacyCoins } from '../../src/legacy-runtime/legacyCoinPlan';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { isCellInHudKeepOut, normalizeLegacyHudKeepOut } from '../../src/legacy-runtime/legacyHudKeepOut';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyPlayLayoutForGrid } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { resolveLegacyBuildGridSize } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import {
  LEGACY_HUD_ARRANGEMENT_DEFAULT,
  getLegacyHudArrangement,
  resolveLegacyShardHudCorner,
  setLegacyHudArrangement
} from '../../src/legacy-runtime/legacyHudArrangement';
import { resolveShardHudCells, resolveShardPlacementProfile } from '../../src/mazer-core/hazards/shardPlacementRules';
import { COIN_HUD } from '../../src/render/coinSceneLayer';
import { resolveHudPixelRects } from '../../src/render/hudKeepOutFootprint';
import { SHARD_HUD } from '../../src/render/shardSceneLayer';

vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

const PHONE = { name: 'phone', width: 390, height: 844 };
const SMALL = { name: 'small', width: 320, height: 568 };
// The options page frames (390x844 page -> 390x604 frame; 320x568 page -> 320x276 frame): a wide, short board where a gated
// key once landed under the moved key pill (L70 seed 7 at 320x276, measured 2026-12-11).
const FRAME_390 = { name: 'frame390', width: 390, height: 604 };
const FRAME_320 = { name: 'frame320', width: 320, height: 276 };

const layoutFor = (vp: typeof PHONE, level: number) => {
  const input = createShippedPlayJobInput(level, vp, 7);
  const grid = resolveLegacyBuildGridSize('play', input.scale, input.profile, input.aspectRatio);
  const layout = resolveLegacyPlayLayoutForGrid({ width: vp.width, height: vp.height, browserMobileParity: false }, input.scale, 50, grid.width, grid.height);
  return { layout, grid };
};

const PRE_COIN = { keyPill: 'menu', coins: false } as const;
const SHIPPED = { keyPill: 'coin', coins: true } as const;

afterEach(() => setLegacyHudArrangement(LEGACY_HUD_ARRANGEMENT_DEFAULT));

describe('HUD arrangement (key pill right of the coin pill)', () => {
  test('the default is the shipped layout: coins on, key pill beside the coin pill, corner zone top-left', () => {
    expect(getLegacyHudArrangement()).toEqual(SHIPPED);
    expect(LEGACY_HUD_ARRANGEMENT_DEFAULT).toEqual(SHIPPED);
    expect(resolveLegacyShardHudCorner()).toBe('left');
    // keyPill=coin without a coin pill is meaningless and falls back to the pre-coin spot under the Menu button.
    setLegacyHudArrangement({ keyPill: 'coin', coins: false });
    expect(getLegacyHudArrangement().keyPill).toBe('menu');
    expect(resolveLegacyShardHudCorner()).toBe('right');
  });

  test('the coarse corner zone flips to the top-left with the pill, same size', () => {
    const graph = { width: 21, height: 45 } as never;
    const right = resolveShardPlacementProfile('play', graph);
    const left = resolveShardPlacementProfile('play', graph, undefined, 'left');
    const xsOf = (p: typeof right) => [...resolveShardHudCells(graph, p.hudKeepOut)].map((id) => Number(id) % 21);
    const rightXs = xsOf(right);
    const leftXs = xsOf(left);
    expect(leftXs.length).toBe(rightXs.length);
    expect(leftXs.length).toBeGreaterThan(0);
    expect(Math.min(...leftXs)).toBe(0);
    expect(Math.max(...leftXs)).toBeLessThan(10);
    expect(Math.max(...rightXs)).toBe(20);
    expect(Math.min(...rightXs)).toBeGreaterThan(10);
  });

  for (const vp of [PHONE, SMALL]) {
    for (const keyCount of [1, 2, 3]) {
      test(`${vp.name} ${keyCount} key(s): coin pill, key pill and Menu button sit in one row without overlap`, () => {
        const { layout } = layoutFor(vp, 100);
        setLegacyHudArrangement({ keyPill: 'coin', coins: true });
        const [icon, coin, key] = resolveHudPixelRects(layout, keyCount);
        expect(coin && key && icon).toBeTruthy();
        const coinRight = coin!.right - COIN_HUD.clearMarginPx;
        const keyLeft = key!.left + SHARD_HUD.clearMarginPx;
        const keyRight = key!.right - SHARD_HUD.clearMarginPx;
        expect(keyLeft).toBeGreaterThan(coinRight);
        expect(keyRight).toBeLessThan(icon!.left);
        // Same row: the key pill's vertical middle lies inside the coin pill's band.
        const keyMid = (key!.top + key!.bottom) / 2;
        expect(keyMid).toBeGreaterThan(coin!.top);
        expect(keyMid).toBeLessThan(coin!.bottom);
      });
    }

    test(`${vp.name}: the measured footprint follows the pill (left covered, the old spot under the Menu button freed)`, () => {
      const { layout } = layoutFor(vp, 100);
      setLegacyHudArrangement(PRE_COIN);
      const today = resolveHudPixelRects(layout, 1);
      setLegacyHudArrangement(SHIPPED);
      const moved = resolveHudPixelRects(layout, 1);
      expect(today.length).toBe(2);
      expect(moved.length).toBe(3);
      // Today the key pill hangs right, under the Menu icon; moved, it is on the left half of the screen.
      expect(today[1]!.right).toBeGreaterThan(vp.width / 2);
      expect(moved[2]!.right).toBeLessThan(vp.width / 2 + 40);
      // The Menu icon rect itself never changes.
      expect(moved[0]).toEqual(today[0]);
    });
  }
});

describe('HUD arrangement: generation under the shipped layout', () => {
  // Proof the freed spot is usable: across these boards at least one marked tile (start, star, key, Switch or coin) lands on a
  // cell the pre-coin footprint reserves for the key pill and the moved footprint no longer does.
  let freedHits = 0;
  afterAll(() => { expect(freedHits).toBeGreaterThan(0); });
  for (const vp of [PHONE, SMALL, FRAME_390, FRAME_320]) {
    for (const level of [20, 70, 100, 250]) {
      for (const seed of [7, 11, 777]) {
        test(`${vp.name} L${level} seed ${seed}: nothing lands under the moved HUD (coin pill, key pill, Menu icon)`, () => {
          setLegacyHudArrangement(PRE_COIN);
          const today = normalizeLegacyHudKeepOut(createShippedPlayJobInput(level, vp, seed).profile.hudKeepOut);
          setLegacyHudArrangement(SHIPPED);
          const input = createShippedPlayJobInput(level, vp, seed);
          const footprint = normalizeLegacyHudKeepOut(input.profile.hudKeepOut);
          expect(footprint?.length ?? 0).toBeGreaterThanOrEqual(2);
          const maze = runLegacyMazeGenerationJob(input);
          const under = (x: number, y: number) => isCellInHudKeepOut(footprint, x, y);
          const freed = (x: number, y: number) => isCellInHudKeepOut(today, x, y) && !under(x, y);
          const marks: { what: string; x: number; y: number }[] = [
            { what: 'start', ...maze.start }, { what: 'star', ...maze.goal }
          ];
          const cut = applyLegacyGatedKeys(maze, { mode: 'play', hazardLayerOn: true, level });
          const { run } = installShardsLikePlay(cut, level);
          const width = cut.grid[0]!.length;
          for (const id of run.describe().cells as number[]) marks.push({ what: 'key', x: id % width, y: Math.floor(id / width) });
          for (const gate of cut.bleedGates ?? []) marks.push({ what: 'Switch', x: gate.x, y: gate.y });
          for (const coin of planLegacyCoins(cut, { level }).coins) marks.push({ what: 'coin', x: coin.x, y: coin.y });
          for (const m of marks) {
            expect(under(m.x, m.y), `${m.what} ${m.x},${m.y}`).toBe(false);
            if (freed(m.x, m.y)) freedHits += 1;
          }
        });
      }
    }
  }
});