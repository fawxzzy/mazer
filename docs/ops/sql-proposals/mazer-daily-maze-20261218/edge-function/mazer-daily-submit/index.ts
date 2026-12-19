// Supabase Edge Function `mazer-daily-submit` (MAZER-CHAL-001 Daily maze). SOURCE ONLY: NOT DEPLOYED.
//
// Mazer Edge Functions deploy from FawxzzyWeb (`supabase/functions/<name>/`). At adoption this folder is copied there
// as-is: `index.ts` + `submit.ts` + `dailyMazeCore.ts`; the core must stay a byte copy of
// `src/legacy-runtime/dailyMazeCore.ts` (pinned by tests/legacy-runtime/dailyMazeServerParity.test.ts, together with
// the RPC names and the shared limits). Deploy with verify_jwt = true (the default): only a signed-in Mazer session may
// submit.
//
// This file only wires the real clients; the whole request flow (body cap, cheap status check, replay, record) is in
// `submit.ts`, which the repository tests run as-is.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleDailySubmit, json } from './submit.ts';

Deno.serve(async (req: Request): Promise<Response> => {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json(500, { ok: false, reason: 'config' });

  const admin = createClient(url, serviceKey, { db: { schema: 'mazer' }, auth: { persistSession: false } });
  return handleDailySubmit(req, {
    getUserId: async (authorization: string): Promise<string | null> => {
      const userClient = createClient(url, anonKey, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false },
      });
      const { data, error } = await userClient.auth.getUser();
      return error ? null : data?.user?.id ?? null;
    },
    rpc: async (name, args) => {
      const { data, error } = await admin.rpc(name, args);
      return { data, error };
    },
    log: (line: string) => console.log(line),
  });
});
