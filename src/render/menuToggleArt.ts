import type Phaser from 'phaser';
import {
  MENU_DROPDOWN_ACCENT,
  MENU_DROPDOWN_PANEL_FILL,
  MENU_DROPDOWN_PANEL_FILL_ALPHA,
  drawMenuBurgerGlyph,
  type MenuBurgerGraphics
} from './menuDropdownArt';
import { MENU_QUICK_CHIP_RADIUS_PX } from './menuQuickButtonArt';
import { LEGACY_MENU_QUICK_CHIP_PX } from '../legacy-runtime/legacyMenuQuickButtons';

/**
 * The Menu button's glass chip (Zac 2026-12-17: "the dropdown menu button: it's not super easy for users to spot and see /
 * use"). The closed toggle used to be three bare lines (about 22 x 14 css px of ink in a 44-49 px target) whose whole glyph
 * blinked down to alpha 0.22 every 2.4 s, so over dark space it fell to about 1.8:1 at the trough and over a lit maze wall
 * (the board runs under the corner at L13 and L40) to about 1.2:1.
 *
 * The chip puts the same three lines (and the same morph to an X) on the plate the Guide and Sound chips already use
 * beside the open toggle (menuQuickButtonArt.ts): near-opaque dark glass plus an accent keyline, 40 css px, radius 12. The
 * lines are never dimmed any more; the header blink moves to the keyline (and its soft outer glow), so the button still
 * breathes with the other header controls but its glyph keeps full contrast against the plate whatever is behind it.
 * Pressed and open read like a lit quick chip (accent tint, bright keyline). Phaser Graphics only (exact positions).
 */
export const MENU_TOGGLE_PLATE_PX = LEGACY_MENU_QUICK_CHIP_PX;
export const MENU_TOGGLE_PLATE_RADIUS_PX = MENU_QUICK_CHIP_RADIUS_PX;
/** Keyline alpha at the bottom and top of the header blink (closed, not pressed). */
export const MENU_TOGGLE_KEYLINE_ALPHA_MIN = 0.55;
export const MENU_TOGGLE_KEYLINE_ALPHA_MAX = 1;

export interface MenuTogglePlatePlan {
  readonly fillColor: number;
  readonly fillAlpha: number;
  /** A second fill on top of the glass: the accent tint while pressed or open (0 = none). */
  readonly tintAlpha: number;
  readonly keylineColor: number;
  readonly keylineAlpha: number;
  /** The soft outer glow (a wider low-alpha keyline; Canvas Graphics has no blur). */
  readonly glowAlpha: number;
  /** Alpha of the three lines / the X. Never follows the blink. */
  readonly glyphAlpha: number;
}

export interface MenuTogglePlateInput {
  /** 0 closed .. 1 open (the dropdown's eased progress). */
  readonly openProgress: number;
  readonly pressed: boolean;
  /** Header blink phase 0..1 (resolveMenuBlinkPhase; Reduced Motion holds it at 1). */
  readonly blink: number;
  /** Fade of the whole control (1 = normal). */
  readonly alpha?: number;
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

/** Pure: how the chip looks for a press / open / blink state. */
export const resolveMenuTogglePlatePlan = (input: MenuTogglePlateInput): MenuTogglePlatePlan => {
  const alpha = clamp01(input.alpha ?? 1);
  const open = clamp01(input.openProgress);
  const blink = clamp01(input.blink);
  const lit = input.pressed ? 1 : open;
  const restingKeyline = MENU_TOGGLE_KEYLINE_ALPHA_MIN + ((MENU_TOGGLE_KEYLINE_ALPHA_MAX - MENU_TOGGLE_KEYLINE_ALPHA_MIN) * blink);
  return {
    fillAlpha: MENU_DROPDOWN_PANEL_FILL_ALPHA * alpha,
    fillColor: MENU_DROPDOWN_PANEL_FILL,
    glowAlpha: (0.06 + (0.12 * Math.max(blink, lit))) * alpha,
    glyphAlpha: alpha,
    keylineAlpha: (restingKeyline + ((0.95 - restingKeyline) * lit)) * alpha,
    keylineColor: MENU_DROPDOWN_ACCENT,
    tintAlpha: (input.pressed ? 0.18 : 0.1 * open) * alpha
  };
};

/** The Graphics calls the chip makes (Phaser.GameObjects.Graphics satisfies it). */
export type MenuToggleGraphics = MenuBurgerGraphics & Pick<Phaser.GameObjects.Graphics, 'fillRoundedRect' | 'strokeRoundedRect'>;

/** Paints the plate centred on (centerX, centerY); never clears the graphics. */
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
  const left = centerX - (plateSize / 2);
  const top = centerY - (plateSize / 2);
  graphics.lineStyle(3, plan.keylineColor, plan.glowAlpha);
  graphics.strokeRoundedRect(left - 1, top - 1, plateSize + 2, plateSize + 2, radius + 1);
  graphics.fillStyle(plan.fillColor, plan.fillAlpha);
  graphics.fillRoundedRect(left, top, plateSize, plateSize, radius);
  if (plan.tintAlpha > 0.01) {
    graphics.fillStyle(plan.keylineColor, plan.tintAlpha);
    graphics.fillRoundedRect(left, top, plateSize, plateSize, radius);
  }
  // Half-px inset keeps the 1 px keyline on whole device pixels at DPR 1 and 3 (same as the quick chips and the panel).
  graphics.lineStyle(1, plan.keylineColor, plan.keylineAlpha);
  graphics.strokeRoundedRect(left + 0.5, top + 0.5, plateSize - 1, plateSize - 1, radius);
};

export interface MenuToggleDrawOptions {
  readonly pressed?: boolean;
  readonly blink?: number;
  readonly alpha?: number;
  /** Plate edge in css px (default MENU_TOGGLE_PLATE_PX, the quick chips' size). */
  readonly plateSize?: number;
}

/**
 * The whole Menu button: chip + the three lines (morphing to an X with `progress`). `glyphSize` is the toggle frame size
 * the line geometry is sized from (resolveLegacyMenuBurgerMetrics). The main menu, the in-game Menu, the paused in-game X
 * and the Guide's Menu row all call this, so they cannot drift apart.
 */
export const drawMenuToggle = (
  graphics: MenuToggleGraphics,
  centerX: number,
  centerY: number,
  glyphSize: number,
  progress: number,
  color: number,
  options: MenuToggleDrawOptions = {}
): void => {
  const pressed = options.pressed ?? false;
  const plan = resolveMenuTogglePlatePlan({
    alpha: options.alpha,
    blink: options.blink ?? 1,
    openProgress: progress,
    pressed
  });
  drawMenuTogglePlate(graphics, centerX, centerY, options.plateSize ?? MENU_TOGGLE_PLATE_PX, plan);
  drawMenuBurgerGlyph(graphics, centerX, centerY, glyphSize, progress, color, plan.glyphAlpha, pressed);
};
