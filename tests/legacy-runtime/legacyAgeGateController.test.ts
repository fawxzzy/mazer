import { describe, expect, it, vi } from 'vitest';
import { createAgeGatePreviewTransport, createLegacyAgeGateController } from '../../src/legacy-runtime/legacyAgeGateController';
import { LEGACY_AGE_CONFIRM_RPC, LEGACY_AGE_STATE_RPC, type LegacyAccountSyncRpcResult, type LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport';
import type { AgeGateMountHandle, AgeGateMountOptions } from '../../src/ui/ageGate/ageGateMount';
import type { AgeGateMode } from '../../src/legacy-runtime/legacyAgeGateFlag';

const USER = '22222222-2222-4222-8222-222222222222';
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const state = (confirmed: boolean) => ({ confirmed, confirmedAt: null, confirmedMinimumAge: confirmed ? 13 : null, minimumAge: 13, policyVersion: confirmed ? 1 : null });

const harness = (options: { mode?: AgeGateMode; answer?: (name: string) => LegacyAccountSyncRpcResult; loadFails?: boolean } = {}) => {
  const mounted: AgeGateMountOptions[] = [];
  const closes = vi.fn();
  const rpc = vi.fn(async (name: string) => (options.answer ?? (() => ({ data: state(false), error: null })))(name));
  const loadMount = vi.fn(async () => {
    if (options.loadFails) throw new Error('chunk failed');
    return {
      mountAgeGate: (o: AgeGateMountOptions): AgeGateMountHandle => {
        mounted.push(o);
        let closed = false;
        return { close: () => { if (!closed) { closed = true; o.onClose('later'); } }, isClosed: () => closed, root: {} as HTMLElement, scrim: {} as HTMLElement };
      }
    };
  });
  const onClosed = vi.fn();
  const controller = createLegacyAgeGateController({
    loadMount,
    mode: () => options.mode ?? 'live',
    onClosed,
    transportFactory: () => ({ rpc } as unknown as LegacyAccountSyncTransport)
  });
  return { closes, controller, loadMount, mounted, onClosed, rpc };
};

describe('age check sheet launcher', () => {
  it('opens once for a signed-in account that is not confirmed, and isOpen is true only while the sheet shows', async () => {
    const h = harness();
    h.controller.maybeAsk({ userId: USER });
    expect(h.controller.isOpen()).toBe(false);
    await flush();
    expect(h.rpc).toHaveBeenCalledWith(LEGACY_AGE_STATE_RPC, { p_expected_user_id: USER });
    expect(h.mounted).toHaveLength(1);
    expect(h.controller.isOpen()).toBe(true);
    h.mounted[0].onClose('later');
    expect(h.controller.isOpen()).toBe(false);
    expect(h.onClosed).toHaveBeenCalled();
  });

  it('asks once per session per account: a second leaderboard open does not ask again, Not now included', async () => {
    const h = harness();
    h.controller.maybeAsk({ userId: USER });
    await flush();
    h.mounted[0].onClose('later');
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.mounted).toHaveLength(1);
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it('signed out, a guest, a Level Preview or the fixture (userId null) never asks and sends nothing', async () => {
    const h = harness();
    h.controller.maybeAsk({ userId: null });
    await flush();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.mounted).toHaveLength(0);
  });

  it('flag off (?ageGate=off): silent, no request, nothing loaded', async () => {
    const h = harness({ mode: 'off' });
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.loadMount).not.toHaveBeenCalled();
  });

  it('the SQL not applied (function missing): no sheet, no error, and the account is not asked again this session', async () => {
    const h = harness({ answer: () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }) });
    h.controller.maybeAsk({ userId: USER });
    await flush();
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.mounted).toHaveLength(0);
    expect(h.loadMount).not.toHaveBeenCalled();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.controller.isOpen()).toBe(false);
  });

  it('already confirmed: silent', async () => {
    const h = harness({ answer: () => ({ data: state(true), error: null }) });
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.mounted).toHaveLength(0);
  });

  it('a network error is unknown: no sheet now, and the next leaderboard open tries again', async () => {
    let calls = 0;
    const h = harness({ answer: () => (++calls === 1 ? { data: null, error: { code: '500', message: 'x' } } : { data: state(false), error: null }) });
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.mounted).toHaveLength(0);
    h.controller.maybeAsk({ userId: USER });
    await flush();
    expect(h.mounted).toHaveLength(1);
  });

  it('a chunk that fails to load is silent and never throws', async () => {
    const h = harness({ loadFails: true });
    expect(() => h.controller.maybeAsk({ userId: USER })).not.toThrow();
    await flush();
    expect(h.controller.isOpen()).toBe(false);
    expect(h.mounted).toHaveLength(0);
  });

  it('the Continue tap goes to the confirm RPC with the account id', async () => {
    const h = harness({ answer: (name) => ({ data: state(name === LEGACY_AGE_CONFIRM_RPC), error: null }) });
    h.controller.maybeAsk({ userId: USER });
    await flush();
    await expect(h.mounted[0].confirm()).resolves.toBe('confirmed');
    expect(h.rpc).toHaveBeenCalledWith(LEGACY_AGE_CONFIRM_RPC, { p_expected_user_id: USER, p_policy_version: 1 });
  });

  it('destroy closes an open sheet, and a destroyed controller does not ask', async () => {
    const h = harness();
    h.controller.maybeAsk({ userId: USER });
    await flush();
    h.controller.destroy();
    expect(h.controller.isOpen()).toBe(false);
    const asked = h.rpc.mock.calls.length;
    h.controller.maybeAsk({ userId: '33333333-3333-4333-8333-333333333333' });
    await flush();
    expect(h.rpc.mock.calls.length).toBe(asked);
  });

  it('preview mode asks without an account, using the built-in fake server (nothing leaves the page)', async () => {
    const h = harness({ mode: 'preview' });
    h.controller.maybeAsk({ userId: null });
    await flush();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.mounted).toHaveLength(1);
    await expect(h.mounted[0].confirm()).resolves.toBe('confirmed');
    expect(h.rpc).not.toHaveBeenCalled();
    const fake = createAgeGatePreviewTransport();
    await expect(fake.rpc(LEGACY_AGE_STATE_RPC, {})).resolves.toMatchObject({ data: { confirmed: false }, error: null });
    await expect(fake.rpc(LEGACY_AGE_CONFIRM_RPC, {})).resolves.toMatchObject({ data: { confirmed: true }, error: null });
  });
});
