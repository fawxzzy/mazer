/**
 * An in-memory fake of the daily maze server (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20), DEV builds and tests only: it
 * answers the four RPCs and the submit Edge Function with the shapes of the server contract (commit 034140de, re-read at 7d4ccf4b, README
 * "Client contract") so the Enter / Try Again screens can be checked headless without a database. The real rules live in
 * the SQL proposal; this fake mirrors only what the client reads (cost, cap, request-id replay, best finished try, shared
 * rank on ties, coins once per day). Loaded only behind `?dailyServer=stub` in a dev build (dailyServerFlag.ts), so it is
 * never in a production bundle's start path.
 */
import { dailyDateKeyForInstant } from './dailyCalendar';
import { DAILY_MODE_CONFIG, DAILY_MODE_SIZE_BY_WEEKDAY, MAZER_SUBMIT_CONTRACT } from './mazerGeneratorModes';
import { verifyMazerSubmission } from './mazerGeneratorReplay';
import { applyDailySizePreviewLadder } from './dailyRedo';
import { DAILY_MAX_PAID_RETRIES, DAILY_MAX_TRIES_PER_DAY, DAILY_RETRY_COST_COINS, DAILY_SERVER_MAZE_VERSION } from './dailyRetryContract';
import { dailyFinishCoins, dailyStreakCoins } from './dailyCoinRules';
import type { DailyRpcResult, DailyServerTransport, DailySubmitBody, DailySubmitResult } from './dailyServerClient';
import type { DailyStubPreset } from './dailyServerFlag';

export const DAILY_STUB_SALT = '0123456789abcdef';
export const DAILY_STUB_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DAILY_STUB_TRY_MS = 15 * 60_000;
/** The stub pays like the applied server (dailyCoinRules.ts): finish coins and the streak coins of a day-4 streak. */
export const DAILY_STUB_STREAK_DAYS = 4;

interface StubTry {
  tryNo: number;
  status: 'started' | 'finished' | 'rejected';
  startedAtMs: number;
  deadlineMs: number;
  serverMs: number | null;
  moves: number | null;
}

export interface DailyStubOptions {
  readonly preset?: DailyStubPreset;
  readonly now?: () => number;
  /** Signed out: userId() answers null. */
  readonly guest?: boolean;
  /**
   * A preview weekday ladder (dailyRedo.ts resolveDailySizePreviewLadder) written over the core's ladder, so the client
   * builds that size. DEV fake server only: this module is never in a production bundle.
   */
  readonly sizeLadder?: readonly number[] | null;
  /** The function is missing (SQL rolled back): every call answers PGRST202 / 404. */
  readonly absent?: boolean;
  /**
   * Check a `mazer-generator-v1` finish the way the deployed Edge Function does (mazerGeneratorReplay.ts verifyMazerSubmission:
   * re-derive the maze from the day, the stub salt and the try number, compare the fingerprint, replay the moves): a different
   * maze answers 422 `fingerprint` (try kept), a wrong route is recorded as rejected. Off = only the shape is checked (unit tests that
   * send made-up moves). The DEV fake server turns it on, so a DEV playthrough proves a real finish end to end.
   */
  readonly verify?: boolean;
}

export interface DailyStubServer extends DailyServerTransport {
  /** Retry calls seen, with their request id (tests). */
  readonly retryIds: string[];
  /** Coins taken so far (tests). */
  spentTotal(): number;
  /** The next N calls fail with no answer (a network drop). */
  dropNext(count: number): void;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** The other finishers of the stub day (server ms, moves). Two share 52.3 s so a tie shows a shared rank. */
const OTHERS: readonly (readonly [string, number, number])[] = [
  ['Ava', 31_200, 58], ['Kai', 38_900, 60], ['Mo', 44_000, 61], ['Rin', 47_500, 63], ['Lu', 52_300, 64], ['Ash', 52_300, 66],
  ['Bo', 58_100, 70], ['Cy', 61_000, 72], ['Dee', 66_400, 75], ['Eli', 79_000, 80]
];

export const createDailyStubServer = (options: DailyStubOptions = {}): DailyStubServer => {
  const now = options.now ?? (() => Date.now());
  const preset = options.preset ?? 'fresh';
  if (options.sizeLadder) applyDailySizePreviewLadder(DAILY_MODE_SIZE_BY_WEEKDAY, options.sizeLadder);
  const day = dailyDateKeyForInstant(now());
  const tries: StubTry[] = [];
  let spendable = preset === 'poor' ? 3 : 40;
  let spent = 0;
  let coinsPaid = false;
  // Failing presets, one per reason screen (DEV checks in a real browser): `absent` ("not open yet") and `guest` ("Sign in to
  // play the Daily") mirror the options; `session` refuses the account (28000, "Your session ended"); `offline` drops the
  // first read ("Can't reach the daily maze"); `resend` drops the first finish ("Send again").
  let drops = preset === 'offline' ? 1 : 0;
  const isAbsent = options.absent === true || preset === 'absent';
  const isGuest = options.guest === true || preset === 'guest';
  const isSessionEnded = preset === 'session';
  let submitDrops = preset === 'resend' ? 1 : 0;
  // Unranked finishers (live audit 2026-12-26), each an ended day like `ended`: `unranked` has a username but is not
  // rank-eligible (a new or unconfirmed account), `nameless` has no username. The server lists neither and sends no rank.
  const hasUsername = preset !== 'nameless';
  const rankEligible = preset !== 'unranked' && preset !== 'nameless';
  const bought = new Map<string, number>();
  const retryIds: string[] = [];

  const ended = (tryNo: number, serverMs: number, moves: number): StubTry => {
    const startedAtMs = now() - serverMs - 60_000;
    return { deadlineMs: startedAtMs + DAILY_STUB_TRY_MS, moves, serverMs, startedAtMs, status: 'finished', tryNo };
  };
  if (preset === 'ended' || preset === 'poor' || preset === 'unranked' || preset === 'nameless') tries.push(ended(1, 52_300, 64));
  if (preset === 'best') tries.push(ended(1, 29_800, 57));
  if (preset === 'cap') {
    tries.push(ended(1, 61_000, 70), ended(2, 55_400, 66), { ...ended(3, 0, 0), moves: null, serverMs: null, status: 'rejected' }, ended(4, 49_900, 64));
    coinsPaid = true;
    spent = DAILY_RETRY_COST_COINS * DAILY_MAX_PAID_RETRIES;
  }
  if (tries.length > 0) coinsPaid = true;

  const current = (): StubTry | null => tries[tries.length - 1] ?? null;
  const best = (): StubTry | null => tries
    .filter((t) => t.status === 'finished' && t.serverMs !== null)
    .sort((a, b) => (a.serverMs! - b.serverMs!) || ((a.moves ?? 0) - (b.moves ?? 0)))[0] ?? null;
  const dayStatus = (): string => (best() ? 'finished' : current()?.status ?? 'none');
  const retriesLeft = (): number => Math.max(0, DAILY_MAX_TRIES_PER_DAY - Math.max(1, tries.length));
  const tryAnswer = (t: StubTry): Record<string, unknown> => ({
    day,
    deadline: iso(t.deadlineMs),
    mazeVersion: DAILY_SERVER_MAZE_VERSION,
    retriesLeft: retriesLeft(),
    retryCost: DAILY_RETRY_COST_COINS,
    salt: DAILY_STUB_SALT,
    serverNow: iso(now()),
    startedAt: iso(t.startedAtMs),
    triesUsed: tries.length,
    tryNo: t.tryNo,
    tryStatus: t.status
  });
  const newTry = (): StubTry => {
    const t: StubTry = { deadlineMs: now() + DAILY_STUB_TRY_MS, moves: null, serverMs: null, startedAtMs: now(), status: 'started', tryNo: tries.length + 1 };
    tries.push(t);
    return t;
  };
  /**
   * The salt of the try the player would get next, announced with the state (the salt-early proposal): the running try's own
   * salt, the free first try when none exists, or the next paid retry while one can be bought. Nothing starts, nothing is spent.
   */
  const nextTry = (): { tryNo: number; salt: string } | null => {
    const t = current();
    if (t === null) return { salt: DAILY_STUB_SALT, tryNo: 1 };
    if (t.status === 'started') return { salt: DAILY_STUB_SALT, tryNo: t.tryNo };
    if (tries.length >= DAILY_MAX_TRIES_PER_DAY || spendable < DAILY_RETRY_COST_COINS) return null;
    return { salt: DAILY_STUB_SALT, tryNo: tries.length + 1 };
  };
  const rankOf = (ms: number): number => 1 + OTHERS.filter(([, other]) => other < ms).length;

  const rpcError = (code: string | undefined, text: string): NonNullable<DailyRpcResult['error']> => ({ code, message: text });
  const absent: DailyRpcResult = { data: null, error: rpcError('PGRST202', 'Could not find the function') };
  const drop = (): boolean => {
    if (drops <= 0) return false;
    drops -= 1;
    return true;
  };

  const rpc: DailyServerTransport['rpc'] = async (name, args) => {
    if (isAbsent) return absent;
    if (drop()) return { data: null, error: rpcError(undefined, 'request-failed') };
    if (name !== 'mazer_daily_leaderboard_v1' && (isSessionEnded || args.p_expected_user_id !== DAILY_STUB_USER_ID)) {
      return { data: null, error: rpcError('28000', 'account mismatch') };
    }
    if ((name === 'mazer_daily_start_v1' || name === 'mazer_daily_retry_v1') && args.p_day !== day) {
      return { data: { ok: false, reason: 'wrong-day', retriesLeft: retriesLeft(), retryCost: DAILY_RETRY_COST_COINS, serverNow: iso(now()), spendable, today: day }, error: null };
    }
    if (name === 'mazer_daily_start_v1') {
      const t = current() ?? newTry();
      return { data: { ...tryAnswer(t), firstTry: t.tryNo === 1, ok: true, status: dayStatus() }, error: null };
    }
    if (name === 'mazer_daily_retry_v1') {
      const id = args.p_request_id;
      if (typeof id !== 'string') return { data: null, error: rpcError('22023', 'request id') };
      retryIds.push(id);
      const replay = bought.get(id);
      if (replay !== undefined) {
        const t = tries.find((x) => x.tryNo === replay)!;
        return { data: { ...tryAnswer(t), ok: true, replayed: true, spendable, spent: DAILY_RETRY_COST_COINS }, error: null };
      }
      const refuse = (reason: string): DailyRpcResult => ({ data: { ok: false, reason, retriesLeft: retriesLeft(), retryCost: DAILY_RETRY_COST_COINS, spendable }, error: null });
      if (tries.length === 0) return refuse('no-first-try');
      if (tries.length >= DAILY_MAX_TRIES_PER_DAY) return refuse('retry-cap');
      if (spendable < DAILY_RETRY_COST_COINS) return refuse('not-enough-coins');
      const running = current();
      if (running && running.status === 'started') running.status = 'rejected';
      spendable -= DAILY_RETRY_COST_COINS;
      spent += DAILY_RETRY_COST_COINS;
      const t = newTry();
      bought.set(id, t.tryNo);
      return { data: { ...tryAnswer(t), ok: true, replayed: false, spendable, spent: DAILY_RETRY_COST_COINS }, error: null };
    }
    if (name === 'mazer_daily_state_v1') {
      const t = current();
      const b = best();
      return {
        data: {
          coinsSpent: spent,
          coinsTotal: spendable + spent,
          nextTry: nextTry(),
          retriesLeft: retriesLeft(),
          retryCost: DAILY_RETRY_COST_COINS,
          serverNow: iso(now()),
          spendable,
          streak: tries.length > 0 ? DAILY_STUB_STREAK_DAYS : DAILY_STUB_STREAK_DAYS - 1,
          today: day,
          todayMoves: b?.moves ?? null,
          todayRejectReason: t?.status === 'rejected' ? 'abandoned' : null,
          todayServerMs: b?.serverMs ?? null,
          todayStatus: dayStatus(),
          todayTryNo: t?.tryNo ?? null,
          todayTryStatus: t?.status ?? null,
          triesUsed: tries.length
        },
        error: null
      };
    }
    const b = best();
    const listed = b !== null && rankEligible;
    return {
      data: {
        day,
        final: false,
        finishers: OTHERS.length + (listed ? 1 : 0),
        self: b ? { hasUsername, moves: b.moves, rank: listed ? rankOf(b.serverMs!) : null, rankEligible, serverMs: b.serverMs, status: 'finished', triesUsed: tries.length } : null,
        // The contract: today is never settled (only closed days freeze), so the result screen shows a live rank.
        settled: false,
        top: []
      },
      error: null
    };
  };

  const submit = async (body: DailySubmitBody): Promise<DailySubmitResult> => {
    if (isAbsent) return { data: null, status: 404 };
    if (submitDrops > 0) {
      submitDrops -= 1;
      return { data: null, status: null };
    }
    if (drop()) return { data: null, status: null };
    const t = current();
    if (!t || t.status !== 'started') return { data: { ok: false, reason: 'no-attempt' }, status: 409 };
    if (body.tryNo !== undefined && body.tryNo !== t.tryNo) return { data: { ok: false, reason: 'stale-try' }, status: 409 };
    if (body.moves.length === 0) return { data: { ok: false, reason: 'empty', tryKept: true }, status: 422 };
    // The Mazer Generator contract: the finish carries the fingerprint and size of the maze that was played. The fake server
    // only checks their shape; the real server re-derives the maze from the day and the device shape (docs/ops/sql-proposals/mazer-generator-server-20261230/).
    if (body.contract === MAZER_SUBMIT_CONTRACT && (!/^[0-9a-f]{32}$/.test(body.fingerprint) || !(body.width! > 0) || !(body.height! > 0))) {
      return { data: { ok: false, reason: 'fingerprint', tryKept: true }, status: 422 };
    }
    if (options.verify === true && body.contract === MAZER_SUBMIT_CONTRACT) {
      const verdict = verifyMazerSubmission({
        clientFingerprint: body.fingerprint,
        config: DAILY_MODE_CONFIG,
        key: { day, salt: DAILY_STUB_SALT, tryNo: t.tryNo },
        moves: body.moves,
        shape: body.shape
      });
      if (verdict.kind === 'client-fault') return { data: { ok: false, reason: verdict.reason, tryKept: true }, status: 422 };
      if (verdict.kind === 'rejected') {
        t.status = 'rejected';
        t.serverMs = Math.max(1, Math.round(body.clientMs));
        const kept = best();
        return {
          data: {
            bestMoves: kept?.moves ?? null, bestServerMs: kept?.serverMs ?? null, bestTryNo: kept?.tryNo ?? null,
            coinsFinish: 0, coinsStreak: 0, dayStatus: kept === null ? 'rejected' : 'finished', improved: false, moves: null, ok: true,
            rankEligible, rejectReason: verdict.reason, serverMs: t.serverMs, status: 'rejected', streak: 0, switchLit: null, tryNo: t.tryNo
          },
          status: 200
        };
      }
    }
    const before = best();
    t.status = 'finished';
    t.serverMs = Math.max(1, Math.round(body.clientMs));
    t.moves = body.moves.length;
    const after = best()!;
    const firstFinish = !coinsPaid;
    coinsPaid = true;
    // Like the live record answer (mazer_daily_record_v1 reads coins_finish / coins_streak off the DAY row), every finished
    // try reports the day's coins, not what this try paid: the coins are credited once, on the day's first finish.
    const coinsFinish = dailyFinishCoins();
    const coinsStreak = dailyStreakCoins(DAILY_STUB_STREAK_DAYS);
    if (firstFinish) spendable += coinsFinish + coinsStreak;
    return {
      data: {
        bestMoves: after.moves,
        bestServerMs: after.serverMs,
        bestTryNo: after.tryNo,
        coinsFinish,
        coinsStreak,
        dayStatus: 'finished',
        improved: before === null || after.tryNo === t.tryNo,
        moves: t.moves,
        ok: true,
        rankEligible,
        rejectReason: null,
        serverMs: t.serverMs,
        status: 'finished',
        streak: DAILY_STUB_STREAK_DAYS,
        switchLit: true,
        tryNo: t.tryNo
      },
      status: 200
    };
  };

  return {
    dropNext: (count) => {
      drops = count;
    },
    retryIds,
    rpc,
    spentTotal: () => spent,
    submit,
    userId: async () => (isGuest ? null : DAILY_STUB_USER_ID)
  };
};
