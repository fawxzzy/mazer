import { build } from 'file:///C:/ATLAS/tmp/worktrees/daily-server-20261230/node_modules/esbuild/lib/main.js';
import { writeFileSync } from 'node:fs';
const S = 'C:/Users/zjhre/AppData/Local/Temp/claude/29abb69cf93759cc/304f302a-4feb-4c32-b439-91416641b091/scratchpad';
const entry = `
import { clientFinishFor, weekDays } from 'C:/ATLAS/tmp/worktrees/daily-server-20261230/tests/legacy-runtime/mazerFinishHelper.ts';
import { verifyMazerSubmission } from 'C:/ATLAS/tmp/worktrees/daily-server-20261230/src/legacy-runtime/mazerGeneratorReplay.ts';
import { DAILY_MODE_CONFIG } from 'C:/ATLAS/tmp/worktrees/daily-server-20261230/src/legacy-runtime/mazerGeneratorModes.ts';
const salt = '0123456789abcdef';
const rows = [];
for (const day of weekDays('2026-12-21')) {
  const key = { day, salt, tryNo: 1 };
  const f = clientFinishFor(key);
  const t0 = performance.now();
  const v = verifyMazerSubmission({ clientFingerprint: f.body.fingerprint, config: DAILY_MODE_CONFIG, key, moves: f.moves });
  const ms = performance.now() - t0;
  rows.push({ day, size: f.body.width + 'x' + f.body.height, moves: f.moves.length, verdict: v.kind, ms: Math.round(ms) });
}
console.log(JSON.stringify(rows));
`;
const out = await build({ stdin: { contents: entry, resolveDir: 'C:/ATLAS/tmp/worktrees/daily-server-20261230', loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error' });
writeFileSync(S + '/timing-bundle.mjs', out.outputFiles[0].text);
