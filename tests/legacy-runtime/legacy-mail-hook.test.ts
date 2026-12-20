import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMenuMailHook } from '../../src/legacy-runtime/legacyMailHook';
import { buildLegacyMenuRows, resolveLegacyMenuRowIds } from '../../src/legacy-runtime/legacyMenuRows';
import { resetMailClearedMemory, addMailCleared } from '../../src/ui/mail/mailClearedStorage';
import { readMailSeen, resetMailSeenMemory, writeMailSeen } from '../../src/ui/mail/mailSeenStorage';
import type { MailUpdateEntry } from '../../src/ui/mail/mailTypes';
import type { MailMountOptions } from '../../src/ui/mail/mailMount';

const upd = (id: string, notable = false): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: 'h', lines: ['l'], ...(notable ? { notable: true } : {}) });
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

beforeEach(() => { resetMailClearedMemory(); resetMailSeenMemory(); });

describe('menu mail hook', () => {
  it('is calm until the lazily loaded catalog says something is unread, then raises onChanged', async () => {
    const onChanged = vi.fn();
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: async () => [upd('2026-12-08-a')], onChanged });
    expect(hook.row()).toEqual({ unread: false });
    expect(hook.symbol()).toBe(false);
    hook.activate();
    await flush();
    expect(hook.row()).toEqual({ unread: true });
    expect(hook.symbol()).toBe(true);
    expect(onChanged).toHaveBeenCalled();
  });

  it('a catalog that fails to load is caught: no symbol, no throw', async () => {
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: () => Promise.reject(new Error('offline')), onChanged: vi.fn() });
    expect(() => hook.activate()).not.toThrow();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });
  });

  it('a cleared update never counts as unread', async () => {
    addMailCleared('acct', ['2026-12-08-a']);
    const hook = createMenuMailHook({ getScope: () => 'acct', loadCatalog: async () => [upd('2026-12-08-a')], onChanged: vi.fn() });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(false);
  });

  it('pulses once for a notable update, and never under reduced motion', async () => {
    const make = (reduced: boolean) => createMenuMailHook({ getScope: () => null, loadCatalog: async () => [upd('2026-12-08-a', true)], onChanged: vi.fn(), prefersReducedMotion: () => reduced });
    const calm = make(true);
    calm.activate();
    await flush();
    expect(calm.pulseStart(1000)).toBeNull();
    expect(readMailSeen(null).updatePulsedThrough ?? null).toBeNull();

    const hook = make(false);
    hook.activate();
    await flush();
    expect(hook.pulseStart(1000)).toBe(1000);
    expect(hook.pulseStart(1500)).toBe(1000);
    expect(readMailSeen(null).updatePulsedThrough).toBe('2026-12-08-a');
    const later = make(false);
    later.activate();
    await flush();
    expect(later.pulseStart(9000)).toBeNull();
  });

  it('opens the sheet through the lazy mount and recomputes when it closes', async () => {
    const close = vi.fn();
    let onClose: () => void = () => undefined;
    const loadMount = vi.fn(async () => ({ mountMailSheet: (o: MailMountOptions) => { onClose = () => o.onClose('close'); return { close, isClosed: () => false, scrim: {} as HTMLElement, sheet: {} as never }; } }));
    const hook = createMenuMailHook({ getScope: () => null, loadCatalog: async () => [], loadMount, onChanged: vi.fn() });
    expect(hook.open()).toBe(true);
    expect(hook.open()).toBe(false);
    await flush();
    expect(hook.isOpen()).toBe(true);
    onClose();
    expect(hook.isOpen()).toBe(false);
    hook.destroy();
  });
});

describe('menu mail hook: the shared sheet shell (Zac 2026-12-20)', () => {
  const shellHooks = (onBack: () => void) => ({
    accent: 0x62d9d0,
    onBack,
    readHeaderControl: () => ({ height: 40, left: 334, top: 12, width: 40 }),
    readSafeArea: () => ({ bottom: 0, top: 0 }),
    readViewport: () => ({ height: 844, width: 390 })
  });
  const setup = (getShell?: () => ReturnType<typeof shellHooks> | undefined) => {
    const mounted: MailMountOptions[] = [];
    const order: string[] = [];
    const loadMount = async () => ({ mountMailSheet: (o: MailMountOptions) => { mounted.push(o); return { close: vi.fn(), isClosed: () => false, scrim: {} as HTMLElement, sheet: {} as never }; } });
    const hook = createMenuMailHook({ getScope: () => null, getShell, loadCatalog: async () => [], loadMount, onChanged: () => { order.push('changed'); } });
    return { hook, mounted, order };
  };

  it('hands the mount the shell (accent and the frame as CSS variables) and runs onBack once, after onChanged, on a back close', async () => {
    const order: string[] = [];
    const onBack = vi.fn(() => { order.push('back'); });
    const { hook, mounted, order: changes } = setup(() => shellHooks(onBack));
    hook.open();
    await flush();
    const options = mounted[0]!;
    expect(options.shell?.accent).toBe(0x62d9d0);
    const vars = options.shell!.resolveCssVars();
    expect(Object.keys(vars)).toEqual(expect.arrayContaining(['--mazer-sheet-left', '--mazer-sheet-top', '--mazer-sheet-width', '--mazer-sheet-exit-size']));
    changes.length = 0;
    options.onClose('back');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(changes).toContain('changed');
    expect(hook.isOpen()).toBe(false);
    options.onClose('back');
    expect(onBack).toHaveBeenCalledTimes(1);
    hook.destroy();
  });

  it('a plain close, a scene shutdown and a missing shell never run onBack (the centred modal stays as it was)', async () => {
    const onBack = vi.fn();
    const plain = setup(() => shellHooks(onBack));
    plain.hook.open();
    await flush();
    plain.mounted[0]!.onClose('close');
    expect(onBack).not.toHaveBeenCalled();

    const shutdown = setup(() => shellHooks(onBack));
    shutdown.hook.open();
    await flush();
    shutdown.hook.destroy();
    shutdown.mounted[0]!.onClose('back');
    expect(onBack).not.toHaveBeenCalled();

    const bare = setup();
    bare.hook.open();
    await flush();
    expect(bare.mounted[0]!.shell).toBeUndefined();
    bare.mounted[0]!.onClose('back');
    expect(bare.hook.isOpen()).toBe(false);
  });

  it('a throwing shell reader falls back to the centred modal', async () => {
    const { hook, mounted } = setup(() => { throw new Error('layout not ready'); });
    hook.open();
    await flush();
    expect(mounted[0]!.shell).toBeUndefined();
    hook.destroy();
  });
});

describe('Mail row in the main dropdown', () => {
  const base = { soundEnabled: true };
  it('sits on the bare main dropdown only, under Update ready', () => {
    expect(resolveLegacyMenuRowIds('main', base)).not.toContain('mail');
    expect(resolveLegacyMenuRowIds('main', { ...base, mailRow: { unread: false } })).toContain('mail');
    expect(resolveLegacyMenuRowIds('play', { ...base, mailRow: { unread: true } })).not.toContain('mail');
    const ids = resolveLegacyMenuRowIds('main', { ...base, mailRow: { unread: true }, updateReady: true });
    expect(ids[0]).toBe('update');
    expect(ids[1]).toBe('mail');
  });

  it('carries the unread flag on the built row', () => {
    const rows = buildLegacyMenuRows('main', { ...base, mailRow: { unread: true } });
    expect(rows.find((r) => r.id === 'mail')).toMatchObject({ label: 'Mail', mail: { unread: true } });
  });
});

describe('menu mail hook: a sign-in or sign-out after create', () => {
  it('recomputes the envelope and Mail row when getScope changes, with no scene create and no sheet close, and back', async () => {
    // Guest has read it; the signed-in account has not.
    writeMailSeen(null, { updatesSeenThrough: '2026-12-08-a' });
    let scope: string | null = null;
    const onChanged = vi.fn();
    const hook = createMenuMailHook({ getScope: () => scope, loadCatalog: async () => [upd('2026-12-08-a')], onChanged });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });

    scope = 'acct-1';
    hook.row(); // the Menu asks again on its next frame; this is what notices the new account
    await flush();
    expect(hook.symbol()).toBe(true);
    expect(hook.row()).toEqual({ unread: true });
    expect(onChanged).toHaveBeenCalled();
    expect(hook.isOpen()).toBe(false);

    scope = null;
    hook.symbol();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(hook.row()).toEqual({ unread: false });
  });
});
