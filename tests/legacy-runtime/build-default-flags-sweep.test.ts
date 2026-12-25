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
  DAILY_LAB_BUILD_DEFAULT: 'daily maze play scene, results and share are built; the top-100 leaderboard and client coin rules are built (PR 2), so only the owner go-live and a real-phone check are left; flips together with DAILY_SERVER_BUILD_DEFAULT (MAZER-CHAL-001)',
  DAILY_SERVER_BUILD_DEFAULT: 'daily SQL is applied (2026-12-24) and the play scene is built; the daily stays dark until the owner go-live, with DAILY_LAB_BUILD_DEFAULT (MAZER-CHAL-001)'
};
const EXPECTED_ON = [
  'ACCOUNT_DELETE_ENTRY_BUILD_DEFAULT',
  'BOARDS_BUILD_DEFAULT',
  'COLOUR_BLIND_BUILD_DEFAULT',
  'FIRST_TIME_CARDS_BUILD_DEFAULT',
  'HELP_SCREEN_BUILD_DEFAULT',
  'LEGACY_ACCOUNT_SYNC_BUILD_DEFAULT',
  'LEGACY_HUD_STYLE_BUILD_DEFAULT',
  'LEVEL_STARS_BUILD_DEFAULT',
  'STREAK_BUILD_DEFAULT'
];
const NON_BOOLEAN = ['LEGACY_LEVEL_ONE_BUILD_DEFAULT'];

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : []
  );

const found = new Map<string, string>();
for (const file of walk(resolve(__dirname, '../../src'))) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/^export const ([A-Z0-9_]+_BUILD_DEFAULT)\s*(?::[^=]+)?=\s*([^;\r\n]+?)(?:\s+as const)?;/gm)) {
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
  it('the daily server flag stays off while the daily play screen is still the "comes later" copy', () => {
    const copy = readFileSync(resolve(__dirname, '../../src/ui/daily/dailyTryCopy.ts'), 'utf8');
    if (/playLater:/.test(copy)) expect(found.get('DAILY_SERVER_BUILD_DEFAULT')).toBe('false');
  });
  it('the daily lab switch and the daily server flag go live together: a lab that is on by default must have the server on', () => {
    // With the lab on and the server off a player would meet the "not open yet" screen, or (lab tools) sample results.
    if (found.get('DAILY_LAB_BUILD_DEFAULT') === 'true') expect(found.get('DAILY_SERVER_BUILD_DEFAULT')).toBe('true');
    if (found.get('DAILY_SERVER_BUILD_DEFAULT') === 'true') expect(found.get('DAILY_LAB_BUILD_DEFAULT')).toBe('true');
  });
  it('flags that ship off carry a reason and are really off', () => {
    for (const [name, reason] of Object.entries(OFF_REASONS)) {
      expect(reason.length).toBeGreaterThan(20);
      expect({ name, value: found.get(name) }).toEqual({ name, value: 'false' });
    }
  });
});
