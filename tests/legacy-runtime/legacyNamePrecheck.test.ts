import { describe, expect, it, vi } from 'vitest';
import { createLegacyNamePrecheck, parseLegacyNamePrecheckAnswer } from '../../src/legacy-runtime/legacyNamePrecheck';
import { LEGACY_NAME_PRECHECK_RPC, type LegacyAccountSyncRpcResult, type LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport';
import { LEGACY_NAME_REJECTION_COPY, LEGACY_NAME_TERMS, checkLegacyUsername } from '../../src/legacy-runtime/legacyNameRules';
import { resolveSelfNameHint } from '../../src/legacy-runtime/legacyLeaderboardView';
import { LEGACY_NAME_SELF_HINT_COPY, LEGACY_PUBLIC_NAME_LINE } from '../../src/legacy-runtime/legacyMinAgeCopy';

const transport = (answer: () => LegacyAccountSyncRpcResult | Promise<LegacyAccountSyncRpcResult>) => {
  const rpc = vi.fn(async () => answer());
  return { rpc, transport: { rpc } as unknown as LegacyAccountSyncTransport };
};

describe('name precheck: local mirror first, then the server through a probe', () => {
  it('a name the local rule refuses is refused with the friendly copy and never sent', async () => {
    const t = transport(() => ({ data: { ok: true, reason: null }, error: null }));
    const precheck = createLegacyNamePrecheck({ enabled: true, transport: t.transport });
    const result = await precheck.check('a');
    expect(result).toEqual({ copy: LEGACY_NAME_REJECTION_COPY.length, ok: false, reason: 'length', source: 'local' });
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it('a clean name goes to the server, whose answer wins (the list can be newer than this build)', async () => {
    const ok = transport(() => ({ data: { ok: true, reason: null, listVersion: 1 }, error: null }));
    expect(await createLegacyNamePrecheck({ enabled: true, transport: ok.transport }).check('Zac')).toEqual({ ok: true, source: 'server' });
    expect(ok.rpc).toHaveBeenCalledWith(LEGACY_NAME_PRECHECK_RPC, { p_username: 'Zac' });
    const no = transport(() => ({ data: { ok: false, reason: 'blocked' }, error: null }));
    expect(await createLegacyNamePrecheck({ enabled: true, transport: no.transport }).check('Zac')).toEqual({
      copy: LEGACY_NAME_REJECTION_COPY.blocked, ok: false, reason: 'blocked', source: 'server'
    });
  });

  it('a missing function stops the probe: silent skip, the local answer stands, asked once', async () => {
    for (const code of ['PGRST202', '42883', '28000', '22023']) {
      const t = transport(() => ({ data: null, error: { code, message: 'x' } }));
      const precheck = createLegacyNamePrecheck({ enabled: true, transport: t.transport });
      expect(await precheck.check('Zac'), code).toEqual({ ok: true, source: 'local' });
      expect(precheck.stopped, code).toBe(true);
      expect(await precheck.check('Zac2'), code).toEqual({ ok: true, source: 'local' });
      expect(t.rpc, code).toHaveBeenCalledTimes(1);
    }
  });

  it('a network error or odd answer is no server answer this time, and the probe stays open', async () => {
    const net = transport(() => ({ data: null, error: { code: '500', message: 'x' } }));
    const precheck = createLegacyNamePrecheck({ enabled: true, transport: net.transport });
    expect(await precheck.check('Zac')).toEqual({ ok: true, source: 'local' });
    expect(precheck.stopped).toBe(false);
    const thrown = transport(() => { throw new Error('offline'); });
    expect(await createLegacyNamePrecheck({ enabled: true, transport: thrown.transport }).check('Zac')).toEqual({ ok: true, source: 'local' });
    const odd = transport(() => ({ data: { ok: false, reason: 'weird' }, error: null }));
    expect(await createLegacyNamePrecheck({ enabled: true, transport: odd.transport }).check('Zac')).toEqual({ ok: true, source: 'local' });
  });

  it('off means off', async () => {
    const t = transport(() => ({ data: null, error: null }));
    expect(await createLegacyNamePrecheck({ enabled: false, transport: t.transport }).check('a')).toEqual({ ok: true, source: 'off' });
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it('parses the server answer strictly', () => {
    expect(parseLegacyNamePrecheckAnswer({ ok: true, reason: null })).toBeNull();
    expect(parseLegacyNamePrecheckAnswer({ ok: false, reason: 'reserved' })).toBe('reserved');
    for (const bad of [null, 'x', [], { ok: false }, { ok: false, reason: 'nope' }, { ok: 'yes' }]) expect(parseLegacyNamePrecheckAnswer(bad)).toBeUndefined();
  });

  it('refusal copy never repeats the name or a listed word', () => {
    const terms = [...LEGACY_NAME_TERMS.terms.blocked_substring, ...LEGACY_NAME_TERMS.terms.blocked_token];
    for (const text of Object.values(LEGACY_NAME_REJECTION_COPY)) {
      for (const term of terms.slice(0, 20)) expect(text.toLowerCase()).not.toContain(term);
    }
  });
});

describe('Leaderboard You-row hint', () => {
  it('shows the public line for an ordinary name, a generated handle and no name', () => {
    expect(resolveSelfNameHint('Zac')).toBe(LEGACY_PUBLIC_NAME_LINE);
    expect(resolveSelfNameHint('Mazer-123456')).toBe(LEGACY_PUBLIC_NAME_LINE);
    expect(resolveSelfNameHint('')).toBe(LEGACY_PUBLIC_NAME_LINE);
  });

  it('tells the owner of a saved name that breaks the rule what to do, one short line each', () => {
    expect(checkLegacyUsername('a')).toBe('length');
    expect(resolveSelfNameHint('a')).toBe(LEGACY_NAME_SELF_HINT_COPY.length);
    expect(checkLegacyUsername('a b c')).toBe('charset');
    expect(resolveSelfNameHint('a b c')).toBe(LEGACY_NAME_SELF_HINT_COPY.charset);
    expect(checkLegacyUsername('12345')).toBe('letter');
    expect(resolveSelfNameHint('12345')).toBe(LEGACY_NAME_SELF_HINT_COPY.letter);
    for (const line of Object.values(LEGACY_NAME_SELF_HINT_COPY)) expect(line.length).toBeLessThanOrEqual(51);
  });

  it('the blocked and reserved hints never echo the name', () => {
    const blocked = LEGACY_NAME_TERMS.terms.blocked_token[0];
    const reserved = LEGACY_NAME_TERMS.terms.reserved_name[0];
    expect(resolveSelfNameHint(blocked)).toBe(LEGACY_NAME_SELF_HINT_COPY.blocked);
    expect(resolveSelfNameHint(reserved)).toBe(LEGACY_NAME_SELF_HINT_COPY.reserved);
    expect(LEGACY_NAME_SELF_HINT_COPY.blocked).not.toContain(blocked);
  });
});
