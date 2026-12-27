/**
 * Stale "not applied" claims in test comments (2026-12-26 live audit): tests/reset/mazer-boards-sql.test.ts said its
 * SQL was NOT applied three days after the 2026-12-24 apply; the level-stars, streak-payout and daily-board tests had
 * the same drift. Rule: when a docs/ops/sql-proposals/<dir>/README.md marks the folder APPLIED in its first lines, no
 * test comment that names that folder (on the line or the line above/below) and no describe() title in a test that only
 * reads applied folders may still call it "not applied". Scenario names like "SQL not applied (function missing)" in
 * it()/test() titles describe a fallback state and are allowed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const PROPOSALS = join(ROOT, 'docs', 'ops', 'sql-proposals');
const APPLIED_MARK = /(^# .* - APPLIED \d{4}-|\(APPLIED \d{4}-|^\**Status: \**APPLIED\b)/m;

const appliedDirs = readdirSync(PROPOSALS).filter((name) => {
  const readme = join(PROPOSALS, name, 'README.md');
  try {
    return APPLIED_MARK.test(readFileSync(readme, 'utf8').split(/\r?\n/).slice(0, 8).join('\n'));
  } catch {
    return false;
  }
});
const allDirs = readdirSync(PROPOSALS).filter((name) => statSync(join(PROPOSALS, name)).isDirectory());

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'fixtures' ? [] : walk(path);
  return /\.test\.(ts|mjs)$/.test(name) ? [path] : [];
});

const NOT_APPLIED = /\bnot applied\b|\bPROPOSED, not\b/i;
const isComment = (line: string) => /^\s*(\/\/|\/?\*)/.test(line);

function staleLines(file: string): string[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const referenced = allDirs.filter((name) => lines.some((line) => line.includes(name)));
  const appliedHere = referenced.filter((name) => appliedDirs.includes(name));
  if (appliedHere.length === 0) return [];
  const found: string[] = [];
  lines.forEach((line, index) => {
    if (!NOT_APPLIED.test(line)) return;
    const near = [lines[index - 1] ?? '', line, lines[index + 1] ?? ''].join('\n');
    if (isComment(line) && appliedHere.some((name) => near.includes(name))) found.push(`${index + 1}: ${line.trim()}`);
    if (/^\s*describe\(/.test(line) && appliedHere.length === referenced.length) found.push(`${index + 1}: ${line.trim()}`);
  });
  return found.map((entry) => `${relative(ROOT, file).replace(/\\/g, '/')}:${entry}`);
}

describe('test comments match the SQL proposal status', () => {
  test('the applied marker finds the folders applied by 2026-12-24 (boards, level stars, streak payout, daily v3)', () => {
    for (const name of ['mazer-boards-20261219', 'mazer-level-stars-20261218', 'mazer-streak-payout-20261219', 'mazer-daily-maze-20261220-v3']) {
      expect(appliedDirs).toContain(name);
    }
    for (const name of ['mazer-leaderboard-mode-20261119', 'mazer-daily-maze-20261218']) expect(appliedDirs).not.toContain(name);
  });

  test('no test comment or describe title still calls an applied folder "not applied"', () => {
    expect(walk(join(ROOT, 'tests')).flatMap(staleLines)).toEqual([]);
  });
});
