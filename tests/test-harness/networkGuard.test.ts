import { describe, expect, test, vi } from 'vitest';
import { installNetworkGuard } from '../../src/testHarness/networkGuard';

const make = () => {
  const realFetch = vi.fn(async () => new Response('real'));
  const mockFetch = vi.fn(async () => new Response('mock'));
  const target = { WebSocket: class {} as unknown as typeof WebSocket, fetch: realFetch as unknown as typeof fetch };
  const guard = installNetworkGuard(target, { fetch: mockFetch as unknown as typeof fetch, url: 'https://mock.mazer.test' }, 'http://127.0.0.1:3201/');
  return { guard, mockFetch, realFetch, target };
};

describe('network guard', () => {
  test('routes the mock host to the mock, passes local requests, blocks live Supabase with 503', async () => {
    const { guard, mockFetch, realFetch, target } = make();
    expect(await (await target.fetch('https://mock.mazer.test/rest/v1/x')).text()).toBe('mock');
    expect(await (await target.fetch('/src/main.ts')).text()).toBe('real');
    const live = await target.fetch('https://bxtcuhkotumitoqtrcej.supabase.co/rest/v1/profiles?select=*');
    expect(live.status).toBe(503);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(realFetch).toHaveBeenCalledTimes(1);
    expect(guard.blocked).toEqual(['fetch https://bxtcuhkotumitoqtrcej.supabase.co/rest/v1/profiles']);
  });

  test('the provider preflight probe is answered locally and is not a blocked call', async () => {
    const { guard, realFetch, target } = make();
    const res = await target.fetch('https://bxtcuhkotumitoqtrcej.supabase.co/auth/v1/.well-known/openid-configuration');
    expect(res.status).toBe(200);
    expect(guard.blocked).toEqual([]);
    expect(realFetch).not.toHaveBeenCalled();
  });

  test('restore puts the real fetch back', () => {
    const { guard, realFetch, target } = make();
    guard.restore();
    expect(target.fetch).toBe(realFetch);
  });
});
