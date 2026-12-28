/**
 * Test mode boot (emulation harness, DEV builds only; docs/ops/MAZER-TEST-HARNESS.md). Runs synchronously before any app
 * module reads the URL (testModeBoot.ts is the first import of src/boot/main.ts) and, for `?testmode=<scenario id>`:
 *  1. writes the scenario's flags into the URL through the flag registry (URL `flag.<name>=` overrides win);
 *  2. starts the page clock at the scenario's instant (frozen UTC day, still ticking);
 *  3. builds the mock Supabase transport, seeds its session into storage (signed-in scenarios) and hands the mock URL, key
 *     and transport to legacyAuth.ts through one global that only a DEV build reads;
 *  4. installs the network guard (no request or socket reaches a live Supabase host);
 *  5. publishes `window.__MAZER_TEST__` (scenario, registry, mock calls, blocked calls) for scripts/test-harness/run.mjs.
 */
import { applyFlagOverrides, FLAG_OVERRIDES } from './flagOverrides';
import { installShiftedClock } from './frozenClock';
import { createMockSupabaseTransport, MOCK_SERVER_PRESETS, MOCK_SUPABASE_STORAGE_KEY, type MockServerPreset } from './mockSupabaseTransport';
import { installNetworkGuard } from './networkGuard';
import { findTestScenario, TEST_DEFAULT_CLOCK, TEST_SCENARIOS } from './scenarios';
import { resolveTestModeRequest } from './testModeGate';

/** The one global legacyAuth.ts reads (inside an `import.meta.env.DEV` branch) to swap in the mock client config. */
export const TEST_HARNESS_SUPABASE_GLOBAL = '__MAZER_TEST_HARNESS_SUPABASE__';
export const TEST_HARNESS_WINDOW_GLOBAL = '__MAZER_TEST__';

type HarnessWindow = Window & typeof globalThis & Record<string, unknown>;

export interface TestModeBootResult {
  readonly status: 'off' | 'unknown-scenario' | 'on';
  readonly scenarioId?: string;
}

export const bootTestMode = (win: HarnessWindow, dev: unknown): TestModeBootResult => {
  const request = resolveTestModeRequest({ dev, search: win.location.search });
  if (!request) return { status: 'off' };
  const scenario = findTestScenario(request.scenarioId);
  if (!scenario) {
    win[TEST_HARNESS_WINDOW_GLOBAL] = { error: `unknown scenario ${request.scenarioId}`, scenarios: TEST_SCENARIOS };
    console.warn(`[test mode] unknown scenario "${request.scenarioId}"; see window.__MAZER_TEST__.scenarios`);
    return { scenarioId: request.scenarioId, status: 'unknown-scenario' };
  }

  const url = new URL(win.location.href);
  const flagResult = applyFlagOverrides(url.searchParams, { ...scenario.flags, ...request.flags });
  win.history.replaceState(win.history.state, '', url.href);

  const clock = installShiftedClock(win, request.clock ?? scenario.clock ?? TEST_DEFAULT_CLOCK);

  const preset: MockServerPreset = MOCK_SERVER_PRESETS.includes(request.mockPreset as MockServerPreset)
    ? request.mockPreset as MockServerPreset
    : scenario.mock;
  const transport = createMockSupabaseTransport({
    preset,
    rpc: scenario.rpc,
    signedIn: scenario.auth === 'signed-in',
    tables: scenario.tables
  });
  try {
    const session = transport.session();
    if (session) win.localStorage.setItem(MOCK_SUPABASE_STORAGE_KEY, JSON.stringify(session));
    else win.localStorage.removeItem(MOCK_SUPABASE_STORAGE_KEY);
  } catch {
    // Storage blocked: the page stays signed out.
  }
  win[TEST_HARNESS_SUPABASE_GLOBAL] = { anonKey: transport.anonKey, fetch: transport.fetch, schema: 'mazer', url: transport.url };
  const guard = installNetworkGuard(win, transport, win.location.href);

  win.document.documentElement.setAttribute('data-mazer-test-mode', scenario.id);
  win[TEST_HARNESS_WINDOW_GLOBAL] = {
    blocked: guard.blocked,
    clock: clock?.startIso ?? null,
    flags: { applied: flagResult.applied, known: FLAG_OVERRIDES.map((row) => row.name), rejected: flagResult.rejected },
    mock: { calls: transport.calls, preset, tables: transport.tables },
    scenario,
    scenarios: TEST_SCENARIOS
  };
  if (flagResult.rejected.length > 0) console.warn(`[test mode] rejected flags: ${flagResult.rejected.join(', ')}`);
  return { scenarioId: scenario.id, status: 'on' };
};
