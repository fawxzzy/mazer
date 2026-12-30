/**
 * Level 1 redo presenter (lane "level1-redo", 2026-12-18; Zac's pick C: `?level1=bend` or the build default in
 * legacyLevelOneShape.ts): the
 * wordless guide that replaces the level-1 text card. A ghost light runs along the route ahead of the player, a few tiles
 * at a time, over and over, and stops for good once the player has walked a few tiles by themselves: playing is the lesson.
 *
 * A small non-interactive DOM layer over the canvas (pointer-events: none, aria-hidden, no words, no focus), placed with the
 * board's own cell mapping (textCardPlacement.ts), so it follows zoom and resize. Same gate as the text hint
 * (`shouldShowLegacyControlHint`: level 1, play, no overlay, not seen).
 *
 * Account rule (2026-12-18, Zac): "seen" is the account-wide control-hint marker (both input classes, because the light
 * has no wording to match an input), reached through legacyControlHintRecordBridge.ts; Reset and Show tips again bring the
 * guide back. Where there is no account record (first-time system off, a Level Preview route, host not loaded) the mark is
 * in memory for this page only: this layer never writes a device key.
 *
 * Reduced Motion: the dots hold still at one brightness (same meaning, no travel).
 */
import {
  LEGACY_CONTROL_HINT_CLASSES,
  shouldShowLegacyControlHint,
  type LegacyControlHintFacts
} from '../legacy-runtime/legacyControlHint.ts';
import { getLegacyControlHintRecord } from '../legacy-runtime/legacyControlHintRecordBridge.ts';
import {
  LEGACY_LEVEL_ONE_GUIDE_FADE_MS,
  LEGACY_LEVEL_ONE_GUIDE_PERIOD_MS,
  hasLegacyLevelOneGuideBeenLearned,
  resolveLegacyLevelOneGuideCells,
  resolveLegacyLevelOneGuideDelayMs,
  resolveLegacyLevelOneGuideIndex,
  type LegacyLevelOneGuideCell
} from '../legacy-runtime/legacyLevelOneGuidePlan.ts';
import { resolveMechanicIconAccentCss } from './mechanicIcons.ts';
import { resolveTextCardCellMapper, type TextCardBoardScene } from './textCardPlacement.ts';
import { readMazerReducedMotion } from './reducedMotionDom.ts';

export const LEGACY_LEVEL_ONE_GUIDE_ELEMENT_ID = 'mazer-level-one-guide';
const STYLE_ELEMENT_ID = 'mazer-level-one-guide-style';
const POLL_MS = 100;
/** The board must hold still this many polls, then this long, before the light starts (the maze draws in first). */
const STABLE_POLLS = 4;
const START_DELAY_MS = 1000;
/** A chevron's width as a share of a tile (a tile is the corridor's width, so it never reaches the walls). */
export const LEGACY_LEVEL_ONE_GUIDE_CHEVRON_OF_TILE = 0.72;
/** How long one chevron stays lit in a sweep (ms); with the stagger that is about seven lit at once. */
export const LEGACY_LEVEL_ONE_GUIDE_LIT_MS = 900;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Degrees to turn a chevron that points DOWN so it points from `from` to `to` (one step). */
export const resolveLegacyLevelOneGuideAngle = (from: LegacyLevelOneGuideCell, to: LegacyLevelOneGuideCell): number => {
  if (to.x > from.x) return -90;
  if (to.x < from.x) return 90;
  return to.y < from.y ? 180 : 0;
};

interface GuideScene extends TextCardBoardScene {
  readonly overlay?: string;
  readonly progressionState?: { tracks?: { player?: { level?: unknown } } };
  /** MenuScene: the level of the maze in play (a Daily try = the Daily's level). */
  readonly resolveLegacyPlayedLevel?: () => unknown;
  readonly maze?: (NonNullable<TextCardBoardScene['maze']> & { readonly solutionPath?: readonly LegacyLevelOneGuideCell[] }) | null;
  prefersLegacyReducedMotion?: () => boolean;
}

export interface LegacyLevelOneGuideHost {
  readonly scene: { getScene(key: string): unknown };
  /** The game canvas (Phaser.Game#canvas). */
  readonly canvas?: { getBoundingClientRect(): { left: number; top: number; width: number } } | null;
}

/** The keyframes: one soft pulse per sweep, the rest of the period dark. Reduced motion uses a still rule instead. */
export const resolveLegacyLevelOneGuideCss = (): string => {
  const lit = Math.round((LEGACY_LEVEL_ONE_GUIDE_LIT_MS / LEGACY_LEVEL_ONE_GUIDE_PERIOD_MS) * 100);
  const at = (opacity: string, scale: string): string => `opacity:${opacity};transform:translate(-50%,-50%) rotate(var(--r)) scale(${scale})`;
  return [
    `@keyframes mazer-l1-guide{0%{${at('.06', '.75')}}`,
    `${Math.round(lit * 0.3)}%,${Math.round(lit * 0.65)}%{${at('1', '1.1')}}`,
    `${lit}%,100%{${at('.06', '.75')}}}`
  ].join('');
};

export const installLegacyLevelOneGuide = (win: Window, game: LegacyLevelOneGuideHost): (() => void) => {
  const doc = win.document;
  let layer: HTMLDivElement | null = null;
  let learned = false;
  let signature = '';
  let stablePolls = 0;
  let stableKey = '';
  let readyAt = -1;

  const scene = (): GuideScene | null => (game.scene.getScene('MenuScene') as GuideScene | null) ?? null;
  // The scene's effective value (device + Settings > Reduce Motion System / On / Off); before the scene exists, the
  // published root attribute, which boot seeds with the device preference (src/render/reducedMotionDom.ts).
  const reduced = (): boolean => {
    try {
      const value = scene()?.prefersLegacyReducedMotion?.();
      if (typeof value === 'boolean') return value;
    } catch { /* fall through to the published value */ }
    return readMazerReducedMotion(win);
  };
  const record = () => {
    const s = scene();
    return s === null ? null : getLegacyControlHintRecord(s);
  };
  const isDone = (): boolean => {
    const r = record();
    return r === null ? learned : LEGACY_CONTROL_HINT_CLASSES.some((cls) => r.isSeen(cls));
  };
  const markLearned = (): void => {
    learned = true;
    const r = record();
    if (r !== null) for (const cls of LEGACY_CONTROL_HINT_CLASSES) r.markSeen(cls);
  };

  const ensureStyle = (): void => {
    if (doc.getElementById(STYLE_ELEMENT_ID) !== null) return;
    const style = doc.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = resolveLegacyLevelOneGuideCss();
    doc.head.append(style);
  };

  const clear = (fade: boolean): void => {
    const node = layer;
    layer = null;
    signature = '';
    if (node === null) return;
    if (!fade) {
      node.remove();
      return;
    }
    node.style.transition = `opacity ${LEGACY_LEVEL_ONE_GUIDE_FADE_MS}ms linear`;
    node.style.opacity = '0';
    win.setTimeout(() => node.remove(), LEGACY_LEVEL_ONE_GUIDE_FADE_MS);
  };

  const makeChevron = (size: number, accent: string): SVGSVGElement => {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M4 7l8 8 8-8');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', accent);
    path.setAttribute('stroke-width', '5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  };

  const draw = (
    cells: readonly LegacyLevelOneGuideCell[],
    from: LegacyLevelOneGuideCell,
    toPage: (cell: LegacyLevelOneGuideCell) => { x: number; y: number },
    cellPx: number
  ): void => {
    const still = reduced();
    const accent = resolveMechanicIconAccentCss('player');
    const size = Math.max(8, Math.round(cellPx * LEGACY_LEVEL_ONE_GUIDE_CHEVRON_OF_TILE));
    if (layer === null) {
      ensureStyle();
      const node = doc.createElement('div');
      node.id = LEGACY_LEVEL_ONE_GUIDE_ELEMENT_ID;
      node.setAttribute('aria-hidden', 'true');
      Object.assign(node.style, {
        position: 'fixed', left: '0', top: '0', width: '0', height: '0', pointerEvents: 'none', userSelect: 'none',
        zIndex: '4', opacity: '0'
      });
      doc.body.append(node);
      layer = node;
      win.requestAnimationFrame(() => {
        node.style.transition = `opacity ${LEGACY_LEVEL_ONE_GUIDE_FADE_MS}ms linear`;
        node.style.opacity = '1';
      });
    }
    const node = layer;
    node.replaceChildren();
    cells.forEach((cell, index) => {
      const at = toPage(cell);
      const before = index === 0 ? from : cells[index - 1]!;
      const dot = doc.createElement('span');
      Object.assign(dot.style, {
        position: 'absolute', left: `${at.x}px`, top: `${at.y}px`, width: `${size}px`, height: `${size}px`,
        lineHeight: '0', filter: `drop-shadow(0 0 ${Math.round(size * 0.35)}px ${accent})`
      });
      dot.style.setProperty('--r', `${resolveLegacyLevelOneGuideAngle(before, cell)}deg`);
      if (still) {
        dot.style.transform = 'translate(-50%,-50%) rotate(var(--r))';
        dot.style.opacity = String(Math.max(0.25, 0.85 - (index * 0.08)));
      } else {
        dot.style.opacity = '0.06';
        dot.style.animation = `mazer-l1-guide ${LEGACY_LEVEL_ONE_GUIDE_PERIOD_MS}ms ease-in-out ${resolveLegacyLevelOneGuideDelayMs(index)}ms infinite`;
      }
      dot.append(makeChevron(size, accent));
      node.append(dot);
    });
  };

  const tick = (): void => {
    const s = scene();
    // The level of the maze in play (a Daily try plays the Daily's level, so a level-1 player gets no level-1 guide on it).
    const level = Number(s?.resolveLegacyPlayedLevel?.() ?? s?.progressionState?.tracks?.player?.level);
    const facts: LegacyControlHintFacts = {
      mode: s?.mode ?? '',
      overlay: s?.overlay ?? '',
      level: Number.isFinite(level) ? level : null,
      acknowledged: isDone()
    };
    if (s === null || !shouldShowLegacyControlHint(facts)) {
      stablePolls = 0;
      stableKey = '';
      if (layer !== null) clear(true);
      return;
    }
    const canvas = game.canvas;
    if (typeof canvas?.getBoundingClientRect !== 'function') return;
    const mapper = resolveTextCardCellMapper(s, canvas.getBoundingClientRect());
    const route = s.maze?.solutionPath ?? [];
    if (mapper === null || route.length === 0) return;
    const index = resolveLegacyLevelOneGuideIndex(route, s.player);
    if (hasLegacyLevelOneGuideBeenLearned(index)) {
      markLearned();
      clear(true);
      return;
    }
    // Wait for the maze to finish drawing in: the start tile must hold still, then a beat.
    const here = mapper.toPage(route[0]!);
    const key = `${Math.round(here.x)}:${Math.round(here.y)}:${Math.round(mapper.cellPx * 10)}`;
    if (key !== stableKey) {
      stableKey = key;
      stablePolls = 0;
      readyAt = -1;
      if (layer !== null) clear(false);
      return;
    }
    stablePolls += 1;
    if (stablePolls < STABLE_POLLS) return;
    if (readyAt < 0) readyAt = win.performance.now();
    if (win.performance.now() - readyAt < START_DELAY_MS) return;
    const cells = resolveLegacyLevelOneGuideCells(route, index);
    const next = `${index}|${key}|${reduced() ? 'still' : 'move'}`;
    if (cells.length === 0) {
      if (layer !== null) clear(true);
      return;
    }
    if (next === signature && layer !== null) return;
    signature = next;
    draw(cells, route[index]!, mapper.toPage, mapper.cellPx);
  };

  const timer = win.setInterval(tick, POLL_MS);
  return () => {
    win.clearInterval(timer);
    clear(false);
    doc.getElementById(STYLE_ELEMENT_ID)?.remove();
  };
};
