/**
 * Browser-tab tutorial, look B "Guided + card" (build default ON since 2026-12-20; switch and rules in
 * src/legacy-runtime/legacyBrowserTutorialLab.ts). Loaded on demand at boot, only when the tutorial runs.
 *
 * Ported from the 2026-12-18 options lab (src/lab/tutorialFlowLab.ts on the options branch, never merged):
 *  - while playing: no text; a ghost finger swipes the next direction until the first move, and again after 4 s idle.
 *    A phone swipes in the thumb zone; a mouse/keyboard device swipes from the player down the route.
 *  - on the star: the scene holds the player there (legacyBrowserTutorialHold.ts, the level never advances), the board
 *    freezes and dims, and a bottom card rises: "Star reached / That is Mazer.", three reasons, ONE button.
 *  - the button: where the browser can install (Chrome, Edge, Android) its own install sheet opens at once; iOS reads
 *    "Add to Home Screen" and shows the real Install screen with the steps. The real gate (runMazerInstallGate) then
 *    stays up for the rest of the tab, as for every other tab.
 * Reads the live scene (player, maze.solutionPath, board transform); takes no pointer events until the clear.
 */
import { centerOfCell } from './boardTileBake';
import { setDomCanvasCssSize } from './domCanvasCssSize';
import { runMazerInstallGate, MAZER_INSTALL_GATE_OVERLAY_ID } from '../boot/installGate';
import { getInstallSurfaceState, promptInstallSurface } from '../boot/installSurface';
import { startBrowserTutorialHold } from '../legacy-runtime/legacyBrowserTutorialHold';
import {
  TUTORIAL_CARD_COPY,
  resolveTutorialHandAnchor,
  resolveTutorialInstallButton,
  shouldShowTutorialHand,
  type TutorialLabState
} from '../legacy-runtime/legacyBrowserTutorialLab';

type Cell = { x: number; y: number };
interface MazeLike { solutionPath?: Cell[]; goal: Cell }
interface SceneLike {
  mode?: string;
  overlay?: string;
  player?: Cell | null;
  maze?: MazeLike | null;
  boardTileLayer?: { tileSize?: number | null; snappedOrigin?: { x: number; y: number } | null } | null;
  boardZoomContainer?: { getWorldTransformMatrix(): { transformPoint(x: number, y: number): { x: number; y: number } } } | null;
  resolveBoardTileBackingScale?(): number;
  layout?: { width: number } | null;
}
interface GameLike { scene: { getScene(k: string): unknown }; canvas: HTMLCanvasElement; loop?: { sleep?: () => void } }

export interface BrowserTutorialOverlayOptions {
  lab: Pick<TutorialLabState, 'auto' | 'freezeMs'>;
  /** Runs once on the clear (mark this tab done, put the visitor's own URL back). */
  onCleared?: () => void;
}

const MINT = '124,245,200';
const IDLE_HAND_MS = 4000;
const HAND_CYCLE_MS = 2800;
const WHY_ICONS = [
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>',
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>'
];

const CSS = `
#tut-snap{position:fixed;z-index:30;pointer-events:auto;touch-action:none}
#tut-dim{position:fixed;inset:0;z-index:31;background:rgba(2,8,15,.58);opacity:0;transition:opacity .5s ease;pointer-events:auto;touch-action:none}
#tut-dim.on{opacity:1}
#tut-card{position:fixed;left:0;right:0;bottom:0;z-index:35;padding:26px 24px max(26px,env(safe-area-inset-bottom));text-align:center;
  background:linear-gradient(180deg,rgba(6,16,24,.94),rgba(2,8,15,.98));border-top:1px solid rgba(107,232,225,.3);border-radius:26px 26px 0 0;
  box-shadow:0 -18px 60px rgba(107,232,225,.14);color:#f1faf6;font-family:var(--mazer-token-font-ui,"Space Grotesk",ui-sans-serif,system-ui);
  transform:translateY(105%);transition:transform .55s cubic-bezier(.2,.8,.2,1);max-height:100dvh;overflow-y:auto;box-sizing:border-box}
#tut-card.on{transform:none}
@media (max-height:620px){#tut-card{padding-top:20px}#tut-card .tut-why{margin-top:12px;gap:8px}#tut-card .mazer-surface-dock{margin-top:14px}}
#tut-card .mazer-surface-dock{margin:20px auto 0;max-width:420px;width:100%}
#tut-card .tut-why{list-style:none;margin:16px auto 0;padding:0;max-width:340px;text-align:left;display:grid;gap:10px}
#tut-card .tut-why li{display:flex;align-items:center;gap:12px;font-size:15px;color:var(--mazer-token-color-text-primary)}
#tut-card .tut-why svg{flex:none;width:22px;height:22px;fill:none;stroke:rgb(${MINT});stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
@media (min-width:700px){#tut-card{left:50%;right:auto;width:min(560px,100%);transform:translate(-50%,105%)}#tut-card.on{transform:translate(-50%,0)}}
#${MAZER_INSTALL_GATE_OVERLAY_ID}.tut-in{opacity:0;transition:opacity .6s ease}
#${MAZER_INSTALL_GATE_OVERLAY_ID}.tut-in.on{opacity:1}
`;

export const installBrowserTutorialOverlay = (win: Window, game: GameLike, options: BrowserTutorialOverlayOptions): void => {
  const doc = win.document;
  const style = doc.createElement('style');
  style.textContent = CSS;
  doc.head.append(style);

  const layer = doc.createElement('canvas');
  layer.id = 'mazer-browser-tutorial';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:29;';
  doc.body.append(layer);
  const ctx = layer.getContext('2d');
  let dpr = 1;
  const fit = (): void => {
    dpr = Math.min(3, win.devicePixelRatio || 1);
    layer.width = Math.round(win.innerWidth * dpr);
    layer.height = Math.round(win.innerHeight * dpr);
  };
  fit();
  win.addEventListener('resize', fit);
  const coarse = (): boolean => {
    try {
      return win.matchMedia?.('(pointer: coarse)').matches === true;
    } catch {
      return false;
    }
  };

  const scene = (): SceneLike | null => (game.scene.getScene('MenuScene') as SceneLike | null) ?? null;
  const same = (a: Cell | null | undefined, b: Cell | null | undefined): boolean => !!a && !!b && a.x === b.x && a.y === b.y;
  let startMaze: MazeLike | null = null;
  let lastPlayer: Cell | null = null;
  let moves = 0;
  let lastInputAt = win.performance.now();
  let handCycleStart = 0;
  let cleared = false;
  const bump = (): void => { lastInputAt = win.performance.now(); };
  for (const t of ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'touchmove']) win.addEventListener(t, bump, { capture: true, passive: true });

  const toPage = (s: SceneLike): ((c: Cell) => { x: number; y: number }) | null => {
    const matrix = s.boardZoomContainer?.getWorldTransformMatrix?.();
    const tile = s.boardTileLayer?.tileSize ?? 0;
    const origin = s.boardTileLayer?.snappedOrigin ?? null;
    const viewW = s.layout?.width ?? 0;
    if (!matrix || !(tile > 0) || !origin || !(viewW > 0)) return null;
    const box = game.canvas.getBoundingClientRect();
    const k = box.width / viewW;
    const backing = s.resolveBoardTileBackingScale?.() ?? 1;
    return (c) => {
      const [x, y] = centerOfCell(c, tile, backing, origin.x, origin.y);
      const p = matrix.transformPoint(x, y);
      return { x: box.left + p.x * k, y: box.top + p.y * k };
    };
  };

  // Ghost finger: a touch dot presses, swipes `reach` px along the next direction, lifts and fades.
  const ghostHand = (c: CanvasRenderingContext2D, now: number, ux: number, uy: number, anchorX: number, anchorY: number, reach: number): void => {
    const t = options.lab.freezeMs ?? (now - handCycleStart) % HAND_CYCLE_MS;
    const ease = (p: number): number => 1 - (1 - p) * (1 - p);
    let prog = 0;
    let alpha = 0;
    let press = 1;
    if (t < 400) { alpha = t / 400; }
    else if (t < 700) { alpha = 1; press = 1 - ((t - 400) / 300) * 0.18; }
    else if (t < 1800) { alpha = 1; press = 0.82; prog = ease((t - 700) / 1100); }
    else if (t < 2300) { alpha = 1 - (t - 1800) / 500; press = 0.82; prog = 1; }
    if (alpha <= 0) return;
    const sx = anchorX - ux * reach * 0.5;
    const sy = anchorY - uy * reach * 0.5;
    const hx = sx + ux * reach * prog;
    const hy = sy + uy * reach * prog;
    c.save();
    c.globalAlpha = alpha;
    c.setLineDash([2, 9]);
    c.lineCap = 'round';
    c.strokeStyle = `rgba(${MINT},0.9)`;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(hx, hy);
    c.stroke();
    c.setLineDash([]);
    c.shadowColor = 'rgba(255,255,255,0.7)';
    c.shadowBlur = 16;
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath();
    c.arc(hx, hy, 17 * press, 0, Math.PI * 2);
    c.fill();
    c.shadowBlur = 0;
    c.save();
    c.translate(hx + ux * 40, hy + uy * 40);
    c.rotate(Math.atan2(uy, ux));
    c.strokeStyle = `rgba(${MINT},0.95)`;
    c.lineWidth = 5;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(-8, -10);
    c.lineTo(4, 0);
    c.lineTo(-8, 10);
    c.stroke();
    c.restore();
    c.strokeStyle = `rgba(${MINT},0.95)`;
    c.lineWidth = 3;
    c.beginPath();
    c.arc(hx, hy, 27 * press + (t < 700 ? (700 - t) / 40 : 0), 0, Math.PI * 2);
    c.stroke();
    c.restore();
  };

  const showGate = (): void => {
    void runMazerInstallGate(doc);
    const overlay = doc.getElementById(MAZER_INSTALL_GATE_OVERLAY_ID);
    if (!overlay) return;
    overlay.classList.add('tut-in');
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => overlay.classList.add('on')));
  };

  const clear = (): void => {
    if (cleared) return;
    cleared = true;
    try {
      options.onCleared?.();
    } catch {
      // The hand-off below never depends on bookkeeping.
    }
    // Freeze the arrival frame: a copy of the canvas over the live one, then the loop sleeps.
    const box = game.canvas.getBoundingClientRect();
    const snap = doc.createElement('canvas');
    snap.id = 'tut-snap';
    snap.width = game.canvas.width;
    snap.height = game.canvas.height;
    snap.style.cssText = `left:${box.left}px;top:${box.top}px;`;
    // Inline !important: base.css's canvas 100% !important stretched the copy to the whole viewport, off the live
    // canvas whenever #app is smaller than the window.
    setDomCanvasCssSize(snap, `${box.width}px`, `${box.height}px`);
    try { snap.getContext('2d')?.drawImage(game.canvas, 0, 0); } catch { /* a blank backdrop is still a valid hand-off */ }
    doc.body.append(snap);
    layer.style.display = 'none';
    try { game.loop?.sleep?.(); } catch { /* optional */ }

    const dim = doc.createElement('div');
    dim.id = 'tut-dim';
    doc.body.append(dim);
    win.setTimeout(() => dim.classList.add('on'), 250);

    const button = resolveTutorialInstallButton(getInstallSurfaceState());
    const card = doc.createElement('div');
    card.id = 'tut-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', TUTORIAL_CARD_COPY.title);
    card.setAttribute('data-install-action', button.action);
    card.innerHTML = `<p class="mazer-surface-kicker" style="margin:0">${TUTORIAL_CARD_COPY.kicker}</p>
      <h1 class="mazer-surface-title">${TUTORIAL_CARD_COPY.title}</h1>
      <p class="mazer-surface-lead">${TUTORIAL_CARD_COPY.lead}</p>
      <ul class="tut-why">${TUTORIAL_CARD_COPY.why.map((line, n) => `<li>${WHY_ICONS[n] ?? ''}<span>${line}</span></li>`).join('')}</ul>
      <button type="button" class="mazer-surface-dock">${button.label}</button>`;
    doc.body.append(card);
    win.setTimeout(() => card.classList.add('on'), 700);
    card.querySelector('button')?.addEventListener('click', () => {
      // The live state again: a beforeinstallprompt can arrive while the card is up.
      const now = resolveTutorialInstallButton(getInstallSurfaceState());
      if (now.action === 'prompt') void promptInstallSurface();
      card.style.transition = 'opacity .4s ease';
      card.style.opacity = '0';
      showGate();
      win.setTimeout(() => { card.remove(); dim.remove(); }, 800);
    });
  };

  startBrowserTutorialHold(clear);

  const frame = (): void => {
    if (cleared) return;
    const now = win.performance.now();
    const s = scene();
    const path = s?.maze?.solutionPath;
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, win.innerWidth, win.innerHeight);
    }
    if (s && shouldShowTutorialHand(s) && s.maze && s.player && path && path.length > 1) {
      if (!startMaze) { startMaze = s.maze; lastInputAt = now; }
      // Belt and braces: the scene hold is the real stop; a different maze means it was missed.
      if (s.maze !== startMaze) { clear(); return; }
      if (!same(lastPlayer, s.player)) {
        if (lastPlayer) { moves += 1; lastInputAt = now; }
        lastPlayer = { x: s.player.x, y: s.player.y };
      }
      const px = ctx ? toPage(s) : null;
      if (px && ctx) {
        let i = path.findIndex((c) => same(c, s.player));
        if (i < 0) {
          let best = 1e9;
          path.forEach((c, n) => { const d = Math.abs(c.x - s.player!.x) + Math.abs(c.y - s.player!.y); if (d < best) { best = d; i = n; } });
        }
        const ahead = path[i + 1];
        const idle = now - lastInputAt;
        if (ahead && (moves === 0 || idle > IDLE_HAND_MS)) {
          if (!handCycleStart || (moves > 0 && idle < IDLE_HAND_MS + 60)) handCycleStart = now;
          const here = px(s.player);
          const next = px(ahead);
          const len = Math.hypot(next.x - here.x, next.y - here.y) || 1;
          const unit = { x: (next.x - here.x) / len, y: (next.y - here.y) / len };
          const isCoarse = coarse();
          const reach = isCoarse ? 96 : Math.max(56, Math.min(96, len * 2.5));
          const anchor = resolveTutorialHandAnchor({
            coarsePointer: isCoarse, viewportWidth: win.innerWidth, viewportHeight: win.innerHeight, player: here, unit, reach
          });
          ghostHand(ctx, now, unit.x, unit.y, anchor.x, anchor.y, reach);
        }
      }
    }
    win.requestAnimationFrame(frame);
  };
  win.requestAnimationFrame(frame);

  // QA pilot (`tutAuto=1`, lab only): walks the route so the ending can be judged without playing the level.
  if (options.lab.auto) {
    const key = (d: Cell): string => (d.x === 1 ? 'ArrowRight' : d.x === -1 ? 'ArrowLeft' : d.y === 1 ? 'ArrowDown' : 'ArrowUp');
    const wait = (ms: number): Promise<void> => new Promise((r) => { win.setTimeout(r, ms); });
    const pilot = async (): Promise<void> => {
      await wait(2600);
      for (let guard = 0; guard < 400 && !cleared; guard += 1) {
        const s = scene();
        const p = s?.maze?.solutionPath;
        if (!s || !p || !s.player || s.mode !== 'play') { await wait(100); continue; }
        const i = p.findIndex((c) => same(c, s.player));
        if (i < 0 || i >= p.length - 1) break;
        const k = key({ x: p[i + 1].x - p[i].x, y: p[i + 1].y - p[i].y });
        const before = { x: s.player.x, y: s.player.y };
        win.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true }));
        await wait(50);
        win.dispatchEvent(new KeyboardEvent('keyup', { key: k, code: k, bubbles: true }));
        for (let t = 0; t < 40 && s.player && s.player.x === before.x && s.player.y === before.y; t += 1) await wait(25);
      }
    };
    void pilot();
  }
  (win as unknown as { __MAZER_TUTORIAL__?: unknown }).__MAZER_TUTORIAL__ = { isCleared: () => cleared, moves: () => moves };
};
