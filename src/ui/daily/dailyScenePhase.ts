import type { DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';

/**
 * The daily scene's state machine (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24). Pure: the phase is a function of the
 * session snapshot, the server-clock time left and whether the player has reached the goal on this device.
 *
 *   loading -> enter -> playing -> sending -> results -> (Try Again) -> playing ...
 *                          |           |
 *                          |           +-> resend   (the finish did not go through, the try still runs: tap to send again)
 *                          +-> timed-out -> results (the server's clock ran out; Try Again closes the try)
 *   unavailable: the session fell back to `local`: a calm reason screen picked by `dailyUnavailableKind` (dailyTryCopy.ts):
 *                a guest is asked to sign in, an ended session to sign in again, a failed first read says it can't reach the
 *                daily, and only a missing server function or a bad answer says "not open yet"; never sample data
 *
 * The scene never decides a result: `sending` ends only when the server's answer arrives in the snapshot (attempt cleared,
 * `last` set). A try that was reloaded mid-run comes back from the server as `playing` with a fresh board position.
 */
export type DailyScenePhase = 'loading' | 'unavailable' | 'enter' | 'playing' | 'sending' | 'resend' | 'timed-out' | 'results';

export interface DailyScenePhaseInput {
  readonly snapshot: DailyTrySnapshot;
  /** Time left on the running try (ms, server clock), or null when none runs. */
  readonly remainingMs: number | null;
  /** The player reached the goal holding every key on this device (the move list is ready to send). */
  readonly localFinished: boolean;
}

export const resolveDailyScenePhase = ({ snapshot: s, remainingMs, localFinished }: DailyScenePhaseInput): DailyScenePhase => {
  if (s.mode === 'loading') return 'loading';
  if (s.mode === 'local') return 'unavailable';
  if (s.attempt !== null) {
    // A finish already in flight stays `sending` even if the clock ran out meanwhile: the server decides.
    if (localFinished && s.busy) return 'sending';
    if (remainingMs !== null && remainingMs <= 0) return 'timed-out';
    if (localFinished) return 'resend';
    return 'playing';
  }
  if (s.triesUsed === 0 || s.tryNo === null) return 'enter';
  return 'results';
};

/** A new try (or a new day, or a changed maze) starts a fresh board; the same key keeps the position across re-renders. */
export const dailyPlayKey = (s: DailyTrySnapshot): string | null => (
  s.attempt === null ? null : `${s.attempt.day}:${s.attempt.tryNo}:${s.attempt.salt}`
);
