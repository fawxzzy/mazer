import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The lifetime-coins + best-streak boards SQL proposal (docs/ops/sql-proposals/mazer-boards-20261219) is NOT applied.
// These source pins keep it two read-only, authenticated-only ranking functions with the live board's population rule
// (QA hidden), a stable total order, a bounded N, and reviewed bytes that match the hash list.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-boards-20261219');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const apply = read('apply.sql');
const code = apply.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const FNS = ['mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1'];
const body = (fn: string) => {
  const start = code.indexOf(`create function mazer.${fn}(`);
  return code.slice(start, code.indexOf('$$;', code.indexOf('as $$', start) + 5));
};

describe('boards SQL proposal (not applied)', () => {
  test('new objects only, read-only: no table, no DML, nothing replaced or dropped', () => {
    expect(code).not.toMatch(/create or replace/i);
    expect(code).not.toMatch(/\b(create|alter|drop)\s+(table|index|trigger|policy)\b/i);
    expect(code).not.toMatch(/\bdrop\s+function\b/i);
    for (const fn of FNS) {
      expect(body(fn)).not.toMatch(/\b(insert|update|delete|truncate|merge)\b/i);
      expect(body(fn)).toContain('language sql\nsecurity definer\nset search_path = \'\'\nstable');
    }
    expect(code).toContain("raise exception 'MAZER_BOARDS_PREIMAGE_FUNCTION_EXISTS'");
    expect(code).toContain("raise exception 'MAZER_BOARDS_PREIMAGE_STREAK_NOT_APPLIED'");
    expect(code).toContain("raise exception 'MAZER_BOARDS_PREIMAGE_COIN_LEDGER_MISSING'");
  });

  test('authenticated-only execute, every other client role revoked, shape asserted in the postcondition', () => {
    for (const fn of FNS) {
      expect(code).toContain(`revoke all on function mazer.${fn}(integer) from public, anon, authenticated, service_role;`);
      expect(code).toContain(`grant execute on function mazer.${fn}(integer) to authenticated;`);
    }
    expect(code).not.toMatch(/grant execute[^;]*to (anon|public|service_role)/i);
    expect(code).toContain("raise exception 'MAZER_BOARDS_POSTCONDITION_FUNCTION_ACL'");
    expect(code).toContain("and p.proconfig = array['search_path=\"\"']");
  });

  test('same population as the live board: username set, QA (leaderboard_hidden) never ranked, zero not listed', () => {
    for (const fn of FNS) {
      expect(body(fn)).toContain('where p.username is not null\n      and not p.leaderboard_hidden');
    }
    expect(body('mazer_leaderboard_coins_v1')).toContain('and t.total > 0');
    expect(body('mazer_leaderboard_streak_v1')).toContain('and s.best_streak > 0');
  });

  test('lifetime coins = grant rows only (a spend never lowers it); streak = best ever, never current', () => {
    const coins = body('mazer_leaderboard_coins_v1');
    expect(coins).toContain("from mazer.mazer_coin_events e\n    where e.kind = 'grant'");
    expect(coins).not.toMatch(/claimed_coins_total|mazer_daily_/);
    const streak = body('mazer_leaderboard_streak_v1');
    expect(streak).toContain('s.best_streak');
    expect(streak).not.toContain('current_streak');
  });

  test('stable total order with a user_id last key, dense row_number ranks, bounded N', () => {
    expect(code).toContain('row_number() over (order by t.total desc, t.reached_at asc, t.user_id asc)');
    expect(code).toContain('row_number() over (order by s.best_streak desc, s.created_at asc, s.user_id asc)');
    expect((code.match(/least\(greatest\(coalesce\(p_limit, 50\), 1\), 100\)/g) ?? []).length).toBe(2);
  });

  test('the answer carries a username, a rank and a value only (no user id leaves)', () => {
    for (const fn of FNS) {
      const b = body(fn);
      expect(b).toContain("'rank', r.rank_value,\n          'username', r.username,");
      expect(b).toContain("'isRequestingUser', coalesce(r.user_id = me.user_id, false)");
      expect(b).not.toMatch(/'user_?id'/i);
    }
  });

  test('rollback drops only the two functions, never a table or a row', () => {
    const rollback = read('rollback.sql').split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
    expect(rollback).toContain('drop function if exists mazer.mazer_leaderboard_coins_v1(integer);');
    expect(rollback).toContain('drop function if exists mazer.mazer_leaderboard_streak_v1(integer);');
    expect(rollback).not.toMatch(/\bdrop\s+table\b|\bdelete\s+from\b|\btruncate\b/i);
  });

  test('README names the split coin stores, the tie-break gap and the client-attested play', () => {
    const readme = read('README.md');
    expect(readme).toContain('Lifetime coins are split across three stores today');
    expect(readme).toContain('best_streak_reached_day');
    expect(readme).toContain('last_play_day >= today - 1');
    expect(readme).toContain('client-attested');
  });

  test('SHA256SUMS.txt lists the reviewed bytes of every file in the folder', () => {
    const lines = read('SHA256SUMS.txt').trim().split('\n');
    for (const name of ['apply.sql', 'rollback.sql', 'preimage-absence.sql', 'postimage-readback.sql', 'readback-after-rollback.sql', 'README.md']) {
      const line = lines.find((entry) => entry.endsWith(`  ${name}`));
      expect(line?.split('  ')[0], name).toBe(createHash('sha256').update(read(name), 'utf8').digest('hex'));
    }
  });
});
