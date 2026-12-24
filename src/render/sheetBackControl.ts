/**
 * The sheet shell's BACK control (design batch A, Zac 2026-12-19: "the X becomes a back arrow"). A sheet opened from the
 * Menu dropdown (Settings, Guide, Help) turns the header Menu button into a back arrow on the same Beacon block, so the
 * exit sits exactly where the player tapped to open the dropdown. The Leaderboard keeps its X (drawMenuToggle, progress 1).
 *
 * Reuses the Beacon plate (menuToggleArt.ts) unchanged and draws only the arrow in the same dark control ink: a shaft
 * plus a chevron pointing left, with round caps (Phaser strokes are butt-ended). Static: the ring is held at the Reduced
 * Motion phase like the Leaderboard X, so Reduce Motion needs no branch and nothing animates per frame.
 */
import {
  MENU_TOGGLE_PLATE_PX,
  MENU_TOGGLE_RING_REDUCED_PHASE,
  drawMenuTogglePlate,
  resolveMenuTogglePlatePlan,
  type MenuToggleGraphics
} from './menuToggleArt';

export interface SheetBackArrowSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SheetBackArrowGeometry {
  lineWidth: number;
  segments: readonly SheetBackArrowSegment[];
}

/** Pure: the arrow inside a `size` px frame centred on (cx, cy): shaft, upper wing, lower wing (tip on the left). */
export const resolveSheetBackArrowGeometry = (cx: number, cy: number, size: number): SheetBackArrowGeometry => {
  const s = Math.max(12, Number.isFinite(size) ? size : 12);
  const half = s * 0.22;
  const wing = s * 0.17;
  const tipX = cx - half;
  return {
    lineWidth: Math.max(2, Math.round(s * 0.075)),
    segments: [
      { x1: tipX, y1: cy, x2: cx + half, y2: cy },
      { x1: tipX, y1: cy, x2: tipX + wing, y2: cy - wing },
      { x1: tipX, y1: cy, x2: tipX + wing, y2: cy + wing }
    ]
  };
};

/** Paints the Beacon block and the back arrow centred on (cx, cy); never clears the graphics. */
export const drawSheetBackControl = (
  graphics: MenuToggleGraphics,
  cx: number,
  cy: number,
  glyphSize: number,
  accent: number,
  plateSize: number = MENU_TOGGLE_PLATE_PX
): void => {
  const plan = resolveMenuTogglePlatePlan({ accent, openProgress: 1, pressed: false, ring: MENU_TOGGLE_RING_REDUCED_PHASE });
  drawMenuTogglePlate(graphics, cx, cy, plateSize, plan);
  const arrow = resolveSheetBackArrowGeometry(cx, cy, glyphSize);
  for (const segment of arrow.segments) {
    graphics.lineStyle(arrow.lineWidth, plan.glyphColor, plan.glyphAlpha);
    graphics.lineBetween(segment.x1, segment.y1, segment.x2, segment.y2);
    graphics.fillStyle(plan.glyphColor, plan.glyphAlpha);
    graphics.fillCircle(segment.x1, segment.y1, arrow.lineWidth / 2);
    graphics.fillCircle(segment.x2, segment.y2, arrow.lineWidth / 2);
  }
};
