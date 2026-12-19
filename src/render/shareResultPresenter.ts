/**
 * Share result card in the play scene (Zac's picks 2026-12-19: look C "Ring card", spot D "menu row plus the chip
 * only after every 10th level"). The one object the scene talks to; on for everyone (no flag): it is all on the device,
 * with no network, account or database call.
 *
 *  - install(): a play maze was installed. Resets the run's own move count and route (the cycle receipt's path is
 *    capped, so it keeps its own). A different account scope drops the last result: one account never shares another's.
 *  - step(): one accepted player move.
 *  - restart(): the same maze again (Reset level).
 *  - complete(): the first goal arrival. Keeps the result in memory for this session only (nothing is stored on the
 *    device), so the pause menu can show "Share last level". Every clear spends a chip still waiting (it must open the
 *    level it names); after clearing L10, L20, L30, ... a new chip is queued.
 *  - frame(): every frame while needsFrame() is true (the scene skips it when idle). Shows the queued chip once the next level is in play and settled, while no overlay or
 *    first-time tip is up, for SHARE_CHIP_MS of visible time; a move after SHARE_CHIP_MIN_MS also hides it.
 *  - open(): the menu row or the chip. Plans the board's best route if star ratings did not already, draws the card
 *    and opens the share sheet (lazy chunk).
 *
 * Sharing is optional: every failure (planning, a chunk that will not load, a canvas without 2D) leaves the game
 * playing with nothing shown and no error.
 */
import { computeRoutePar } from '../legacy-runtime/legacyLevelStars';
import type { LegacyMazeSnapshot, LegacyPoint } from '../legacy-runtime/legacyMaze';
import { buildLevelShareCard, shareChipShowsAfter, type LevelShareResult, type ShareCardModel } from '../ui/shareCard/shareCardModel';
import type { ShareChipHandle, ShareSheetHandle } from '../ui/shareCard/shareCardSheet';

/** Visible time the after-clear chip stays up. */
export const SHARE_CHIP_MS = 6000;
/** A move only hides the chip once it has been visible this long (a player already moving still sees it). */
export const SHARE_CHIP_MIN_MS = 2000;

export interface ShareResultInstallInput {
  readonly level: number;
  readonly maze: LegacyMazeSnapshot;
  /** Keys (H8 shards) the end needs first; empty when the level has none. */
  readonly keys: readonly LegacyPoint[];
  /** `user:<id>` or `guest`. */
  readonly scope: string;
}

export interface ShareResultCompleteInput {
  /** The run time the game recorded for this clear (the HUD timer's frozen value). */
  readonly timeMs: number;
  /** The star rating of this clear when star ratings are on (its par and moves are reused). */
  readonly stars: { readonly moves: number; readonly par: number; readonly stars: number } | null;
}

export interface ShareResultFrameInput {
  readonly nowMs: number;
  /** Any overlay (pause, Guide, Help, ...) is up: the chip hides without being spent. */
  readonly overlayUp: boolean;
  /** The board is building or taking itself apart (level intro, clear outro): the chip waits, unspent, so it never
   *  shows over the intro digit and then vanishes for the next level's first-time card. */
  readonly boardBusy?: boolean;
}

interface StoredResult {
  readonly level: number;
  readonly timeMs: number;
  readonly moves: number;
  readonly route: readonly LegacyPoint[];
  readonly maze: LegacyMazeSnapshot;
  readonly keys: readonly LegacyPoint[];
  readonly par: number | null | undefined;
  readonly stars: number | null;
}

type SheetModule = {
  mountShareSheet: (model: ShareCardModel, options?: { onClose?: () => void }) => ShareSheetHandle;
  mountShareChip: (clearedLevel: number, onTap: () => void) => ShareChipHandle;
};

export interface ShareResultPresenterOptions {
  readonly loadSheet?: () => Promise<SheetModule>;
  /** Tests: replace the route planner (default computeRoutePar). */
  readonly planPar?: typeof computeRoutePar;
}

const copyPoint = (p: LegacyPoint): LegacyPoint => ({ x: p.x, y: p.y });

export class ShareResultPresenter {
  private readonly loadSheet: () => Promise<SheetModule>;
  private readonly planPar: typeof computeRoutePar;
  private scope: string | null = null;
  private installed = false;
  private completed = false;
  private level = 0;
  private maze: LegacyMazeSnapshot | null = null;
  private keys: readonly LegacyPoint[] = [];
  private moves = 0;
  private route: LegacyPoint[] = [];
  private last: StoredResult | null = null;
  private chipLevel: number | null = null;
  private chipVisibleMs = 0;
  private chipLastFrameMs: number | null = null;
  private chipHeld = false;
  private chip: ShareChipHandle | null = null;
  private chipVisible = false;
  private chipLoading = false;
  private sheet: ShareSheetHandle | null = null;
  private opening = false;
  private sheetLoadFailed = false;
  private destroyed = false;
  /** The scene's "open the pause screen" (the chip opens the sheet over it, so the run is paused while sharing). */
  onChipTap: (() => void) | null = null;

  constructor(options: ShareResultPresenterOptions = {}) {
    this.loadSheet = options.loadSheet ?? (() => import('../ui/shareCard/shareCardSheet'));
    this.planPar = options.planPar ?? computeRoutePar;
  }

  install(input: ShareResultInstallInput): void {
    if (this.destroyed) return;
    if (this.scope !== null && this.scope !== input.scope) {
      this.last = null;
      this.spendChip();
    }
    this.scope = input.scope;
    this.level = Number.isInteger(input.level) && input.level > 0 ? input.level : 0;
    this.installed = this.level > 0;
    this.completed = false;
    this.maze = input.maze;
    this.keys = input.keys.map(copyPoint);
    this.moves = 0;
    this.route = [copyPoint(input.maze.start)];
  }

  /** Menu demo or a non-play mode: no result until the next install (the last result stays for the menu row). */
  clear(): void {
    this.installed = false;
    this.completed = false;
    this.maze = null;
    this.moves = 0;
    this.route = [];
  }

  step(player: LegacyPoint): void {
    if (this.chipVisible && this.chipVisibleMs >= SHARE_CHIP_MIN_MS) this.spendChip();
    if (!this.installed || this.completed) return;
    this.moves += 1;
    this.route.push(copyPoint(player));
  }

  restart(): void {
    if (!this.maze) return;
    this.moves = 0;
    this.completed = false;
    this.route = [copyPoint(this.maze.start)];
  }

  complete(input: ShareResultCompleteInput): void {
    if (this.destroyed || !this.installed || this.completed || !this.maze) return;
    this.completed = true;
    const timeMs = Number.isFinite(input.timeMs) ? Math.max(0, input.timeMs) : 0;
    this.last = {
      keys: this.keys,
      level: this.level,
      maze: this.maze,
      moves: input.stars?.moves ?? this.moves,
      // undefined = not planned yet (planned lazily at open, never on the goal frame).
      par: input.stars ? input.stars.par : undefined,
      route: this.route.slice(),
      stars: input.stars?.stars ?? null,
      timeMs
    };
    // The chip always names the result it opens: any clear spends a queued chip (a "Share level 10" chip still
    // waiting when L11 is cleared would otherwise open the L11 card), and only a 10th-level clear queues a new one.
    this.spendChip();
    if (shareChipShowsAfter(this.level)) {
      this.chipLevel = this.level;
    }
  }

  holdChip(held: boolean): void {
    this.chipHeld = held;
  }

  hasResult(): boolean {
    return this.last !== null;
  }

  /** The pause row is live: a result exists and the sheet's chunk has not failed to load this session. */
  shareAvailable(): boolean {
    return this.last !== null && !this.sheetLoadFailed;
  }

  /** frame() has work to do (a chip queued or still mounted). The scene skips the call, and its input object, when
   *  this is false, so an idle presenter costs nothing per frame. */
  needsFrame(): boolean {
    return !this.destroyed && (this.chipLevel !== null || this.chip !== null || this.chipLoading);
  }

  isSheetOpen(): boolean {
    return this.sheet !== null || this.opening;
  }

  frame(input: ShareResultFrameInput): void {
    if (this.destroyed) return;
    // The chip waits for the next level to be in play (installed, not yet cleared): on the goal frame the board is
    // still settled for a moment before its outro, and a chip shown there flashed and vanished (QA 2026-12-19).
    const want = this.chipLevel !== null && this.installed && !this.completed && !input.overlayUp && input.boardBusy !== true && !this.chipHeld && !this.isSheetOpen();
    if (want && this.chipVisible && this.chipLastFrameMs !== null) {
      this.chipVisibleMs += Math.max(0, Math.min(250, input.nowMs - this.chipLastFrameMs));
      if (this.chipVisibleMs >= SHARE_CHIP_MS) {
        this.spendChip();
        return;
      }
    }
    this.chipLastFrameMs = want ? input.nowMs : null;
    if (!want) {
      this.setChipVisible(false);
      return;
    }
    if (this.chip) {
      this.setChipVisible(true);
      return;
    }
    if (this.chipLoading) return;
    const level = this.chipLevel!;
    this.chipLoading = true;
    void this.loadSheet().then((mod) => {
      this.chipLoading = false;
      if (this.destroyed || this.chipLevel !== level) return;
      this.chip = mod.mountShareChip(level, () => {
        this.spendChip();
        this.onChipTap?.();
        void this.open();
      });
      this.chip.setVisible(false);
      this.chipVisible = false;
    }).catch(() => {
      this.chipLoading = false;
      this.sheetLoadFailed = true;
      this.spendChip();
    });
  }

  /** The card for the last result (null when there is none). Plans par the first time it is asked. */
  cardModel(): ShareCardModel | null {
    const last = this.last;
    if (!last) return null;
    let par = last.par;
    if (par === undefined) {
      try {
        par = this.planPar(last.maze, last.maze.start, last.keys, last.maze.goal);
      } catch {
        par = null;
      }
      this.last = { ...last, par };
    }
    const result: LevelShareResult = {
      goal: last.maze.goal,
      height: last.maze.height,
      level: last.level,
      moves: last.moves,
      par,
      route: last.route,
      stars: last.stars,
      start: last.maze.start,
      timeMs: last.timeMs,
      width: last.maze.width
    };
    return buildLevelShareCard(result);
  }

  /** Opens the share sheet for the last result. Resolves true once the sheet is up. */
  async open(): Promise<boolean> {
    if (this.destroyed || this.isSheetOpen()) return false;
    const model = this.cardModel();
    if (!model) return false;
    this.opening = true;
    try {
      const mod = await this.loadSheet();
      if (this.destroyed) return false;
      this.sheet = mod.mountShareSheet(model, { onClose: () => { this.sheet = null; } });
      return true;
    } catch {
      // The chunk would not load (offline after a deploy, a blocked request): the pause row dims for the session
      // instead of staying a dead tap.
      this.sheetLoadFailed = true;
      return false;
    } finally {
      this.opening = false;
    }
  }

  closeSheet(): void {
    this.sheet?.close();
    this.sheet = null;
  }

  describe(): {
    readonly level: number;
    readonly moves: number;
    readonly completed: boolean;
    readonly hasResult: boolean;
    readonly lastLevel: number | null;
    readonly chipLevel: number | null;
    readonly chipVisible: boolean;
    readonly sheetOpen: boolean;
  } {
    return {
      chipLevel: this.chipLevel,
      chipVisible: this.chipVisible,
      completed: this.completed,
      hasResult: this.last !== null,
      lastLevel: this.last?.level ?? null,
      level: this.level,
      moves: this.moves,
      sheetOpen: this.isSheetOpen()
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.spendChip();
    this.closeSheet();
    this.last = null;
    this.maze = null;
  }

  private setChipVisible(visible: boolean): void {
    if (this.chipVisible === visible) return;
    this.chipVisible = visible;
    this.chip?.setVisible(visible);
  }

  private spendChip(): void {
    this.chipLevel = null;
    this.chipVisibleMs = 0;
    this.chipLastFrameMs = null;
    this.chipVisible = false;
    this.chip?.destroy();
    this.chip = null;
  }
}
