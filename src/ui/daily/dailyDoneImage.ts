import { palette } from '../../render/palette';
import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import type { DailyDoneLook } from '../../legacy-runtime/legacyDailyLab';
import type { DailyScreenModel } from './dailyScreen';
import { dailyRoutePoints, formatDailyTime, SHARE_GRID_SIZE } from './dailyShare';

/**
 * The daily finished state's "done image" (MAZER-CHAL-001 PR 3, lab only), replacing the emoji share grid Zac
 * disliked. Three looks for him to pick from, all in the game's own colours (src/render/palette.ts) and fonts:
 *  - route  "Your run": today's maze as small Chip tiles with the player's route lit as the game's trail.
 *  - medal  "Place ring": a ring that fills with how much of the field you beat, your place in the middle, a 7-day
 *           streak row under it.
 *  - ticket "Run ticket": a ticket stub (day, size, Switch) with time / moves / place, and the spoiler-free route
 *           shape drawn as glowing trail dots instead of emoji.
 * SVG only (crisp at any DPR, no canvas loop). The share TEXT is unchanged and stays spoiler-free.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const hex = (value: number): string => `#${value.toString(16).padStart(6, '0')}`;

const svg = (doc: Document, w: number, h: number, label: string): SVGSVGElement => {
  const node = doc.createElementNS(SVG_NS, 'svg');
  node.setAttribute('viewBox', `0 0 ${w} ${h}`);
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', label);
  return node;
};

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

const glowFilter = (doc: Document, id: string, blur: number): SVGElement => {
  const defs = shape(doc, 'defs', {});
  const filter = shape(doc, 'filter', { height: '300%', id, width: '300%', x: '-100%', y: '-100%' });
  filter.append(shape(doc, 'feGaussianBlur', { result: 'b', stdDeviation: blur }));
  const merge = shape(doc, 'feMerge', {});
  merge.append(shape(doc, 'feMergeNode', { in: 'b' }), shape(doc, 'feMergeNode', { in: 'SourceGraphic' }));
  filter.append(merge);
  defs.append(filter);
  return defs;
};

/** Every tile the route visits, in order (side trips retrace their own tiles, so the line overlaps itself there). */
const routePath = (maze: DailyMaze, moves: string): string => dailyRoutePoints(maze, moves)
  .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x + 0.5} ${p.y + 0.5}`).join(' ');

const createRouteImage = (doc: Document, maze: DailyMaze, moves: string, count: number, par: number, streak: number): HTMLElement => {
  const box = el(doc, 'figure', 'mazer-daily-done mazer-daily-done--route');
  const s = maze.size;
  const pic = svg(doc, s, s, `Your route through today's ${s} by ${s} maze`);
  pic.classList.add('mazer-daily-done__maze');
  pic.append(glowFilter(doc, 'mdd-glow', 0.35));
  pic.append(shape(doc, 'rect', { fill: hex(palette.board.wall), height: s, rx: 0.6, width: s, x: 0, y: 0 }));
  for (let y = 0; y < s; y += 1) {
    for (let x = 0; x < s; x += 1) {
      if (maze.grid[y]?.[x] !== true) continue;
      pic.append(shape(doc, 'rect', { fill: hex(palette.board.floor), height: 0.86, rx: 0.18, width: 0.86, x: x + 0.07, y: y + 0.07 }));
    }
  }
  if (maze.doorTile) {
    // The door the Switch opens: a dimmed floor tile with the Switch colour round it.
    pic.append(shape(doc, 'rect', { fill: hex(palette.board.floor), 'fill-opacity': 0.45, height: 0.86, rx: 0.18, stroke: hex(palette.board.goal), 'stroke-dasharray': '0.18 0.12', 'stroke-width': 0.08, width: 0.86, x: maze.doorTile.x + 0.07, y: maze.doorTile.y + 0.07 }));
  }
  if (maze.switchTile) {
    pic.append(shape(doc, 'rect', { fill: 'none', height: 0.7, rx: 0.2, stroke: hex(palette.board.goal), 'stroke-width': 0.14, width: 0.7, x: maze.switchTile.x + 0.15, y: maze.switchTile.y + 0.15 }));
  }
  const trail = { 'fill': 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  pic.append(shape(doc, 'path', { ...trail, d: routePath(maze, moves), filter: 'url(#mdd-glow)', stroke: hex(palette.board.trailGlow), 'stroke-width': 0.62 }));
  pic.append(shape(doc, 'path', { ...trail, d: routePath(maze, moves), stroke: hex(palette.board.trailCore), 'stroke-width': 0.2 }));
  pic.append(shape(doc, 'rect', { fill: hex(palette.board.start), filter: 'url(#mdd-glow)', height: 0.8, rx: 0.2, width: 0.8, x: maze.start.x + 0.1, y: maze.start.y + 0.1 }));
  pic.append(shape(doc, 'circle', { cx: maze.goal.x + 0.5, cy: maze.goal.y + 0.5, fill: hex(palette.board.goal), filter: 'url(#mdd-glow)', r: 0.42 }));
  pic.append(shape(doc, 'circle', { cx: maze.goal.x + 0.5, cy: maze.goal.y + 0.5, fill: hex(palette.board.goalCore), r: 0.16 }));
  const cap = el(doc, 'figcaption', 'mazer-daily-done__cap');
  cap.append(el(doc, 'b', '', 'Your run'), el(doc, 'span', '', count <= par ? `${count} moves · par ${par}, perfect` : `${count} moves · par ${par}`));
  box.append(pic, cap, streakRow(doc, streak));
  return box;
};

const streakRow = (doc: Document, streak: number): HTMLElement => {
  const row = el(doc, 'div', 'mazer-daily-done__streak');
  const dots = el(doc, 'div', 'mazer-daily-done__dots');
  dots.setAttribute('aria-hidden', 'true');
  for (let i = 6; i >= 0; i -= 1) {
    const lit = i < streak;
    dots.append(el(doc, 'i', lit ? (i === 0 ? 'is-lit is-today' : 'is-lit') : ''));
  }
  row.append(dots, el(doc, 'span', 'mazer-daily-done__streak-label', streak >= 2 ? `${streak}-day streak` : streak === 1 ? 'Streak started' : 'Play tomorrow to start a streak'));
  return row;
};

const createMedalImage = (doc: Document, rank: number, field: number, streak: number): HTMLElement => {
  const box = el(doc, 'figure', 'mazer-daily-done mazer-daily-done--medal');
  const beat = field > 1 ? Math.max(0, Math.min(1, (field - rank) / (field - 1))) : 1;
  const top = Math.max(1, Math.ceil((rank / field) * 100));
  const inTop = rank <= 100;
  const pic = svg(doc, 120, 120, inTop ? `Place ${rank} of ${field}` : `Top ${top} percent`);
  pic.classList.add('mazer-daily-done__ring');
  pic.append(glowFilter(doc, 'mdd-ring-glow', 2.4));
  const r = 50;
  const len = 2 * Math.PI * r;
  pic.append(shape(doc, 'circle', { class: 'mazer-daily-done__track', cx: 60, cy: 60, fill: 'none', r, 'stroke-width': 7 }));
  pic.append(shape(doc, 'circle', {
    class: inTop ? 'mazer-daily-done__arc is-gold' : 'mazer-daily-done__arc', cx: 60, cy: 60, fill: 'none', filter: 'url(#mdd-ring-glow)', r,
    'stroke-dasharray': `${(len * beat).toFixed(2)} ${len.toFixed(2)}`, 'stroke-linecap': 'round', 'stroke-width': 7, transform: 'rotate(-90 60 60)'
  }));
  // Ring text sizes are SVG user units of the 120-unit viewBox (they scale with the ring), not CSS px, so they live
  // here as attributes rather than as px font sizes in the stylesheet (the type-scale ratchet covers CSS px only).
  const big = shape(doc, 'text', { class: 'mazer-daily-done__ring-big', 'font-size': inTop ? 26 : 19, 'text-anchor': 'middle', x: 60, y: 64 });
  big.textContent = inTop ? `#${rank}` : `Top ${top}%`;
  const small = shape(doc, 'text', { class: 'mazer-daily-done__ring-small', 'font-size': 12, 'text-anchor': 'middle', x: 60, y: 84 });
  small.textContent = inTop ? `of ${field.toLocaleString('en-US')}` : `#${rank}`;
  pic.append(big, small);
  const cap = el(doc, 'figcaption', 'mazer-daily-done__cap');
  cap.append(el(doc, 'b', '', `Faster than ${Math.floor(beat * 100)}% of today's players`));
  box.append(pic, cap, streakRow(doc, streak));
  return box;
};

const createTicketImage = (doc: Document, m: DailyScreenModel, rank: number, maze: DailyMaze | undefined, moves: string): HTMLElement => {
  const r = m.result!;
  const box = el(doc, 'figure', 'mazer-daily-done mazer-daily-done--ticket');
  const stub = el(doc, 'div', 'mazer-daily-done__stub');
  stub.append(el(doc, 'b', '', m.weekdayLabel.slice(0, 3).toUpperCase()), el(doc, 'span', '', `${m.size}x${m.size}`), el(doc, 'span', '', m.hasSwitch ? 'Switch' : 'No Switch'));
  const stats = el(doc, 'div', 'mazer-daily-done__stats');
  for (const [label, value] of [['Time', formatDailyTime(r.timeMs)], ['Moves', String(r.moves)], ['Place', `#${rank}`]] as const) {
    const cell = el(doc, 'div', 'mazer-daily-done__stat');
    cell.append(el(doc, 'span', '', label), el(doc, 'b', '', value));
    stats.append(cell);
  }
  const main = el(doc, 'div', 'mazer-daily-done__ticket-main');
  main.append(stats);
  if (maze) {
    // The share grid's spoiler-free shape (7 x 7 buckets of the route), drawn as trail dots joined by the trail line.
    const n = SHARE_GRID_SIZE;
    const pic = svg(doc, n, n, 'Shape of your route');
    pic.classList.add('mazer-daily-done__shape');
    pic.append(glowFilter(doc, 'mdd-shape-glow', 0.22));
    const cells: { x: number; y: number }[] = [];
    for (const p of dailyRoutePoints(maze, moves)) {
      const c = { x: Math.min(n - 1, Math.floor((p.x * n) / maze.size)), y: Math.min(n - 1, Math.floor((p.y * n) / maze.size)) };
      const last = cells[cells.length - 1];
      if (!last || last.x !== c.x || last.y !== c.y) cells.push(c);
    }
    for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) pic.append(shape(doc, 'circle', { cx: x + 0.5, cy: y + 0.5, fill: hex(palette.board.floor), r: 0.14 }));
    pic.append(shape(doc, 'path', { d: cells.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x + 0.5} ${c.y + 0.5}`).join(' '), fill: 'none', filter: 'url(#mdd-shape-glow)', stroke: hex(palette.board.trailGlow), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-width': 0.3 }));
    for (const c of cells) pic.append(shape(doc, 'circle', { cx: c.x + 0.5, cy: c.y + 0.5, fill: hex(palette.board.trailCore), r: 0.2 }));
    const a = cells[0];
    const b = cells[cells.length - 1];
    if (a) pic.append(shape(doc, 'circle', { cx: a.x + 0.5, cy: a.y + 0.5, fill: hex(palette.board.start), filter: 'url(#mdd-shape-glow)', r: 0.34 }));
    if (b) pic.append(shape(doc, 'circle', { cx: b.x + 0.5, cy: b.y + 0.5, fill: hex(palette.board.goal), filter: 'url(#mdd-shape-glow)', r: 0.34 }));
    main.append(pic);
  }
  const ticket = el(doc, 'div', 'mazer-daily-done__ticket');
  ticket.append(stub, main);
  box.append(ticket, streakRow(doc, m.streak));
  return box;
};

export const createDailyDoneImage = (look: Exclude<DailyDoneLook, 'grid'>, m: DailyScreenModel, doc: Document = document): HTMLElement => {
  const r = m.result!;
  const rank = r.rank ?? r.place ?? 0;
  const field = r.field ?? Math.max(rank, 1);
  const moves = r.routeMoves ?? '';
  if (look === 'medal') return createMedalImage(doc, rank, field, m.streak);
  if (look === 'ticket') return createTicketImage(doc, m, rank, r.maze, moves);
  if (!r.maze) return el(doc, 'figure', 'mazer-daily-done');
  return createRouteImage(doc, r.maze, moves, r.moves, r.maze.parMoves, m.streak);
};
