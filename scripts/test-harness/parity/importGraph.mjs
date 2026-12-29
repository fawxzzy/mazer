/**
 * Mode parity: the "no second generator" check, by import graph (static; no browser).
 *
 * The incident (2026-12-28): Daily was specified as "the same game as Endless with only Daily values tweaked", but workers
 * built a separate Daily maze generator and injected its maze into the game. This check walks the variant's launch files
 * (the code that starts the variant mode), follows only imports that stay inside the variant's own files (`scope`), and
 * fails when any of them imports a symbol listed in `forbidden` (the variant's own generator entrypoint). It also fails
 * when the baseline generator entrypoint it is measured against no longer exists (a stale manifest must not pass).
 *
 * Manifest shape (docs/emulation-harness.json parityModes[].generator):
 *   { baseline: { file, symbol },
 *     launchFiles: [repo paths], optionalLaunchFiles: [repo paths that may not exist yet],
 *     scope: [regex source matched against repo paths the walk may enter],
 *     forbidden: [{ file, symbol, reason }] }
 *
 * Type-only imports are ignored (they carry no runtime call). A namespace or dynamic import of a forbidden file counts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const EXT = ['.ts', '.tsx', '.mts', '.mjs', '.js'];

const toPosix = (p) => p.split('\\').join('/');

/** Resolves a relative import specifier from `fromFile` (repo-relative, posix) to a repo-relative file, or null. */
export const resolveImport = (root, fromFile, spec) => {
  if (!spec.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromFile), spec));
  const candidates = [base, ...EXT.map((e) => base + e), ...EXT.map((e) => `${base}/index${e}`)];
  for (const c of candidates) {
    if (/\.(ts|tsx|mts|mjs|js)$/.test(c) && existsSync(join(root, c))) return c;
  }
  return null;
};

/**
 * Parses runtime imports out of source text: [{ spec, names: string[] | '*' }].
 * Handles `import a, { b as c, type D } from 'x'`, `import * as n from 'x'`, `export { a } from 'x'`, `export * from 'x'`,
 * side-effect imports and `import('x')`. Skips `import type ...` and `export type ...`.
 */
export const parseImports = (source) => {
  const out = [];
  const noComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const re = /(?:^|[;\s])(import|export)\s+(type\s+)?([^'"]*?)\s*from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(noComments)) !== null) {
    if (m[2]) continue;
    const clause = m[3].trim();
    if (!clause.startsWith('{') && !clause.startsWith('*') && !/^[A-Za-z_$]/.test(clause) && clause !== '') continue;
    out.push({ spec: m[4], names: parseNames(clause) });
  }
  const side = /(?:^|[;\s])import\s*['"]([^'"]+)['"]/g;
  while ((m = side.exec(noComments)) !== null) out.push({ spec: m[1], names: [] });
  const dyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dyn.exec(noComments)) !== null) out.push({ spec: m[1], names: '*' });
  return out;
};

const parseNames = (clause) => {
  if (clause.includes('*')) return '*';
  const names = [];
  const braces = clause.match(/\{([\s\S]*)\}/);
  const head = clause.replace(/\{[\s\S]*\}/, '').replace(/,/g, ' ').trim();
  if (head) names.push('default');
  if (braces) {
    for (const part of braces[1].split(',')) {
      const t = part.trim();
      if (!t || /^type\s/.test(t)) continue;
      names.push(t.split(/\s+as\s+/)[0].trim());
    }
  }
  return names;
};

const exportsSymbol = (source, symbol) => {
  const esc = symbol.replace(/[$]/g, '\\$');
  return new RegExp(`export\\s+(?:async\\s+)?(?:const|let|function\\*?|class)\\s+${esc}\\b`).test(source)
    || new RegExp(`export\\s*\\{[^}]*\\b${esc}\\b[^}]*\\}`).test(source);
};

/**
 * checkGeneratorPath({ root, generator }) -> { ok, baseline, variant, violations: [{ kind, file, message }], visited: string[] }
 */
export const checkGeneratorPath = ({ root, generator }) => {
  const violations = [];
  const baselineLabel = `${generator.baseline.file}#${generator.baseline.symbol}`;
  const basePath = join(root, generator.baseline.file);
  if (!existsSync(basePath)) {
    violations.push({ kind: 'baseline-missing', file: generator.baseline.file, message: `baseline generator file ${generator.baseline.file} does not exist (manifest is stale)` });
  } else if (!exportsSymbol(readFileSync(basePath, 'utf8'), generator.baseline.symbol)) {
    violations.push({ kind: 'baseline-missing', file: generator.baseline.file, message: `${generator.baseline.file} no longer exports ${generator.baseline.symbol} (manifest is stale)` });
  }
  const scope = (generator.scope ?? []).map((s) => new RegExp(s));
  const inScope = (file) => scope.some((re) => re.test(file));
  const queue = [];
  for (const f of generator.launchFiles ?? []) {
    if (!existsSync(join(root, f))) violations.push({ kind: 'launch-missing', file: f, message: `launch file ${f} does not exist (manifest is stale)` });
    else queue.push(toPosix(f));
  }
  for (const f of generator.optionalLaunchFiles ?? []) if (existsSync(join(root, f))) queue.push(toPosix(f));
  const visited = new Set();
  while (queue.length > 0) {
    const file = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = readFileSync(join(root, file), 'utf8');
    for (const imp of parseImports(source)) {
      const target = resolveImport(root, file, imp.spec);
      if (!target) continue;
      for (const bad of generator.forbidden ?? []) {
        if (toPosix(bad.file) !== target) continue;
        if (imp.names === '*' || imp.names.includes(bad.symbol)) {
          violations.push({ kind: 'second-generator', file, message: `${file} imports ${bad.symbol} from ${bad.file} (${bad.reason})` });
        }
      }
      if (inScope(target) && !visited.has(target)) queue.push(target);
    }
  }
  const variantLabel = violations.length === 0
    ? `launch path (${visited.size} files) reaches no second generator`
    : `${violations.filter((v) => v.kind === 'second-generator').length} second-generator import(s) on the launch path`;
  return { ok: violations.length === 0, baseline: baselineLabel, variant: variantLabel, violations, visited: [...visited].sort() };
};

