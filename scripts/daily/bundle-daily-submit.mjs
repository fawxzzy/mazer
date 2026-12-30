#!/usr/bin/env node
// Bundles the Edge Function `mazer-daily-submit` (MAZER-CHAL-001) into ONE self-contained file and prints its sha256.
//
// Why: the function imports the FROZEN v1 server copy of the generator (supabase/functions/mazer-daily-submit/dailyMazeCore.ts) for old-body
// requests AND the client's Mazer Generator modules (src/legacy-runtime/mazerGeneratorReplay.ts, mazerGeneratorModes.ts and what they
// import) for contract mazer-generator-v1 requests, by relative path, so there is one copy of each rule. Those imports leave
// supabase/functions/mazer-daily-submit/, and the Supabase CLI
// bundler is not guaranteed to follow them, so what gets deployed is this bundle, and the owner approves its sha256.
//
//   node scripts/daily/bundle-daily-submit.mjs                 print the sha256 only
//   node scripts/daily/bundle-daily-submit.mjs --out <dir>     also write <dir>/supabase/functions/mazer-daily-submit/index.ts
//   node scripts/daily/bundle-daily-submit.mjs --check <sha>   exit 1 unless the bundle hashes to <sha>
//
// Deterministic: no banner, no timestamp, no minify, LF only; the hash changes only when a source file changes.
// `jsr:@supabase/supabase-js@2` stays external (Deno resolves it). Never touches the network or a database; deploying
// the output is a separate owner-approved step.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENTRY = 'supabase/functions/mazer-daily-submit/index.ts';

export const bundleDailySubmit = async (root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')) => {
  const { build } = await import('esbuild');
  const result = await build({
    absWorkingDir: root,
    entryPoints: [ENTRY],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    external: ['jsr:*'],
    logLevel: 'silent',
  });
  const text = result.outputFiles[0].text.replace(/\r\n/g, '\n');
  const sha256 = createHash('sha256').update(text).digest('hex');
  return { text, sha256 };
};

const main = async () => {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const { text, sha256 } = await bundleDailySubmit();
  const out = flag('--out');
  if (out) {
    const target = join(resolve(out), ENTRY);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
    console.log(`wrote ${target}`);
  }
  console.log(`bundle sha256 ${sha256} (${text.length} chars)`);
  const expected = flag('--check');
  if (expected && expected.toLowerCase() !== sha256) {
    console.error(`MISMATCH: expected ${expected}`);
    process.exit(1);
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(2); });
}
