import { describe, expect, it, vi } from 'vitest';
import { createDailyStubServer } from '../../src/legacy-runtime/dailyStubServer';
import { openDailyLab } from '../../src/legacy-runtime/legacyDailyLabHost';
import type { DailyLabMountHandle, DailyLabMountOptions } from '../../src/ui/daily/dailyLabMount';

// Lane DAILY-CLIENT (2026-12-20): the daily lab host hands the mount a server session ONLY when the `dailyServer` flag is
// on. Off (the build default) means no session and no transport load: the sample screen exactly as before.
const fakeMount = () => {
  const calls: DailyLabMountOptions[] = [];
  let handle: DailyLabMountHandle | null = null;
  const loadMount = async () => ({
    mountDailyLab: (options: DailyLabMountOptions): DailyLabMountHandle => {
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

  it('a transport that fails to load falls back to the sample screen', async () => {
    const m = fakeMount();
    await openDailyLab({ loadMount: m.loadMount, loadTransport: async () => { throw new Error('chunk'); }, serverFlag: { mode: 'live', preset: 'fresh' } });
    expect(m.calls[0]!.server).toBeUndefined();
    m.close();
  });
});
