import type Phaser from 'phaser';
import {
  MENU_DROPDOWN_ACCENT,
  MENU_DROPDOWN_PANEL_FILL,
  drawMenuBurgerGlyph,
  type MenuBurgerGraphics
} from './menuDropdownArt';
import { MOTION_LOOP_MS } from './motionScale';
import { MENU_QUICK_CHIP_RADIUS_PX } from './menuQuickButtonArt';
import { LEGACY_MENU_QUICK_CHIP_PX } from '../legacy-runtime/legacyMenuQuickButtons';
import { liveAccent } from '../theme/liveAccent';

/**
 * The Menu button's Beacon (Zac 2026-12-17: "the dropdown menu button: it's not super easy for users to spot and see /
 * use"; he picked Beacon from the chip / pill / beacon options page). The closed toggle used to be three bare lines (about
 * 22 x 14 css px of ink in a 44-49 px target) whose whole glyph blinked down to alpha 0.22 every 2.4 s, so over dark space
 * it fell to about 1.8:1 at the trough and over a lit maze wall (the board runs under the corner at L13 and L40) to about 1.2:1.
 *
 * The Beacon is a solid accent block, the one filled control in the header (the Guide and Sound chips beside the open
 * toggle are dark glass), with the same three lines (and the same morph to an X) in the dark control ink on top. The lines
 * never dim: the header blink moves off the glyph into a soft ring that grows out of the block's edge and fades, once per
 * header blink loop, so the button still pulses with the other header controls. Reduced Motion holds the ring still.
 * Pressed dims the block a little (the ring steps aside); open shows the X on the same block. Phaser Graphics only (exact
 * positions).
 */
export const MENU_TOGGLE_PLATE_PX = LEGACY_MENU_QUICK_CHIP_PX;
export const MENU_TOGGLE_PLATE_RADIUS_PX = MENU_QUICK_CHIP_RADIUS_PX;
/** Block alpha at rest / while pressed (the lines are drawn in the dark panel ink on top). */
export const MENU_TOGGLE_FILL_ALPHA = 0.92;
export const MENU_TOGGLE_FILL_ALPHA_PRESSED = 0.75;
/** How far (css px) the ring travels beyond the block's edge, and its alpha when it starts. */
export const MENU_TOGGLE_RING_GROW_PX = 10;
/** The ring's outermost reach past the block's edge: the grow plus half its 2 px stroke. Anything beside the block (the Mail envelope) clears all of it. */
export const MENU_TOGGLE_RING_REACH_PX = MENU_TOGGLE_RING_GROW_PX + 1;
export const MENU_TOGGLE_RING_ALPHA_MAX = 0.5;
/** Reduced Motion holds the ring at this phase: a still, soft ring 3 px out. */
export const MENU_TOGGLE_RING_REDUCED_PHASE = 0.3;
/** The ring's draw steps per loop: the draw key quantises to these, so it redraws about 8 times a second, not every frame. */
export const MENU_TOGGLE_RING_STEPS = 20;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

/**
 * Pure: the ring's phase 0..1 (0 = at the block's edge, 1 = fully out and faded), one sweep per header blink loop,
 * quantised to MENU_TOGGLE_RING_STEPS. Reduced Motion holds MENU_TOGGLE_RING_REDUCED_PHASE.
 */
export const resolveMenuToggleRingPhase = (
  timeMs: number,
  reducedMotion: boolean,
  periodMs: number = MOTION_LOOP_MS.blink
): number => {
  if (reducedMotion) {
    return MENU_TOGGLE_RING_REDUCED_PHASE;
  }
  const loop = ((timeMs % periodMs) + periodMs) % periodMs / periodMs;
  return Math.floor(clamp01(loop) * MENU_TOGGLE_RING_STEPS) / MENU_TOGGLE_RING_STEPS;
};

export interface MenuTogglePlatePlan {
  readonly fillColor: number;
  readonly fillAlpha: number;
  /** Ink of the three lines / the X: the dark control ink, so it reads on the solid block. */
  readonly glyphColor: number;
  /** Alpha of the three lines / the X. Never follows the ring. */
  readonly glyphAlpha: number;
  readonly ringColor: number;
  /** 0 = no ring (pressed, or the dropdown is opening / open). */
  readonly ringAlpha: number;
  /** How far beyond the block's edge the ring is, in css px. */
  readonly ringGrowPx: number;
}

export interface MenuTogglePlateInput {
  /** 0 closed .. 1 open (the dropdown's eased progress). */
  readonly openProgress: number;
  readonly pressed: boolean;
  /** Ring phase 0..1 (resolveMenuToggleRingPhase; Reduced Motion holds it still). */
  readonly ring: number;
  /** Fade of the whole control (1 = normal). */
  readonly alpha?: number;
  /** Block colour (default the menu accent; the caller passes the theme's accent). */
  readonly accent?: number;
}

/** Pure: how the Beacon looks for a press / open / ring state. */
export const resolveMenuTogglePlatePlan = (input: MenuTogglePlateInput): MenuTogglePlatePlan => {
  const alpha = clamp01(input.alpha ?? 1);
  const open = clamp01(input.openProgress);
  const ring = clamp01(input.ring);
  const closed = input.pressed ? 0 : clamp01(1 - (open * 2));
  const accent = input.accent ?? liveAccent(MENU_DROPDOWN_ACCENT);
  return {
    fillAlpha: (input.pressed ? MENU_TOGGLE_FILL_ALPHA_PRESSED : MENU_TOGGLE_FILL_ALPHA) * alpha,
    fillColor: accent,
    glyphAlpha: alpha,
    glyphColor: MENU_DROPDOWN_PANEL_FILL,
    ringAlpha: (1 - ring) * MENU_TOGGLE_RING_ALPHA_MAX * closed * alpha,
    ringColor: accent,
    ringGrowPx: ring * MENU_TOGGLE_RING_GROW_PX
  };
};

/** The Graphics calls the Beacon makes (Phaser.GameObjects.Graphics satisfies it). */
export type MenuToggleGraphics = MenuBurgerGraphics & Pick<Phaser.GameObjects.Graphics, 'fillRoundedRect' | 'strokeRoundedRect'>;

/** Paints the ring then the block centred on (centerX, centerY); never clears the graphics. */
export const drawMenuTogglePlate = (
  graphics: MenuToggleGraphics,
  centerX: number,
  centerY: number,
  plateSize: number,
  plan: MenuTogglePlatePlan
): void => {
  if (plan.fillAlpha <= 0.01) {
    return;
  }
  const radius = Math.min(MENU_TOGGLE_PLATE_RADIUS_PX, plateSize * 0.3);
  if (plan.ringAlpha > 0.01) {
    const reach = (plateSize / 2) + plan.ringGrowPx;
    graphics.lineStyle(2, plan.ringColor, plan.ringAlpha);
    graphics.strokeRoundedRect(centerX - reach, centerY - reach, reach * 2, reach * 2, radius + (plan.ringGrowPx * 0.6));
  }
  graphics.fillStyle(plan.fillColor, plan.fillAlpha);
  graphics.fillRoundedRect(centerX - (plateSize / 2), centerY - (plateSize / 2), plateSize, plateSize, radius);
};

export interface MenuToggleDrawOptions {
  readonly pressed?: boolean;
  /** Ring phase 0..1 (default the Reduced Motion hold). */
  readonly ring?: number;
  readonly alpha?: number;
  /** Plate edge in css px (default MENU_TOGGLE_PLATE_PX, the quick chips' size). */
  readonly plateSize?: number;
}

/**
 * The whole Menu button: Beacon block + the three lines (morphing to an X with `progress`). `glyphSize` is the toggle frame
 * size the line geometry is sized from (resolveLegacyMenuBurgerMetrics); `accent` is the block colour (the theme's accent).
 * The main menu, the in-game Menu, the paused in-game X and the Guide's Menu row all call this, so they cannot drift apart.
 */
export const drawMenuToggle = (
  graphics: MenuToggleGraphics,
  centerX: number,
  centerY: number,
  glyphSize: number,
  progress: number,
  accent: number,
  options: MenuToggleDrawOptions = {}
): void => {
  const plan = resolveMenuTogglePlatePlan({
    accent,
    alpha: options.alpha,
    openProgress: progress,
    pressed: options.pressed ?? false,
    ring: options.ring ?? MENU_TOGGLE_RING_REDUCED_PHASE
  });
  drawMenuTogglePlate(graphics, centerX, centerY, options.plateSize ?? MENU_TOGGLE_PLATE_PX, plan);
  // The glyph is never drawn in its own pressed look here: the dimmer block is the press feedback, and the glyph's pressed
  // ring and cyan ink would vanish on the cyan block.
  drawMenuBurgerGlyph(graphics, centerX, centerY, glyphSize, progress, plan.glyphColor, plan.glyphAlpha, false);
};
