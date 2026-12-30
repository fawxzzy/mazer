import { describe, expect, it, vi } from 'vitest';
import { createDailyStubServer } from '../../src/legacy-runtime/dailyStubServer';
import { DAILY_LAB_BUILD_DEFAULT } from '../../src/legacy-runtime/legacyDailyLab';
import { DAILY_SERVER_ACCEPTS_MAZER_GENERATOR } from '../../src/legacy-runtime/dailyRetryContract';
import { applyDailyLabToModeSelectItems, openDailyLab, resetDailyRedoServer, startDailyRedoGameTry } from '../../src/legacy-runtime/legacyDailyLabHost';
import type { LegacyModeSelectItem } from '../../src/legacy-runtime/legacyModeSelectPlan';
import type { DailyUnavailableMountHandle, DailyUnavailableMountOptions } from '../../src/ui/daily/dailyUnavailableMount';

// Lane DAILY-CLIENT (2026-12-20): the daily host hands the fallback layer a server session ONLY when the `dailyServer` flag is
// on. Off means no session and no transport load: the layer shows the calm "not open yet" reason.
const fakeMount = () => {
  const calls: DailyUnavailableMountOptions[] = [];
  let handle: DailyUnavailableMountHandle | null = null;
  const loadMount = async () => ({
    mountDailyUnavailable: (options: DailyUnavailableMountOptions): DailyUnavailableMountHandle => {
      calls.push(options);
      let closed = false;
      handle = { close: () => { closed = true; options.onClose(); }, isClosed: () => closed, layer: {} as HTMLElement };
      return handle;
    }
  });
  return { calls, close: () => handle?.close(), loadMount };
};

describe('daily lab host: the dailyServer flag', () => {
  it('flag off: no server options and the transport is never loaded', async () => {
    const m = fakeMount();
    const loadTransport = vi.fn();
    expect(await openDailyLab({ loadMount: m.loadMount, loadTransport, serverFlag: { mode: 'off', preset: 'fresh' } })).toBe(true);
    expect(m.calls[0]!.server).toBeUndefined();
    expect(loadTransport).not.toHaveBeenCalled();
    m.close();
  });

  it('flag on: the mount gets a session over the given transport', async () => {
    const m = fakeMount();
    const loadTransport = vi.fn(async () => createDailyStubServer({ preset: 'fresh' }));
    await openDailyLab({ loadMount: m.loadMount, loadTransport, serverFlag: { mode: 'stub', preset: 'fresh' } });
    expect(loadTransport).toHaveBeenCalledTimes(1);
    expect(m.calls[0]!.server).toMatchObject({ stub: true });
    expect(typeof m.calls[0]!.server!.session.retry).toBe('function');
    m.close();
  });

  it('a transport that fails to load falls back to the calm reason screen (no session)', async () => {
    const m = fakeMount();
    await openDailyLab({ loadMount: m.loadMount, loadTransport: async () => { throw new Error('chunk'); }, serverFlag: { mode: 'live', preset: 'fresh' } });
    expect(m.calls[0]!.server).toBeUndefined();
    m.close();
  });
});

// There is no sample data any more (the old Daily screen and its lab tools are gone): the layer is told nothing about samples
// and a guest or a flag-off load gets a sign-in and the calm reason screen.
describe('daily host: the fallback layer has no sample tools, sign-in is wired', () => {
  it('the mount options carry no sample or lab-tool setting at all', async () => {
    const m = fakeMount();
    await openDailyLab({ loadMount: m.loadMount, serverFlag: { mode: 'off', preset: 'fresh' } });
    expect(Object.keys(m.calls[0]!).sort()).toEqual(['onClose', 'signIn']);
    expect(DAILY_LAB_BUILD_DEFAULT).toBe(true);
    m.close();
  });

  it('the guest fallback (flag on, signed out) gets a sign-in', async () => {
    const m = fakeMount();
    const signIn = vi.fn(async () => null);
    await openDailyLab({ loadMount: m.loadMount, loadTransport: async () => createDailyStubServer({ guest: true, preset: 'fresh' }), serverFlag: { mode: 'stub', preset: 'guest' }, signIn });
    expect(m.calls[0]!.signIn).toBe(signIn);
    m.close();
  });

  it('without a test seam the mount still gets the app sign-in (never a missing button)', async () => {
    const m = fakeMount();
    await openDailyLab({ loadMount: m.loadMount, serverFlag: { mode: 'off', preset: 'fresh' } });
    expect(typeof m.calls[0]!.signIn).toBe('function');
    m.close();
  });
});

// The release state (Zac 2026-12-29, one Mazer Generator): the only Daily play path is the game's own play scene, so the
// selector's Daily card is playable only with flag dailyRedo on, and a LIVE server is used only once the server accepts the
// Mazer Generator contract (docs/ops/sql-proposals/mazer-generator-submit-20261229/).
describe('daily host: release state', () => {
  const items = [{ id: 'daily', playable: false, stats: [], tagline: 'soon' }] as unknown as readonly LegacyModeSelectItem[];
  it('Daily stays "Coming soon" unless the lab switch AND dailyRedo are both on', () => {
    expect(applyDailyLabToModeSelectItems(items, { enabled: true }, undefined, false)).toBe(items);
    expect(applyDailyLabToModeSelectItems(items, { enabled: false }, undefined, true)).toBe(items);
    expect(applyDailyLabToModeSelectItems(items, { enabled: true }, undefined, true)[0]!.playable).toBe(true);
  });
  it('the live server is used for the game path once the server accepts the Mazer Generator contract; the fake server always is', async () => {
    expect(DAILY_SERVER_ACCEPTS_MAZER_GENERATOR).toBe(true);
    resetDailyRedoServer();
    const live = await startDailyRedoGameTry({ loadTransport: async () => createDailyStubServer({ preset: 'fresh' }), serverFlag: { mode: 'live', preset: 'fresh' } });
    expect(live).toMatchObject({ tryNo: 1 });
    resetDailyRedoServer();
    const stub = await startDailyRedoGameTry({ loadTransport: async () => createDailyStubServer({ preset: 'fresh' }), serverFlag: { mode: 'stub', preset: 'fresh' } });
    expect(stub).toMatchObject({ tryNo: 1 });
    resetDailyRedoServer();
  });
});
