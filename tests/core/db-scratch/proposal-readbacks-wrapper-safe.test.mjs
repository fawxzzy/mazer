import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import { countStatements, screenReadOnly } from '../../../scripts/db-scratch/lib/sql-screen.mjs';

// CI guard (2026-12-20): the read-only Supabase wrapper refuses any file in which a danger word appears as a whole word
// (string literals included) and returns only the last statement's rows. A preimage/postimage/readback file that trips
// either rule cannot be run by the coordinator (mazer-streak-claim-20261219 postimage-readback.sql did). Every such file
// must be wrapper-safe, or be a documented legacy file that ships with a wrapper-safe twin.
const ROOT = resolve('docs/ops/sql-proposals');
const NAME = /^(preimage|postimage|readback).*\.sql$/;

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const rel = (p) => relative(ROOT, p).split(sep).join('/');
const files = walk(ROOT).filter((p) => NAME.test(p.split(sep).pop() ?? ''));

// Known offenders found by this scan on its first run, owned by another proposal (not edited here). Each is a follow-up:
// rewrite it wrapper-safe, then delete the entry. The test also fails when an entry starts passing, so the list cannot rot.
//   mazer-minage-names-20261219/preimage-absence.sql: its regex literals (update / do update patterns) trip the screen.
//   level-stars and mail-state postimage-readback.sql: superseded by the postimage-readback-wrapper-safe.sql twin beside each.
const KNOWN_UNSAFE = new Set([
  'mazer-minage-names-20261219/preimage-absence.sql',
  'mazer-level-stars-20261218/postimage-readback.sql',
  'mazer-mail-state-20261217/postimage-readback.sql'
]);

describe('SQL proposal read-only files pass the wrapper screen', () => {
  test('the scan finds the proposal read-back files', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.map(rel)).toContain('mazer-streak-claim-20261219/postimage-readback.sql');
  });

  test.each(files.map(rel))('%s: no danger word, exactly one statement', (name) => {
    const sql = readFileSync(join(ROOT, name), 'utf8');
    const clean = screenReadOnly(sql).length === 0 && countStatements(sql) === 1;
    if (KNOWN_UNSAFE.has(name)) {
      expect(clean, `${name} now passes: remove it from KNOWN_UNSAFE`).toBe(false);
      return;
    }
    expect(screenReadOnly(sql)).toEqual([]);
    expect(countStatements(sql)).toBe(1);
  });
});
