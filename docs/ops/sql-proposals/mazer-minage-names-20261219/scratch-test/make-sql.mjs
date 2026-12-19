// Writes (or with --check verifies) the generated blocks of this proposal from the two committed JSON files, so the
// SQL never drifts from the client list or the shared case fixture:
//   apply.sql                   NAME-TERMS block (rot13 rows), the term count in $terms$ and in $postcondition$
//   existing-names-audit.sql    NAME-TERMS block (the same rows: the audit runs without apply.sql)
//   scratch-test/pg17/check.sql NAME-CASES block (rot13 fixture rows: n, name, expected reason), AUDIT-QUERY block (the
//                               audit query as a temp view) and the term count + md5 pins
// and prints terms_md5 (md5 of the DECODED list, ordered kind then term, "kind:term" joined with ","; the value
// postimage-readback.sql returns and README.md pins).
//   node make-sql.mjs           rewrite the blocks
//   node make-sql.mjs --check   exit 1 when a block is stale
// Terms and names stay rot13-encoded in every committed file so no source line or diff spells a slur.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(dir, '..', '..', '..', '..');
const KINDS = ['allowed_substring', 'blocked_substring', 'blocked_token', 'reserved_name', 'reserved_token'];
const lf = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const rot13 = (s) => s.replace(/[a-zA-Z]/g, (c) => {
  const base = c <= 'Z' ? 65 : 97;
  return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
});
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const quote = (s) => {
  if (/[\\\u0000-\u001f]/.test(s)) throw new Error(`unsupported character in ${JSON.stringify(s)}`);
  return `'${s.replace(/'/g, "''")}'`;
};

const list = JSON.parse(lf(join(root, 'src/legacy-runtime/legacyNameTerms.v1.json')));
const fixture = JSON.parse(lf(join(root, 'tests/fixtures/name-rules-cases.v1.json')));
const rows = KINDS.flatMap((kind) => [...list.terms[kind]].sort(cmp).map((term) => ({ kind, term })));
for (const { kind, term } of rows) {
  if (!/^[a-z0-9]{2,15}$/.test(term)) throw new Error(`bad term in ${kind}`);
}

const termLines = rows.map((r, i) => `  ('${r.kind}', '${r.term}')${i === rows.length - 1 ? '' : ','}`).join('\n');
const caseLines = fixture.cases
  .map((c, i) => `  (${i + 1}, ${quote(c.name)}, ${c.expect === null ? 'null' : quote(c.expect)})${i === fixture.cases.length - 1 ? '' : ','}`)
  .join('\n');

const decoded = rows
  .map((r) => ({ kind: r.kind, term: rot13(r.term) }))
  .sort((a, b) => cmp(a.kind, b.kind) || cmp(a.term, b.term))
  .map((r) => `${r.kind}:${r.term}`)
  .join(',');
const termsMd5 = createHash('md5').update(decoded).digest('hex');

const replaceBlock = (text, name, body) => {
  const re = new RegExp(`(-- ${name}-BEGIN\\n)[\\s\\S]*?(-- ${name}-END)`);
  if (!re.test(text)) throw new Error(`no ${name} block`);
  // A function replacement: the SQL holds `$'` (end-anchored regexes), which a string replacement would expand.
  return text.replace(re, (_, begin, end) => `${begin}${body}\n${end}`);
};
const replaceOnce = (text, re, value, label) => {
  if ((text.match(new RegExp(re.source, 'g')) ?? []).length !== 1) throw new Error(`expected exactly one ${label}`);
  return text.replace(re, () => value);
};

const applyPath = join(dir, 'apply.sql');
const checkPath = join(dir, 'scratch-test/pg17/check.sql');
const applyOld = lf(applyPath);
let applyNew = replaceBlock(applyOld, 'NAME-TERMS', termLines);
applyNew = replaceOnce(applyNew, /if v_count <> \d+ then/, `if v_count <> ${rows.length} then`, 'term-count check');
applyNew = replaceOnce(applyNew, /v_expected_terms constant bigint := \d+;/, `v_expected_terms constant bigint := ${rows.length};`, 'postcondition count');
applyNew = replaceOnce(applyNew, /v_list_version constant integer := \d+;/, `v_list_version constant integer := ${list.listVersion};`, 'list version');
const auditPath = join(dir, 'existing-names-audit.sql');
const auditOld = lf(auditPath);
const auditNew = replaceBlock(auditOld, 'NAME-TERMS', termLines);
// check.sql runs the audit query itself (as a temp view) and compares it with the function on every fixture name.
const auditQuery = auditNew.split('\n').filter((line) => !line.startsWith('--')).join('\n').trim().replace(/;$/, '');
const checkOld = lf(checkPath);
let checkNew = replaceBlock(checkOld, 'NAME-CASES', caseLines);
checkNew = replaceBlock(checkNew, 'AUDIT-QUERY', `create temp view audit_v as\n${auditQuery};`);
checkNew = replaceOnce(checkNew, /v_terms_md5 constant text := '[0-9a-f]*';/, `v_terms_md5 constant text := '${termsMd5}';`, 'terms md5 pin');
checkNew = replaceOnce(checkNew, /v_terms_count constant bigint := \d+;/, `v_terms_count constant bigint := ${rows.length};`, 'terms count pin');

console.log(`terms ${rows.length} (${KINDS.map((k) => `${k} ${list.terms[k].length}`).join(', ')}), listVersion ${list.listVersion}`);
console.log(`cases ${fixture.cases.length}`);
console.log(`terms_md5 ${termsMd5}`);

const outputs = [
  [applyPath, applyOld, applyNew, 'apply.sql'],
  [auditPath, auditOld, auditNew, 'existing-names-audit.sql'],
  [checkPath, checkOld, checkNew, 'scratch-test/pg17/check.sql']
];
if (process.argv.includes('--check')) {
  const stale = outputs.filter(([, a, b]) => a !== b);
  for (const [, , , name] of stale) console.log(`STALE ${name}`);
  process.exit(stale.length === 0 ? 0 : 1);
}
for (const [path, before, after] of outputs) {
  if (before !== after) writeFileSync(path, after);
}
console.log('blocks up to date');
