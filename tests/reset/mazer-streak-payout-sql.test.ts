import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { describe, expect, test } from 'vitest';

// Streak payout SQL (docs/ops/sql-proposals/mazer-streak-payout-20261219, APPLIED to production 2026-12-20 00:36 ET per
// that folder's README status line): the streak
// claim counts toward the spendable balance. These source pins keep it a two-body change whose only edit is the balance
// expression, guarded by the live md5s, with rollback bodies equal to the 2026-12-12 coin bodies.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-streak-payout-20261219');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const strip = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const apply = read('apply.sql');
const code = strip(apply);
const rollback = strip(read('rollback.sql'));
const base = strip(readFileSync(resolve(dir, '../mazer-coin-seen-sync-20261211/apply.sql'), 'utf8').replace(/\r\n/g, '\n'));
const claims = '+ coalesce((select s.claimed_coins_total::bigint from mazer.mazer_streak_states s where s.user_id = v_user_id), 0),';

describe('streak payout SQL (proposed 2026-12-19, applied 2026-12-20)', () => {
  test('replaces exactly the two coin functions; never touches the coin ledger or any row', () => {
    expect(code.match(/create or replace function mazer\.(\w+)/g)?.sort()).toEqual([
      'create or replace function mazer.mazer_coin_state_v1',
      'create or replace function mazer.mazer_coin_sync_v1',
    ]);
    // The coin sync body itself inserts into the coin ledger (unchanged behaviour), so the write scan runs on the
    // statements OUTSIDE the function bodies; the bodies are pinned by the next test instead.
    const outside = code.replace(/\nas \$\$\n[\s\S]*?\n\$\$;/g, '\n');
    expect(outside).not.toMatch(/\b(insert\s+into|update\s+mazer\.|delete\s+from|truncate|drop\s+(table|function)|alter\s+table)\b/i);
    // 'grant' is also a coin event kind inside the sync body, so the privilege scan uses the same outside-text.
    expect(outside).not.toMatch(/\b(grant|revoke)\b/i);
  });

  test('each new body equals the rollback (pre-change) body except the balance expression', () => {
    const bodies = (sql: string) => [...sql.matchAll(/\nas \$\$\n([\s\S]*?)\n\$\$;/g)].map((m) => m[1]);
    const after = bodies(code);
    const before = bodies(rollback);
    expect(after).toHaveLength(2);
    expect(before).toHaveLength(2);
    const undo = (body: string) => body.replace(`v_user_id)\n      ${claims}`, 'v_user_id),');
    expect(after.map(undo)).toEqual(before);
    expect(before.join('\n')).not.toContain('mazer_streak_states');
  });

  test('the balance is ledger sum + coalesce(claimed_coins_total, 0) for the caller, in both pull and push', () => {
    expect(code.split(claims).length - 1).toBe(2);
    expect(base).not.toContain('claimed_coins_total');
  });

  test('guard pins both live md5s, needs the streak table via to_regclass, and refuses a second run', () => {
    expect(code).toContain("c_state_before constant text := 'ba14f2c1aefaa2ec70552ef689168b51'");
    expect(code).toContain("c_sync_before constant text := 'aa0722f22f292c156c3f09e04e3dab77'");
    expect(code).toContain("raise exception 'MAZER_STREAKPAY_PREIMAGE_BODY_MD5_MISMATCH");
    expect(code).toContain("raise exception 'MAZER_STREAKPAY_PREIMAGE_MISSING_STREAK_STATES'");
    expect(code).toContain("raise exception 'MAZER_STREAKPAY_ALREADY_APPLIED'");
    // A ::regclass cast on the streak table errors with 42P01 before the guard can raise its own code.
    expect(code).not.toContain("'mazer.mazer_streak_states'::regclass");
  });

  test('rollback restores the 2026-12-12 bodies and refuses an unknown body', () => {
    expect(rollback).not.toContain('claimed_coins_total::bigint');
    expect(rollback).toContain("raise exception 'MAZER_STREAKPAY_ROLLBACK_UNEXPECTED_BODY");
    expect(rollback).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b/i);
  });

  test('rollback bodies are byte-equal to the 2026-12-12 base bodies (mazer-coin-seen-sync-20261211/apply.sql)', () => {
    const fnBody = (sql: string, header: string) => {
      const start = sql.indexOf(header);
      expect(start, header).toBeGreaterThanOrEqual(0);
      const m = /\nas \$\$\n([\s\S]*?)\n\$\$;/.exec(sql.slice(start));
      expect(m, header).not.toBeNull();
      return m![1];
    };
    for (const name of ['mazer_coin_sync_v1(', 'mazer_coin_state_v1(']) {
      expect(fnBody(rollback, `create or replace function mazer.${name}`), name).toBe(fnBody(base, `create function mazer.${name}`));
    }
  });

  test('rollback postcondition re-checks config and ACL like the apply postcondition', () => {
    expect(rollback).toContain("raise exception 'MAZER_STREAKPAY_ROLLBACK_POSTCONDITION_FUNCTION_CONFIG'");
    expect(rollback).toContain("p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=\"\"']");
    expect(rollback).toContain("p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=\"\"', 'lock_timeout=3s']");
    expect(rollback).toContain("or has_function_privilege('service_role', v_fn, 'execute') then");
  });

  test('SHA256SUMS.txt lists the reviewed bytes of every file in the folder (real listing, not a fixed list)', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(resolve(d, n)).isDirectory() ? walk(resolve(d, n)) : [resolve(d, n)]));
    const files = walk(dir).map((p) => relative(dir, p).split(sep).join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
    const lines = read('SHA256SUMS.txt').trim().split('\n');
    expect(lines.map((line) => line.split('  ')[1]).sort(), 'a file in the folder is missing from (or extra in) SHA256SUMS.txt').toEqual(files);
    for (const name of files) {
      expect(lines.find((entry) => entry.endsWith(`  ${name}`))?.split('  ')[0], name).toBe(createHash('sha256').update(read(name), 'utf8').digest('hex'));
    }
  });
});
