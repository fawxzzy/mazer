import { MENU_DROPDOWN_PANEL_FILL } from '../../render/menuDropdownArt';
import {
  MENU_TOGGLE_PLATE_PX,
  MENU_TOGGLE_PLATE_RADIUS_PX,
  MENU_TOGGLE_RING_REDUCED_PHASE,
  resolveMenuTogglePlatePlan
} from '../../render/menuToggleArt';
import { resolveSheetBackArrowGeometry, type SheetBackArrowSegment } from '../../render/sheetBackControl';

/**
 * The shared sheet shell's back arrow for the DOM Help sheet (design batch A part 2, Zac 2026-12-19). Settings, the
 * Guide and the Leaderboard paint the same control with Phaser Graphics (sheetBackControl.ts); Help is a DOM sheet, so
 * this module turns the same numbers (the Beacon plate plan, the arrow geometry) into an SVG, so the two cannot drift.
 * Pure spec first (no DOM, unit tested), then the one DOM builder. The Help sheet loads on demand, so this is not in the
 * boot bundle.
 */
export interface HelpSheetBackSpec {
  /** The box the SVG fills, css px (the shell's exit hit rect, >= 44). */
  readonly boxPx: number;
  readonly plate: { readonly size: number; readonly radius: number; readonly color: string; readonly alpha: number };
  readonly ring: { readonly reach: number; readonly radius: number; readonly color: string; readonly alpha: number };
  readonly arrow: { readonly color: string; readonly lineWidth: number; readonly segments: readonly SheetBackArrowSegment[] };
}

const hex = (value: number): string => `#${(value & ((1 << 24) - 1)).toString(16).padStart(6, '0')}`;

/** Pure: the back control for an exit box of `boxPx` css px, on the theme's `accent` (a 0xRRGGBB number). */
export const resolveHelpSheetBackSpec = (boxPx: number, accent: number): HelpSheetBackSpec => {
  const box = Math.max(44, Number.isFinite(boxPx) ? Math.round(boxPx) : 44);
  const plan = resolveMenuTogglePlatePlan({ accent, openProgress: 1, pressed: false, ring: MENU_TOGGLE_RING_REDUCED_PHASE });
  const plateSize = Math.min(MENU_TOGGLE_PLATE_PX, box);
  const radius = Math.min(MENU_TOGGLE_PLATE_RADIUS_PX, plateSize * 0.3);
  const centre = box / 2;
  const arrow = resolveSheetBackArrowGeometry(centre, centre, box);
  return {
    arrow: { color: hex(MENU_DROPDOWN_PANEL_FILL), lineWidth: arrow.lineWidth, segments: arrow.segments },
    boxPx: box,
    plate: { alpha: plan.fillAlpha, color: hex(plan.fillColor), radius, size: plateSize },
    // Static ring at the Reduced Motion phase, as on the canvas control. Held at 0 alpha when the canvas ring would be 0.
    ring: {
      alpha: plan.ringAlpha,
      color: hex(plan.ringColor),
      radius: radius + (plan.ringGrowPx * 0.6),
      reach: (plateSize / 2) + plan.ringGrowPx
    }
  };
};

const SVG_NS = 'http://www.w3.org/2000/svg';

const svgEl = (doc: Document, tag: string, attrs: Record<string, string | number>): SVGElement => {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node as SVGElement;
};

/** Builds the SVG (decorative: the button around it carries the name). Colours are inline so the dark theme remap leaves them alone. */
export const createHelpSheetBackSvg = (spec: HelpSheetBackSpec, doc: Document = document): SVGElement => {
  const { boxPx, plate, ring, arrow } = spec;
  const c = boxPx / 2;
  const svg = svgEl(doc, 'svg', { 'aria-hidden': 'true', focusable: 'false', height: boxPx, viewBox: `0 0 ${boxPx} ${boxPx}`, width: boxPx });
  svg.setAttribute('class', 'mazer-help__back-art');
  if (ring.alpha > 0.01) {
    svg.append(svgEl(doc, 'rect', {
      fill: 'none', height: ring.reach * 2, rx: ring.radius, stroke: ring.color, 'stroke-opacity': ring.alpha, 'stroke-width': 2,
      width: ring.reach * 2, x: c - ring.reach, y: c - ring.reach
    }));
  }
  svg.append(svgEl(doc, 'rect', {
    fill: plate.color, 'fill-opacity': plate.alpha, height: plate.size, rx: plate.radius, width: plate.size,
    x: c - (plate.size / 2), y: c - (plate.size / 2)
  }));
  for (const s of arrow.segments) {
    svg.append(svgEl(doc, 'line', {
      stroke: arrow.color, 'stroke-linecap': 'round', 'stroke-width': arrow.lineWidth, x1: s.x1, x2: s.x2, y1: s.y1, y2: s.y2
    }));
  }
  return svg;
};
