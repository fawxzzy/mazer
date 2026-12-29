/**
 * Flag `dailyRedo` (Zac 2026-12-29): the mode select lines up with the main menu. The scene measures three boxes it draws
 * on the main menu (the MAZER title, the TAP TO PLAY border, the dropdown menu button) with the same layout functions its
 * draw calls use, and the mode select places its mode name, Enter button and Back X on exactly those boxes. No second
 * layout: the boxes are read from the menu's own geometry and handed to the DOM layer as CSS custom properties.
 *
 * Pure: no Phaser, no DOM. Game px -> CSS px uses the canvas's on-page rectangle (Phaser RESIZE keeps them 1:1 on a
 * plain page, but a letterboxed or scaled canvas would not be).
 */

export interface FrontDoorBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FrontDoorBoxes {
  /** The MAZER title's glyph box; `cell` is its letter cell (the mode name uses the same cell, so the same letter size). */
  readonly title: FrontDoorBox & { readonly cell: number };
  /** The TAP TO PLAY rainbow border box; `cell` is its word's letter cell (Enter draws its word at the same cell). */
  readonly play: FrontDoorBox & { readonly cell: number };
  /** The dropdown menu button's visible frame. */
  readonly menu: FrontDoorBox;
}

export interface FrontDoorCanvasRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const scaleBox = (box: FrontDoorBox, sx: number, sy: number, rect: FrontDoorCanvasRect): FrontDoorBox => ({
  height: box.height * sy,
  left: rect.left + (box.left * sx),
  top: rect.top + (box.top * sy),
  width: box.width * sx
});

/** Game px boxes -> CSS px boxes on the page. A degenerate game size returns the boxes unscaled at the canvas origin. */
export const frontDoorBoxesToCss = (
  boxes: FrontDoorBoxes,
  game: { readonly width: number; readonly height: number },
  rect: FrontDoorCanvasRect
): FrontDoorBoxes => {
  const sx = game.width > 0 && rect.width > 0 ? rect.width / game.width : 1;
  const sy = game.height > 0 && rect.height > 0 ? rect.height / game.height : 1;
  return {
    menu: scaleBox(boxes.menu, sx, sy, rect),
    play: { ...scaleBox(boxes.play, sx, sy, rect), cell: boxes.play.cell * Math.min(sx, sy) },
    title: { ...scaleBox(boxes.title, sx, sy, rect), cell: boxes.title.cell * Math.min(sx, sy) }
  };
};

const px = (value: number): string => `${Math.round(value * 100) / 100}px`;

/** The layer's custom properties (modeSelect.css `.mms-frontdoor`). */
export const resolveFrontDoorCssVars = (boxes: FrontDoorBoxes): Readonly<Record<string, string>> => ({
  '--mms-fd-menu-height': px(boxes.menu.height),
  '--mms-fd-menu-left': px(boxes.menu.left),
  '--mms-fd-menu-top': px(boxes.menu.top),
  '--mms-fd-menu-width': px(boxes.menu.width),
  '--mms-fd-play-height': px(boxes.play.height),
  '--mms-fd-play-left': px(boxes.play.left),
  '--mms-fd-play-top': px(boxes.play.top),
  '--mms-fd-play-width': px(boxes.play.width),
  '--mms-fd-title-height': px(boxes.title.height),
  '--mms-fd-title-top': px(boxes.title.top),
  '--mms-fd-title-center-x': px(boxes.title.left + (boxes.title.width / 2))
});

/** True when every box has a positive size and finite numbers (a scene that has not laid out yet gives none). */
export const isFrontDoorBoxesUsable = (boxes: FrontDoorBoxes | null | undefined): boxes is FrontDoorBoxes => {
  if (!boxes) return false;
  const ok = (b: FrontDoorBox): boolean => [b.left, b.top, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;
  const cellOk = (cell: number): boolean => Number.isFinite(cell) && cell > 0;
  return ok(boxes.title) && ok(boxes.play) && ok(boxes.menu) && cellOk(boxes.title.cell) && cellOk(boxes.play.cell);
};

/** Daily time-left wording (Zac 2026-12-29 asked for options): `ends` "ENDS 08:59" (pick), `time` "TIME: 08:59", `bare` "08:59". */
export type DailyTimeWording = 'ends' | 'time' | 'bare';
export const DAILY_TIME_WORDING_DEFAULT: DailyTimeWording = 'ends';

/** `?dailyTime=ends|time|bare` flips the wording for the preview; anything else is the default. */
export const resolveDailyTimeWording = (search: string): DailyTimeWording => {
  const value = new URLSearchParams(search).get('dailyTime');
  return value === 'time' || value === 'bare' || value === 'ends' ? value : DAILY_TIME_WORDING_DEFAULT;
};

/** Hours:minutes until the daily maze changes (00:00 UTC), two digits each: "08:59" (never negative). */
export const formatDailyTimeLeftHm = (nowMs: number): string => {
  const day = 86_400_000;
  const left = Math.max(0, day - (((nowMs % day) + day) % day));
  // Floored like the shipped countdown; the exact rollover instant reads 23:59, never 24:00.
  const total = Math.min(1439, Math.floor(left / 60_000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** The Daily chip's label and value for a wording (the chip shows `label value`, trimmed). */
export const resolveDailyTimeChip = (nowMs: number, wording: DailyTimeWording): { readonly label: string; readonly value: string } => {
  const value = formatDailyTimeLeftHm(nowMs);
  if (wording === 'time') return { label: 'Time:', value };
  if (wording === 'bare') return { label: '', value };
  return { label: 'Ends', value };
};
