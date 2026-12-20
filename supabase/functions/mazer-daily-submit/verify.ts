// Pure replay verdict of the Edge Function `mazer-daily-submit` (MAZER-CHAL-001 Daily maze, rules v2). SOURCE ONLY: NOT DEPLOYED.
//
// One job: given the day, the server's salt for it and what the client sent (move list + the fingerprint of the maze it
// built), rebuild the day's maze with the SHARED generator and replay the moves under the v2 rules. No Deno, no
// network, no database, no clock: the same bytes run in the deployed function, in vitest and in the PG 17 scratch run.
//
// The generator and the replay are NOT copied here. They are imported from the client module, so the rules the player
// walks and the rules the server checks are one file by construction (tests/legacy-runtime/dailyMazeServerParity.test.ts
// pins that no second copy exists). `scripts/daily/bundle-daily-submit.mjs` inlines it into the single file that is deployed.
import {
  buildDailyMaze,
  dailyMazeFingerprint,
  replayDailyMoves,
  type DailyReplayFailure,
} from '../../../src/legacy-runtime/dailyMazeCore.ts';

// Failures that point at the CLIENT, not at the route: it sent no moves, or it built a different maze than the server
// (core version drift, a client bug). They are answered 422 WITHOUT recording, so the day's one scored try is not burned
// by a client bug. Not recording them is safe: the ranked time is the server's start-to-record clock, so a later resubmit
// can only be slower, and a mismatch tells the caller nothing it does not already have (a started player holds the day
// salt and can build the maze itself). Route failures (bad-maze, too-long, bad-move, blocked, moves-after-goal,
// not-finished) ARE recorded as 'rejected': they are what a wrong or forged route looks like.
export const CLIENT_FAULTS: readonly string[] = ['empty', 'fingerprint'];

export type DailyRejectReason = DailyReplayFailure | 'fingerprint';

export interface DailyVerifyInput {
  day: string;
  salt: string;
  moves: string;
  // The fingerprint of the maze the client built for (day, salt).
  clientFingerprint: string;
}

export type DailyVerdict =
  | { kind: 'verified'; fingerprint: string; moves: number; switchLit: boolean }
  | { kind: 'rejected'; fingerprint: string; reason: DailyRejectReason }
  | { kind: 'client-fault'; fingerprint: string | null; reason: 'empty' | 'fingerprint' };

// The cheap check that needs no maze: an empty move list is a client fault.
export const emptyMovesFault = (moves: string): Extract<DailyVerdict, { kind: 'client-fault' }> | null => (
  moves.length === 0 ? { kind: 'client-fault', fingerprint: null, reason: 'empty' } : null
);

export const verifyDailySubmission = (input: DailyVerifyInput): DailyVerdict => {
  const empty = emptyMovesFault(input.moves);
  if (empty) return empty;
  const maze = buildDailyMaze(input.day, input.salt);
  const fingerprint = dailyMazeFingerprint(maze);
  if (input.clientFingerprint !== fingerprint) return { kind: 'client-fault', fingerprint, reason: 'fingerprint' };
  const replay = replayDailyMoves(maze, input.moves);
  if (replay.ok) return { kind: 'verified', fingerprint, moves: replay.moves, switchLit: replay.switchLit };
  return { kind: 'rejected', fingerprint, reason: replay.reason };
};
