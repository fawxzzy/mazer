import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The receipt-login SQL (docs/ops/sql-proposals/mazer-streak-receipt-login-20261229) is PROPOSED, NOT APPLIED.
// Zac 2026-12-29: a signed-in player "played yesterday and her streak never went to 1 and she isn't on the board".
// Cause: she ran a weeks-old cached build that never calls mazer_streak_login_v1 (or its play_v1 fallback), the only writers of the login streak.
// The fix records the login day from the cycle receipt of any build that uploads level receipts (builds made with
// VITE_MAZER_REMOTE_PROGRESSION on, old ones included). These pins keep the trigger's rule byte-equal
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

  test('claims stay honest: repair not needed now, the 20:41 count is inferred, the catch-all names what it misses', () => {
    // Review 2026-12-29 (HOLD on b77d0d2d): "optional" repair and "never fails" overstated what the files do.
    const readme = read('README.md');
    const repair = read('repair.sql');
    expect(readme).not.toMatch(/optional/i);
    expect(repair).not.toMatch(/optional/i);
    // 2026-12-29 21:00:29 UTC she got her row by signing in on a current build; 21:10:57 UTC repair_candidates = 0.
    expect(readme).toMatch(/Repair is its own box, and it is not needed now/);
    expect(readme).not.toMatch(/the reported player needs it|She is the only account affected|whatever build it runs|Every build since/);
    expect(repair).toMatch(/^-- NOT NEEDED as of 2026-12-29 21:10 UTC/m);
    expect(apply).not.toMatch(/every build|whatever build/i);
    for (const text of [readme, apply]) {
      expect(text).not.toMatch(/a streak problem never fails/);
      expect(text).toMatch(/query_canceled/);
    }
    // Every readback claim in the README points at a saved, timestamped output.
    const readback = read('readback-20261229.txt');
    expect(readback).toMatch(/ran_at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z \(UTC\)/);
    expect(readback).toMatch(/^Unicornxxbb\|false\|true\|false\|/m);
    expect(readback).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}-/);
    // Review 2026-12-29 (HOLD on 16842388): readback-20261229.txt is earlier output in an earlier column wording, it
    // holds no repair_candidates, and the 20:41 count of 1 is an inference, never a saved number.
    expect(readback).toMatch(/^# EARLIER OUTPUT, reformatted by the worker\./);
    expect(readback).not.toMatch(/repair_candidates\s*=|^### tested_file=/m);
    expect(readback).toMatch(/INFERRED/);
    expect(readme).toMatch(/At 20:41 UTC it was 1 \(her\), INFERRED, not a saved count/);
    expect(readme).toMatch(/At 20:41 UTC that was 1 account, INFERRED/);
    expect(readme).not.toMatch(/exactly 1 account|04:38|seen markers, mail rows|would hit the same timeout/);
    // Review 2026-12-29 (HOLD on 44c18151): every readback file the README cites exists, is non-empty and carries no ids.
    const cited = [...new Set([...readme.matchAll(/`(readback-[\w-]+\.txt)`/g)].map((m) => m[1]))];
    expect(cited).toEqual(expect.arrayContaining(['readback-20261229.txt', 'readback-fresh-20261229.txt']));
    for (const f of cited) {
      const text = read(f);
      expect(text.trim().length, f).toBeGreaterThan(0);
      expect(text, f).not.toMatch(/@|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
    }
    // Each fresh block names the query file with its current sha256, a run time and the query text.
    const fresh = read('readback-fresh-20261229.txt');
    const blocks = [...fresh.matchAll(/^### tested_file=docs\/ops\/sql-proposals\/mazer-streak-receipt-login-20261229\/(\S+) sha256=([0-9a-f]{64})/gm)];
    expect(blocks.length).toBeGreaterThanOrEqual(7);
    for (const [, f, h] of blocks) expect(createHash('sha256').update(read(f), 'utf8').digest('hex'), f).toBe(h);
    expect((fresh.match(/^### ran_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z /gm) ?? []).length).toBe(blocks.length);
    expect((fresh.match(/^### query:$/gm) ?? []).length).toBe(blocks.length);
  });

  test('repair.sql pins its row count to the fresh preimage repair_candidates (0 at 21:10:57 UTC)', () => {
    const repair = stripComments(read('repair.sql'));
    const m = /v_expected constant integer := (\d+);/.exec(repair);
    expect(m).not.toBeNull();
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=% got=%', v_expected, v_rows;");
    expect(repair.indexOf('v_expected constant')).toBeGreaterThan(repair.indexOf('insert into mazer.mazer_streak_receipt_repair_20261229'));
    expect(repair.indexOf('v_expected constant')).toBeLessThan(repair.indexOf('do $replay$'));
    const fresh = read('readback-fresh-20261229.txt').split('\n');
    const head = fresh.findIndex((l) => l.startsWith('audit_absent|') && l.includes('|repair_candidates|'));
    expect(head).toBeGreaterThan(-1);
    const cols = fresh[head].split('|');
    const vals = fresh[head + 1].split('|');
    expect(vals[cols.indexOf('repair_candidates')]).toBe(m?.[1]);
    expect(vals[cols.indexOf('lock_bodies_match')]).toBe('5');
    expect(read('README.md')).toContain('set `v_expected` to N');
  });

  test('lock-order guard: the five md5s in apply.sql = preimage.sql = the repo bodies', () => {
    const lockMd5 = (sql: string) => Object.fromEntries([...sql.matchAll(/\('(mazer\.[a-z_0-9]+)\([^']*\)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]));
    const fromApply = lockMd5(code);
    expect(lockMd5(read('preimage.sql'))).toEqual(fromApply);
    const proposals = resolve(dir, '..');
    const repoFile = (rel: string) => readFileSync(resolve(proposals, rel), 'utf8').replace(/\r\n/g, '\n');
    const completion = repoFile('../../../supabase/migrations/20260828153000_mazer_maze_seed_unsigned32_widen.sql');
    const claim = repoFile('mazer-streak-claim-20261219/apply.sql');
    const payout = repoFile('mazer-streak-payout-20261219/apply.sql');
    expect(fromApply).toEqual({
      'mazer.mazer_complete_level': md5(bodyAfter(completion, 'create function mazer.mazer_complete_level(')),
      'mazer.mazer_complete_ai_level': md5(bodyAfter(completion, 'create function mazer.mazer_complete_ai_level(')),
      'mazer.mazer_streak_play_v1': md5(bodyAfter(claim, 'create function mazer.mazer_streak_play_v1(')),
      'mazer.mazer_streak_claim_v1': md5(bodyAfter(claim, 'create function mazer.mazer_streak_claim_v1(')),
      'mazer.mazer_coin_sync_v1': md5(bodyAfter(payout, 'create or replace function mazer.mazer_coin_sync_v1(')),
    });
    expect(fromApply['mazer.mazer_complete_level']).toBe('d129e05890030950a57f886cda01f836');
    expect(code).toContain("raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOCK_FN %', v_fn.sig;");
    expect(code).toContain("raise exception 'MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOCK_MD5 % live=%', v_fn.sig, v_live;");
    const fresh = read('readback-fresh-20261229.txt');
    for (const [name, want] of Object.entries(fromApply)) {
      expect(fresh, name).toMatch(new RegExp(`^0\\|${name.slice('mazer.'.length)}\\|[^\\n]*\\|${want}\\|postgres\\|mazer$`, 'm'));
    }
  });

  test('every saved readback .txt is pinned: block list, query-file sha256, run time and query text', () => {
    // Review 2026-12-29 (HOLD on 16842388, mutation M1): a changed sha256 or block header in ANY saved readback must fail.
    const prefix = 'docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/';
    const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
    const blocks: Record<string, string[]> = {
      'readback-20261229.txt': ['query_file_now=readback-cause-20261229.sql', 'query_file_now=readback-builds-20261229.sql'],
      'readback-fresh-20261229.txt': [
        'tested_file=preimage.sql', 'tested_file=postimage-readback.sql', 'tested_file=readback-lock-bodies-20261229.sql',
        'tested_file=readback-activity-20261229.sql', 'tested_file=readback-cause-20261229.sql',
        'tested_file=readback-builds-20261229.sql', 'tested_file=readback-followup-20261229.sql',
      ],
      'readback-streak-states-scan-20261229.txt': ['tested_file=readback-streak-states-scan-20261229.sql'],
    };
    expect(readdirSync(dir).filter((f) => /^readback-.*\.txt$/.test(f)).sort()).toEqual(Object.keys(blocks).sort());
    for (const [file, want] of Object.entries(blocks)) {
      const lines = read(file).split('\n');
      const heads = lines.map((l, i) => [l, i] as const).filter(([l]) => /sha256/.test(l) && l.startsWith('###'));
      const parsed = heads.map(([l, i]) => {
        const m = /^### (tested_file|query_file_now)=(\S+) sha256=([0-9a-f]{64}) \(LF-normalised\)$/.exec(l);
        expect(m, `${file}:${i + 1} malformed block header`).not.toBeNull();
        return { kind: m![1], path: m![2], hash: m![3], at: i };
      });
      expect(parsed.map((p) => `${p.kind}=${p.path.slice(prefix.length)}`), file).toEqual(want);
      for (const p of parsed) {
        expect(p.path.startsWith(prefix), `${file}:${p.at + 1}`).toBe(true);
        const query = read(p.path.slice(prefix.length));
        expect(sha256(query), `${file}:${p.at + 1}`).toBe(p.hash);
        if (p.kind !== 'tested_file') continue;
        // A tested_file block carries its run time and the exact committed query text.
        expect(lines[p.at + 1], `${file}:${p.at + 2}`).toMatch(/^### ran_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z exit=0 rows=\d+$/);
        expect(lines[p.at + 2]).toBe('### query:');
        const text = query.replace(/\n$/, '').split('\n');
        expect(lines.slice(p.at + 3, p.at + 3 + text.length).map((l) => l.replace(/^# {0,3}/, '')), `${file}:${p.at + 4}`).toEqual(text);
      }
    }
    // The scan's row count matches its rows.
    const scan = read('readback-streak-states-scan-20261229.txt');
    const scanRows = scan.split('\n').filter((l) => /^(function|view|trigger)\|/.test(l));
    expect(scan).toContain(`rows=${scanRows.length}`);
  });

  test('live scan: no view or trigger on the streak table; every function that mentions it is pinned or a plain stable read', () => {
    // README "Lock order": the scan (2026-12-29T21:55:14Z) found nine functions. Four are pinned by the guard; the other
    // five are matched here to repo bodies with the same md5(prosrc) and read for row locks or writes on the table.
    const scan = read('readback-streak-states-scan-20261229.txt');
    const rows = scan.split('\n').filter((l) => /^(function|view|trigger)\|/.test(l)).map((l) => l.split('|'));
    expect(rows.filter(([kind]) => kind !== 'function')).toEqual([]);
    const live = Object.fromEntries(rows.map(([, obj, h]) => [obj.slice('mazer.'.length, obj.indexOf('(')), h]));
    const proposals = resolve(dir, '..');
    const repoFile = (rel: string) => readFileSync(resolve(proposals, rel), 'utf8').replace(/\r\n/g, '\n');
    const pinned = Object.fromEntries([...code.matchAll(/\('mazer\.([a-z_0-9]+)\([^']*\)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]));
    const readers: Record<string, [string, string]> = {
      mazer_coin_spendable_v1: ['mazer-daily-maze-20261220-v3/apply.sql', 'create function mazer.mazer_coin_spendable_v1('],
      mazer_coin_state_v1: ['mazer-streak-payout-20261219/apply.sql', 'create or replace function mazer.mazer_coin_state_v1('],
      mazer_leaderboard_coins_v1: ['mazer-boards-20261219/apply.sql', 'create function mazer.mazer_leaderboard_coins_v1('],
      mazer_leaderboard_streak_v1: ['mazer-streak-login-20261227/apply.sql', 'create or replace function mazer.mazer_leaderboard_streak_v1('],
      mazer_streak_state_build_v1: ['mazer-streak-claim-20261219/apply.sql', 'create function mazer.mazer_streak_state_build_v1('],
    };
    expect(Object.keys(live).sort()).toEqual([...Object.keys(pinned).filter((n) => n in live), 'mazer_streak_login_v1', ...Object.keys(readers)].sort());
    expect(live.mazer_streak_login_v1).toBe(LOGIN_MD5);
    for (const n of Object.keys(pinned)) if (n in live) expect(live[n], n).toBe(pinned[n]);
    for (const [n, [rel, header]] of Object.entries(readers)) {
      const sql = repoFile(rel);
      const body = bodyAfter(sql, header);
      expect(md5(body), n).toBe(live[n]);
      expect(sql.slice(sql.indexOf(header), sql.indexOf('as $$', sql.indexOf(header))), n).toMatch(/^\s*stable\s*$/m);
      expect(body, n).toContain('mazer.mazer_streak_states');
      expect(body, n).not.toMatch(/for (update|share|no key update|key share)|lock table|\b(insert|update|delete|merge)\b/i);
    }
    expect(read('README.md')).toMatch(/only plain-read the table/);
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
