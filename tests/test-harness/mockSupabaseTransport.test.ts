import { describe, expect, test, vi } from 'vitest';
import { MOCK_SUPABASE_ANON_KEY, MOCK_SUPABASE_URL, assertMockSupabaseTarget, createMockSupabaseTransport, isMockSupabaseUrl } from '../../src/testHarness/mockSupabaseTransport';

const LIVE_URL = 'https://bxtcuhkotumitoqtrcej.supabase.co';
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2ln';

describe('mock Supabase transport', () => {
  test('only mock hosts and mock keys are accepted', () => {
    expect(isMockSupabaseUrl(MOCK_SUPABASE_URL)).toBe(true);
    expect(isMockSupabaseUrl(LIVE_URL)).toBe(false);
    expect(() => assertMockSupabaseTarget(MOCK_SUPABASE_URL, MOCK_SUPABASE_ANON_KEY)).not.toThrow();
    expect(() => assertMockSupabaseTarget(LIVE_URL, MOCK_SUPABASE_ANON_KEY)).toThrow(/refuses a non-mock URL/);
    expect(() => assertMockSupabaseTarget(MOCK_SUPABASE_URL, FAKE_JWT)).toThrow();
    expect(() => assertMockSupabaseTarget(MOCK_SUPABASE_URL, 'sb_publishable_abc')).toThrow();
  });

  test('creating a transport against a live URL throws and never calls fetch', () => {
    const spy = vi.fn();
    const original = globalThis.fetch;
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      expect(() => createMockSupabaseTransport({ url: LIVE_URL })).toThrow();
      expect(() => createMockSupabaseTransport({ anonKey: FAKE_JWT })).toThrow();
    } finally {
      globalThis.fetch = original;
    }
    expect(spy).not.toHaveBeenCalled();
  });

  test('answers locally without touching globalThis.fetch, and records calls', async () => {
    const spy = vi.fn();
    const original = globalThis.fetch;
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      const signedIn = createMockSupabaseTransport({ signedIn: true });
      const res = await signedIn.fetch(`${MOCK_SUPABASE_URL}/auth/v1/user`);
      expect(res.status).toBe(200);
      const guest = createMockSupabaseTransport({ signedIn: false });
      expect((await guest.fetch(`${MOCK_SUPABASE_URL}/auth/v1/user`)).status).toBe(401);
      expect(signedIn.calls.length).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
    expect(spy).not.toHaveBeenCalled();
  });

  test('error preset answers a server error, offline preset a network error', async () => {
    const err = createMockSupabaseTransport({ preset: 'error', signedIn: true });
    expect((await err.fetch(`${MOCK_SUPABASE_URL}/rest/v1/profiles`)).status).toBeGreaterThanOrEqual(500);
    const off = createMockSupabaseTransport({ preset: 'offline', signedIn: true });
    await expect(off.fetch(`${MOCK_SUPABASE_URL}/rest/v1/profiles`)).rejects.toThrow();
  });
});
