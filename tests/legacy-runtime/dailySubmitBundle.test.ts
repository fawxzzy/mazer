import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { bundleDailySubmit } from '../../scripts/daily/bundle-daily-submit.mjs';
import { clientFinishFor } from './mazerFinishHelper';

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

  it('carries the Mazer Generator and nothing that needs a browser or a package', async () => {
    const { text } = await bundleDailySubmit();
    expect(text).toContain('mazer-generator-v1');
    expect(text).not.toMatch(/\bwindow\.\w|\bdocument\.\w|\blocalStorage\b|from\s*["']phaser["']|node_modules/);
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

  // Zac 2026-12-29 "Daily live": the deployed bundle itself, not the source, takes a real client finish. The handler the
  // bundle registers answers a signed-in finish of several days and sizes with a verified record, and a tampered finish
  // with the v1 verdicts. Supabase is stubbed; nothing here touches a network or a database.
  it('runs the Mazer Generator contract: real finishes recorded verified, tampered ones refused', async () => {
    const { text } = await bundleDailySubmit();
    const dir = mkdtempSync(join(tmpdir(), 'daily-bundle-gen-'));
    dirs.push(dir);
    const stub = join(dir, 'supabase-stub.mjs');
    writeFileSync(stub, [
      'export const calls = globalThis.__dailyCalls = [];',
      'export const createClient = () => ({',
      "  auth: { getUser: async () => ({ data: { user: { id: '00000000-0000-0000-0000-0000000000a1' } }, error: null }) },",
      '  rpc: async (name, args) => {',
      '    calls.push({ name, args });',
      "    if (name === 'mazer_daily_replay_context_v1') return { data: globalThis.__dailyContext, error: null };",
      "    return { data: { ok: true, status: args.p_verdict === 'verified' ? 'finished' : 'rejected', rejectReason: args.p_reject_reason }, error: null };",
      '  }',
      '});',
      ''
    ].join('\n'));
    const file = join(dir, 'index.mjs');
    writeFileSync(file, text.replace('jsr:@supabase/supabase-js@2', pathToFileURL(stub).href), 'utf8');

    const g = globalThis as unknown as { Deno?: unknown; __dailyCalls?: { name: string; args: Record<string, unknown> }[]; __dailyContext?: unknown };
    const before = g.Deno;
    let handler: ((req: Request) => Promise<Response>) | null = null;
    const env: Record<string, string> = { SUPABASE_URL: 'https://x.invalid', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' };
    g.Deno = { serve: (h: (req: Request) => Promise<Response>) => { handler = h; }, env: { get: (k: string) => env[k] } };
    try {
      await import(/* @vite-ignore */ pathToFileURL(file).href);
      const run = handler as unknown as (req: Request) => Promise<Response>;
      const salt = '0123456789abcdef';
      const send = (body: unknown) => run(new Request('https://fn.example.invalid/', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify(body) }));
      for (const [day, tryNo] of [['2027-01-04', 1], ['2027-01-07', 2], ['2027-01-10', 3]] as const) {
        const finish = clientFinishFor({ day, salt, tryNo });
        g.__dailyContext = { found: true, tryNo, status: 'started', mazeVersion: 2, salt };
        g.__dailyCalls!.length = 0;
        const ok = await send(finish.body);
        expect(ok.status).toBe(200);
        expect(g.__dailyCalls!.at(-1)).toMatchObject({ name: 'mazer_daily_record_v1', args: { p_verdict: 'verified', p_maze_fingerprint: finish.body.fingerprint.slice(0, 16), p_move_list: finish.moves } });

        g.__dailyCalls!.length = 0;
        const flipped = (finish.body.fingerprint[0] === '0' ? '1' : '0') + finish.body.fingerprint.slice(1);
        const bad = await send({ ...finish.body, fingerprint: flipped });
        expect(bad.status).toBe(422);
        expect(await bad.json()).toEqual({ ok: false, reason: 'fingerprint', tryKept: true });
        expect(g.__dailyCalls!.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);

        g.__dailyCalls!.length = 0;
        const cut = await send({ ...finish.body, moves: finish.moves.slice(0, -1) });
        expect(cut.status).toBe(200);
        expect(g.__dailyCalls!.at(-1)).toMatchObject({ name: 'mazer_daily_record_v1', args: { p_verdict: 'rejected', p_reject_reason: 'not-finished' } });
      }
    } finally {
      g.Deno = before;
      delete g.__dailyCalls;
      delete g.__dailyContext;
    }
  }, 60_000);
});
