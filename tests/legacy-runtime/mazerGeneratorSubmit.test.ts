import { describe, expect, it, vi } from 'vitest';

import {
  MAX_TRY_NO,
  handleDailySubmit,
  parseSubmitBody,
  type DailyRpcName,
  type DailySubmitDeps
} from '../../supabase/functions/mazer-daily-submit/submit';
import { DAILY_MAZE_VERSION } from '../../supabase/functions/mazer-daily-submit/dailyMazeCore';
import { DEVICE_SHAPE_NAMES, clientFinishFor, deviceShapeFor, weekDays } from './mazerFinishHelper';

// A switch that makes the replay module's verdict function throw (the real one never should): the safe-error test below.
const verifierSwitch = vi.hoisted(() => ({ throwNext: false }));
vi.mock('../../src/legacy-runtime/mazerGeneratorReplay', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/legacy-runtime/mazerGeneratorReplay')>();
  return {
    ...real,
    verifyMazerSubmission: (input: Parameters<typeof real.verifyMazerSubmission>[0]) => {
      if (verifierSwitch.throwNext) throw new Error('verifier blew up');
      return real.verifyMazerSubmission(input);
    }
  };
});

// The `mazer-generator-v1` body through the Edge Function's REAL request flow (submit.ts), the database faked: a real client
// finish (the maze the game builds, walked start -> keys -> end star) is recorded verified, a tampered one is refused the way the
// v1 path refuses it, and an old-body (v1) request keeps its own path. The same flow against the deployed bundle is
// tests/legacy-runtime/mazerGeneratorBundle.test.ts.
const USER = '00000000-0000-0000-0000-0000000000a1';
const SALT = '0123456789abcdef';

interface Call { name: DailyRpcName; args: Record<string, unknown> }

const fakeDeps = (context: Record<string, unknown>, calls: Call[] = []): DailySubmitDeps => ({
  getUserId: async (authorization) => (authorization === 'Bearer good' ? USER : null),
  rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'mazer_daily_replay_context_v1') return { data: context, error: null };
    return { data: { ok: true, status: args.p_verdict === 'verified' ? 'finished' : 'rejected', rejectReason: args.p_reject_reason }, error: null };
  }
});
const started = (tryNo: number) => ({ found: true, tryNo, status: 'started', mazeVersion: DAILY_MAZE_VERSION, salt: SALT });
const post = (body: unknown): Request => new Request('https://fn.example.invalid/', {
  method: 'POST',
  headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

describe('mazer-generator-v1 submit: real client finishes are recorded', () => {
  // Monday (31), Wednesday (33), Friday (35), Sunday (37): the ladder's four sizes, a different try each.
  const week = weekDays('2027-01-04');
  for (const [index, tryNo] of [[0, 1], [2, 2], [4, 3], [6, 4]] as const) {
    const day = week[index] as string;
    it(`${day} try ${tryNo}: verified, 16-hex fingerprint to the record, the move list kept`, async () => {
      const finish = clientFinishFor({ day, salt: SALT, tryNo });
      const calls: Call[] = [];
      const res = await handleDailySubmit(post(finish.body), fakeDeps(started(tryNo), calls));
      expect(res.status).toBe(200);
      expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1', 'mazer_daily_record_v1']);
      expect(calls[1]?.args).toMatchObject({
        p_day: day,
        p_maze_fingerprint: finish.body.fingerprint.slice(0, 16),
        p_move_list: finish.moves,
        p_reject_reason: null,
        p_try_no: tryNo,
        p_user_id: USER,
        p_verdict: 'verified'
      });
      expect(String(calls[1]?.args.p_maze_fingerprint)).toMatch(/^[0-9a-f]{16}$/);
      expect(String(calls[1]?.args.p_move_list)).toMatch(/^[UDLR]{1,5000}$/);
    });
  }
});

describe('mazer-generator-v1 submit: tampered finishes', () => {
  const day = '2027-01-06';
  const finish = clientFinishFor({ day, salt: SALT, tryNo: 1 });

  it('a changed fingerprint is a client fault: 422, the try is kept, nothing recorded', async () => {
    const calls: Call[] = [];
    const flipped = (finish.body.fingerprint[0] === '0' ? '1' : '0') + finish.body.fingerprint.slice(1);
    const res = await handleDailySubmit(post({ ...finish.body, fingerprint: flipped }), fakeDeps(started(1), calls));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, reason: 'fingerprint', tryKept: true });
    expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
  });

  it('a different salt (another player\'s maze) is the same client fault', async () => {
    const calls: Call[] = [];
    const res = await handleDailySubmit(post(finish.body), fakeDeps({ ...started(1), salt: 'fedcba9876543210' }, calls));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ reason: 'fingerprint', tryKept: true });
  });

  it('changed moves (cut short, run on past the star, a wall, a bad letter) are recorded rejected, the try is used', async () => {
    const cases: [string, string][] = [
      [finish.moves.slice(0, -1), 'not-finished'],
      [`${finish.moves}R`, 'moves-after-goal'],
      [`X${finish.moves}`, 'bad-move']
    ];
    for (const [moves, reason] of cases) {
      const calls: Call[] = [];
      const res = await handleDailySubmit(post({ ...finish.body, moves }), fakeDeps(started(1), calls));
      expect(res.status).toBe(200);
      expect(calls[1]?.args).toMatchObject({ p_verdict: 'rejected', p_reject_reason: reason, p_move_list: null, p_switch_lit: null });
      expect(String(calls[1]?.args.p_reject_reason)).toMatch(/^[a-z-]{1,40}$/);
    }
  });

  it('an empty move list is a client fault; a body for another try is stale', async () => {
    const empty = await handleDailySubmit(post({ ...finish.body, moves: '' }), fakeDeps(started(1)));
    expect(empty.status).toBe(422);
    expect(await empty.json()).toMatchObject({ reason: 'empty', tryKept: true });
    const stale = await handleDailySubmit(post(finish.body), fakeDeps(started(2)));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ reason: 'stale-try', tryNo: 2 });
  });
});

describe('mazer-generator-v1 submit: the body', () => {
  const day = '2027-01-06';
  const good = { clientMs: 1000, contract: 'mazer-generator-v1', day, fingerprint: 'a'.repeat(32), height: 33, moves: 'R', tryNo: 1, width: 33 };

  it('takes a 32-hex fingerprint with the contract and refuses everything else', () => {
    expect(parseSubmitBody(good)).toMatchObject({ contract: 'mazer-generator-v1', fingerprint: 'a'.repeat(32), tryNo: 1 });
    expect(parseSubmitBody({ ...good, fingerprint: 'a'.repeat(16) })).toBeNull();
    expect(parseSubmitBody({ ...good, fingerprint: 'A'.repeat(32) })).toBeNull();
    expect(parseSubmitBody({ ...good, contract: 'mazer-generator-v2' })).toBeNull();
    expect(parseSubmitBody({ ...good, width: 0 })).toBeNull();
    expect(parseSubmitBody({ ...good, height: 1000 })).toBeNull();
    expect(parseSubmitBody({ ...good, tryNo: MAX_TRY_NO + 1 })).toBeNull();
  });

  it('an old body (no contract, 16-hex fingerprint) keeps the v1 path; a 32-hex fingerprint with no contract is refused', () => {
    const { contract: _contract, height: _h, width: _w, ...old } = good;
    expect(parseSubmitBody({ ...old, fingerprint: 'a'.repeat(16) })).toMatchObject({ contract: 'v1' });
    expect(parseSubmitBody(old)).toBeNull();
  });
});

describe('mazer-generator-v1 submit: the device shape (Option A: each device keeps its own board shape)', () => {
  const day = '2027-01-07';
  const key = { day, salt: SALT, tryNo: 1 };

  it.each(DEVICE_SHAPE_NAMES)('a finish on a %s screen is recorded verified', async (name) => {
    const finish = clientFinishFor(key, deviceShapeFor(key, name));
    const calls: Call[] = [];
    const res = await handleDailySubmit(post(finish.body), fakeDeps(started(1), calls));
    expect(res.status).toBe(200);
    const record = calls.find((c) => c.name !== 'mazer_daily_replay_context_v1');
    expect(record?.args.p_verdict).toBe('verified');
  });

  it('no shape, a malformed shape or an out-of-bounds shape is a client fault: 422, the try is kept, nothing recorded', async () => {
    const finish = clientFinishFor(key);
    const good = finish.body.shape;
    const { shape: _dropped, ...noShape } = finish.body;
    for (const body of [noShape, { ...finish.body, shape: 'wide' }, { ...finish.body, shape: { ...good, scale: 1 } }, { ...finish.body, shape: { ...good, aspectRatio: 50 } }]) {
      const calls: Call[] = [];
      const res = await handleDailySubmit(post(body), fakeDeps(started(1), calls));
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ ok: false, reason: 'fingerprint', tryKept: true });
      expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
    }
  });

  it('a shape that does not match the maze the client played (the easy desktop shape on the tall phone maze) is the same client fault', async () => {
    const finish = clientFinishFor(key);
    const calls: Call[] = [];
    const res = await handleDailySubmit(post({ ...finish.body, shape: deviceShapeFor(key, 'desktop') }), fakeDeps(started(1), calls));
    expect(res.status).toBe(422);
    expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
  });

  it('a verifier that throws is answered as a safe 422 fingerprint (the try is kept, nothing recorded), never an uncaught 500', async () => {
    const finish = clientFinishFor(key);
    const calls: Call[] = [];
    const lines: string[] = [];
    verifierSwitch.throwNext = true;
    try {
      const res = await handleDailySubmit(post(finish.body), { ...fakeDeps(started(1), calls), log: (line) => lines.push(line) });
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ ok: false, reason: 'fingerprint', tryKept: true });
      expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
      expect(lines.join('')).toContain('verify-error');
    } finally {
      verifierSwitch.throwNext = false;
    }
  });
});
