// Supabase Edge Function `mazer-daily-submit` (MAZER-CHAL-001 Daily maze). SOURCE ONLY: NOT DEPLOYED.
//
// Mazer Edge Functions deploy from FawxzzyWeb (`supabase/functions/<name>/`). At adoption this folder is copied there
// as-is: `index.ts` + `dailyMazeCore.ts`, which must stay a byte copy of `src/legacy-runtime/dailyMazeCore.ts`
// (pinned by tests/legacy-runtime/dailyMazeServerParity.test.ts, together with the RPC names and the shared limits).
// Deploy with verify_jwt = true (the default): only a signed-in Mazer session may submit.
//
// Flow: POST { day, moves, clientMs, fingerprint } with the player's session token.
//   1. getUser() on the caller's token -> the account id (never taken from the body).
//   2. mazer_daily_replay_context_v1 (service_role) -> the day salt and the attempt state.
//   3. Rebuild the day's maze from (day, salt) with the shared core; compare the client's fingerprint; replay the moves.
//   4. mazer_daily_record_v1 (service_role) stores the verdict. The DATABASE clock ranks the time (started_at by
//      mazer_daily_start_v1, finished_at = now() inside record), so the measured time includes this upload (~0.1-1 s,
//      the same for everyone on a similar connection) and the client timer is never trusted.
// A retry after a lost response is safe: record answers the stored outcome and writes nothing.
// Logs carry no token, email or move list; only the outcome code.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  DAILY_MAZE_VERSION,
  buildDailyMaze,
  dailyMazeFingerprint,
  isValidDailyDateKey,
  isValidDailySalt,
  replayDailyMoves,
} from './dailyMazeCore.ts';

const MAX_BODY_BYTES = 16_384;
const FINGERPRINT = /^[0-9a-f]{16}$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: Record<string, unknown>): Response => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS, 'Content-Type': 'application/json' },
});

interface SubmitBody {
  day: string;
  moves: string;
  clientMs: number | null;
  fingerprint: string;
}

const parseBody = (raw: unknown): SubmitBody | null => {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.day !== 'string' || !isValidDailyDateKey(body.day)) return null;
  if (typeof body.moves !== 'string') return null;
  if (typeof body.fingerprint !== 'string' || !FINGERPRINT.test(body.fingerprint)) return null;
  const clientMs = Number.isInteger(body.clientMs) && (body.clientMs as number) >= 0 && (body.clientMs as number) <= 86_400_000
    ? body.clientMs as number
    : null;
  return { day: body.day, moves: body.moves, clientMs, fingerprint: body.fingerprint };
};

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { ok: false, reason: 'method' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json(500, { ok: false, reason: 'config' });

  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id;
  if (userError || !userId) return json(401, { ok: false, reason: 'auth' });

  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json(413, { ok: false, reason: 'too-large' });
  let parsed: SubmitBody | null = null;
  try {
    parsed = parseBody(JSON.parse(text));
  } catch {
    parsed = null;
  }
  if (!parsed) return json(400, { ok: false, reason: 'bad-body' });

  const admin = createClient(url, serviceKey, { db: { schema: 'mazer' }, auth: { persistSession: false } });
  const context = await admin.rpc('mazer_daily_replay_context_v1', { p_user_id: userId, p_day: parsed.day });
  if (context.error) return json(502, { ok: false, reason: 'context' });
  const ctx = context.data as { found: boolean; status?: string; mazeVersion?: number; salt?: string | null };
  if (!ctx.found) return json(409, { ok: false, reason: 'no-attempt' });
  if (ctx.mazeVersion !== DAILY_MAZE_VERSION || typeof ctx.salt !== 'string' || !isValidDailySalt(ctx.salt)) {
    return json(500, { ok: false, reason: 'server-version' });
  }

  const maze = buildDailyMaze(parsed.day, ctx.salt);
  const fingerprint = dailyMazeFingerprint(maze);
  let verdict: 'verified' | 'rejected' = 'verified';
  let rejectReason: string | null = null;
  let switchLit = false;
  if (parsed.fingerprint !== fingerprint) {
    verdict = 'rejected';
    rejectReason = 'fingerprint';
  } else {
    const replay = replayDailyMoves(maze, parsed.moves);
    if (replay.ok) {
      switchLit = replay.switchLit;
    } else {
      verdict = 'rejected';
      rejectReason = replay.reason;
    }
  }

  const record = await admin.rpc('mazer_daily_record_v1', {
    p_user_id: userId,
    p_day: parsed.day,
    p_maze_fingerprint: fingerprint,
    p_move_list: verdict === 'verified' ? parsed.moves : null,
    p_client_ms: parsed.clientMs,
    p_switch_lit: verdict === 'verified' ? switchLit : null,
    p_verdict: verdict,
    p_reject_reason: rejectReason,
  });
  if (record.error) return json(502, { ok: false, reason: 'record' });
  console.log(JSON.stringify({ fn: 'mazer-daily-submit', verdict, rejectReason }));
  return json(200, record.data as Record<string, unknown>);
});
