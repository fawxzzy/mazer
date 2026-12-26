/** What the picture needs (a DailyScreenModel fits; so does the server screen's own facts). */
export interface DailyDoneImageInput {
  readonly streak: number | null;
  readonly result: { readonly rank?: number; readonly place?: number | null; readonly field?: number };
}

/**
 * The daily finished state's "done image" (MAZER-CHAL-001 PR 3, lab only): B "Place ring", Zac's pick 2026-12-18
 * over the route and ticket looks (both removed) and the emoji share grid (retired on screen; the share TEXT keeps
 * its spoiler-free grid). A ring that fills with how much of today's field you beat, your place in the middle
 * ("#7 of 1,310" in the top 100, "Top 32% / #412" outside it, gold in the top 100), a "Faster than N%" caption and
 * the 7-day streak row under it. In the game's own colours (design tokens, no colour literal) and fonts; SVG only
 * (crisp at any DPR, no canvas loop, nothing animated).
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Ring geometry in SVG user units of the 120-unit viewBox. */
export const DAILY_RING_VIEWBOX = 120;
const RING_R = 50;
const RING_STROKE = 7;

const shape = (doc: Document, tag: string, attrs: Record<string, string | number>): SVGElement => {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
};

const el = (doc: Document, tag: string, className: string, text?: string): HTMLElement => {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export interface DailyPlaceRingFacts {
  /** Share of the field you beat, 0..1 (1 when you are the only finisher). */
  readonly beat: number;
  /** "Top N%" (whole percent, at least 1). */
  readonly topPercent: number;
  /** Place 1..100 shows "#N of field" in gold; outside the top 100 the ring shows "Top N%". */
  readonly inTop: boolean;
}

/** Pure numbers behind the ring (tested in tests/ui/dailyDoneImage.test.ts). */
export const dailyPlaceRingFacts = (rank: number, field: number): DailyPlaceRingFacts => {
  const safeField = Math.max(1, field);
  const safeRank = Math.min(Math.max(1, rank), safeField);
  const beat = safeField > 1 ? (safeField - safeRank) / (safeField - 1) : 1;
  return { beat, inTop: safeRank <= 100, topPercent: Math.max(1, Math.ceil((safeRank / safeField) * 100)) };
};

/** Honest comparison copy: rank 1 is first place, never "Faster than 100%" (you cannot be faster than yourself). */
export const dailyBeatCopy = (rank: number, field: number): { readonly badge: string; readonly caption: string } => {
  if (Math.floor(rank) <= 1) return { badge: 'First place', caption: "First place among today's players" };
  const pct = Math.floor(dailyPlaceRingFacts(rank, field).beat * 100);
  return { badge: `Faster than ${pct}%`, caption: `Faster than ${pct}% of today's players` };
};

export const dailyStreakLabel = (streak: number): string => (
  streak >= 2 ? `${streak}-day streak` : streak === 1 ? 'Streak started' : 'Play tomorrow to start a streak'
);

const streakRow = (doc: Document, streak: number): HTMLElement => {
  const row = el(doc, 'div', 'mazer-daily-done__streak');
  const dots = el(doc, 'div', 'mazer-daily-done__dots');
  dots.setAttribute('aria-hidden', 'true');
  for (let i = 6; i >= 0; i -= 1) {
    const lit = i < streak;
    dots.append(el(doc, 'i', lit ? (i === 0 ? 'is-lit is-today' : 'is-lit') : ''));
  }
  row.append(dots, el(doc, 'span', 'mazer-daily-done__streak-label', dailyStreakLabel(streak)));
  return row;
};

export const createDailyDoneImage = (m: DailyDoneImageInput, doc: Document = document): HTMLElement => {
  const r = m.result;
  const rank = r.rank ?? r.place ?? 1;
  const field = r.field ?? Math.max(rank, 1);
  const { beat, inTop, topPercent } = dailyPlaceRingFacts(rank, field);
  const box = el(doc, 'figure', 'mazer-daily-done mazer-daily-done--ring');
  const c = DAILY_RING_VIEWBOX / 2;
  const pic = shape(doc, 'svg', {
    'aria-label': inTop ? `Place ${rank} of ${field}` : `Top ${topPercent} percent, place ${rank}`,
    class: 'mazer-daily-done__ring',
    role: 'img',
    viewBox: `0 0 ${DAILY_RING_VIEWBOX} ${DAILY_RING_VIEWBOX}`
  });
  const defs = shape(doc, 'defs', {});
  const filter = shape(doc, 'filter', { height: '300%', id: 'mdd-ring-glow', width: '300%', x: '-100%', y: '-100%' });
  filter.append(shape(doc, 'feGaussianBlur', { result: 'b', stdDeviation: 2.4 }));
  const merge = shape(doc, 'feMerge', {});
  merge.append(shape(doc, 'feMergeNode', { in: 'b' }), shape(doc, 'feMergeNode', { in: 'SourceGraphic' }));
  filter.append(merge);
  defs.append(filter);
  pic.append(defs);
  const len = 2 * Math.PI * RING_R;
  pic.append(shape(doc, 'circle', { class: 'mazer-daily-done__track', cx: c, cy: c, fill: 'none', r: RING_R, 'stroke-width': RING_STROKE }));
  pic.append(shape(doc, 'circle', {
    class: inTop ? 'mazer-daily-done__arc is-gold' : 'mazer-daily-done__arc', cx: c, cy: c, fill: 'none', filter: 'url(#mdd-ring-glow)', r: RING_R,
    'stroke-dasharray': `${(len * beat).toFixed(2)} ${len.toFixed(2)}`, 'stroke-linecap': 'round', 'stroke-width': RING_STROKE, transform: `rotate(-90 ${c} ${c})`
  }));
  // Ring text sizes are SVG user units of the 120-unit viewBox (they scale with the ring), not CSS px, so they live
  // here as attributes rather than as px font sizes in the stylesheet (the type-scale ratchet covers CSS px only).
  const big = shape(doc, 'text', { class: 'mazer-daily-done__ring-big', 'font-size': inTop ? 26 : 19, 'text-anchor': 'middle', x: c, y: 64 });
  big.textContent = inTop ? `#${rank}` : `Top ${topPercent}%`;
  const small = shape(doc, 'text', { class: 'mazer-daily-done__ring-small', 'font-size': 12, 'text-anchor': 'middle', x: c, y: 84 });
  small.textContent = inTop ? `of ${field.toLocaleString('en-US')}` : `#${rank}`;
  pic.append(big, small);
  const cap = el(doc, 'figcaption', 'mazer-daily-done__cap');
  cap.append(el(doc, 'b', '', dailyBeatCopy(rank, field).caption));
  // No known account streak = no streak row (never a made-up number).
  box.append(pic, cap);
  if (m.streak !== null) box.append(streakRow(doc, m.streak));
  return box;
};
