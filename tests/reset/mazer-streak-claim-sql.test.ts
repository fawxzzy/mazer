import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The streak + daily-claim SQL proposal (docs/ops/sql-proposals/mazer-streak-claim-20261219) is NOT applied. These
// source pins keep it a new-objects-only, account-bound, client-locked proposal whose reviewed bytes match the hash list.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-streak-claim-20261219');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const apply = read('apply.sql');
const code = apply.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');

describe('streak claim SQL proposal (not applied)', () => {
  test('new objects only: nothing existing is replaced, altered or dropped', () => {
    expect(code).not.toMatch(/create or replace/i);
    expect(code).not.toMatch(/\bdrop\s+(table|function)\b/i);
    expect(code).not.toMatch(/\balter\s+table\b(?!\s+mazer\.mazer_streak_states\s+enable row level security)/i);
    expect(code).toContain("raise exception 'MAZER_STREAK_PREIMAGE_TABLE_EXISTS'");
    expect(code).toContain("raise exception 'MAZER_STREAK_PREIMAGE_FUNCTION_EXISTS'");
  });

  test('every client function binds to auth.uid(), refuses a mismatch with 28000, and is authenticated-only', () => {
    for (const fn of ['mazer_streak_state_v1', 'mazer_streak_play_v1', 'mazer_streak_claim_v1']) {
      expect(code).toContain(`create function mazer.${fn}(p_expected_user_id uuid)`);
      expect(code).toContain(`raise exception '${fn} account mismatch' using errcode = '28000'`);
      expect(code).toContain(`grant execute on function mazer.${fn}(uuid) to authenticated;`);
      expect(code).toContain(`revoke all on function mazer.${fn}(uuid) from public, anon, service_role;`);
    }
    expect((code.match(/security definer/g) ?? []).length).toBe(4);
    expect((code.match(/set search_path = ''/g) ?? []).length).toBe(4);
    expect(code).toContain('revoke all on function mazer.mazer_streak_state_build_v1(uuid, date) from public, anon, authenticated, service_role;');
  });

  test('table is client-locked: no client privilege, RLS on, no policy, cascade with the account', () => {
    expect(code).toContain('revoke all on table mazer.mazer_streak_states from public, anon, authenticated, service_role;');
    expect(code).toContain('grant select on table mazer.mazer_streak_states to service_role;');
    expect(code).toContain('alter table mazer.mazer_streak_states enable row level security;');
    expect(code).not.toMatch(/create policy/i);
    expect(code).toContain('references auth.users (id) on delete cascade');
  });

  test('the day comes from the server UTC clock, never a client argument; the claim is once per day and needs a play today', () => {
    expect(code).toContain("pg_catalog.timezone('utc', pg_catalog.now())");
    expect(code).not.toMatch(/p_today_day|p_day\b|p_now/);
    expect(code).toContain('where t.last_play_day < v_today');
    expect(code).toContain('for update;');
    expect(code).toContain("v_status := 'not_played';");
    expect(code).toContain("v_status := 'already_claimed';");
    expect(code).toContain("v_status := 'claimed';");
    expect(code).toContain('c_claim_coins constant integer := 3;');
  });

  test('leaderboards are not part of it: nothing reads another account, no ranking object', () => {
    expect(code).not.toMatch(/leaderboard|rank\b|order by .*streak.* desc/i);
    expect(code).not.toMatch(/user_id\s*<>|user_id\s*!=|user_id\s+in\b/i);
  });

  test('SHA256SUMS.txt lists the reviewed bytes of every file in the folder', () => {
    const lines = read('SHA256SUMS.txt').trim().split('\n');
    const applyLine = lines.find((line) => line.endsWith('  apply.sql'));
    expect(applyLine?.split('  ')[0]).toBe(createHash('sha256').update(apply, 'utf8').digest('hex'));
    for (const name of ['rollback.sql', 'preimage-absence.sql', 'postimage-readback.sql', 'readback-after-rollback.sql', 'README.md']) {
      const line = lines.find((entry) => entry.endsWith(`  ${name}`));
      expect(line?.split('  ')[0], name).toBe(createHash('sha256').update(read(name), 'utf8').digest('hex'));
    }
  });

  test('rollback never deletes player rows', () => {
    const rollback = read('rollback.sql');
    expect(rollback).toContain('if v_rows = 0 then');
    expect(rollback).not.toMatch(/\bdelete\s+from\b|\btruncate\b/i);
  });
});
