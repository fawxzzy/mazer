import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The coins / streak / level boards SQL (docs/ops/sql-proposals/mazer-boards-20261219) is APPLIED to production
// (2026-12-24 01:02 ET, apply.sql sha256 09e997ce..., exit 0; readback: the 3 function body md5s equal this folder's;
// evidence: that folder's README status line, PR #913). These pins now guard the reviewed bytes of what is live, so a
// later edit to the folder cannot drift from the applied SQL. These source pins keep it three read-only, authenticated-only ranking functions with the live board's population rule
// (QA hidden), SHARED ranks on equal values (Zac 2026-12-19: competition ranking 1, 2, 2, 4), server-set sources only,
// a bounded N, and reviewed bytes that match the hash list.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-boards-20261219');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const apply = read('apply.sql');
const code = apply.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const FNS = ['mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_level_v1'];
const body = (fn: string) => {
  const start = code.indexOf(`create function mazer.${fn}(`);
  return code.slice(start, code.indexOf('$$;', code.indexOf('as $$', start) + 5));
};

describe('boards SQL (applied 2026-12-24)', () => {
  test('new objects only, read-only: no table, no DML, nothing replaced or dropped', () => {
    expect(code).not.toMatch(/create or replace/i);
    expect(code).not.toMatch(/\b(create|alter|drop)\s+(table|index|trigger|policy)\b/i);
    expect(code).not.toMatch(/\bdrop\s+function\b/i);
    for (const fn of FNS) {
      expect(body(fn)).not.toMatch(/\b(insert|update|delete|truncate|merge)\b/i);
      expect(body(fn)).toContain('language sql\nsecurity definer\nset search_path = \'\'\nstable');
    }
    for (const guard of ['FUNCTION_EXISTS', 'STREAK_NOT_APPLIED', 'COIN_LEDGER_MISSING', 'DAILY_NOT_APPLIED', 'PROGRESSION_MISSING']) {
      expect(code).toContain(`raise exception 'MAZER_BOARDS_PREIMAGE_${guard}'`);
    }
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
    expect(body('mazer_leaderboard_streak_v1')).toContain('and b.best_streak > 0');
    expect(body('mazer_leaderboard_level_v1')).toContain("and s.mode = 'endless'");
  });

  test('lifetime coins = every coin EARNED from the three server-set stores; a spend never lowers it', () => {
    const coins = body('mazer_leaderboard_coins_v1');
    expect(coins).toContain("from mazer.mazer_coin_events e\n    where e.kind = 'grant'");
    expect(coins).toContain('(a.coins_finish + a.coins_streak + a.coins_rank)::bigint\n    from mazer.mazer_daily_attempts a');
    expect(coins).toContain('s.claimed_coins_total::bigint\n    from mazer.mazer_streak_states s');
    expect(coins).not.toMatch(/\bbalance\b|kind\s*<>|kind\s*!=/);
  });

  test('streak = best server-verified daily finish streak, never the client-attested play streak', () => {
    const streak = body('mazer_leaderboard_streak_v1');
    expect(streak).toContain("from mazer.mazer_daily_attempts a\n    where a.status = 'finished'");
    expect(streak).toContain('order by a.user_id, a.streak desc, a.day asc');
    expect(streak).not.toMatch(/mazer_streak_states|current_streak|best_streak_reached_day/);
  });

  test('ties share a rank on every board (rank(), never row_number() for the shown rank), bounded N', () => {
    expect(code).toContain('pg_catalog.rank() over (order by t.total desc) as rank_value');
    expect(code).toContain('pg_catalog.rank() over (order by b.best_streak desc) as rank_value');
    expect(code).toContain('pg_catalog.rank() over (order by s.player_level desc) as rank_value');
    // row_number only orders rows inside a rank and cuts the list at N rows; it is never the shown rank.
    expect(code).toContain('row_number() over (order by t.total desc, p.username collate "C", t.user_id) as row_pos');
    expect(code).toContain('row_number() over (order by b.best_streak desc, b.reached_day, b.user_id) as row_pos');
    expect(code).toContain('row_number() over (order by s.player_level desc, s.level_reached_at asc nulls last, s.user_id) as row_pos');
    expect(code).not.toMatch(/row_number\(\)[^\n]*as rank_value/);
    expect(code).not.toMatch(/dense_rank/);
    expect((code.match(/where r\.row_pos <= least\(greatest\(coalesce\(p_limit, 50\), 1\), 100\)/g) ?? []).length).toBe(3);
  });

  test('the answer carries a username, a rank and a value only (no user id or day leaves)', () => {
    for (const fn of FNS) {
      const b = body(fn);
      expect(b).toContain("'rank', r.rank_value,\n          'username', r.username,");
      expect(b).toContain("'isRequestingUser', coalesce(r.user_id = me.user_id, false)");
      expect(b).not.toMatch(/'user_?id'|'day'|'reached/i);
    }
  });

  test('rollback drops only the three functions, never a table or a row', () => {
    const rollback = read('rollback.sql').split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
    for (const fn of FNS) expect(rollback).toContain(`drop function if exists mazer.${fn}(integer);`);
    expect(rollback).not.toMatch(/\bdrop\s+table\b|\bdelete\s+from\b|\btruncate\b/i);
  });

  test('README records the decisions, the shared ranks and the trust model', () => {
    const readme = read('README.md');
    expect(readme).toContain('## Decisions');
    expect(readme).toContain('competition');
    expect(readme).toContain('client-attested');
    expect(readme).toContain('SUPERSEDED');
  });

  test('SHA256SUMS.txt lists the reviewed bytes of every file in the folder', () => {
    const lines = read('SHA256SUMS.txt').trim().split('\n');
    for (const name of ['apply.sql', 'rollback.sql', 'preimage-absence.sql', 'postimage-readback.sql', 'readback-after-rollback.sql', 'README.md']) {
      const line = lines.find((entry) => entry.endsWith(`  ${name}`));
      expect(line?.split('  ')[0], name).toBe(createHash('sha256').update(read(name), 'utf8').digest('hex'));
    }
  });
});
