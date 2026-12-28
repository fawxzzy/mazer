/**
 * Test mode gate (emulation harness, 2026-12-28; docs/ops/MAZER-TEST-HARNESS.md).
 *
 * Test mode lets Claude (or anyone with a dev server) jump straight to a screen and a state with a mocked server:
 * `?testmode=<scenario id>` on a DEV build (`npm run dev`). It is OFF for players by construction:
 *  1. Build time: the only caller passes `import.meta.env.DEV`, which Vite folds to `false` in a production build, so the
 *     boot hook, the scenario registry and the mock server are dead code and removed from the bundle
 *     (scripts/test-harness/assert-prod-bundle-clean.mjs greps the built bundle in CI).
 *  2. Run time: this gate returns null whenever `dev` is not exactly `true`, whatever the URL says
 *     (tests/test-harness/testModeGate.test.ts walks every param combination with dev=false).
 *  3. Never stored: nothing here reads or writes storage, so a test-mode link cannot stick to a device.
 *
 * Pure: the DEV bit and the search string come in.
 */

export const TEST_MODE_QUERY_PARAM = 'testmode';
/** `?testmode=<id>&mock=<preset>` picks the mocked server's behaviour (fresh, empty, error, offline, slow). */
export const TEST_MODE_MOCK_PARAM = 'mock';
/** `?testmode=<id>&clock=2026-12-28T12:00:00Z` starts the page clock at that instant (it keeps ticking from there). */
export const TEST_MODE_CLOCK_PARAM = 'clock';
/** `?testmode=<id>&flag.<name>=<value>` sets a flag from the flag registry (flagOverrides.ts) by name. */
export const TEST_MODE_FLAG_PREFIX = 'flag.';

export interface TestModeRequest {
  readonly scenarioId: string;
  readonly mockPreset: string | null;
  readonly clock: string | null;
  readonly flags: Readonly<Record<string, string>>;
}

export interface TestModeGateOptions {
  /** `import.meta.env.DEV`. Anything but `true` keeps test mode off. */
  readonly dev: unknown;
  readonly search?: string | URLSearchParams | null;
}

const toParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  try {
    return new URLSearchParams(typeof search === 'string' ? search.replace(/^\?/, '') : '');
  } catch {
    return new URLSearchParams();
  }
};

const SCENARIO_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The test-mode request on this load, or null (production build, no param, or a malformed id). */
export const resolveTestModeRequest = (options: TestModeGateOptions): TestModeRequest | null => {
  if (options.dev !== true) return null;
  const params = toParams(options.search);
  const scenarioId = (params.get(TEST_MODE_QUERY_PARAM) ?? '').trim().toLowerCase();
  if (!SCENARIO_ID_PATTERN.test(scenarioId)) return null;
  const flags: Record<string, string> = {};
  params.forEach((value, key) => {
    if (key.startsWith(TEST_MODE_FLAG_PREFIX) && key.length > TEST_MODE_FLAG_PREFIX.length) {
      flags[key.slice(TEST_MODE_FLAG_PREFIX.length)] = value;
    }
  });
  return {
    clock: params.get(TEST_MODE_CLOCK_PARAM),
    flags,
    mockPreset: params.get(TEST_MODE_MOCK_PARAM),
    scenarioId
  };
};

/** True only on a DEV build with a well-formed `?testmode=` id. */
export const isTestModeEnabled = (options: TestModeGateOptions): boolean => resolveTestModeRequest(options) !== null;
