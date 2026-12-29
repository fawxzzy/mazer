/**
 * Daily redo v2 (flag `dailyRedo`): the scene side of a Daily try played by the game itself. MenuScene runs its normal
 * play path (the one Endless Enter runs) and asks this host only four things: is a Daily try on (so: generate with the
 * Daily seed and the Daily level's track, label it "DAILY LEVEL", no coins/stars/progression), note each accepted step, hold at the goal instead of the teardown
 * and next level, and show the results menu over the frozen board. The server rules are the shipped ones: the shared
 * session (dailyTrySession.ts) starts, submits and pays for every try.
 *
 * No Phaser here; the results menu is a lazy DOM chunk (ui/daily/dailyRedoResults.ts).
 */
import { createDailyGameRun, type DailyGameRun } from './dailyGameRun';
import { openDailyLab, startDailyRedoGameTry, type DailyRedoGameTry } from './legacyDailyLabHost';
import type { LegacyPoint } from './legacyMaze';
import type { LegacyProgressionTrack } from './legacyProgression';

/** What the build-in announcer draws where the level number goes during a Daily try; one definition, in dailyGameRun.ts. */
export { DAILY_GAME_LEVEL_LABEL, DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE, DAILY_GAME_MAZE_HOLD_MAX_MS } from './dailyGameRun';

export interface LegacyDailyGameHostHooks {
  readonly now: () => number;
  /** "Return home": the scene leaves play for the home menu. */
  readonly onHome: () => void;
  /** "Pay N to try again": the scene leaves play and starts the next try through the same Enter path. */
  readonly onAgain: () => void;
}

interface ActiveTry {
  readonly run: DailyGameRun;
  readonly started: DailyRedoGameTry;
  startedAtMs: number;
  clientMs: number;
  finished: boolean;
}

export class LegacyDailyGameHost {
  private active: ActiveTry | null = null;
  private menu: { close(): void } | null = null;
  private unsubscribe: (() => void) | null = null;
  private ticket = 0;

  constructor(private readonly hooks: LegacyDailyGameHostHooks) {}

  /** Starts (or resumes) today's try on the server. False: the shipped Daily screen handles the tap. */
  async begin(): Promise<boolean> {
    const ticket = ++this.ticket;
    const started = await startDailyRedoGameTry().catch(() => null);
    if (ticket !== this.ticket || started === null) return false;
    const run = createDailyGameRun(started.day, started.salt, started.tryNo);
    this.closeMenu();
    this.active = { clientMs: 0, finished: false, run, started, startedAtMs: this.hooks.now() };
    return true;
  }

  /** No try to play (signed out, offline, closed, no tries left): the shipped Daily screen explains it, on the shared session. */
  openShippedScreen(onClose: () => void): void {
    void openDailyLab({ onClose, redo: true });
  }

  isActive(): boolean {
    return this.active !== null;
  }

  /** The generator inputs this try differs by from Endless (null off a Daily try): the Endless generator builds the maze. */
  generation(): { readonly exposureStage: number; readonly seed: number; readonly track: LegacyProgressionTrack } | null {
    const run = this.active?.run;
    return run ? { exposureStage: run.exposureStage, seed: run.seed, track: run.track } : null;
  }

  /** True once the try reached the goal: input stays locked, the board stays where it stopped. */
  isFinished(): boolean {
    return this.active?.finished === true;
  }

  noteStep(from: LegacyPoint, to: LegacyPoint, width: number, height: number): void {
    this.active?.run.noteStep(from, to, width, height);
  }

  /** Pause > Reset level: the same maze from the start. */
  reset(): void {
    if (!this.active || this.active.finished) return;
    this.active.run.reset();
    this.active.startedAtMs = this.hooks.now();
  }

  /** The player reached the goal: send the moves, freeze, and open the results menu. */
  finish(doc: Document | null): void {
    const a = this.active;
    if (!a || a.finished) return;
    a.finished = true;
    a.clientMs = Math.max(0, Math.round(this.hooks.now() - a.startedAtMs));
    this.send(a);
    if (doc !== null) void this.openMenu(doc, a);
  }

  /** Per frame while a try runs: the server clock ran out, so the try ends here (the same results menu, "time ran out"). */
  tick(doc: Document | null): void {
    const a = this.active;
    if (!a || a.finished) return;
    const left = a.started.server.session.remainingMs();
    if (left === null || left > 0) return;
    a.finished = true;
    void a.started.server.session.load();
    if (doc !== null) void this.openMenu(doc, a);
  }

  /** Play ended (home menu, scene shutdown): close the menu and forget the try. */
  end(): void {
    this.ticket += 1;
    this.closeMenu();
    this.active = null;
  }

  private async openMenu(doc: Document, a: ActiveTry): Promise<void> {
    const { mountDailyResultsMenu } = await import('../ui/daily/dailyRedoResults');
    if (this.active !== a) return;
    const session = a.started.server.session;
    const handle = mountDailyResultsMenu(doc, {
      onAgain: () => this.hooks.onAgain(),
      onHome: () => this.hooks.onHome(),
      onResend: () => this.send(a),
      // No route grid: the share grid draws the Daily core's maze, which is not the maze the game played.
      played: null,
      session
    });
    this.menu = handle;
    this.unsubscribe = session.subscribe(() => handle.refresh());
  }

  private send(a: ActiveTry): void {
    void a.started.server.session.submit(a.run.moves(), a.clientMs).catch(() => undefined);
  }

  private closeMenu(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.menu?.close();
    this.menu = null;
  }
}
