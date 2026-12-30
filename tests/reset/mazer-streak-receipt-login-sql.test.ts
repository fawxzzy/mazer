import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The login-streak SQL (docs/ops/sql-proposals/mazer-streak-receipt-login-20261229) was PROPOSED, then APPLIED 2026-12-29 21:00 -05:00 after Zac's yes (see its README).
// The folder and this test keep their first names (the first draft used level receipts); that design is gone.
// Zac 2026-12-29: "change the logic so a streak day is recorded when the player logs on, not when they complete a
// level. Remove the level-receipt trigger path from #960; nothing about finishing a level may move the streak. Players
// on an old cached build must still get their login day counted (on sign-in or app open), and the one-time repair
// for unicornxxbb stays."
// The fix records the day in the auth server's own log-on events (auth.sessions insert = sign-in, refreshed_at change =
// token refresh), for every client build. These pins keep the rule byte-equal to the live login rule, unable to fail
// a sign-in or a token refresh, closed to clients, guarded, reversible, hash-listed, and free of any level-receipt path.
const dir = resolve(__dirname, '../../docs/ops/sql-proposals/mazer-streak-receipt-login-20261229');
const read = (name: string) => readFileSync(resolve(dir, name), 'utf8').replace(/\r\n/g, '\n');
const stripComments = (sql: string) => sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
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
const PLAY_MD5 = '038e4e7680d96194204d81535eefa06d';
const CLAIM_MD5 = '03e81eec77c827f4a94d951bb759f551';
const MAZER_CLIENT = 'da286bbf-2a57-43b1-a5ea-364f72cf461d';
const FINANCE_CLIENT = '0b4c11cc-5445-40ec-a9ed-33d5a6c4e28e';
const prefix = 'docs/ops/sql-proposals/mazer-streak-receipt-login-20261229/';
const apply = read('apply.sql');
const code = stripComments(apply);
const fn = bodyAfter(apply, 'create function mazer.mazer_streak_session_login_v1');
const liveLogin = bodyAfter(read('../mazer-streak-login-20261227/apply.sql'), 'create function mazer.mazer_streak_login_v1');
const proposalSql = readdirSync(dir).filter((f) => f.endsWith('.sql'));

describe('login-streak SQL from the auth log-on (proposed 2026-12-29)', () => {
  test('NO level-receipt path: no proposal SQL (comments stripped) touches the receipts table or reads receipts', () => {
    // Zac 2026-12-29: nothing about finishing a level may move the streak.
    expect(proposalSql).toEqual(expect.arrayContaining(['apply.sql', 'rollback.sql', 'repair.sql', 'rollback-repair.sql', 'preimage.sql', 'postimage-readback.sql']));
    for (const f of ['apply.sql', 'rollback.sql', 'repair.sql', 'rollback-repair.sql', 'preimage.sql', 'postimage-readback.sql']) {
      const code = stripComments(read(f));
      expect(code, f).not.toMatch(/cycle_receipts|mazer_cycle_receipt/i);
      // The only allowed mention of the OLD function name is the refuse-if-present guard in apply.sql (a name in a catalog lookup, never a writer).
      expect(code, f).not.toMatch(/(?:create|alter)s+(?:ors+replaces+)?(?:function|trigger)[^;]*receipt/i);
    }
    // Neither the old trigger, nor its function, nor any trigger on the receipts table can exist after the apply.
    expect(code).not.toMatch(/on mazer\.mazer_cycle_receipts/);
    expect(code).toContain('after insert on auth.sessions');
    expect(code).toContain('after update of refreshed_at on auth.sessions');
    expect([...code.matchAll(/create trigger (\w+)/g)].map((m) => m[1]).sort()).toEqual([
      'mazer_streak_session_login_after_insert',
      'mazer_streak_session_login_after_refresh',
    ]);
    // Rollback and the old-design objects are absent from the repair too.
    expect(stripComments(read('repair.sql'))).not.toMatch(/receipt_login|mazer_cycle_receipts/);
    // The old receipts-based scratch runner and logs are gone.
    expect(readdirSync(resolve(dir, 'scratch-test')).sort()).toEqual(['make-sums.mjs', 'pg17']);
  });

  test('the function upsert is the live login upsert, line for line (only the user id source differs)', () => {
    expect(upsertOf(liveLogin)).toContain('values (v_user_id, 1, 1, v_today)');
    expect(upsertOf(fn)).toBe(upsertOf(liveLogin).replace('values (v_user_id, 1, 1, v_today)', 'values (new.user_id, 1, 1, v_today)'));
    expect(fn).toContain("v_today date := (pg_catalog.timezone('utc', pg_catalog.now()))::date;");
  });

  test('nothing in the function can fail the auth write: every check and write sits inside the exception block', () => {
    const guardAt = fn.indexOf('  begin\n');
    const catchAt = fn.indexOf('exception when others then');
    expect(guardAt).toBeGreaterThan(-1);
    expect(catchAt).toBeGreaterThan(guardAt);
    for (const touch of ['new.user_id is null', 'from auth.users', 'from mazer.mazer_progression_states', 'from mazer.mazer_streak_states s', 'insert into mazer.mazer_streak_states']) {
      const at = fn.indexOf(touch);
      expect(at, touch).toBeGreaterThan(guardAt);
      expect(at, touch).toBeLessThan(catchAt);
    }
    expect(fn).toContain("raise warning 'mazer_streak_session_login_v1 skipped: % (%)', sqlerrm, sqlstate;");
    expect(fn.slice(catchAt)).toMatch(/end;\s*\n\s*return null;\s*\nend;/);
    expect((fn.match(/return null;/g) ?? []).length).toBe(6);
  });

  test('who counts: anonymous skipped, other OAuth clients skipped, no-client session only with a Mazer progression row, fast exit', () => {
    expect(fn).toContain(`new.oauth_client_id <> '${MAZER_CLIENT}'::uuid`);
    expect(fn).toContain('u.is_anonymous');
    expect(fn).toContain('new.oauth_client_id is null\n       and not exists (select 1 from mazer.mazer_progression_states g where g.user_id = new.user_id)');
    expect(fn).toContain('s.last_play_day >= v_today');
    // The Finance client id is documented in the README as the client this skips; it is never allowed by the function.
    expect(fn).not.toContain(FINANCE_CLIENT);
    expect(read('README.md')).toContain(FINANCE_CLIENT.slice(0, 8));
  });

  test('definer, empty search path, lock_timeout 1s, no client execute, two triggers on auth.sessions', () => {
    expect(code).toContain('security definer');
    expect(code).toContain("set search_path = ''");
    expect(code).toContain("set lock_timeout = '1s'");
    expect(code).toContain('revoke all on function mazer.mazer_streak_session_login_v1() from public, anon, authenticated, service_role;');
    expect(code).not.toMatch(/grant execute on function mazer\.mazer_streak_session_login_v1/);
    expect(code).toContain([
      'create trigger mazer_streak_session_login_after_insert',
      'after insert on auth.sessions',
      'for each row execute function mazer.mazer_streak_session_login_v1();',
    ].join('\n'));
    expect(code).toContain([
      'create trigger mazer_streak_session_login_after_refresh',
      'after update of refreshed_at on auth.sessions',
      'for each row when (new.refreshed_at is distinct from old.refreshed_at)',
      'execute function mazer.mazer_streak_session_login_v1();',
    ].join('\n'));
    expect(code).toContain("set local lock_timeout = '3s';");
  });

  test('the apply is guarded by the live login/play/claim md5s, refuses a second run, one transaction', () => {
    expect(md5(liveLogin)).toBe(LOGIN_MD5);
    expect(code).toContain(`'${LOGIN_MD5}'`);
    expect(code).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_ALREADY_APPLIED'");
    expect(code).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOGIN_MD5 live=%'");
    expect(code).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_SESSION_COLUMNS'");
    expect(code).toMatch(/^begin;$/m);
    expect(code).toMatch(/^commit;$/m);
    expect(apply).toMatch(/fails closed/i);
  });

  test('lock-order guard: play and claim md5s in apply.sql = preimage.sql = the repo bodies', () => {
    const lockMd5 = (sql: string) => Object.fromEntries([...sql.matchAll(/\('(mazer\.[a-z_0-9]+)\([^']*\)', '([0-9a-f]{32})'\)/g)].map((m) => [m[1], m[2]]));
    const fromApply = lockMd5(code);
    expect(lockMd5(read('preimage.sql'))).toEqual(fromApply);
    const claim = readFileSync(resolve(dir, '../mazer-streak-claim-20261219/apply.sql'), 'utf8').replace(/\r\n/g, '\n');
    expect(fromApply).toEqual({
      'mazer.mazer_streak_play_v1': md5(bodyAfter(claim, 'create function mazer.mazer_streak_play_v1(')),
      'mazer.mazer_streak_claim_v1': md5(bodyAfter(claim, 'create function mazer.mazer_streak_claim_v1(')),
    });
    expect(fromApply['mazer.mazer_streak_play_v1']).toBe(PLAY_MD5);
    expect(fromApply['mazer.mazer_streak_claim_v1']).toBe(CLAIM_MD5);
    expect(code).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_MISSING_LOCK_FN %', v_fn.sig;");
    expect(code).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_PREIMAGE_LOCK_MD5 % live=%', v_fn.sig, v_live;");
    // The saved live scan lists the same three bodies.
    const scan = read('readback-streak-states-scan-20261229.txt');
    expect(scan).toContain(`mazer.mazer_streak_login_v1(p_expected_user_id uuid)|${LOGIN_MD5}`);
    expect(scan).toContain(`mazer.mazer_streak_play_v1(p_expected_user_id uuid)|${PLAY_MD5}`);
    expect(scan).toContain(`mazer.mazer_streak_claim_v1(p_expected_user_id uuid)|${CLAIM_MD5}`);
  });

  test('rollback is one DROP FUNCTION .. CASCADE (postgres does not own auth.sessions) and nothing else', () => {
    const rollback = stripComments(read('rollback.sql'));
    expect(rollback).toContain('drop function if exists mazer.mazer_streak_session_login_v1() cascade;');
    expect((rollback.match(/\bdrop\b/g) ?? []).length).toBe(1);
    expect(rollback).not.toMatch(/drop trigger|delete from|update mazer|insert into/);
    expect(rollback).toContain("raise exception 'MAZER_STREAK_SESSION_LOGIN_ROLLBACK_LEFT_OBJECTS'");
    expect(rollback).toContain('mazer_streak_login_v1(uuid)');
    expect(read('README.md')).toMatch(/DROP FUNCTION .. CASCADE/);
  });

  test('repair: own box, create-only, log-on evidence, set-wise, audit closed to clients, exact undo', () => {
    const repair = stripComments(read('repair.sql'));
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_NEEDS_APPLY'");
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ALREADY_RUN'");
    expect(repair).toContain("to_regprocedure('mazer.mazer_streak_session_login_v1()') is null");
    expect(repair).toContain('revoke all on table mazer.mazer_streak_receipt_repair_20261229 from public, anon, authenticated, service_role;');
    expect(repair).toContain("from auth.sessions s where s.created_at >= timestamptz '2026-12-27 00:00:00+00'");
    expect(repair).toContain("where r.created_at >= timestamptz '2026-12-27 00:00:00+00'");
    expect(repair).toContain('where st.user_id is null');
    expect(repair).toContain(`e.oauth_client_id = '${MAZER_CLIENT}'::uuid`);
    expect(repair).toContain('not coalesce(u.is_anonymous, false)');
    expect(repair).toContain('on conflict (user_id) do nothing;');
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_RACE audit=% created=%', v_audit, v_made;");
    expect(repair).not.toMatch(/claimed_coins_total|last_claim_day|update mazer\.mazer_streak_states|delete from mazer\.mazer_streak_states/);
    const undo = stripComments(read('rollback-repair.sql'));
    expect(undo).toContain('and s.last_claim_day is null and s.claimed_coins_total = 0;');
    expect(undo).toContain('and s.current_streak = a.new_current and s.best_streak = a.new_best and s.last_play_day = a.new_last');
    expect(undo).toContain('drop table mazer.mazer_streak_receipt_repair_20261229;');
    expect(undo).not.toMatch(/mazer_cycle_receipts/);
  });

  test('repair.sql pins its row count to the fresh preimage repair_candidates, and the README says the same number', () => {
    const repair = stripComments(read('repair.sql'));
    const m = /v_expected constant integer := (\d+);/.exec(repair);
    expect(m).not.toBeNull();
    const expected = m![1];
    expect(repair).toContain("raise exception 'MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=% got=%', v_expected, v_rows;");
    expect(repair.indexOf('v_expected constant')).toBeGreaterThan(repair.indexOf('insert into mazer.mazer_streak_receipt_repair_20261229'));
    expect(repair.indexOf('v_expected constant')).toBeLessThan(repair.indexOf('do $create$'));
    // The saved fresh preimage run (readback-preimage-20261229.txt, block of preimage.sql) carries the same number.
    const saved = read('readback-preimage-20261229.txt');
    const start = saved.indexOf('### tested_file=' + prefix + 'preimage.sql ');
    expect(start).toBeGreaterThan(-1);
    const block = saved.slice(start, saved.indexOf('\n### tested_file=', start + 10));
    expect(block).toMatch(/"repair_candidates": (\d+)/);
    expect(/"repair_candidates": (\d+)/.exec(block)![1]).toBe(expected);
    expect(/"lock_bodies_match": (\d+)/.exec(block)![1]).toBe('2');
    expect(block).toContain(`"login_md5": "${LOGIN_MD5}"`);
    expect(block).toContain('"sessions_owner": "supabase_auth_admin"');
    const readme = read('README.md');
    expect(readme).toContain(`**Row count: \`repair.sql\` creates ${expected} rows** (\`repair_candidates = ${expected}\`, fresh read-only preimage`);
    expect(readme).toContain(`\`v_expected = ${expected}\``);
    expect(readme).toContain('set `v_expected` to the new count');
  });

  test('README states the status and the mechanism, answers (a) to (d), and keeps its claims honest', () => {
    const readme = read('README.md');
    expect(readme).toMatch(/^Status: \*\*APPLIED 2026-12-29 21:00 -05:00 /m);
    expect(readme).not.toMatch(/PROPOSED, NOT APPLIED/);
    expect(readme).toMatch(/historical/);
    for (const part of ['(a) **Old build**', '(b) **New build**', '(c) **Guests / anonymous accounts**', '(d) **Long-lived session']) expect(readme).toContain(part);
    expect(readme).toContain('Nothing here reads\nor writes `mazer_cycle_receipts`');
    expect(readme).toContain('## Same-class sweep');
    expect(readme).toContain('## Order');
    expect(readme).toContain('## Rollback');
    expect(readme).toContain('mazer_streak_play_v1');
    expect(readme).toContain('claude/leaderboard-login-20261229');
    expect(readme).toMatch(/Not verified/);
    expect(readme).not.toMatch(/optional/i);
    expect(readme).not.toMatch(/AFTER INSERT ON `mazer\.mazer_cycle_receipts`|receipt trigger design is the fix/i);
    expect(readme).toMatch(/query[ _]cancel/i);
    expect(read('repair.sql')).not.toMatch(/optional|NOT NEEDED/i);
  });

  test('every readback file the README cites exists, is non-empty and carries no person ids (OAuth client ids are allowed)', () => {
    const readme = read('README.md');
    const cited = [...new Set([...readme.matchAll(/`(readback-[\w-]+\.txt)`/g)].map((m) => m[1]))];
    expect(cited).toEqual(expect.arrayContaining(['readback-20261229.txt', 'readback-fresh-20261229.txt', 'readback-login-moment-20261229.txt', 'readback-preimage-20261229.txt']));
    const allowed = [MAZER_CLIENT, FINANCE_CLIENT.slice(0, 8)];
    for (const f of readdirSync(dir).filter((n) => /^readback-.*\.txt$/.test(n))) {
      const text = read(f);
      expect(text.trim().length, f).toBeGreaterThan(0);
      expect(text, f).not.toMatch(/@/);
      const uuids = [...text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]).filter((u) => !allowed.some((a) => u.startsWith(a)));
      expect(uuids, f).toEqual([]);
    }
    for (const f of cited) expect(readdirSync(dir), f).toContain(f);
    const earlier = read('readback-20261229.txt');
    expect(earlier).toMatch(/^# EARLIER OUTPUT, reformatted by the worker\./);
    expect(earlier).not.toMatch(/repair_candidates\s*=|^### tested_file=/m);
  });

  test('every saved readback .txt is pinned: block list, query-file sha256, run time and query text', () => {
    // A changed sha256 or block header in ANY saved readback must fail (review 2026-12-29, mutation M1).
    const ranAt = /^### ran_at=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00(?::00)?)(?: \(file time\))? exit=0 rows=\d+$/;
    const blocks: Record<string, string[]> = {
      'readback-20261229.txt': ['query_file_now=readback-cause-20261229.sql', 'query_file_now=readback-builds-20261229.sql'],
      'readback-fresh-20261229.txt': [
        'tested_file=readback-lock-bodies-20261229.sql', 'tested_file=readback-activity-20261229.sql',
        'tested_file=readback-cause-20261229.sql', 'tested_file=readback-builds-20261229.sql', 'tested_file=readback-followup-20261229.sql',
      ],
      'readback-login-moment-20261229.txt': [
        'tested_file=readback-login-moment-20261229.sql', 'tested_file=readback-session-refresh-20261229.sql', 'tested_file=readback-oauth-clients-20261229.sql',
      ],
      'readback-preimage-20261229.txt': [
        'tested_file=preimage.sql', 'tested_file=postimage-readback.sql', 'tested_file=readback-repair-candidates-20261229.sql',
        'tested_file=readback-player-marker-20261229.sql',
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
        expect(lines[p.at + 1], `${file}:${p.at + 2}`).toMatch(ranAt);
        expect(lines[p.at + 2]).toBe('### query:');
        const text = query.replace(/\n$/, '').split('\n');
        expect(lines.slice(p.at + 3, p.at + 3 + text.length).map((l) => l.replace(/^# {0,3}/, '')), `${file}:${p.at + 4}`).toEqual(text);
        // The two older readback files keep pipe-table results without a result marker line.
        if (['readback-preimage-20261229.txt', 'readback-login-moment-20261229.txt'].includes(file)) expect(lines[p.at + 3 + text.length], `${file}:${p.at + 4 + text.length}`).toBe('### result:');
      }
    }
    // The scan's row count matches its rows.
    const scan = read('readback-streak-states-scan-20261229.txt');
    const scanRows = scan.split('\n').filter((l) => /^(function|view|trigger)\|/.test(l));
    expect(scan).toContain(`rows=${scanRows.length}`);
  });

  test('scratch evidence: four PG17 section logs PASS, no FAIL line, and every tested file header equals the current file bytes', () => {
    const sections: Record<string, string> = { 'run-pg17-pair.txt': 'pair', 'run-pg17-failure.txt': 'failure', 'run-pg17-repair-pair.txt': 'repair-pair', 'run-pg17-cost.txt': 'cost' };
    expect(readdirSync(resolve(dir, 'scratch-test/pg17')).filter((f) => f.endsWith('.txt')).sort()).toEqual(Object.keys(sections).sort());
    const repoRoot = resolve(dir, '../../../..');
    for (const [log, section] of Object.entries(sections)) {
      const text = read(`scratch-test/pg17/${log}`);
      expect(text, log).toContain(`SECTION ${section}: PASS`);
      expect(text, log).not.toMatch(/^FAIL /m);
      const heads = [...text.matchAll(/^### tested_file=(\S+) sha256=([0-9a-f]{64}) \(LF-normalised\)$/gm)];
      expect(heads.length, log).toBeGreaterThanOrEqual(10);
      for (const [, file, hash] of heads) {
        const body = readFileSync(resolve(repoRoot, file), 'utf8').replace(/\r\n/g, '\n');
        expect(sha256(body), `${log}: ${file}`).toBe(hash);
      }
      const names = heads.map((h) => h[1]);
      expect(names, log).toContain(prefix + (section === 'repair-pair' ? 'repair.sql' : 'apply.sql'));
    }
    // The negative control (a level receipt changes nothing) and the board check were part of the run.
    const pair = read('scratch-test/pg17/run-pg17-pair.txt');
    expect(pair).toMatch(/PASS  negative control: receipts for an account with no row and for one with a yesterday row change no streak row/);
    expect(pair).toMatch(/board: mazer_leaderboard_streak_v1 shows the old-build player/);
    expect(pair).toContain('shows the old-build player (oldbuild11, value 1) after the sign-in alone');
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
