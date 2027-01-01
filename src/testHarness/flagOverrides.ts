/**
 * Flag override registry (emulation harness). One row per app flag the harness may set, by NAME, so a scenario or a URL
 * (`?testmode=<id>&flag.<name>=<value>`) never hardcodes a query string. Each row maps to the query param the app already
 * reads (the flag module named in `source` owns the real behaviour; the harness only writes the URL before boot).
 *
 * Adding a flag: one row here (name, param, values, source). tests/test-harness/flagOverrides.test.ts checks that every
 * `source` file exists and contains its `param` string, unless the row is `pending` (the flag lives on a branch that has
 * not merged yet: the row is inert until then, and the test fails once the source file appears so the row gets un-pended).
 *
 * Pure data plus pure helpers; the only imports are the coinSpin and uiPolish param constants.
 */
import { COIN_SPIN_QUERY_PARAM } from '../legacy-runtime/coinSpinFlag';
import { UI_POLISH_QUERY_PARAM } from '../legacy-runtime/uiPolishFlag';
import {
  COIN_SHOP_CATEGORY_SETS, COIN_SHOP_CATS_PARAM, COIN_SHOP_LAYOUT_PARAM, COIN_SHOP_LAYOUTS, COIN_SHOP_MODES, COIN_SHOP_PLACE_PARAM,
  COIN_SHOP_PLACES, COIN_SHOP_PRICE_TABLES, COIN_SHOP_PRICES_PARAM, COIN_SHOP_QUERY_PARAM
} from '../legacy-runtime/coinShopFlag';
import { UI_POLISH2_QUERY_PARAM } from '../legacy-runtime/uiPolish2Flag';

export type FlagValueRule = readonly string[] | 'int' | 'any';

export interface FlagOverrideRow {
  /** Name used in scenarios and in `flag.<name>=`. */
  readonly name: string;
  /** Query param the app reads. */
  readonly param: string;
  /** `append` for the shared repeated `lab` param (a comma list appends each value); `set` replaces the param. */
  readonly mode: 'set' | 'append';
  readonly values: FlagValueRule;
  /** Repo path of the module that reads the param. */
  readonly source: string;
  /** The flag's module is not on main yet (in-flight lane). */
  readonly pending?: boolean;
  readonly note: string;
}

export const FLAG_OVERRIDES: readonly FlagOverrideRow[] = [
  { mode: 'set', name: 'dailyServer', note: 'off | on (live) | stub (DEV fake daily server)', param: 'dailyServer', source: 'src/legacy-runtime/dailyServerFlag.ts', values: ['off', 'on', 'stub'] },
  { mode: 'set', name: 'dailyStub', note: 'daily fake server starting day', param: 'dailyStub', source: 'src/legacy-runtime/dailyServerFlag.ts', values: ['fresh', 'ended', 'poor', 'cap', 'best', 'unranked', 'nameless', 'absent', 'guest', 'session', 'offline', 'resend'] },
  { mode: 'set', name: 'dailyOpen', note: 'open the Daily screen at boot', param: 'dailyOpen', source: 'src/legacy-runtime/legacyDailyLab.ts', values: 'any' },
  { mode: 'set', name: 'dailyRedo', note: 'Daily redo lane (Zac playtest 2026-12-28): on | off', param: 'dailyRedo', source: 'src/legacy-runtime/dailyRedo.ts', values: ['on', 'off'] },
  { mode: 'set', name: 'dailySize', note: 'Daily redo size preview on the stub server', param: 'dailySize', source: 'src/legacy-runtime/dailyRedo.ts', values: 'int' },
  { mode: 'append', name: 'lab', note: 'shared lab switch (daily, streak, boards, off, ...)', param: 'lab', source: 'src/legacy-runtime/legacyDailyLab.ts', values: 'any' },
  { mode: 'set', name: 'streakDay', note: 'sample streak day (0 = broken)', param: 'streakDay', source: 'src/legacy-runtime/legacyStreakLab.ts', values: 'int' },
  { mode: 'set', name: 'streakClaim', note: 'sample streak claim state', param: 'streakClaim', source: 'src/legacy-runtime/legacyStreakLab.ts', values: 'any' },
  { mode: 'set', name: 'streakCoin', note: 'streak coin behaviour (tap)', param: 'streakCoin', source: 'src/legacy-runtime/legacyStreakLab.ts', values: 'any' },
  { mode: 'set', name: 'ageGate', note: 'off | preview (fake server) | live', param: 'ageGate', source: 'src/legacy-runtime/legacyAgeGateFlag.ts', values: ['off', 'preview', 'live'] },
  { mode: 'set', name: 'previewLevel', note: 'level sandbox, no account writes', param: 'previewLevel', source: 'src/legacy-runtime/legacyLevelPreview.ts', values: 'int' },
  { mode: 'set', name: 'tileStyle', note: 'board tile style', param: 'tileStyle', source: 'src/render/boardTileLayer.ts', values: 'any' },
  { mode: 'set', name: 'trailLimit', note: 'off | 2..200', param: 'trailLimit', source: 'src/render/trailLengthLimit.ts', values: 'any' },
  { mode: 'set', name: COIN_SPIN_QUERY_PARAM, note: 'coin spin flag', param: COIN_SPIN_QUERY_PARAM, source: 'src/legacy-runtime/coinSpinFlag.ts', values: 'any' },
  { mode: 'set', name: UI_POLISH_QUERY_PARAM, note: 'UI polish pass (ui-polish-20261230): on | off (build default on; off is the escape hatch)', param: UI_POLISH_QUERY_PARAM, source: 'src/legacy-runtime/uiPolishFlag.ts', values: ['on', 'off'] },
  { mode: 'set', name: COIN_SHOP_QUERY_PARAM, note: 'coin shop (coinshop-20270101): off (build default) | preview (in-memory Preview coins) | on (account adapter, SQL not applied)', param: COIN_SHOP_QUERY_PARAM, source: 'src/legacy-runtime/coinShopFlag.ts', values: COIN_SHOP_MODES },
  { mode: 'set', name: COIN_SHOP_PLACE_PARAM, note: 'coin shop: where the Shop row sits in the main dropdown', param: COIN_SHOP_PLACE_PARAM, source: 'src/legacy-runtime/coinShopFlag.ts', values: COIN_SHOP_PLACES },
  { mode: 'set', name: COIN_SHOP_LAYOUT_PARAM, note: 'coin shop: item layout', param: COIN_SHOP_LAYOUT_PARAM, source: 'src/legacy-runtime/coinShopFlag.ts', values: COIN_SHOP_LAYOUTS },
  { mode: 'set', name: COIN_SHOP_PRICES_PARAM, note: 'coin shop: price table', param: COIN_SHOP_PRICES_PARAM, source: 'src/legacy-runtime/coinShopFlag.ts', values: COIN_SHOP_PRICE_TABLES },
  { mode: 'set', name: COIN_SHOP_CATS_PARAM, note: 'coin shop: built categories only, or also the planned ones as Soon', param: COIN_SHOP_CATS_PARAM, source: 'src/legacy-runtime/coinShopFlag.ts', values: COIN_SHOP_CATEGORY_SETS },
  { mode: 'set', name: UI_POLISH2_QUERY_PARAM, note: 'UI polish pass 2 (polish-pass2-20270101): on | off (build default off)', param: UI_POLISH2_QUERY_PARAM, source: 'src/legacy-runtime/uiPolish2Flag.ts', values: ['on', 'off'] },
  { mode: 'set', name: 'autoSignIn', note: '0 keeps the Mazer sign-in screen', param: 'autoSignIn', source: 'src/legacy-runtime/legacySignedOutHandoff.ts', values: ['0', '1'] },
  { mode: 'set', name: 'runtimeDiagnostics', note: 'window.__MAZER_QA__ hooks', param: 'runtimeDiagnostics', source: 'src/scenes/menuRuntimeDiagnostics.ts', values: ['1', '0'] }
];

export const findFlagOverride = (name: string): FlagOverrideRow | null => FLAG_OVERRIDES.find((row) => row.name === name) ?? null;

export const isFlagValueAllowed = (row: FlagOverrideRow, value: string): boolean => {
  if (row.values === 'any') return value.length > 0 && value.length <= 64;
  if (row.values === 'int') return /^-?\d{1,4}$/.test(value);
  return row.values.includes(value);
};

export interface FlagApplyResult {
  readonly applied: readonly string[];
  readonly rejected: readonly string[];
}

/** Writes `flags` (name -> value) into `params` through the registry. Unknown names and disallowed values are rejected, never guessed. */
export const applyFlagOverrides = (params: URLSearchParams, flags: Readonly<Record<string, string>>): FlagApplyResult => {
  const applied: string[] = [];
  const rejected: string[] = [];
  for (const [name, value] of Object.entries(flags)) {
    const row = findFlagOverride(name);
    if (!row || !isFlagValueAllowed(row, value)) {
      rejected.push(`${name}=${value}`);
      continue;
    }
    if (row.mode === 'append') {
      // A comma list adds one repeated param per value (`lab: 'daily,streak'` -> lab=daily&lab=streak).
      for (const one of value.split(',')) if (one !== '' && !params.getAll(row.param).includes(one)) params.append(row.param, one);
    } else {
      params.set(row.param, value);
    }
    applied.push(`${name}=${value}`);
  }
  return { applied, rejected };
};
