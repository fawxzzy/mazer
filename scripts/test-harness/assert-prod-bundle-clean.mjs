#!/usr/bin/env node
/**
 * CI guard (emulation harness, 2026-12-28): the production bundle must carry NO test-harness code. Test mode is dead code
 * behind `import.meta.env.DEV`; this greps the built files for the markers of that code. Run after `npm run build`:
 *   node scripts/test-harness/assert-prod-bundle-clean.mjs [distDir]
 * Exit 1 and a list of file + marker on any hit; exit 2 when the dist folder is missing or empty (never a silent pass).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_MARKERS = Object.freeze([
  '__MAZER_TEST_HARNESS_SUPABASE__',
  '__MAZER_TEST__',
  'data-mazer-test-mode',
  'mock.mazer.test',
  'mock-anon-key-not-a-real-key',
  'harness-qa',
  'Signed out: the Mazer sign-in screen'
]);

const SCANNED_EXT = /\.(js|mjs|cjs|html|css|json|webmanifest|map)$/i;

/** Pure: markers found in one text. */
export const scanText = (text, markers = FORBIDDEN_MARKERS) => markers.filter((m) => text.includes(m));

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (SCANNED_EXT.test(name)) out.push(p);
  }
  return out;
};

/** Scans a dist folder; returns { files, hits: [{ file, marker }] }. */
export const scanDist = (distDir) => {
  const files = walk(distDir);
  const hits = [];
  for (const file of files) {
    for (const marker of scanText(readFileSync(file, 'utf8'))) hits.push({ file, marker });
  }
  return { files: files.length, hits };
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? 'dist');
  if (!existsSync(dist)) { console.error(`assert-prod-bundle-clean: ${dist} does not exist (run npm run build first)`); process.exit(2); }
  const { files, hits } = scanDist(dist);
  if (files === 0) { console.error(`assert-prod-bundle-clean: no scannable files in ${dist}`); process.exit(2); }
  if (hits.length) {
    for (const h of hits) console.error(`FAIL ${h.file}: contains "${h.marker}"`);
    process.exit(1);
  }
  console.log(`assert-prod-bundle-clean: ${files} files scanned, no test-harness markers`);
}
