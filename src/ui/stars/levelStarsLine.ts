import './levelStarsLine.css';

/**
 * Pause line for star ratings (pick 3 B, Zac 2026-12-18): one small pill at the top-left of the pause screen, in the
 * coin pill's slot (the coin pill is hidden while paused). "Level 13 ★★☆ best | ★ 41"; the short form from
 * buildLevelStarsPauseLine on narrow screens. The pill is not interactive and never takes taps.
 *
 * Loaded on demand by src/render/levelStarsPresenter.ts (never in the boot bundle). No copy lives here.
 */

export interface LevelStarsLineProps {
  readonly level: number;
  /** Best stars on this level (0 = not rated yet). */
  readonly best: number;
  readonly total: number;
  /** Narrow form: "L13" and no "best". */
  readonly short: boolean;
  /** Screen reader text (buildLevelStarsPauseLine's label). */
  readonly label: string;
  readonly leftPx: number;
  readonly topPx: number;
  readonly heightPx: number;
  /**
   * Right edge (px) the long form must stay left of: the pause-screen header controls ("?", sound, close) start just
   * right of centre. When the long form would cross it, the short form is drawn instead (390 px phones, 2026-12-18).
   */
  readonly maxRightPx?: number;
}

export interface LevelStarsLineHandle {
  readonly element: HTMLElement;
  update(props: LevelStarsLineProps): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

export const LEVEL_STARS_LINE_CLASS = 'mazer-level-stars-line';

const span = (doc: Document, className: string, text?: string): HTMLSpanElement => {
  const el = doc.createElement('span');
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};

export const mountLevelStarsLine = (initial: LevelStarsLineProps, ownerDocument: Document = document): LevelStarsLineHandle => {
  const root = ownerDocument.createElement('div');
  root.className = LEVEL_STARS_LINE_CLASS;
  root.dataset.mazerComponent = 'LevelStarsLine';
  root.setAttribute('role', 'status');
  let last = '';

  let lastProps = initial;
  const fits = (props: LevelStarsLineProps): boolean =>
    props.maxRightPx === undefined || !root.isConnected || root.getBoundingClientRect().right <= props.maxRightPx;

  const update = (props: LevelStarsLineProps): void => {
    const key = JSON.stringify(props);
    if (key === last) return;
    last = key;
    lastProps = props;
    render(props, props.short);
    if (!props.short && !fits(props)) render(props, true);
  };

  const render = (props: LevelStarsLineProps, short: boolean): void => {
    root.style.left = `${Math.max(0, Math.round(props.leftPx))}px`;
    root.style.top = `${Math.max(0, Math.round(props.topPx))}px`;
    root.style.height = `${Math.max(0, Math.round(props.heightPx))}px`;
    root.setAttribute('aria-label', props.label);
    root.classList.toggle('is-short', short);
    const level = span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__level`, short ? `L${props.level}` : `Level ${props.level}`);
    level.setAttribute('aria-hidden', 'true');
    const stars = span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__stars`);
    stars.setAttribute('aria-hidden', 'true');
    const filled = Math.max(0, Math.min(3, Math.trunc(props.best)));
    for (let i = 0; i < 3; i += 1) stars.append(span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__star${i < filled ? ' is-on' : ''}`, '★'));
    const parts: HTMLElement[] = [level, stars];
    if (!short && filled > 0) parts.push(span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__best`, 'best'));
    parts.push(span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__bar`, '|'));
    parts.push(span(ownerDocument, `${LEVEL_STARS_LINE_CLASS}__total`, `★ ${Math.max(0, Math.trunc(props.total))}`));
    for (const part of parts.slice(2)) part.setAttribute('aria-hidden', 'true');
    root.replaceChildren(...parts);
  };

  update(initial);
  ownerDocument.body.append(root);
  // The first measure needs the element in the page.
  if (!lastProps.short && !fits(lastProps)) render(lastProps, true);
  return {
    element: root,
    update,
    setVisible: (visible) => {
      root.style.visibility = visible ? '' : 'hidden';
    },
    destroy: () => root.remove()
  };
};
