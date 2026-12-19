// Writes (or with --check verifies) SHA256SUMS.txt for this proposal folder, AND prints the function-body md5 in the
// same run, so the "hashed the whole file instead of the body" mistake cannot happen (MAZER-DATA-013).
//   node make-sums.mjs           write ../SHA256SUMS.txt
//   node make-sums.mjs --check   verify it (exit 1 on any BAD)
// Hashes are over LF-normalised bytes = the committed blobs (.gitattributes forces eol=lf for this folder).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lf = (buffer) => Buffer.from(buffer.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = walk(dir).map((p) => relative(dir, p).split('\\').join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
const lines = files.map((f) => `${createHash('sha256').update(lf(readFileSync(join(dir, f)))).digest('hex')}  ${f}`);

const apply = lf(readFileSync(join(dir, 'apply.sql'))).toString('utf8');
const names = ['mazer_username_check_v1', 'mazer_username_precheck_v1', 'mazer_check_username_before_write',
  'mazer_age_confirmation_state_v1', 'mazer_age_confirm_v1'];
let n = 0;
for (let at = apply.indexOf('as $fn$'); at !== -1; at = apply.indexOf('as $fn$', at + 7)) {
  const body = apply.slice(at + 7, apply.indexOf('$fn$;', at + 7));
  console.log(`function body md5 ${names[n] ?? '?'} (between "as $fn$" and "$fn$;", LF): ${createHash('md5').update(body, 'utf8').digest('hex')}`);
  n += 1;
}

const target = join(dir, 'SHA256SUMS.txt');
if (process.argv.includes('--check')) {
  const have = lf(readFileSync(target)).toString('utf8').trim().split('\n');
  let bad = 0;
  for (const line of lines) {
    const ok = have.includes(line);
    if (!ok) bad += 1;
    console.log(`${ok ? 'OK ' : 'BAD'} ${line.split('  ')[1]}`);
  }
  if (have.length !== lines.length) { bad += 1; console.log(`BAD file count: listed ${have.length}, present ${lines.length}`); }
  process.exit(bad === 0 ? 0 : 1);
}
writeFileSync(target, `${lines.join('\n')}\n`);
console.log(`wrote ${lines.length} entries to SHA256SUMS.txt`);
