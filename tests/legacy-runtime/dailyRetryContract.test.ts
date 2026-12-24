import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DAILY_ENTER_LABEL,
  DAILY_LEADERBOARD_RPC,
  DAILY_MAX_PAID_RETRIES,
  DAILY_MAX_TRIES_PER_DAY,
  DAILY_RETRY_COST_COINS,
  DAILY_RETRY_COST_TAG,
  DAILY_RETRY_REFUSALS,
  DAILY_RETRY_RPC,
  DAILY_SERVER_MAZE_VERSION,
  DAILY_START_RPC,
  DAILY_STATE_RPC,
  DAILY_SUBMIT_FUNCTION,
  DAILY_TRY_AGAIN_LABEL
} from '../../src/legacy-runtime/dailyRetryContract';

// Lane DAILY-CLIENT (2026-12-20): the client's retry numbers and names are the server contract's. The client copy of the
// constants file is pinned here; once the server lane's canonical file is on this branch, it must match too.
const root = resolve(__dirname, '../..');
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as Record<string, unknown>;
const COPY = 'tests/fixtures/daily-maze-retry-contract.client-copy.v1.json';
const CANONICAL = 'tests/fixtures/daily-maze-retry-contract.v1.json';

const clientValues = {
  maxPaidRetries: DAILY_MAX_PAID_RETRIES,
  maxTriesPerDay: DAILY_MAX_TRIES_PER_DAY,
  mazeVersion: DAILY_SERVER_MAZE_VERSION,
  refusals: [...DAILY_RETRY_REFUSALS],
  retryCostCoins: DAILY_RETRY_COST_COINS,
  rpcs: { leaderboard: DAILY_LEADERBOARD_RPC, retry: DAILY_RETRY_RPC, start: DAILY_START_RPC, state: DAILY_STATE_RPC },
  schema: 'mazer.daily-maze-retry-contract.v1',
  submitFunction: DAILY_SUBMIT_FUNCTION,
  ui: { costTag: DAILY_RETRY_COST_TAG, enter: DAILY_ENTER_LABEL, tryAgain: DAILY_TRY_AGAIN_LABEL }
};

const withoutNote = (o: Record<string, unknown>): Record<string, unknown> => {
  const { note: _note, ...rest } = o;
  return rest;
};

describe('daily retry contract (client copy)', () => {
  it('the constants equal the client copy of the contract file', () => {
    expect(withoutNote(read(COPY))).toEqual(clientValues);
  });

  it('the canonical server file, when present, says the same', () => {
    if (!existsSync(resolve(root, CANONICAL))) return;
    expect(withoutNote(read(CANONICAL))).toEqual(withoutNote(read(COPY)));
  });

  it('a day is one free try plus the paid retries, and the cost tag is the cost', () => {
    expect(DAILY_MAX_TRIES_PER_DAY).toBe(1 + DAILY_MAX_PAID_RETRIES);
    expect(DAILY_RETRY_COST_TAG).toBe(`-${DAILY_RETRY_COST_COINS}`);
  });
});
