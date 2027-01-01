import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Same-class sweep for "a build-default flag that was meant to flip, never flipped" (account delete stayed false after its
 * precondition went live, 2026-12-24). Every `export const *_BUILD_DEFAULT = <literal>` in src must be listed here with its
 * expected value; a flag that ships OFF must carry the reason it is still off. Adding a flag, or flipping one, means editing
 * this table in the same PR, so the decision is written down and reviewed instead of drifting.
 */
const OFF_REASONS: Record<string, string> = {
  // polish-pass2-20270101: a preview first (before/after link to the owner); flip UI_POLISH2_BUILD_DEFAULT when he picks it.
  UI_POLISH2_BUILD_DEFAULT: 'pass 2 ships behind ?polish2=on until the owner has seen the before/after preview'
};
const EXPECTED_ON = [
  'ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT',
  'BOARDS_BUILD_DEFAULT',
  'COLOUR_BLIND_BUILD_DEFAULT',
  'DAILY_LAB_BUILD_DEFAULT',
  'DAILY_REDO_BUILD_DEFAULT',
  'DAILY_SERVER_BUILD_DEFAULT',
  'FIRST_TIME_CARDS_BUILD_DEFAULT',
  'HELP_SCREEN_BUILD_DEFAULT',
  'LEGACY_ACCOUNT_SYNC_BUILD_DEFAULT',
  'LEGACY_HUD_STYLE_BUILD_DEFAULT',
  'LEVEL_STARS_BUILD_DEFAULT',
  'STREAK_BUILD_DEFAULT',
  'TUTORIAL_BUILD_DEFAULT_ON',
  // ui-polish-20261230: ON for players since Zac's OK 2026-12-31; ?polish=off is the escape hatch.
  'UI_POLISH_BUILD_DEFAULT'
];
// COIN_SHOP_BUILD_DEFAULT is the string 'on' (three modes: off | preview | on), ships ON since 2027-01-01 (?shop=off is the kill switch); tests/architecture/coin-shop-flag-contained.test.ts pins it.
const NON_BOOLEAN = ['COIN_SHOP_BUILD_DEFAULT', 'LEGACY_LEVEL_ONE_BUILD_DEFAULT'];

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []
  );

const found = new Map<string, string>();
const sources = new Map<string, string>();
for (const file of walk(resolve(__dirname, '../../src'))) {
  const text = readFileSync(file, 'utf8');
  sources.set(file, text);
  // `_BUILD_DEFAULT_ON` too: TUTORIAL_BUILD_DEFAULT_ON hid from the old pattern (2026-12-25 sweep).
  for (const m of text.matchAll(/^export const ([A-Z0-9_]+_BUILD_DEFAULT(?:_ON)?)\s*(?::[^=]+)?=\s*([^;\r\n]+?)(?:\s+as const)?;/gm)) {
    found.set(m[1], m[2].trim());
  }
}

describe('build-default flags sweep', () => {
  it('finds every flag listed here and no unlisted one', () => {
    const listed = [...EXPECTED_ON, ...Object.keys(OFF_REASONS), ...NON_BOOLEAN].sort();
    expect([...found.keys()].sort()).toEqual(listed);
  });
  it('flags meant to be on are on', () => {
    for (const name of EXPECTED_ON) expect({ name, value: found.get(name) }).toEqual({ name, value: 'true' });
  });
  it('the daily server flag is on only while the daily play screen is built (no "comes later" copy left)', () => {
    const copy = readFileSync(resolve(__dirname, '../../src/ui/daily/dailyTryCopy.ts'), 'utf8');
    if (/playLater:/.test(copy)) expect(found.get('DAILY_SERVER_BUILD_DEFAULT')).toBe('false');
  });
  it('the daily lab switch and the daily server flag go live together: a lab that is on by default must have the server on', () => {
    // With the lab on and the server off a player would meet the "not open yet" screen, or (lab tools) sample results.
    if (found.get('DAILY_LAB_BUILD_DEFAULT') === 'true') expect(found.get('DAILY_SERVER_BUILD_DEFAULT')).toBe('true');
    if (found.get('DAILY_SERVER_BUILD_DEFAULT') === 'true') expect(found.get('DAILY_LAB_BUILD_DEFAULT')).toBe('true');
  });
  it('while no build-default flag ships off, no source comment still says a lab or build default is off', () => {
    // Pattern guard (2026-12-25): eight comments kept saying "lab, default off" / "build default OFF" after their flag
    // flipped (daily host, streak badge, tutorial, colour-blind prompt, delete row). Conditional prose ("with the build
    // default off", "was default off") stays allowed; player preferences that default off do not use these phrases.
    if (Object.keys(OFF_REASONS).length > 0) return;
    const STALE = /build default off|\blab(?: only)?, (?:build )?default off|default-off lab|Default OFF: with the lab flag/i;
    const ALLOWED = /with (?:the )?build default off|was default off/i;
    const hits: string[] = [];
    for (const [file, text] of sources) {
      text.split(/\r?\n/).forEach((line, i) => {
        if (STALE.test(line) && !ALLOWED.test(line)) hits.push(`${file.replace(/\\/g, '/').split('/src/')[1]}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });
  it('flags that ship off carry a reason and are really off', () => {
    for (const [name, reason] of Object.entries(OFF_REASONS)) {
      expect(reason.length).toBeGreaterThan(20);
      expect({ name, value: found.get(name) }).toEqual({ name, value: 'false' });
    }
  });
});
