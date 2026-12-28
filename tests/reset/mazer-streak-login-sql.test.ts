import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The login-streak SQL (docs/ops/sql-proposals/mazer-streak-login-20261227) is APPLIED to production (2026-12-27 13:52 ET).
// Zac: "The streak is a login streak ... the first day you log in counts as 1"; one number drives the badge and the
// Streak board. These pins keep the proposal account-bound, one-source (badge row = board row), guarded by the live
// board md5, fully reversible, and its reviewed bytes equal to the hash list.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-streak-login-20261227');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const stripComments = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const apply = read('apply.sql');
const code = stripComments(apply);
const rollback = read('rollback.sql');
const OLD_BOARD_MD5 = '667fe75d13acf24bf6de8eb89fc6ac9c';
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
const bodyAfter = (sql: string, header: string) => {
  const at = sql.indexOf('as $$', sql.indexOf(header));
  return sql.slice(at + 5, sql.indexOf('$$;', at + 5));
};
const board = bodyAfter(apply, 'create or replace function mazer.mazer_leaderboard_streak_v1');
const login = bodyAfter(apply, 'create function mazer.mazer_streak_login_v1');

describe('login streak SQL (applied 2026-12-27)', () => {
  test('the login function is account-bound, authenticated-only, and records one UTC day at a time', () => {
    expect(code).toContain('create function mazer.mazer_streak_login_v1(p_expected_user_id uuid)');
    expect(login).toContain("raise exception 'mazer_streak_login_v1 account mismatch' using errcode = '28000'");
    expect(login).toContain("v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;");
    expect(login).toContain('values (v_user_id, 1, 1, v_today)');
    expect(login).toContain('current_streak = case when t.last_play_day = v_today - 1 then least(t.current_streak + 1, 100000) else 1 end');
    expect(login).toContain('where t.last_play_day < v_today;');
    expect(code).toContain('revoke all on function mazer.mazer_streak_login_v1(uuid) from public, anon, service_role;');
    expect(code).toContain('grant execute on function mazer.mazer_streak_login_v1(uuid) to authenticated;');
    expect((code.match(/security definer/g) ?? []).length).toBe(2);
    expect((code.match(/set search_path = ''/g) ?? []).length).toBe(2);
  });

  test('the board reads the badge row (best-ever login streak), never the Daily-maze table', () => {
    expect(board).toContain('from mazer.mazer_streak_states s');
    expect(board).toContain('pg_catalog.rank() over (order by s.best_streak desc) as rank_value');
    expect(board).toContain("'value', coalesce((select s.best_streak from mazer.mazer_streak_states s where s.user_id = me.user_id), 0)");
    expect(board).toContain('not p.leaderboard_hidden');
    expect(board).not.toMatch(/mazer_daily_attempts/);
    expect(code).toContain('create or replace function mazer.mazer_leaderboard_streak_v1(p_limit integer default 50)');
    expect(code).toContain("raise exception 'MAZER_STREAK_LOGIN_POSTCONDITION_BOARD_STILL_READS_DAILY'");
  });

  test('the apply is guarded by the live board md5 and refuses a second run', () => {
    expect(code).toContain(`if v_board_md5 <> '${OLD_BOARD_MD5}' then`);
    expect(code).toContain("raise exception 'MAZER_STREAK_LOGIN_ALREADY_APPLIED'");
    expect(code).toMatch(/^begin;$/m);
    expect(code).toMatch(/^commit;$/m);
    // The guard value is the md5 of the body applied on 2026-12-24 (boards folder), recomputed here.
    const live = read('../mazer-boards-20261219/apply.sql');
    expect(md5(bodyAfter(live, 'create function mazer.mazer_leaderboard_streak_v1'))).toBe(OLD_BOARD_MD5);
  });

  test('rollback drops the login function and restores the exact 2026-12-24 board body', () => {
    expect(stripComments(rollback)).toContain('drop function if exists mazer.mazer_streak_login_v1(uuid);');
    expect(md5(bodyAfter(rollback, 'create or replace function mazer.mazer_leaderboard_streak_v1'))).toBe(OLD_BOARD_MD5);
    expect(rollback).toContain(`<> '${OLD_BOARD_MD5}' then`);
    expect(rollback).toContain(`in ('${OLD_BOARD_MD5}', '${md5(board)}')`);
    expect(rollback).toContain('server-verified daily-maze finishes');
  });

  test('the backfill only raises, keeps an audit closed to clients, and has a rollback', () => {
    const backfill = stripComments(read('backfill.sql'));
    expect(backfill).toContain("raise exception 'MAZER_STREAK_LOGIN_BACKFILL_NEEDS_APPLY'");
    expect(backfill).toContain('best_streak = greatest(t.best_streak, excluded.best_streak)');
    expect(backfill).toContain("raise exception 'MAZER_STREAK_LOGIN_BACKFILL_LOWERED_A_ROW'");
    expect(backfill).toContain('revoke all on table mazer.mazer_streak_login_backfill_20261227 from public, anon, authenticated, service_role;');
    expect(backfill).not.toMatch(/claimed_coins_total|last_claim_day/);
    const undo = stripComments(read('rollback-backfill.sql'));
    expect(undo).toContain('drop table mazer.mazer_streak_login_backfill_20261227;');
    expect(undo).toContain('s.last_claim_day is null and s.claimed_coins_total = 0');
  });

  test('backfill vs live sign-ins (review HOLD #951): table lock before the upsert, never backwards, rollback never writes NULL', () => {
    const backfill = stripComments(read('backfill.sql'));
    const lockAt = backfill.indexOf('lock table mazer.mazer_streak_states in share row exclusive mode;');
    expect(lockAt).toBeGreaterThan(-1);
    expect(lockAt).toBeLessThan(backfill.indexOf('insert into mazer.mazer_streak_states'));
    expect(backfill).toContain('where excluded.last_play_day >= t.last_play_day');
    const undo = stripComments(read('rollback-backfill.sql'));
    expect(undo).toContain('and b.old_current is not null and b.old_best is not null and b.old_last is not null');
  });

  test('apply.sql does not claim the guard md5 was read back live', () => {
    const apply = read('apply.sql');
    expect(apply).not.toMatch(/read back live/i);
    expect(apply).toContain('fails closed');
  });

  test('README states the status, the tab note, the backfill plan, the claim line, the release order and both scratch runs', () => {
    const readme = read('README.md');
    expect(readme).toMatch(/^Status: \*\*APPLIED to production 2026-12-27 13:52 ET\*\*/m);
    expect(readme).toContain('"Your longest run of days signed in back to back, shown in days."');
    expect(readme).toContain('## Backfill plan for existing accounts');
    expect(readme).toContain('PGLITE RESULT: PASS');
    expect(readme).toContain('signing in alone makes the 3-coin daily streak claim available every day');
    expect(readme).toContain('legacyStreakLoginLive.ts');
    expect(readme).toContain('run-pg17 PASSED (3');
    for (const log of ['run-pg17-pair.txt', 'run-pg17-backfill-pair.txt', 'run-pg17-concurrency.txt']) {
      expect(read(`scratch-test/pg17/${log}`)).toMatch(/PASS/);
    }
  });

  test('SHA256SUMS.txt matches every file (LF bytes)', () => {
    const lf = (b: Buffer) => Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const p = resolve(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
    const files = walk(dir).map((p) => relative(dir, p).split('\\').join('/')).filter((f) => f !== 'SHA256SUMS.txt').sort();
    const expected = files.map((f) => `${createHash('sha256').update(lf(readFileSync(resolve(dir, f)))).digest('hex')}  ${f}`);
    expect(read('SHA256SUMS.txt').trim().split('\n')).toEqual(expected);
  });
});
