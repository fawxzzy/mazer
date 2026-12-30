import { describe, expect, it } from 'vitest';
import { createDailyStubServer, DAILY_STUB_SALT } from '../../src/legacy-runtime/dailyStubServer';
import { createDailyTrySession } from '../../src/legacy-runtime/dailyTrySession';
import { clientFinishFor } from './mazerFinishHelper';

// DEV end to end (`?dailyServer=stub`): the fake server with `verify: true` re-derives the maze and replays the moves the way the
// deployed Edge Function does (verifyMazerSubmission), so a real client finish is accepted and a tampered one is not.
// Proof against the real function source is in dailySubmitBundle.test.ts / mazerGeneratorSubmit.test.ts.
const T0 = Date.parse('2026-12-22T12:00:00.000Z'); // a Tuesday: 31x31
const DAY = '2026-12-22';

const enter = async (verify: boolean) => {
  const stub = createDailyStubServer({ now: () => T0, preset: 'fresh', verify });
  const session = createDailyTrySession({ now: () => T0, transport: stub });
  await session.load();
  await session.enter();
  return { session, stub };
};

describe('daily fake server with verify: a real finish is accepted, a tampered one is not', () => {
  it('accepts a real client finish for the stub salt and try 1 (finished, coins as the start/finish rules)', async () => {
    const { stub } = await enter(true);
    const finish = clientFinishFor({ day: DAY, salt: DAILY_STUB_SALT, tryNo: 1 });
    const answer = await stub.submit(finish.body);
    expect(answer.status).toBe(200);
    expect(answer.data).toMatchObject({ ok: true, status: 'finished', tryNo: 1 });
  });

  it('a tampered fingerprint is a client fault (422, the try is kept)', async () => {
    const { stub } = await enter(true);
    const finish = clientFinishFor({ day: DAY, salt: DAILY_STUB_SALT, tryNo: 1 });
    const flipped = (finish.body.fingerprint[0] === 'a' ? 'b' : 'a') + finish.body.fingerprint.slice(1);
    const answer = await stub.submit({ ...finish.body, fingerprint: flipped });
    expect(answer.status).toBe(422);
    expect(answer.data).toMatchObject({ ok: false, reason: 'fingerprint', tryKept: true });
  });

  it('tampered moves (cut short, or a wall bump) are recorded as rejected, not finished', async () => {
    const { stub } = await enter(true);
    const finish = clientFinishFor({ day: DAY, salt: DAILY_STUB_SALT, tryNo: 1 });
    const answer = await stub.submit({ ...finish.body, moves: finish.moves.slice(0, finish.moves.length - 3) });
    expect(answer.status).toBe(200);
    expect(answer.data).toMatchObject({ ok: true, status: 'rejected', rejectReason: 'not-finished' });
  });

  it("another day's finish (a replayed old solution) does not pass as today's", async () => {
    const { stub } = await enter(true);
    const other = clientFinishFor({ day: '2026-12-21', salt: DAILY_STUB_SALT, tryNo: 1 });
    const answer = await stub.submit({ ...other.body, day: DAY });
    // Same salt, another day: a different maze, so the fingerprint no longer matches today's.
    expect(answer.status).toBe(422);
    expect(answer.data).toMatchObject({ reason: 'fingerprint', tryKept: true });
  });

  it('without verify the fake server only checks shape (the default for the other tests)', async () => {
    const { stub } = await enter(false);
    const finish = clientFinishFor({ day: DAY, salt: DAILY_STUB_SALT, tryNo: 1 });
    const answer = await stub.submit({ ...finish.body, moves: 'RR' });
    expect(answer.data).toMatchObject({ ok: true, status: 'finished' });
  });
});
