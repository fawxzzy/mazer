import { describe, expect, it, vi } from 'vitest';
import {
  LEGACY_AGE_POLICY_VERSION,
  createLegacyAgeConfirmSync,
  parseLegacyAgeConfirmationState
} from '../../src/legacy-runtime/legacyAgeConfirmSync';
import {
  LEGACY_AGE_CONFIRM_RPC,
  LEGACY_AGE_STATE_RPC,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';

const USER = '11111111-1111-4111-8111-111111111111';
const state = (confirmed: boolean) => ({ confirmed, confirmedAt: null, confirmedMinimumAge: confirmed ? 13 : null, minimumAge: 13, policyVersion: confirmed ? 1 : null });
const transport = (answer: (name: string) => LegacyAccountSyncRpcResult | Promise<LegacyAccountSyncRpcResult>) => {
  const rpc = vi.fn(async (name: string) => answer(name));
  return { rpc, transport: { rpc } as unknown as LegacyAccountSyncTransport };
};
const fail = (code: string, message = 'x'): LegacyAccountSyncRpcResult => ({ data: null, error: { code, message } });

describe('age confirmation: state parsing', () => {
  it('reads only the exact shape', () => {
    expect(parseLegacyAgeConfirmationState(state(false))).toEqual({ confirmed: false, policyVersion: null });
    expect(parseLegacyAgeConfirmationState(state(true))).toEqual({ confirmed: true, policyVersion: 1 });
    for (const bad of [null, 'x', [], {}, { ...state(true), minimumAge: 16 }, { ...state(true), confirmed: 'yes' }, { ...state(true), policyVersion: 0 }, { ...state(true), policyVersion: 1001 }, { ...state(true), policyVersion: 1.5 }]) {
      expect(parseLegacyAgeConfirmationState(bad)).toBeNull();
    }
  });
});

describe('age confirmation: capability probe', () => {
  it('not confirmed asks; confirmed does not', async () => {
    const asks = transport(() => ({ data: state(false), error: null }));
    expect(await createLegacyAgeConfirmSync({ transport: asks.transport, userId: USER }).probe()).toBe('needs-confirm');
    expect(asks.rpc).toHaveBeenCalledWith(LEGACY_AGE_STATE_RPC, { p_expected_user_id: USER });
    const done = transport(() => ({ data: state(true), error: null }));
    expect(await createLegacyAgeConfirmSync({ transport: done.transport, userId: USER }).probe()).toBe('confirmed');
  });

  it('a missing function, account mismatch or payload refusal is unavailable and stops the session', async () => {
    for (const [code, stoppedBy] of [['PGRST202', 'unavailable'], ['42883', 'unavailable'], ['28000', 'account'], ['22023', 'payload']] as const) {
      const t = transport(() => fail(code));
      const sync = createLegacyAgeConfirmSync({ transport: t.transport, userId: USER });
      expect(await sync.probe(), code).toBe('unavailable');
      expect(sync.stoppedBy, code).toBe(stoppedBy);
      expect(await sync.probe(), code).toBe('unavailable');
      expect(await sync.confirm(), code).toBe('unavailable');
      expect(t.rpc, `${code} is asked once`).toHaveBeenCalledTimes(1);
    }
  });

  it('a network or server error is unknown (no sheet on a guess) and the next ask tries again', async () => {
    let calls = 0;
    const t = transport(() => (++calls === 1 ? fail('500') : { data: state(false), error: null }));
    const sync = createLegacyAgeConfirmSync({ transport: t.transport, userId: USER });
    expect(await sync.probe()).toBe('unknown');
    expect(sync.stoppedBy).toBeNull();
    expect(await sync.probe()).toBe('needs-confirm');
  });

  it('a throw or a malformed answer is unknown, never a sheet', async () => {
    const thrown = transport(() => { throw new Error('offline'); });
    expect(await createLegacyAgeConfirmSync({ transport: thrown.transport, userId: USER }).probe()).toBe('unknown');
    const odd = transport(() => ({ data: { confirmed: false }, error: null }));
    expect(await createLegacyAgeConfirmSync({ transport: odd.transport, userId: USER }).probe()).toBe('unknown');
  });
});

describe('age confirmation: the tap', () => {
  it('sends the account id and the policy version, once, and reports confirmed', async () => {
    const t = transport(() => ({ data: state(true), error: null }));
    const sync = createLegacyAgeConfirmSync({ transport: t.transport, userId: USER });
    expect(await sync.confirm()).toBe('confirmed');
    expect(t.rpc).toHaveBeenCalledTimes(1);
    expect(t.rpc).toHaveBeenCalledWith(LEGACY_AGE_CONFIRM_RPC, { p_expected_user_id: USER, p_policy_version: LEGACY_AGE_POLICY_VERSION });
    // Nothing about a birth date or an age reaches the server.
    expect(JSON.stringify(t.rpc.mock.calls)).not.toMatch(/birth|month|year|dob/i);
  });

  it('a failure is failed (calm retry by the player), never retried on its own', async () => {
    const t = transport(() => fail('500'));
    const sync = createLegacyAgeConfirmSync({ transport: t.transport, userId: USER });
    expect(await sync.confirm()).toBe('failed');
    expect(t.rpc).toHaveBeenCalledTimes(1);
    expect(sync.stoppedBy).toBeNull();
    const thrown = transport(() => { throw new Error('offline'); });
    expect(await createLegacyAgeConfirmSync({ transport: thrown.transport, userId: USER }).confirm()).toBe('failed');
    const unconfirmed = transport(() => ({ data: state(false), error: null }));
    expect(await createLegacyAgeConfirmSync({ transport: unconfirmed.transport, userId: USER }).confirm()).toBe('failed');
  });

  it('a second tap while one is in flight does not send a second call', async () => {
    let release: (value: LegacyAccountSyncRpcResult) => void = () => undefined;
    const t = transport(() => new Promise<LegacyAccountSyncRpcResult>((resolve) => { release = resolve; }));
    const sync = createLegacyAgeConfirmSync({ transport: t.transport, userId: USER });
    const first = sync.confirm();
    expect(await sync.confirm()).toBe('failed');
    release({ data: state(true), error: null });
    expect(await first).toBe('confirmed');
    expect(t.rpc).toHaveBeenCalledTimes(1);
  });
});
