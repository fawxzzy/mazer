// Request handling of the Edge Function `mazer-daily-submit` (MAZER-CHAL-001 Daily maze). SOURCE ONLY: NOT DEPLOYED.
//
// Kept free of Deno globals and supabase-js so the SAME code runs in three places: the deployed function (index.ts
// wires the real clients), the repository's vitest suite (tests/legacy-runtime/dailyMazeSubmit.test.ts) and the PG 17
// scratch end-to-end run (scratch-test/run-evidence.mjs, `node --experimental-strip-types`). Only erasable TypeScript.
//
// Flow: POST { day, moves, clientMs, fingerprint, tryNo? } with the player's session token.
//   1. The body is read with a 16 KB cap counted in BYTES (a larger Content-Length is refused before any read).
//   2. getUserId(token) -> the account id (never taken from the body).
//   3. mazer_daily_replay_context_v1 (service_role) -> the day salt, the CURRENT try (tryNo, state) and, once that try
//      has a verdict, its stored outcome. A body tryNo that is not the current try is answered 409 stale-try (a paid
//      retry started a newer try). A try that is no longer 'started' is answered from that outcome: no maze rebuild.
//   4. Rebuild the day's maze from (day, salt) with the shared core; compare the client's fingerprint; replay the moves.
//   5. mazer_daily_record_v1 (service_role) stores the verdict of that try (p_try_no). The DATABASE clock ranks the time
//      (the try's started_at by mazer_daily_start_v1 / mazer_daily_retry_v1, finished_at = now() inside record), so the
//      client timer is never trusted; the day ranks its best finished try.
// Client faults (CLIENT_FAULTS) are answered 422 WITHOUT recording: the current try is not burned by a client
// bug. A retry after a lost response is safe: the context hands back the stored outcome and nothing is written.
// Logs carry no token, account address or move list; only the outcome code.
import {
  DAILY_MAZE_VERSION,
  buildDailyMaze,
  dailyMazeFingerprint,
  isValidDailyDateKey,
  isValidDailySalt,
  replayDailyMoves,
} from './dailyMazeCore.ts';

export const MAX_BODY_BYTES = 16_384;
const FINGERPRINT = /^[0-9a-f]{16}$/;
// 1 free try + 3 paid retries (c_max_paid_retries in apply.sql; pinned by tests/fixtures/daily-maze-retry-contract.v1.json).
export const MAX_TRY_NO = 4;

// Replay failures that point at the CLIENT, not at the route: it sent no moves, or it built a different maze than the
// server (core version drift, a client bug). Not recording them is safe: the ranked time is the server's start-to-record
// clock, so a later resubmit can only be slower, and a mismatch tells the caller nothing it does not already have (a
// started player holds the day salt and can build the maze itself). Route failures (blocked, not-finished,
// moves-after-goal, too-long, bad-move) ARE recorded as 'rejected': they are what a wrong or forged route looks like.
export const CLIENT_FAULTS: readonly string[] = ['empty', 'fingerprint'];

export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (status: number, body: Record<string, unknown>): Response => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS, 'Content-Type': 'application/json' },
});

export type DailyRpcName = 'mazer_daily_replay_context_v1' | 'mazer_daily_record_v1';

export interface DailySubmitDeps {
  // The account id behind the caller's Authorization header, or null when the token is missing or invalid.
  getUserId: (authorization: string) => Promise<string | null>;
  rpc: (name: DailyRpcName, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  log?: (line: string) => void;
}

interface SubmitBody {
  day: string;
  moves: string;
  clientMs: number | null;
  fingerprint: string;
  // The try the client played (1 = free, 2..4 = paid retries); null = the current try (older clients).
  tryNo: number | null;
}

interface ReplayContext {
  found: boolean;
  tryNo?: number;
  status?: string;
  dayStatus?: string;
  mazeVersion?: number;
  salt?: string | null;
  outcome?: Record<string, unknown> | null;
}

export const parseSubmitBody = (raw: unknown): SubmitBody | null => {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.day !== 'string' || !isValidDailyDateKey(body.day)) return null;
  if (typeof body.moves !== 'string') return null;
  if (typeof body.fingerprint !== 'string' || !FINGERPRINT.test(body.fingerprint)) return null;
  const clientMs = Number.isInteger(body.clientMs) && (body.clientMs as number) >= 0 && (body.clientMs as number) <= 86_400_000
    ? body.clientMs as number
    : null;
  let tryNo: number | null = null;
  if (body.tryNo !== undefined && body.tryNo !== null) {
    if (!Number.isInteger(body.tryNo) || (body.tryNo as number) < 1 || (body.tryNo as number) > MAX_TRY_NO) return null;
    tryNo = body.tryNo as number;
  }
  return { day: body.day, moves: body.moves, clientMs, fingerprint: body.fingerprint, tryNo };
};

// Reads at most `max` BYTES of the body. A declared Content-Length over the cap is refused before reading; a body with
// no (or a wrong) length header is cut off as soon as the running byte count passes the cap.
export const readBodyCapped = async (req: Request, max: number): Promise<Uint8Array | null> => {
  const declared = req.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

export const handleDailySubmit = async (req: Request, deps: DailySubmitDeps): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { ok: false, reason: 'method' });
  const log = (fields: Record<string, unknown>): void => deps.log?.(JSON.stringify({ fn: 'mazer-daily-submit', ...fields }));

  const bytes = await readBodyCapped(req, MAX_BODY_BYTES);
  if (!bytes) return json(413, { ok: false, reason: 'too-large' });

  const userId = await deps.getUserId(req.headers.get('Authorization') ?? '');
  if (!userId) return json(401, { ok: false, reason: 'auth' });

  let parsed: SubmitBody | null = null;
  try {
    parsed = parseSubmitBody(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    parsed = null;
  }
  if (!parsed) return json(400, { ok: false, reason: 'bad-body' });

  const context = await deps.rpc('mazer_daily_replay_context_v1', { p_user_id: userId, p_day: parsed.day });
  if (context.error) return json(502, { ok: false, reason: 'context' });
  const ctx = context.data as ReplayContext;
  if (!ctx || !ctx.found) return json(409, { ok: false, reason: 'no-attempt' });
  // A submit for an older try (a paid retry started a newer one) is never recorded against the new try's clock.
  if (parsed.tryNo !== null && parsed.tryNo !== ctx.tryNo) {
    log({ verdict: 'stale-try' });
    return json(409, { ok: false, reason: 'stale-try', tryNo: ctx.tryNo ?? null });
  }
  // Cheap check first: a try that already has a verdict is answered from the stored outcome, no maze rebuild.
  if (ctx.status !== 'started') {
    log({ verdict: 'stored', status: ctx.status ?? null });
    return ctx.outcome ? json(200, ctx.outcome) : json(409, { ok: false, reason: 'not-started' });
  }
  if (parsed.moves.length === 0) {
    log({ verdict: 'client-fault', rejectReason: 'empty' });
    return json(422, { ok: false, reason: 'empty', tryKept: true });
  }
  if (ctx.mazeVersion !== DAILY_MAZE_VERSION || typeof ctx.salt !== 'string' || !isValidDailySalt(ctx.salt)) {
    return json(500, { ok: false, reason: 'server-version' });
  }

  const maze = buildDailyMaze(parsed.day, ctx.salt);
  const fingerprint = dailyMazeFingerprint(maze);
  let verdict: 'verified' | 'rejected' = 'verified';
  let rejectReason: string | null = null;
  let switchLit = false;
  if (parsed.fingerprint !== fingerprint) {
    rejectReason = 'fingerprint';
  } else {
    const replay = replayDailyMoves(maze, parsed.moves);
    if (replay.ok) {
      switchLit = replay.switchLit;
    } else {
      rejectReason = replay.reason;
    }
  }
  if (rejectReason !== null && CLIENT_FAULTS.includes(rejectReason)) {
    log({ verdict: 'client-fault', rejectReason });
    return json(422, { ok: false, reason: rejectReason, tryKept: true });
  }
  if (rejectReason !== null) verdict = 'rejected';

  const record = await deps.rpc('mazer_daily_record_v1', {
    p_user_id: userId,
    p_day: parsed.day,
    p_try_no: ctx.tryNo,
    p_maze_fingerprint: fingerprint,
    p_move_list: verdict === 'verified' ? parsed.moves : null,
    p_client_ms: parsed.clientMs,
    p_switch_lit: verdict === 'verified' ? switchLit : null,
    p_verdict: verdict,
    p_reject_reason: rejectReason,
  });
  if (record.error) return json(502, { ok: false, reason: 'record' });
  log({ verdict, rejectReason });
  return json(200, record.data as Record<string, unknown>);
};
