import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { screenReadOnly, countStatements } from '../../scripts/db-scratch/lib/sql-screen.mjs';

// The level-stars SQL (docs/ops/sql-proposals/mazer-level-stars-20261218) is APPLIED to production (2026-12-19 20:44 ET,
// readback: live function body md5 ebfa3e5c; evidence: that folder's README status line). These pins keep the reviewed
// bytes, the hash list and the read-only read-back files honest.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-level-stars-20261218');
const lf = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

describe('level stars SQL (applied 2026-12-19)', () => {
  test('apply.sql and rollback.sql keep the bytes Zac and the reviewer saw', () => {
    expect(sha(lf('apply.sql'))).toBe('f31847f9f14c617ecc4dfb7d1b8a5d0fecd5d6c09b70fc7dad54c3d285fc1c2c');
    expect(sha(lf('rollback.sql'))).toBe('273f9633dd8353e031850caf451f20352e8d9b1946b775cc43c12cfa65042549');
  });

  test('SHA256SUMS.txt lists exactly the files in the folder, each with its reviewed hash', () => {
    const real = walk(dir).map((p) => relative(dir, p).split('\\').join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
    const listed = lf('SHA256SUMS.txt').trim().split('\n').map((line) => {
      const [hash, name] = line.split('  ');
      return { hash, name: name! };
    });
    expect(listed.map((e) => e.name).sort()).toEqual(real);
    for (const entry of listed) expect(entry.hash, entry.name).toBe(sha(lf(entry.name)));
  });

  test('the read-back files are one statement; the wrapper-safe twin passes the read-only screen', () => {
    for (const name of ['preimage-absence.sql', 'postimage-readback-wrapper-safe.sql', 'readback-after-rollback.sql']) {
      expect(screenReadOnly(lf(name)), name).toEqual([]);
      expect(countStatements(lf(name)), name).toBe(1);
    }
    // The original read-back is kept for the record but the wrapper refuses it (privilege-list literals).
    expect(screenReadOnly(lf('postimage-readback.sql')).length).toBeGreaterThan(0);
  });

  test('the wrapper-safe twin reads columns, primary key, foreign key, check constraints and the table ACL', () => {
    const twin = lf('postimage-readback-wrapper-safe.sql');
    for (const part of ['aclexplode(c.relacl)', 'pg_attribute', "k.contype = 'p'", "k.contype = 'f'", "k.contype = 'c'", 'md5(p.prosrc)']) {
      expect(twin).toContain(part);
    }
  });

  test('the evidence logs carry sha256 headers for the exact files they ran', () => {
    for (const log of ['scratch-test/pg17/run-pg17-pair.txt', 'scratch-test/pg17/run-pg17-extra.txt']) {
      const text = lf(log);
      expect(text, log).toContain(`tested_file=docs/ops/sql-proposals/mazer-level-stars-20261218/apply.sql sha256=${sha(lf('apply.sql'))}`);
      expect(text, log).toContain(`tested_file=docs/ops/sql-proposals/mazer-level-stars-20261218/rollback.sql sha256=${sha(lf('rollback.sql'))}`);
      expect(text, log).not.toMatch(/^FAIL/m);
    }
  });
});
