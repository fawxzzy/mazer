/**
 * Mock Supabase transport (emulation harness, DEV builds only). A `fetch`-compatible function that answers the Supabase
 * HTTP surface the app uses (auth, PostgREST tables, RPCs, Edge Functions) from in-memory state, so a test-mode page needs
 * no database and no real account. It is plugged in at the existing client boundary: legacyAuth.ts builds the normal
 * supabase-js client, but with this transport as its `global.fetch` and the mock URL/key (see testModeMount.ts).
 *
 * Safety (tests/test-harness/mockSupabaseTransport.test.ts):
 *  - it can only be constructed for a `https://<name>.mazer.test` URL (`.test` is a reserved TLD that never resolves) and a
 *    mock key; a real Supabase URL (`*.supabase.co`, the project ref) or a real key shape (JWT, sb_publishable_, sb_secret_)
 *    throws;
 *  - it never calls the platform fetch, XHR or WebSocket: a request for any other host is refused with an error;
 *  - state lives in this object only (one per page load); nothing is persisted.
 *
 * Presets (`?mock=`): fresh (seeded profile), empty (no rows), error (every data call answers 500), offline (every data call
 * fails like a dropped network), slow (fresh after a delay). Auth reads keep working in every preset so the signed-in state
 * stays stable while the data layer fails.
 */

import { createMockShopRpc } from './mockShopRpc';

export const MOCK_SUPABASE_URL = 'https://mock.mazer.test';
export const MOCK_SUPABASE_ANON_KEY = 'mock-anon-key-not-a-real-key';
/** supabase-js derives the storage key from the URL's first host label: `sb-<label>-auth-token`. */
export const MOCK_SUPABASE_STORAGE_KEY = 'sb-mock-auth-token';
export const MOCK_USER_ID = '00000000-0000-4000-8000-000000000001';
export const MOCK_USERNAME = 'harness-qa';

export type MockServerPreset = 'fresh' | 'empty' | 'error' | 'offline' | 'slow';
export const MOCK_SERVER_PRESETS: readonly MockServerPreset[] = ['fresh', 'empty', 'error', 'offline', 'slow'];
export const MOCK_SLOW_DELAY_MS = 1500;

export interface MockCall {
  readonly method: string;
  readonly path: string;
  readonly status: number | 'network-error';
}

export interface MockSupabaseOptions {
  readonly url?: string;
  readonly anonKey?: string;
  readonly preset?: MockServerPreset;
  readonly signedIn?: boolean;
  /** Extra seeded rows per table (scenario state). */
  readonly tables?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  /** RPC answers by function name (scenario state). Unlisted RPCs answer `null`. */
  readonly rpc?: Readonly<Record<string, unknown>>;
  readonly now?: () => number;
  /** Test seam for the slow preset. */
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface MockSupabaseTransport {
  readonly url: string;
  readonly anonKey: string;
  readonly preset: MockServerPreset;
  readonly calls: MockCall[];
  readonly tables: Map<string, Record<string, unknown>[]>;
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** The session supabase-js should find in storage (null when signed out). */
  session(): Record<string, unknown> | null;
}

const MOCK_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.mazer\.test\/?$/;
const REAL_KEY_PATTERNS: readonly RegExp[] = [/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/, /^sb_(publishable|secret)_/i];

export const isMockSupabaseUrl = (url: string): boolean => MOCK_URL_PATTERN.test(url.trim().toLowerCase());

/** Throws unless the URL and key are mock values. */
export const assertMockSupabaseTarget = (url: string, anonKey: string): void => {
  if (!isMockSupabaseUrl(url)) {
    throw new Error(`mock Supabase transport refuses a non-mock URL (${url.replace(/[?#].*$/, '')}); only https://<name>.mazer.test is allowed`);
  }
  if (anonKey.trim().length === 0 || REAL_KEY_PATTERNS.some((pattern) => pattern.test(anonKey.trim()))) {
    throw new Error('mock Supabase transport refuses a real-looking API key');
  }
};

const base64Url = (value: string): string => {
  const encoded = btoa(value);
  return encoded.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(
  body === undefined ? null : JSON.stringify(body),
  { headers: { 'content-type': 'application/json', ...headers }, status }
);

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

const requestMethod = (input: RequestInfo | URL, init?: RequestInit): string => (
  (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
);

const headerValue = (input: RequestInfo | URL, init: RequestInit | undefined, name: string): string => {
  const fromInit = init?.headers ? new Headers(init.headers).get(name) : null;
  if (fromInit !== null) return fromInit;
  return typeof input === 'object' && 'headers' in input ? input.headers.get(name) ?? '' : '';
};

const readBody = async (input: RequestInfo | URL, init?: RequestInit): Promise<unknown> => {
  const raw = init?.body ?? null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (raw === null && typeof input === 'object' && 'text' in input) {
    try {
      const text = await input.clone().text();
      return text.length > 0 ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }
  return null;
};

/** PostgREST `col=eq.value` filters (the only operator the app's reads need here); others are ignored. */
const matchesFilters = (row: Record<string, unknown>, search: URLSearchParams): boolean => {
  for (const [key, value] of search.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset' || key === 'on_conflict' || key === 'columns') continue;
    if (value.startsWith('eq.') && String(row[key]) !== value.slice(3)) return false;
  }
  return true;
};

export const createMockSupabaseTransport = (options: MockSupabaseOptions = {}): MockSupabaseTransport => {
  const url = (options.url ?? MOCK_SUPABASE_URL).replace(/\/$/, '');
  const anonKey = options.anonKey ?? MOCK_SUPABASE_ANON_KEY;
  assertMockSupabaseTarget(url, anonKey);
  const host = new URL(url).host;
  const preset: MockServerPreset = MOCK_SERVER_PRESETS.includes(options.preset as MockServerPreset) ? options.preset as MockServerPreset : 'fresh';
  const signedIn = options.signedIn !== false;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const calls: MockCall[] = [];
  const tables = new Map<string, Record<string, unknown>[]>();
  const createdAt = new Date(now()).toISOString();

  const user = {
    app_metadata: { provider: 'email', providers: ['email'] },
    aud: 'authenticated',
    created_at: createdAt,
    email: `${MOCK_USERNAME}@mock.mazer.test`,
    id: MOCK_USER_ID,
    role: 'authenticated',
    user_metadata: { username: MOCK_USERNAME }
  };

  if (preset !== 'empty') {
    // legacyAuth.ts reads `mazer_profiles.username` by user_id (the schema `mazer` travels in a header, not the path).
    tables.set('mazer_profiles', [{ created_at: createdAt, user_id: MOCK_USER_ID, username: MOCK_USERNAME }]);
  }
  for (const [table, rows] of Object.entries(options.tables ?? {})) {
    tables.set(table, [...(tables.get(table) ?? []), ...rows.map((row) => ({ ...row }))]);
  }

  const session = (): Record<string, unknown> | null => {
    if (!signedIn) return null;
    const expiresAt = 4_102_444_800; // 2100-01-01: never refreshed during a run.
    const token = `${base64Url('{"alg":"none","typ":"JWT"}')}.${base64Url(JSON.stringify({ aud: 'authenticated', exp: expiresAt, role: 'authenticated', sub: MOCK_USER_ID }))}.mock`;
    return { access_token: token, expires_at: expiresAt, expires_in: expiresAt - Math.floor(now() / 1000), refresh_token: 'mock-refresh', token_type: 'bearer', user };
  };

  const shopRpc = createMockShopRpc();

  const record = (method: string, path: string, status: number | 'network-error'): void => {
    calls.push({ method, path, status });
  };

  const handleAuth = (method: string, path: string): Response => {
    if (path.startsWith('/auth/v1/user')) return signedIn ? json(200, user) : json(401, { code: 401, msg: 'not signed in (mock)' });
    if (path.startsWith('/auth/v1/token')) return signedIn ? json(200, session()) : json(400, { error: 'invalid_grant' });
    if (path.startsWith('/auth/v1/logout')) return new Response(null, { status: 204 });
    if (path.startsWith('/auth/v1/settings')) return json(200, { external: {} });
    return json(method === 'GET' ? 200 : 204, method === 'GET' ? {} : undefined);
  };

  const handleRest = async (method: string, target: URL, input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = target.pathname;
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = decodeURIComponent(path.slice('/rest/v1/rpc/'.length));
      if (options.rpc && Object.prototype.hasOwnProperty.call(options.rpc, name)) return json(200, options.rpc[name]);
      // The coin shop functions answer from an in-memory stand-in (same statuses as the SQL); every other RPC answers null.
      const body = await readBody(input, init);
      const shop = shopRpc.answer(name, typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {});
      return shop ? json(shop.status, shop.body) : json(200, null);
    }
    const table = decodeURIComponent(path.slice('/rest/v1/'.length).split('/')[0] ?? '');
    const rows = tables.get(table) ?? [];
    const wantsObject = headerValue(input, init, 'accept').includes('vnd.pgrst.object');
    const prefer = headerValue(input, init, 'prefer');
    if (method === 'GET' || method === 'HEAD') {
      const found = rows.filter((row) => matchesFilters(row, target.searchParams));
      if (wantsObject) {
        return found.length === 1
          ? json(200, found[0])
          : json(406, { code: 'PGRST116', details: `The result contains ${found.length} rows`, hint: null, message: 'JSON object requested, multiple (or no) rows returned' });
      }
      return json(200, found, { 'content-range': `0-${Math.max(0, found.length - 1)}/${found.length}` });
    }
    if (method === 'DELETE') {
      tables.set(table, rows.filter((row) => !matchesFilters(row, target.searchParams)));
      return new Response(null, { status: 204 });
    }
    const body = await readBody(input, init);
    const incoming = (Array.isArray(body) ? body : [body]).filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null);
    if (method === 'PATCH') {
      const updated = rows.map((row) => (matchesFilters(row, target.searchParams) ? { ...row, ...(incoming[0] ?? {}) } : row));
      tables.set(table, updated);
    } else {
      tables.set(table, [...rows, ...incoming.map((row) => ({ ...row }))]);
    }
    if (prefer.includes('return=representation')) return json(method === 'POST' ? 201 : 200, wantsObject ? incoming[0] ?? null : incoming);
    return new Response(null, { status: method === 'POST' ? 201 : 204 });
  };

  const transportFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = new URL(requestUrl(input));
    const method = requestMethod(input, init);
    if (target.host !== host) {
      // Never forwarded: the platform fetch is not reachable from here.
      throw new Error(`mock Supabase transport refused a request for ${target.host}`);
    }
    const path = target.pathname;
    if (path.startsWith('/auth/v1/')) {
      const response = handleAuth(method, path);
      record(method, path, response.status);
      return response;
    }
    if (preset === 'offline') {
      record(method, path, 'network-error');
      throw new TypeError('Failed to fetch (mock offline preset)');
    }
    if (preset === 'error') {
      record(method, path, 500);
      return json(500, { code: 'XX000', details: null, hint: null, message: 'mock error preset' });
    }
    if (preset === 'slow') await sleep(MOCK_SLOW_DELAY_MS);
    const response = path.startsWith('/rest/v1/')
      ? await handleRest(method, target, input, init)
      : path.startsWith('/functions/v1/')
        ? json(200, {})
        : json(404, { message: 'not mocked' });
    record(method, path, response.status);
    return response;
  };

  return { anonKey, calls, fetch: transportFetch, preset, session, tables, url };
};
