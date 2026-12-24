// Writes (or with --check verifies) SHA256SUMS.txt for this proposal folder (daily maze bad-word starter list, data only).
//   node make-sums.mjs           write ../SHA256SUMS.txt
//   node make-sums.mjs --check   verify it (exit 1 on any BAD)
//   node make-sums.mjs --file <relative path>   print one LF sha256 (for the `### tested_file=` log headers)
// Hashes are over LF-normalised bytes = the committed blobs (.gitattributes forces eol=lf for this folder).
// No function-body md5 here: this apply inserts rows only and changes no function, so there is no live body to pin.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lf = (buffer) => Buffer.from(buffer.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = (path) => createHash('sha256').update(lf(readFileSync(path))).digest('hex');
const walk = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

const one = process.argv.indexOf('--file');
if (one !== -1) {
  console.log(sha(join(dir, process.argv[one + 1])));
  process.exit(0);
}

const files = walk(dir).map((p) => relative(dir, p).split('\\').join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
const lines = files.map((f) => `${sha(join(dir, f))}  ${f}`);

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
