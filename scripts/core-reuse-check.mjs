/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck
// core-reuse-check: finds a new variant (mode, screen, level type, theme) that copied the real core instead of
// reusing it with config only. Incident 2026-12-28 (Mazer Daily): the spec said "the same game as Endless, only Daily
// values tweaked"; workers added a second maze generator (dailyMazeCore / dailyMazeToGameMaze), a second screen and a
// second board sizing, and the result did not match the real game.
//
// Zero dependencies (node: built-ins only, Node 20+). Copy this single file into a repo (vendor it unchanged) and run
//   node scripts/core-reuse-check.mjs [--root <dir>] [--config <file>] [--base <ref>] [--now <YYYY-MM-DD>] [--json]
// Exit 0 clean (or not enabled), 3 findings, 2 usage / config / git error.
//
// The same file is the engine of the opt-in Playbook verify rule `requireCoreReuse`:
//   packages/engine/src/verify/coreReuseCheck.ts is a byte-identical copy (test/scripts/core-reuse-check.test.mjs fails
//   when they drift; `node scripts/core-reuse-check.mjs --sync-engine` rewrites the copy). Edit this file only.
//
// Config: key `coreReuse` in playbook.config.json (docs/REFERENCE/verify-rules.md, section requireCoreReuse).
//   { "enabled": true, "base": "origin/main",
//     "cores": [{ "id": "maze-generator", "paths": ["src/maze/**"], "description": "the one maze generator" }],
//     "watch": ["src/**"],
//     "patterns": [{ "id": "second-generator", "identRegex": "MazeCore|ToGameMaze", "message": "..." }],
//     "similarity": { "minTokenJaccard": 0.6, "minShapeJaccard": 0.85 },
//     "justifications": "docs/core-reuse-justifications.json" }
// Only files ADDED (or renamed into place) versus the base are checked, never the whole tree. A file outside every
// core path, inside a watch path, is a finding when (a) a pattern matches its path or a top-level identifier it
// declares, or (b) its normalized token set (or one of its top-level functions) is at least `minTokenJaccard` similar
// to a core file, or (c) its shape (the code with every identifier, string and number collapsed, in 8-token shingles) is at
// least `minShapeJaccard` similar to a core file or function: a copy whose identifiers were ALL renamed. A justification entry { file, reason, owner, expires } suppresses a file until `expires`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CORE_REUSE_SCHEMA = 'core-reuse-check.v1';
export const DEFAULT_CORE_REUSE_BASE = 'origin/main';
export const DEFAULT_CORE_REUSE_JUSTIFICATIONS = 'docs/core-reuse-justifications.json';
export const DEFAULT_MIN_TOKEN_JACCARD = 0.6;
/** Second signal: shingled token SHAPE (identifiers, strings and numbers collapsed). Catches a copy whose names were all changed. */
export const DEFAULT_MIN_SHAPE_JACCARD = 0.85;
/** A file or function with fewer shape shingles than this is never shape-compared (small boilerplate shares its shape by design). */
export const MIN_SHAPE_SHINGLES = 80;
/** A file or function with fewer unique tokens than this is never compared for similarity (too small to mean anything). */
export const MIN_SIMILARITY_TOKENS = 20;
export const DEFAULT_IGNORE = ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/__mocks__/**', '**/*.d.ts'];
export const CORE_REUSE_FINDING_CODES = [
  'pattern-match',
  'similar-to-core',
  'similar-shape-to-core',
  'justification-expired',
  'justification-invalid',
  'justifications-unreadable'
];

const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.cs', '.php', '.dart', '.scala', '.c', '.cc', '.cpp', '.h'
]);
const HASH_COMMENT_EXTENSIONS = new Set(['.py', '.rb']);
const MAX_FILE_BYTES = 400 * 1024;

const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((entry) => typeof entry === 'string' && entry.trim().length > 0);
const toPosix = (value) => value.replace(/\\/g, '/').replace(/^\.\//, '');

// ---------------------------------------------------------------------------------------------------------------
// Globs (no dependency): ** * ? {a,b}; a plain path with no wildcard also matches everything under it.

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const globBody = (glob) => {
  let out = '';
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i += 2;
        if (glob[i] === '/') {
          i += 1;
          out += '(?:.*/)?';
        } else {
          out += '.*';
        }
        continue;
      }
      out += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }
    if (c === '{') {
      let depth = 0;
      let close = -1;
      for (let j = i; j < glob.length; j += 1) {
        if (glob[j] === '{') depth += 1;
        if (glob[j] === '}') {
          depth -= 1;
          if (depth === 0) {
            close = j;
            break;
          }
        }
      }
      if (close > i) {
        const inner = glob.slice(i + 1, close);
        const alts = [];
        let level = 0;
        let start = 0;
        for (let j = 0; j < inner.length; j += 1) {
          if (inner[j] === '{') level += 1;
          if (inner[j] === '}') level -= 1;
          if (inner[j] === ',' && level === 0) {
            alts.push(inner.slice(start, j));
            start = j + 1;
          }
        }
        alts.push(inner.slice(start));
        out += `(?:${alts.map(globBody).join('|')})`;
        i = close + 1;
        continue;
      }
    }
    out += escapeRegExp(c);
    i += 1;
  }
  return out;
};

export const globToRegExp = (glob) => new RegExp(`^${globBody(toPosix(glob))}$`);

const hasWildcard = (glob) => /[*?{]/.test(glob);

/** True when the repo-relative posix `file` matches `glob`. */
export const matchesGlob = (file, glob) => {
  const g = toPosix(glob);
  const f = toPosix(file);
  if (globToRegExp(g).test(f)) return true;
  return !hasWildcard(g) && f.startsWith(`${g.replace(/\/+$/, '')}/`);
};

const matchesAny = (file, globs) => globs.some((glob) => matchesGlob(file, glob));

// ---------------------------------------------------------------------------------------------------------------
// Config

/** Validates a raw `coreReuse` value. `problems` is non-empty when enabled but unusable (the caller fails loudly). */
export const normalizeCoreReuseConfig = (raw) => {
  const problems = [];
  // Only an absent key means "not opted in". Anything else that does not say a clear true or false is a config error, never a silent off.
  if (raw === undefined) return { enabled: false, config: null, problems };
  if (!isObject(raw)) {
    return { enabled: false, config: null, problems: ['coreReuse must be an object (remove the key to leave the rule off).'] };
  }
  if (typeof raw.enabled !== 'boolean') {
    return {
      enabled: false,
      config: null,
      problems: [
        raw.enabled === undefined
          ? 'coreReuse.enabled is missing: set it to true or false (a block without it would switch the gate off silently).'
          : 'coreReuse.enabled must be the boolean true or false (a string or number would switch the gate off silently).'
      ]
    };
  }
  if (raw.enabled !== true) return { enabled: false, config: null, problems };

  const base = raw.base === undefined ? DEFAULT_CORE_REUSE_BASE : raw.base;
  if (!nonEmpty(base)) problems.push('coreReuse.base must be a non-empty git ref.');

  const cores = [];
  if (!Array.isArray(raw.cores) || raw.cores.length === 0) {
    problems.push('coreReuse.cores must list at least one { id, paths } core.');
  } else {
    raw.cores.forEach((core, index) => {
      const where = `coreReuse.cores[${index}]`;
      if (!isObject(core) || !nonEmpty(core.id)) {
        problems.push(`${where}.id must be a non-empty string.`);
        return;
      }
      if (!isStringArray(core.paths) || core.paths.length === 0) {
        problems.push(`${where}.paths must be a non-empty array of globs.`);
        return;
      }
      cores.push({ id: core.id, paths: core.paths.map(toPosix), description: nonEmpty(core.description) ? core.description : '' });
    });
  }

  let watch = ['**'];
  if (raw.watch !== undefined) {
    if (!isStringArray(raw.watch) || raw.watch.length === 0) problems.push('coreReuse.watch must be a non-empty array of globs.');
    else watch = raw.watch.map(toPosix);
  }

  let ignore = DEFAULT_IGNORE;
  if (raw.ignore !== undefined) {
    if (!isStringArray(raw.ignore)) problems.push('coreReuse.ignore must be an array of globs.');
    else ignore = raw.ignore.map(toPosix);
  }

  const patterns = [];
  if (raw.patterns !== undefined && !Array.isArray(raw.patterns)) {
    problems.push('coreReuse.patterns must be an array.');
  } else {
    (raw.patterns ?? []).forEach((pattern, index) => {
      const where = `coreReuse.patterns[${index}]`;
      if (!isObject(pattern) || !nonEmpty(pattern.id)) {
        problems.push(`${where}.id must be a non-empty string.`);
        return;
      }
      if (!nonEmpty(pattern.pathRegex) && !nonEmpty(pattern.identRegex)) {
        problems.push(`${where} needs pathRegex and/or identRegex.`);
        return;
      }
      if (!nonEmpty(pattern.message)) {
        problems.push(`${where}.message must say why this is a second copy of a core.`);
        return;
      }
      const flags = nonEmpty(pattern.flags) ? pattern.flags : 'i';
      let pathRegex = null;
      let identRegex = null;
      try {
        if (nonEmpty(pattern.pathRegex)) pathRegex = new RegExp(pattern.pathRegex, flags);
        if (nonEmpty(pattern.identRegex)) identRegex = new RegExp(pattern.identRegex, flags);
      } catch (error) {
        problems.push(`${where} has an invalid regex: ${error.message}`);
        return;
      }
      patterns.push({ id: pattern.id, pathRegex, identRegex, message: pattern.message, core: nonEmpty(pattern.core) ? pattern.core : null });
    });
  }

  let minTokenJaccard = DEFAULT_MIN_TOKEN_JACCARD;
  let minShapeJaccard = DEFAULT_MIN_SHAPE_JACCARD;
  if (raw.similarity !== undefined) {
    if (!isObject(raw.similarity)) {
      problems.push('coreReuse.similarity must be an object like { "minTokenJaccard": 0.6, "minShapeJaccard": 0.85 }.');
    } else {
      for (const key of ['minTokenJaccard', 'minShapeJaccard']) {
        const value = raw.similarity[key];
        if (value === undefined) continue;
        if (typeof value !== 'number' || !(value > 0 && value <= 1)) problems.push(`coreReuse.similarity.${key} must be a number above 0 and at most 1.`);
        else if (key === 'minTokenJaccard') minTokenJaccard = value;
        else minShapeJaccard = value;
      }
    }
  }

  let justifications = DEFAULT_CORE_REUSE_JUSTIFICATIONS;
  if (raw.justifications !== undefined) {
    if (!nonEmpty(raw.justifications)) problems.push('coreReuse.justifications must be a repo-relative path.');
    else justifications = toPosix(raw.justifications);
  }

  const config = { base, cores, watch, ignore, patterns, minTokenJaccard, minShapeJaccard, justifications };
  return { enabled: true, config, problems };
};

// ---------------------------------------------------------------------------------------------------------------
// Git

const git = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

const tryGit = (cwd, args) => {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
};

/** What every base problem tells the user to do, in one sentence (script exit 2 and the verify failure share it). */
export const BASE_FIX_HINT =
  'Fetch full history (git fetch --unshallow origin, or fetch-depth: 0 in CI), or set coreReuse.base (--base) to a ref that exists in this checkout.';

const baseError = (code, message) => {
  const error = new Error(`${message} ${BASE_FIX_HINT}`);
  error.code = code;
  error.fix = BASE_FIX_HINT;
  return error;
};

/**
 * Resolves the diff point: the merge-base of `base` (a ref or a sha) and HEAD. Fails closed, never a silent pass:
 * throws code base-unresolvable when `base` is not a commit here, and base-history-missing when the checkout is shallow
 * and the base shares no fetched history with HEAD (a diff against the wrong point would hide or invent added files).
 */
export const resolveDiffPoint = (cwd, base) => {
  const sha = tryGit(cwd, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  if (!sha) throw baseError('base-unresolvable', `Cannot resolve base "${base}" to a commit.`);
  const mergeBase = tryGit(cwd, ['merge-base', sha, 'HEAD']);
  if (!mergeBase && tryGit(cwd, ['rev-parse', '--is-shallow-repository']) === 'true') {
    throw baseError('base-history-missing', `This is a shallow clone and base "${base}" shares no fetched history with HEAD.`);
  }
  return { baseSha: sha, diffSha: mergeBase || sha };
};

/** Files added, copied or renamed into place since `diffSha` (working tree included), plus untracked files. Sorted, posix. */
export const listAddedFiles = (cwd, diffSha) => {
  const out = new Set();
  const raw = git(cwd, ['diff', '--name-status', '-z', '-M', '--no-color', diffSha]);
  const parts = raw.split('\0');
  for (let i = 0; i < parts.length; i += 1) {
    const status = parts[i];
    if (!status) continue;
    const kind = status[0];
    if (kind === 'R' || kind === 'C') {
      const to = parts[i + 2];
      i += 2;
      if (to) out.add(toPosix(to));
    } else {
      const file = parts[i + 1];
      i += 1;
      if (kind === 'A' && file) out.add(toPosix(file));
    }
  }
  const untracked = git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  for (const file of untracked) out.add(toPosix(file));
  return [...out].sort();
};

const listTreeFiles = (cwd) => {
  const tracked = git(cwd, ['ls-files', '-z']).split('\0').filter(Boolean);
  const untracked = git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  return [...new Set([...tracked, ...untracked].map(toPosix))].sort();
};

// ---------------------------------------------------------------------------------------------------------------
// Tokens and chunks

const readCode = (cwd, file) => {
  const ext = path.extname(file).toLowerCase();
  if (!CODE_EXTENSIONS.has(ext)) return null;
  try {
    const absolute = path.join(cwd, file);
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const text = fs.readFileSync(absolute, 'utf8');
    return text.includes('\0') ? null : { text, ext };
  } catch {
    return null;
  }
};

/** Words of an identifier: camelCase, snake_case and digits split, lowercased. */
const splitWords = (identifier) =>
  identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[_$\s]+/)
    .map((word) => word.toLowerCase())
    .filter(Boolean);

/**
 * One lexer for both similarity signals. Comments are dropped; the result is a list of [kind, value] pairs, kind s
 * (string literal), n (number), i (identifier or keyword, value = its text) or p (one punctuation character).
 */
const lex = (text, ext) => {
  const out = [];
  const hashComments = HASH_COMMENT_EXTENSIONS.has(ext);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (c === '#' && hashComments) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '"' || c === "'" || c === '`') {
      out.push(['s', '']);
      i += 1;
      while (i < text.length && text[i] !== c) {
        if (text[i] === '\\') i += 1;
        else if (text[i] === '\n' && c !== '`') break;
        i += 1;
      }
      i += 1;
    } else if (/[0-9]/.test(c)) {
      out.push(['n', '']);
      while (i < text.length && /[0-9a-zA-Z_.]/.test(text[i])) i += 1;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1;
      out.push(['i', text.slice(i, j)]);
      i = j;
    } else {
      if (!/\s/.test(c)) out.push(['p', c]);
      i += 1;
    }
  }
  return out;
};

/**
 * Normalized token set: comments dropped, string literals and numbers collapsed to one marker each, identifiers and
 * keywords split into lowercase words. Renaming `generateMaze` to `dailyMazeCore` keeps most words.
 */
export const tokenSet = (text, ext = '.ts') => {
  const tokens = new Set();
  for (const [kind, value] of lex(text, ext)) {
    if (kind === 's') tokens.add('<str>');
    else if (kind === 'n') tokens.add('<num>');
    else if (kind === 'i') for (const word of splitWords(value)) tokens.add(word);
  }
  return tokens;
};

const SHAPE_KEYWORDS = new Set(
  (
    'abstract as async await break case catch class const continue def default defer del delete do elif else enum except export extends ' +
    'false finally fn for from func function go if impl implements import in instanceof interface is lambda let loop match mut new nil none ' +
    'null of package pass private protected pub public raise readonly return self static struct super switch this throw true try type typeof ' +
    'undefined use var void while with yield'
  ).split(' ')
);

/** Number of consecutive shape tokens in one shingle. */
export const SHAPE_SHINGLE = 8;

/**
 * Shape fingerprint, the second similarity signal: the set of SHAPE_SHINGLE-token windows of the code with every
 * identifier collapsed to one marker (keywords and punctuation stay) and every string and number collapsed too. A copy
 * whose identifiers were ALL renamed keeps its shape, so it scores high here even when its token set shares no word.
 */
export const shapeSet = (text, ext = '.ts') => {
  const sequence = lex(text, ext).map(([kind, value]) => (kind === 's' ? 'S' : kind === 'n' ? 'N' : kind === 'i' ? (SHAPE_KEYWORDS.has(value) ? value : 'I') : value));
  const shingles = new Set();
  for (let i = 0; i + SHAPE_SHINGLE <= sequence.length; i += 1) shingles.add(sequence.slice(i, i + SHAPE_SHINGLE).join(' '));
  return shingles;
};

const DECL_LINE = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:pub(?:\([a-z]+\))?\s+)?(function\*?|class|const|let|var|def|func|fn|type|interface|enum|struct|impl)\b\s*([A-Za-z_$][\w$]*)?/;

/** Top-level declarations (col 0): { name, text } from one declaration line to the next. */
export const topLevelChunks = (text) => {
  const lines = text.split(/\r?\n/);
  const starts = [];
  lines.forEach((line, index) => {
    if (/^\s/.test(line)) return;
    const match = DECL_LINE.exec(line);
    if (match) starts.push({ index, name: match[2] || match[1] });
  });
  return starts.map((start, i) => ({
    name: start.name,
    text: lines.slice(start.index, i + 1 < starts.length ? starts[i + 1].index : lines.length).join('\n')
  }));
};

/** Names declared at the top level of a file (functions, classes, consts, types, exports lists). */
export const declaredIdentifiers = (text) => {
  const names = new Set(topLevelChunks(text).map((chunk) => chunk.name));
  for (const match of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of match[1].split(',')) {
      const name = part.split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  return [...names].sort();
};

export const jaccard = (a, b) => {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) if (large.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
};

const round3 = (value) => Math.round(value * 1000) / 1000;

// ---------------------------------------------------------------------------------------------------------------
// Justifications

const isoDate = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value)) ? value.slice(0, 10) : null);

const loadJustifications = (cwd, file) => {
  const absolute = path.join(cwd, file);
  if (!fs.existsSync(absolute)) return { entries: [], problem: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(absolute, 'utf8').replace(/^\uFEFF/, ''));
    const entries = Array.isArray(parsed) ? parsed : isObject(parsed) && Array.isArray(parsed.entries) ? parsed.entries : null;
    if (!entries) return { entries: [], problem: 'must be a JSON array of { file, reason, owner, expires } or { "entries": [...] }' };
    return { entries, problem: null };
  } catch (error) {
    return { entries: [], problem: `is not valid JSON (${error.message})` };
  }
};

// ---------------------------------------------------------------------------------------------------------------
// The check

const fixText = (coreIds, extra) =>
  `Reuse ${coreIds.join(' or ')} with config only (pass the variant's values into the existing core), or add a justification { file, reason, owner, expires } to the justifications file.${extra ? ` ${extra}` : ''}`;

/**
 * Pure-ish core: reads files under `cwd`, never writes. `now` is a YYYY-MM-DD string (default today, UTC).
 * Returns { schema, ok, base, baseSha, diffSha, asOf, checked, findings, suppressed }.
 */
export const checkCoreReuse = ({ cwd, config, baseSha = null, now = null }) => {
  const asOf = isoDate(now) ?? new Date().toISOString().slice(0, 10);
  const diff = resolveDiffPoint(cwd, baseSha || config.base);

  const added = listAddedFiles(cwd, diff.diffSha);
  const allCorePaths = config.cores.flatMap((core) => core.paths);
  const candidates = added.filter(
    (file) => !matchesAny(file, allCorePaths) && matchesAny(file, config.watch) && !matchesAny(file, config.ignore)
  );

  const findings = [];
  const suppressed = [];
  const { entries: justificationEntries, problem: justificationProblem } = loadJustifications(cwd, config.justifications);
  if (justificationProblem) {
    findings.push({
      code: 'justifications-unreadable',
      file: config.justifications,
      core: null,
      message: `${config.justifications} ${justificationProblem}.`,
      fix: `Fix ${config.justifications} so every entry is { file, reason, owner, expires: "YYYY-MM-DD" }.`
    });
  }

  // Both similarity signals of a file: its token set / shape set, and the same for each top-level function.
  const fingerprint = (code) => ({
    tokens: tokenSet(code.text, code.ext),
    shapes: shapeSet(code.text, code.ext),
    chunks: topLevelChunks(code.text).map((chunk) => ({ name: chunk.name, tokens: tokenSet(chunk.text, code.ext), shapes: shapeSet(chunk.text, code.ext) }))
  });

  // Core files are tokenized lazily, once, and only when a candidate needs a similarity comparison.
  let coreIndex = null;
  const loadCoreIndex = () => {
    if (coreIndex) return coreIndex;
    const tree = listTreeFiles(cwd);
    coreIndex = [];
    for (const core of config.cores) {
      for (const file of tree) {
        if (!matchesAny(file, core.paths) || matchesAny(file, config.ignore)) continue;
        const code = readCode(cwd, file);
        if (!code) continue;
        coreIndex.push({ core: core.id, file, ...fingerprint(code) });
      }
    }
    return coreIndex;
  };

  const checked = [];
  for (const file of candidates) {
    checked.push(file);
    const raw = [];
    const allCoreIds = config.cores.map((core) => core.id);
    const code = readCode(cwd, file);

    for (const pattern of config.patterns) {
      const pathHit = pattern.pathRegex ? pattern.pathRegex.test(file) : null;
      const identifiers = pattern.identRegex && code ? declaredIdentifiers(code.text) : [];
      const identHit = pattern.identRegex ? identifiers.find((name) => pattern.identRegex.test(name)) ?? null : null;
      const ok = pattern.pathRegex && pattern.identRegex ? Boolean(pathHit) && identHit !== null : pattern.pathRegex ? Boolean(pathHit) : identHit !== null;
      if (!ok) continue;
      const cores = pattern.core ? [pattern.core] : allCoreIds;
      raw.push({
        code: 'pattern-match',
        file,
        core: cores.join(', '),
        pattern: pattern.id,
        symbol: identHit,
        message: `${file}${identHit ? ` declares ${identHit}` : ''}: ${pattern.message} (pattern ${pattern.id}; core ${cores.join(', ')}).`,
        fix: fixText(cores)
      });
    }

    if (code) {
      const mine = fingerprint(code);
      // One comparison per signal. `signal` picks the set; `minSize` keeps tiny files and functions out of the comparison.
      const bestPerCore = (signal, minSize) => {
        const files = mine[signal].size >= minSize ? mine[signal] : null;
        const chunks = mine.chunks.filter((chunk) => chunk[signal].size >= minSize);
        const best = new Map();
        if (!files && chunks.length === 0) return best;
        for (const core of loadCoreIndex()) {
          if (core.file === file) continue;
          const attempts = [];
          if (files && core[signal].size >= minSize) {
            attempts.push({ score: jaccard(files, core[signal]), symbol: null, coreFile: core.file });
          }
          for (const chunk of chunks) {
            for (const coreChunk of core.chunks) {
              if (coreChunk[signal].size < minSize) continue;
              attempts.push({ score: jaccard(chunk[signal], coreChunk[signal]), symbol: chunk.name, coreFile: `${core.file}${coreChunk.name ? `#${coreChunk.name}` : ''}` });
            }
          }
          for (const attempt of attempts) {
            const current = best.get(core.core);
            if (!current || attempt.score > current.score || (attempt.score === current.score && attempt.coreFile < current.coreFile)) best.set(core.core, attempt);
          }
        }
        return best;
      };
      const byCore = (best) => [...best.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1));

      const flaggedByTokens = new Set();
      for (const [coreId, hit] of byCore(bestPerCore('tokens', MIN_SIMILARITY_TOKENS))) {
        if (hit.score < config.minTokenJaccard) continue;
        flaggedByTokens.add(coreId);
        raw.push({
          code: 'similar-to-core',
          file,
          core: coreId,
          coreFile: hit.coreFile,
          symbol: hit.symbol,
          score: round3(hit.score),
          message: `${file}${hit.symbol ? ` (${hit.symbol})` : ''} is ${round3(hit.score)} token-similar to ${hit.coreFile} (core ${coreId}; threshold ${config.minTokenJaccard}): it looks like a copy of the core, not a reuse.`,
          fix: fixText([coreId])
        });
      }

      // Second signal: the same code with every name changed has no shared words, but it keeps its shape.
      const shapeThreshold = config.minShapeJaccard ?? DEFAULT_MIN_SHAPE_JACCARD;
      for (const [coreId, hit] of byCore(bestPerCore('shapes', MIN_SHAPE_SHINGLES))) {
        if (hit.score < shapeThreshold || flaggedByTokens.has(coreId)) continue;
        raw.push({
          code: 'similar-shape-to-core',
          file,
          core: coreId,
          coreFile: hit.coreFile,
          symbol: hit.symbol,
          score: round3(hit.score),
          message: `${file}${hit.symbol ? ` (${hit.symbol})` : ''} has ${round3(hit.score)} the same code shape as ${hit.coreFile} with every identifier, string and number ignored (core ${coreId}; threshold ${shapeThreshold}): it looks like a renamed copy of the core, not a reuse.`,
          fix: fixText([coreId])
        });
      }
    }

    if (raw.length === 0) continue;

    // A justification covers the file, never silently: it needs a reason, an owner and a future expiry.
    const entry = justificationEntries.find((candidate) => isObject(candidate) && nonEmpty(candidate.file) && matchesGlob(file, candidate.file));
    if (!entry) {
      findings.push(...raw);
      continue;
    }
    const expires = isoDate(entry.expires);
    const missing = [!nonEmpty(entry.reason) && 'reason', !nonEmpty(entry.owner) && 'owner', !expires && 'expires (YYYY-MM-DD)'].filter(Boolean);
    if (missing.length > 0) {
      findings.push({
        code: 'justification-invalid',
        file,
        core: raw[0].core,
        message: `${file}: the justification in ${config.justifications} is missing ${missing.join(', ')}, so it does not suppress the ${raw.length} finding(s) (${raw.map((r) => r.pattern || r.code).join(', ')}).`,
        fix: `Give the entry for ${file} a reason, an owner and an expires date, or reuse the core with config only.`
      });
      findings.push(...raw);
    } else if (expires < asOf) {
      findings.push({
        code: 'justification-expired',
        file,
        core: raw[0].core,
        message: `${file}: the justification in ${config.justifications} expired ${expires} (owner ${entry.owner}: ${entry.reason}), so the ${raw.length} finding(s) are back.`,
        fix: `Fold ${file} into the core (config only), or renew the entry with a new expires date and a current reason.`
      });
      findings.push(...raw);
    } else {
      suppressed.push({ file, reason: entry.reason, owner: entry.owner, expires, findings: raw.map((r) => r.pattern || r.code) });
    }
  }

  findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : String(a.pattern || a.coreFile || '') < String(b.pattern || b.coreFile || '') ? -1 : 1));
  suppressed.sort((a, b) => (a.file < b.file ? -1 : 1));
  return {
    schema: CORE_REUSE_SCHEMA,
    ok: findings.length === 0,
    base: config.base,
    baseSha: diff.baseSha,
    diffSha: diff.diffSha,
    asOf,
    cores: config.cores.map((core) => core.id),
    checked,
    findings,
    suppressed
  };
};

// ---------------------------------------------------------------------------------------------------------------
// CLI

export const formatHuman = (result) => {
  const lines = [];
  lines.push(`core-reuse-check: ${result.ok ? 'OK' : 'FAIL'} (${result.checked.length} added file(s) checked against ${result.cores.join(', ')}; base ${result.base} ${result.baseSha.slice(0, 8)})`);
  for (const finding of result.findings) {
    lines.push(`  [${finding.code}] ${finding.message}`);
    lines.push(`      fix: ${finding.fix}`);
  }
  for (const item of result.suppressed) {
    lines.push(`  suppressed ${item.file} until ${item.expires} (owner ${item.owner}): ${item.reason}`);
  }
  return lines.join('\n');
};

const USAGE = 'Usage: node core-reuse-check.mjs [--root <dir>] [--config <file>] [--base <ref>] [--now <YYYY-MM-DD>] [--json] [--sync-engine]';

export const runCli = (argv, env = {}) => {
  const out = [];
  const flags = { root: process.cwd(), config: null, base: null, now: null, json: false, syncEngine: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--sync-engine') flags.syncEngine = true;
    else if (arg === '--root' || arg === '--config' || arg === '--base' || arg === '--now') {
      const value = argv[i + 1];
      if (value === undefined) return { code: 2, stdout: '', stderr: `${arg} needs a value. ${USAGE}` };
      flags[arg.slice(2)] = value;
      i += 1;
    } else if (arg === '--help' || arg === '-h') return { code: 0, stdout: USAGE, stderr: '' };
    else return { code: 2, stdout: '', stderr: `Unknown argument ${arg}. ${USAGE}` };
  }

  if (flags.syncEngine) {
    const source = fileURLToPathSafe(import.meta.url);
    const target = path.resolve(path.dirname(source), '..', 'packages', 'engine', 'src', 'verify', 'coreReuseCheck.ts');
    fs.writeFileSync(target, fs.readFileSync(source));
    return { code: 0, stdout: `wrote ${target}`, stderr: '' };
  }

  const root = path.resolve(flags.root);
  const configPath = path.resolve(root, flags.config ?? 'playbook.config.json');
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    return { code: 2, stdout: '', stderr: `Cannot read ${configPath}: ${error.message}` };
  }
  const { enabled, config, problems } = normalizeCoreReuseConfig(isObject(parsed) ? parsed.coreReuse : undefined);
  if (problems.length > 0) return { code: 2, stdout: '', stderr: `coreReuse config problem(s):\n- ${problems.join('\n- ')}` };
  if (!enabled) {
    const message = { schema: CORE_REUSE_SCHEMA, ok: true, skipped: 'coreReuse.enabled is not true' };
    return { code: 0, stdout: flags.json ? JSON.stringify(message, null, 2) : 'core-reuse-check: skipped (coreReuse.enabled is not true)', stderr: '' };
  }
  if (flags.base) config.base = flags.base;

  let result;
  try {
    result = checkCoreReuse({ cwd: root, config, now: flags.now ?? env.CORE_REUSE_NOW ?? null });
  } catch (error) {
    return { code: 2, stdout: '', stderr: error.message };
  }
  out.push(flags.json ? JSON.stringify(result, null, 2) : formatHuman(result));
  return { code: result.ok ? 0 : 3, stdout: out.join('\n'), stderr: '' };
};

const fileURLToPathSafe = (url) => decodeURIComponent(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

const isMain = () => {
  try {
    // Same rule as scripts/is-main-module.mjs (compare real paths, so a junction or symlinked checkout still runs);
    // inlined because this file is vendored on its own and cannot import a sibling.
    if (!process.argv[1]) return false;
    const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    return real(path.resolve(process.argv[1])) === real(fileURLToPathSafe(import.meta.url));
  } catch {
    return false;
  }
};

if (isMain()) {
  const result = runCli(process.argv.slice(2), process.env);
  if (result.stdout) process.stdout.write(`${result.stdout}\n`);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  process.exitCode = result.code;
}
