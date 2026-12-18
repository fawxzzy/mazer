/**
 * MAZER-A11Y-001 shape cue, option 2B "Goal target" (Zac's pick on the colour-blind round-2 options page, 2026-12-18):
 * while colour-blind mode is on, a white target ring with four notches sits round the goal, over a dark edge, so the
 * goal reads by SHAPE on any wall colour and in greyscale (the audit's one weak spot: the pale goal on a pale wall under
 * deutan at L50). Only the goal gets it: coins, keys, the padlock and Switch tiles already have their own shapes
 * (docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md, pinned by tests/theme/colourBlindShapeCues.test.ts).
 *
 * The geometry is the lab drawing Zac judged (lab commit 81eb6ab4, `?cbshape=goal`), unchanged: ring radius 0.62 tile,
 * line max(1.5 css px, 0.09 tile), notches from the ring out to 1.45 x the radius, each stroke drawn twice (dark edge
 * 2 css px wider at 0.85 alpha, then white). With the mode off nothing here is called, so the default board is unchanged.
 *
 * Colours are the theme's own (no new literals, tests/architecture/off-theme-color-ratchet.test.ts): the edge is
 * bg.canvas (the lab used a near-identical near-black) and the line is text.primary (the lab used pure white). Both are
 * near-grey, so the colour-blind palette keeps them near-black and near-white.
 *
 * Pure plan + a tiny painter over the three Phaser Graphics calls it needs; no Phaser import.
 */
import { phaserMaterialAliases } from '../theme/tokens';

export const COLOUR_BLIND_GOAL_RING = Object.freeze({
  radiusTiles: 0.62,
  lineTiles: 0.09,
  minLineCss: 1.5,
  notchOuterScale: 1.45,
  edgeExtraCss: 2,
  edgeColor: phaserMaterialAliases['bg.canvas'],
  edgeAlpha: 0.85,
  ringColor: phaserMaterialAliases['text.primary']
});

export interface ColourBlindGoalRingStroke {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

export interface ColourBlindGoalRingPlan {
  readonly centerX: number;
  readonly centerY: number;
  readonly radius: number;
  /** Dark edge first, then the white line (the order they are painted in). */
  readonly strokes: readonly [ColourBlindGoalRingStroke, ColourBlindGoalRingStroke];
  /** Four notches: right, left, down, up; each from the ring out to notchOuterScale x the radius. */
  readonly notches: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }[];
}

export interface ColourBlindGoalRingInput {
  /** Board origin (css px, the layer's device-snapped origin). */
  readonly originX: number;
  readonly originY: number;
  /** Goal cell. */
  readonly goal: { readonly x: number; readonly y: number };
  readonly tileSize: number;
  /** Marker alpha (board reveal / fade); clamped to 1. */
  readonly alpha: number;
}

const NOTCH_DIRECTIONS = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]] as const);

export const planColourBlindGoalRing = (input: ColourBlindGoalRingInput): ColourBlindGoalRingPlan => {
  const ring = COLOUR_BLIND_GOAL_RING;
  const centerX = input.originX + ((input.goal.x + 0.5) * input.tileSize);
  const centerY = input.originY + ((input.goal.y + 0.5) * input.tileSize);
  const radius = input.tileSize * ring.radiusTiles;
  const width = Math.max(ring.minLineCss, input.tileSize * ring.lineTiles);
  const alpha = Math.max(0, Math.min(1, Number.isFinite(input.alpha) ? input.alpha : 1));
  return {
    centerX,
    centerY,
    radius,
    strokes: [
      { width: width + ring.edgeExtraCss, color: ring.edgeColor, alpha: ring.edgeAlpha * alpha },
      { width, color: ring.ringColor, alpha }
    ],
    notches: NOTCH_DIRECTIONS.map(([dx, dy]) => ({
      x1: centerX + (dx * radius),
      y1: centerY + (dy * radius),
      x2: centerX + (dx * radius * ring.notchOuterScale),
      y2: centerY + (dy * radius * ring.notchOuterScale)
    }))
  };
};

/** The Phaser Graphics calls the painter uses (Phaser.GameObjects.Graphics satisfies it). */
export interface ColourBlindGoalRingGraphics {
  lineStyle(width: number, color: number, alpha?: number): unknown;
  strokeCircle(x: number, y: number, radius: number): unknown;
  lineBetween(x1: number, y1: number, x2: number, y2: number): unknown;
}

/** Paints the ring exactly as the lab did: ring (edge, white), then each notch (edge, white). 10 strokes, fixed. */
export const drawColourBlindGoalRing = (graphics: ColourBlindGoalRingGraphics, input: ColourBlindGoalRingInput): void => {
  const plan = planColourBlindGoalRing(input);
  if (plan.strokes[1].alpha <= 0 || !(plan.radius > 0)) return;
  for (const stroke of plan.strokes) {
    graphics.lineStyle(stroke.width, stroke.color, stroke.alpha);
    graphics.strokeCircle(plan.centerX, plan.centerY, plan.radius);
  }
  for (const notch of plan.notches) {
    for (const stroke of plan.strokes) {
      graphics.lineStyle(stroke.width, stroke.color, stroke.alpha);
      graphics.lineBetween(notch.x1, notch.y1, notch.x2, notch.y2);
    }
  }
};
