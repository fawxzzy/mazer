/**
 * Network guard (emulation harness, DEV only). In test mode NOTHING may reach the live Supabase project, even when a
 * developer's dev server has real VITE_SUPABASE_* values: the guard wraps `fetch` and `WebSocket` on the page and
 *  - routes every request for the mock host to the mock transport;
 *  - refuses every request for a Supabase host (`*.supabase.co`, `*.supabase.in`, `*.supabase.net`) with a 503 and records it
 *    in `blocked` (the harness run fails on any blocked call: it means a code path bypassed the client boundary);
 *  - opens no socket to those hosts: a fake socket reports closed at once (realtime presence then shows its offline path).
 * Every other request (Vite modules, fonts, images) passes through unchanged.
 */

export const LIVE_SUPABASE_HOST_PATTERN = /(^|\.)supabase\.(co|in|net)$/i;

export interface NetworkGuardTarget {
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
}

export interface NetworkGuard {
  readonly blocked: string[];
  restore(): void;
}

const hostOf = (raw: string, baseHref: string): string => {
  try {
    return new URL(raw, baseHref).host.toLowerCase();
  } catch {
    return '';
  }
};

const stripQuery = (raw: string): string => raw.replace(/[?#].*$/, '');

export const installNetworkGuard = (
  target: NetworkGuardTarget,
  mock: { readonly url: string; readonly fetch: typeof fetch },
  baseHref: string
): NetworkGuard => {
  const realFetch = target.fetch;
  const RealWebSocket = target.WebSocket;
  const mockHost = new URL(mock.url).host.toLowerCase();
  const blocked: string[] = [];

  const guardedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const host = hostOf(raw, baseHref);
    if (host === mockHost) return mock.fetch(input, init);
    if (LIVE_SUPABASE_HOST_PATTERN.test(host)) {
      // The sign-in provider preflight (legacyProviderPreflight.ts) probes a hard-coded live issuer URL. Answer it locally (no
      // request leaves the page) so the signed-out screen can be shown; it is not a blocked call.
      if (/\/auth\/v1\/\.well-known\/openid-configuration$/.test(stripQuery(raw))) {
        return Promise.resolve(new Response(JSON.stringify({ issuer: 'mock (test mode)' }), { headers: { 'content-type': 'application/json' }, status: 200 }));
      }
      blocked.push(`fetch ${stripQuery(raw)}`);
      return Promise.resolve(new Response(JSON.stringify({ message: 'live Supabase blocked in test mode' }), { headers: { 'content-type': 'application/json' }, status: 503 }));
    }
    return realFetch.call(globalThis, input, init);
  };

  class GuardedWebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 3;
    url: string;
    protocol = '';
    extensions = '';
    bufferedAmount = 0;
    binaryType: BinaryType = 'blob';
    onopen: ((event: Event) => void) | null = null;
    onclose: ((event: CloseEvent | Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;

    constructor(url: string | URL, protocols?: string | string[]) {
      super();
      this.url = String(url);
      const host = hostOf(this.url, baseHref);
      if (host !== mockHost && !LIVE_SUPABASE_HOST_PATTERN.test(host)) {
        return new RealWebSocket(url, protocols) as unknown as GuardedWebSocket;
      }
      // A socket to the mock host is expected (realtime presence) and simply closes; one to a live host is a bypass.
      if (host !== mockHost) blocked.push(`websocket ${stripQuery(this.url)}`);
      setTimeout(() => {
        const error = new Event('error');
        this.onerror?.(error);
        this.dispatchEvent(error);
        const close = typeof CloseEvent === 'function' ? new CloseEvent('close', { code: 1006, reason: 'test mode: no live socket' }) : new Event('close');
        this.onclose?.(close);
        this.dispatchEvent(close);
      }, 0);
    }

    send(): void {
      // Closed socket: nothing is sent.
    }

    close(): void {
      this.readyState = 3;
    }
  }

  target.fetch = guardedFetch as typeof fetch;
  target.WebSocket = GuardedWebSocket as unknown as typeof WebSocket;
  return {
    blocked,
    restore: () => {
      target.fetch = realFetch;
      target.WebSocket = RealWebSocket;
    }
  };
};
