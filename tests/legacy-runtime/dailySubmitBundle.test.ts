import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { bundleDailySubmit } from '../../scripts/daily/bundle-daily-submit.mjs';

// MAZER-CHAL-001 daily server lane: what the owner deploys is ONE bundled file (the function imports the client's maze core
// by relative path, which the Supabase CLI is not guaranteed to follow). The bundle must be deterministic, self-contained
// apart from supabase-js, and must actually run: its module evaluates and the handler it registers answers requests.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('daily submit bundle', () => {
  it('is deterministic and LF only', async () => {
    const [a, b] = [await bundleDailySubmit(), await bundleDailySubmit()];
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.text).not.toContain('\r');
  });

  it('keeps only supabase-js as an import and carries the client rules inline', async () => {
    const { text } = await bundleDailySubmit();
    const specifiers = [...text.matchAll(/(?:^|\n)import[^'"\n]*?["']([^"']+)["']/g)].map((m) => m[1]);
    expect(specifiers).toEqual(['jsr:@supabase/supabase-js@2']);
    expect(text).not.toMatch(/from\s*["']\.\.?\//);
    expect(text).toContain('mazer_daily_record_v1');
    expect(text).toContain('mazer_daily_replay_context_v1');
    expect(text).toMatch(/DAILY_MAZE_VERSION\s*=\s*2/);
  });

  it('runs: the registered handler refuses a GET, an anonymous POST and a missing config', async () => {
    const { text } = await bundleDailySubmit();
    const dir = mkdtempSync(join(tmpdir(), 'daily-bundle-'));
    dirs.push(dir);
    const stub = join(dir, 'supabase-stub.mjs');
    writeFileSync(stub, `export const createClient = () => ({ auth: { getUser: async () => ({ data: null, error: new Error('no') }) }, rpc: async () => ({ data: null, error: null }) });\n`);
    const file = join(dir, 'index.mjs');
    writeFileSync(file, text.replace('jsr:@supabase/supabase-js@2', pathToFileURL(stub).href), 'utf8');

    const g = globalThis as unknown as { Deno?: unknown };
    const before = g.Deno;
    let handler: ((req: Request) => Promise<Response>) | null = null;
    const env: Record<string, string> = { SUPABASE_URL: 'https://x.invalid', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' };
    g.Deno = { serve: (h: (req: Request) => Promise<Response>) => { handler = h; }, env: { get: (k: string) => env[k] } };
    try {
      await import(/* @vite-ignore */ pathToFileURL(file).href);
      expect(handler).not.toBeNull();
      const run = handler as unknown as (req: Request) => Promise<Response>;
      const url = 'https://fn.example.invalid/';
      expect((await run(new Request(url, { method: 'GET' }))).status).toBe(405);
      expect((await run(new Request(url, { method: 'POST', body: '{}' }))).status).toBe(401);
      delete env.SUPABASE_URL;
      const res = await run(new Request(url, { method: 'POST', body: '{}' }));
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({ ok: false, reason: 'config' });
    } finally {
      g.Deno = before;
    }
  });
});
