/**
 * The daily maze PLAY state (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24): one running try on the client, one step at a
 * time. Pure, no DOM, no clock.
 *
 * The rules are the server's replay rules (`replayDailyMoves` in dailyMazeCore.ts, which the Edge Function re-runs on the
 * submitted move list): a step enters a floor tile, or the border tile of a wrap whose Switch is lit (stepping off one edge
 * re-enters at the other); a Switch lights and a key is taken when a step enters its tile; the try finishes only on the
 * goal holding every key, and no move follows the finish. tests/legacy-runtime/dailyPlayState.test.ts replays the move
 * list this state records through `replayDailyMoves` (solver route plus random walks), so the two cannot drift apart.
 *
 * dailyMazeCore.ts is NOT edited (the Edge Function bundles a byte-identical copy), so the wrap border test lives here.
 */
import {
  dailyMaxMoves,
  dailyStep,
  type DailyMaze,
  type DailyWrap
} from './dailyMazeCore';

export type DailyMoveCode = 'U' | 'D' | 'L' | 'R';

export type DailyPlayStepResult =
  /** The player moved to a new tile (the code is recorded). */
  | {
      readonly kind: 'moved';
      readonly code: DailyMoveCode;
      /** Index of the Switch this step lit, or null. */
      readonly litSwitch: number | null;
      /** Index of the key this step took, or null. */
      readonly tookKey: number | null;
      /** The step crossed the board edge through a lit wrap. */
      readonly wrapped: boolean;
      /** This step finished the try (goal reached holding every key). */
      readonly finished: boolean;
    }
  /** A wall, or a wrap that is not lit: nothing changes and nothing is recorded. */
  | { readonly kind: 'blocked'; readonly code: DailyMoveCode }
  /** Not a move code, the try already finished, or the move cap is reached: nothing changes. */
  | { readonly kind: 'ignored' };

export interface DailyPlayStateSnapshot {
  readonly x: number;
  readonly y: number;
  /** The recorded moves, e.g. "RRDL" (what the server replays). */
  readonly moves: string;
  readonly moveCount: number;
  /** Per Switch (chain order): lit. */
  readonly lit: readonly boolean[];
  /** Per key (maze order): taken. */
  readonly held: readonly boolean[];
  readonly keysHeld: number;
  readonly keysTotal: number;
  readonly finished: boolean;
}

export interface DailyPlayState {
  step(code: string): DailyPlayStepResult;
  snapshot(): DailyPlayStateSnapshot;
}

export const isDailyMoveCode = (code: string): code is DailyMoveCode => code === 'U' || code === 'D' || code === 'L' || code === 'R';

/** The two border tiles of a wrap (outer ring, the line's two ends). */
export const isDailyWrapBorderTile = (wrap: DailyWrap, size: number, x: number, y: number): boolean => (
  wrap.axis === 'horizontal'
    ? y === wrap.line && (x === 0 || x === size - 1)
    : x === wrap.line && (y === 0 || y === size - 1)
);

export const createDailyPlayState = (maze: DailyMaze): DailyPlayState => {
  const { grid, size, start, goal, switches, keys } = maze;
  const lit = switches.map(() => false);
  const held = keys.map(() => false);
  let heldCount = 0;
  let x = start.x;
  let y = start.y;
  let moves = '';
  let finished = false;

  const isFloor = (tx: number, ty: number): boolean => grid[ty]?.[tx] === true;

  return {
    snapshot: () => ({
      finished,
      held: held.slice(),
      keysHeld: heldCount,
      keysTotal: keys.length,
      lit: lit.slice(),
      moveCount: moves.length,
      moves,
      x,
      y
    }),
    step: (code) => {
      if (finished || !isDailyMoveCode(code) || moves.length >= dailyMaxMoves(size)) return { kind: 'ignored' };
      const next = dailyStep(size, x, y, code);
      if (next === null) return { kind: 'ignored' };
      const throughWrap = switches.some((s, j) => lit[j] === true && isDailyWrapBorderTile(s.wrap, size, next.x, next.y));
      if (!isFloor(next.x, next.y) && !throughWrap) return { code, kind: 'blocked' };
      const wrapped = Math.abs(next.x - x) > 1 || Math.abs(next.y - y) > 1;
      x = next.x;
      y = next.y;
      moves += code;
      let litSwitch: number | null = null;
      for (let j = 0; j < switches.length; j += 1) {
        const tile = (switches[j] as { tile: { x: number; y: number } }).tile;
        if (!lit[j] && tile.x === x && tile.y === y) {
          lit[j] = true;
          litSwitch = litSwitch ?? j;
        }
      }
      let tookKey: number | null = null;
      for (let j = 0; j < keys.length; j += 1) {
        const key = keys[j] as { x: number; y: number };
        if (!held[j] && key.x === x && key.y === y) {
          held[j] = true;
          heldCount += 1;
          tookKey = tookKey ?? j;
        }
      }
      if (x === goal.x && y === goal.y && heldCount === keys.length) finished = true;
      return { code, finished, kind: 'moved', litSwitch, tookKey, wrapped };
    }
  };
};
