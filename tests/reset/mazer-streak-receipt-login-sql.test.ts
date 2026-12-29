import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The receipt-login SQL (docs/ops/sql-proposals/mazer-streak-receipt-login-20261229) is PROPOSED, NOT APPLIED.
// Zac 2026-12-29: a signed-in player "played yesterday and her streak never went to 1 and she isn't on the board".
// Cause: she ran a weeks-old cached build that never calls mazer_streak_login_v1 (or its play_v1 fallback), the only writers of the login streak.
// The fix records the login day from the cycle receipt every build writes. These pins keep the trigger's rule byte-equal
// to the live login rule, unable to fail a level completion, closed to clients, guarded, reversible, and hash-listed.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-streak-receipt-login-20261229');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const stripComments = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
const bodyAfter = (sql: string, header: string) => {
  const at = sql.indexOf('as $$', sql.indexOf(header));
  return sql.slice(at + 5, sql.indexOf('$$;', at + 5));
};
const upsertOf = (body: string) => {
  const from = body.indexOf('insert into mazer.mazer_streak_states as t');
  const end = 'where t.last_play_day < v_today;';
  return body.slice(from, body.indexOf(end, from) + end.length).split('\n').map((l) => l.trim()).join('\n');
};
const LOGIN_MD5 = 'ea47cde1e9689ef709d69c998f3943f5';
const apply = read('apply.sql');
const code = stripComments(apply);
const trigger = bodyAfter(apply, 'create function mazer.mazer_streak_receipt_login_v1');
const liveLogin = bodyAfter(read('../mazer-streak-login-20261227/apply.sql'), 'create function mazer.mazer_streak_login_v1');

describe('receipt-login streak SQL (proposed 2026-12-29)', () => {
  test('the trigger upsert is the live login upsert, line for line (only the user id source differs)', () => {
    expect(upsertOf(liveLogin)).toContain('values (v_user_id, 1, 1, v_today)');
    expect(upsertOf(trigger)).toBe(upsertOf(liveLogin).replace('values (v_user_id, 1, 1, v_today)', 'values (new.user_id, 1, 1, v_today)'));
    expect(trigger).toContain("v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;");
  });

  test('nothing in the trigger can fail the receipt: every table read/write sits inside the exception block', () => {
    const guardAt = trigger.indexOf('  begin\n');
    const catchAt = trigger.indexOf('exception when others then');
    expect(guardAt).toBeGreaterThan(-1);
    expect(catchAt).toBeGreaterThan(guardAt);
    for (const touch of ['from auth.users', 'insert into mazer.mazer_streak_states']) {
      const at = trigger.indexOf(touch);
      expect(at).toBeGreaterThan(guardAt);
      expect(at).toBeLessThan(catchAt);
    }
    expect(trigger).toContain("raise warning 'mazer_streak_receipt_login_v1 skipped: % (%)', sqlerrm, sqlstate;");
    expect(trigger).toContain('u.is_anonymous');
    expect((trigger.match(/return null;/g) ?? []).length).toBe(3);
  });

  test('definer, empty search path, no client execute, AFTER INSERT on the receipts table', () => {
    expect(code).toContain('security definer');
    expect(code).toContain("set search_path = ''");
    expect(code).toContain('revoke all on function mazer.mazer_streak_receipt_login_v1() from public, anon, authenticated, service_role;');
    expect(code).not.toMatch(/grant execute on function mazer\.mazer_streak_receipt_login_v1/);
    expect(code).toContain([
      'create trigger mazer_streak_receipt_login_after_insert',
      'after insert on mazer.mazer_cycle_receipts',
      'for each row execute function mazer.mazer_streak_receipt_login_v1();',
    ].join('\n'));
  });

  test('the apply is guarded by the live login md5 (= the 12-27 body), refuses a second run, one transaction', () => {
    expect(md5(liveLogin)).toBe(LOGIN_MD5);
    expect(code).toContain(`'${LOGIN_MD5}'`);
    expect(code).toContain("raise exception 'MAZER_STREAK_RECEIPT_LOGIN_ALREADY_APPLIED'");
    expect(code).toContain("raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5 live=%'");
    expect(code).toMatch(/^begin;$/m);
    expect(code).toMatch(/^commit;$/m);
    expect(apply).toContain('fails closed');
  });

  test('rollback drops only the trigger and its function', () => {
    const rollback = stripComments(read('rollback.sql'));
    expect(rollback).toContain('drop trigger if exists mazer_streak_receipt_login_after_insert on mazer.mazer_cycle_receipts;');
    expect(rollback).toContain('drop function if exists mazer.mazer_streak_receipt_login_v1();');
    expect(rollback).not.toMatch(/delete from|update mazer|mazer_streak_login_v1\(uuid\);/);
  });

  test('repair: own box, lock before reading, same rule, never backwards, audit closed to clients, exact undo', () => {
    const repair = stripComments(read('repair.sql'));
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY'");
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN'");
    const lockAt = repair.indexOf('lock table mazer.mazer_streak_states in share row exclusive mode;');
    expect(lockAt).toBeGreaterThan(-1);
    expect(lockAt).toBeLessThan(repair.indexOf('insert into mazer.mazer_streak_receipt_repair_20261229'));
    expect(repair).toContain('revoke all on table mazer.mazer_streak_receipt_repair_20261229 from public, anon, authenticated, service_role;');
    expect(repair).toContain("where r.created_at >= timestamptz '2026-12-27 00:00:00+00'");
    expect(repair).toContain('where t.last_play_day < d.day;');
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_LOWERED_A_ROW'");
    expect(repair).not.toMatch(/claimed_coins_total|last_claim_day\s*=/);
    const undo = stripComments(read('rollback-repair.sql'));
    expect(undo).toContain('and s.last_claim_day is null and s.claimed_coins_total = 0;');
    expect(undo).toContain('and a.old_current is not null and a.old_best is not null and a.old_last is not null');
    expect(undo).toContain('drop table mazer.mazer_streak_receipt_repair_20261229;');
  });

  test('README states the status and both scratch runs passed', () => {
    const readme = read('README.md');
    expect(readme).toMatch(/^Status: \*\*PROPOSED, NOT APPLIED\.\*\*/m);
    expect(read('scratch-test/pglite/run-pglite.txt')).toMatch(/PGLITE RESULT: PASS/);
    for (const log of ['run-pg17-pair.txt', 'run-pg17-repair-pair.txt', 'run-pg17-cost-concurrency.txt']) {
      const text = read(`scratch-test/pg17/${log}`);
      expect(text).toMatch(/^SECTION [a-z-]+: PASS$/m);
      expect(text).not.toMatch(/^FAIL /m);
      expect(text).toContain(`### tested_file=docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/apply.sql sha256=${createHash('sha256').update(apply, 'utf8').digest('hex')}`);
    }
  });

  test('claims stay honest: repair is needed for the reported player, the catch-all names what it misses', () => {
    // Review 2026-12-29 (HOLD on b77d0d2d): "optional" repair and "never fails" overstated what the files do.
    const readme = read('README.md');
    const repair = read('repair.sql');
    expect(readme).not.toMatch(/optional/i);
    expect(repair).not.toMatch(/optional/i);
    expect(readme).toMatch(/Repair is its own box, and the reported player needs it/);
    for (const text of [readme, apply]) {
      expect(text).not.toMatch(/a streak problem never fails/);
      expect(text).toMatch(/query_canceled/);
    }
    // Every readback claim in the README points at a saved, timestamped output.
    const readback = read('readback-20261229.txt');
    expect(readback).toMatch(/ran_at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \(UTC\)/);
    expect(readback).toMatch(/^Unicornxxbb\|false\|true\|false\|/m);
    expect(readback).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}-/);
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
