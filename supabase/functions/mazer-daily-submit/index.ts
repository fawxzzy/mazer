// Supabase Edge Function `mazer-daily-submit` (MAZER-CHAL-001 Daily maze, rules v2). SOURCE ONLY: NOT DEPLOYED.
//
// Deno entry. It only wires the real clients; the request flow is `submit.ts` and the pure replay verdict is
// `verify.ts`, which import the function's own frozen core `./dailyMazeCore.ts` (the deployed v1 bytes, kept for old-body requests; new bodies with contract mazer-generator-v1 are re-derived with the Mazer Generator, see docs/ops/sql-proposals/mazer-generator-server-20261230).
// Because those imports leave this folder, DEPLOY THE BUNDLE, not the folder: `node scripts/daily/bundle-daily-submit.mjs
// --out <dir>` inlines everything into one `supabase/functions/mazer-daily-submit/index.ts` and prints its sha256, the
// hash the owner approves (see README.md here). Deploy with verify_jwt = true (the default): only a signed-in Mazer
// session may submit. Needs the SQL of `docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/` applied first.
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
