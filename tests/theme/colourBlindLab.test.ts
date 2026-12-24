import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  COLOUR_BLIND_BUILD_DEFAULT,
  isColourBlindSettingVisible,
  resolveActiveColourBlindVariant,
  resolveColourBlindLabState
} from '../../src/theme/colourBlind/colourBlindLab';
import { COLOUR_BLIND_ACTIVE_VARIANT } from '../../src/theme/colourBlind/colourBlindPalettes';

describe('colour-blind lab flag (build default on since the round-2 picks, never remembered on the device)', () => {
  test('ships on (Zac picked B on every round-2 decision, 2026-12-18): the row and question reach signed-in accounts', () => {
    expect(COLOUR_BLIND_BUILD_DEFAULT).toBe(true);
    expect(resolveColourBlindLabState({ search: '' })).toEqual({ enabled: true, forcedOff: false, previewVariant: null });
    expect(resolveColourBlindLabState({})).toEqual({ enabled: true, forcedOff: false, previewVariant: null });
  });

  test('build default on still applies NO palette to an account that has not turned the mode on', () => {
    expect(resolveActiveColourBlindVariant(resolveColourBlindLabState({ search: '' }), false)).toBeNull();
    expect(resolveActiveColourBlindVariant(resolveColourBlindLabState({ search: '?previewLevel=13&seed=7' }), false)).toBeNull();
    expect(resolveActiveColourBlindVariant(resolveColourBlindLabState({ search: '' }), true)).toBe('a');
  });

  test('?lab=colourblind turns it on for this load only; with the build default off the next load is off again', () => {
    expect(resolveColourBlindLabState({ search: '?lab=colourblind', buildDefault: false }).enabled).toBe(true);
    expect(resolveColourBlindLabState({ search: '', buildDefault: false }).enabled).toBe(false);
  });

  test('?lab=colourblind-off forces the mode off for this load', () => {
    expect(resolveColourBlindLabState({ search: '?lab=colourblind-off' })).toEqual({ enabled: false, forcedOff: true, previewVariant: null });
    expect(resolveColourBlindLabState({ search: '?lab=colourblind-off', buildDefault: true }).enabled).toBe(false);
  });

  test('rides with the other labs: ?lab=off does not switch it off, hazards first still works', () => {
    expect(resolveColourBlindLabState({ search: '?lab=hazards&lab=colourblind&lab=off' }).enabled).toBe(true);
    expect(resolveColourBlindLabState({ search: '?lab=off', buildDefault: false }).enabled).toBe(false);
    expect(resolveColourBlindLabState({ search: '?lab=off' }).enabled).toBe(true);
  });

  test('a Level Preview route honours the query', () => {
    expect(resolveColourBlindLabState({ search: '?previewLevel=13&lab=colourblind' }).enabled).toBe(true);
  });

  test('?cbvariant forces one palette for this load only, and only with the lab on', () => {
    expect(resolveColourBlindLabState({ search: '?lab=colourblind&cbvariant=b' }).previewVariant).toBe('b');
    expect(resolveColourBlindLabState({ search: '?lab=colourblind&cbvariant=z' }).previewVariant).toBeNull();
    expect(resolveColourBlindLabState({ search: '?cbvariant=b' }).previewVariant).toBeNull();
    expect(resolveColourBlindLabState({ search: '?cbvariant=b', buildDefault: false }).previewVariant).toBeNull();
  });

  test('regression: with the build default on, a bare ?cbvariant never paints a palette for a mode-off player', () => {
    const state = resolveColourBlindLabState({ search: '?previewLevel=50&cbvariant=b' });
    expect(state.enabled).toBe(true);
    expect(resolveActiveColourBlindVariant(state, false)).toBeNull();
  });

  test('the lab module has no storage access at all (regression: the switch used to be remembered per device)', () => {
    const source = readFileSync('src/theme/colourBlind/colourBlindLab.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(source).not.toMatch(/localStorage|sessionStorage|getItem|setItem|removeItem/);
  });
});

describe('which palette a load uses (the ACCOUNT value decides)', () => {
  const lab = (enabled: boolean, extra: Partial<{ forcedOff: boolean; previewVariant: 'a' | 'b' | 'c' | null }> = {}) => ({
    enabled,
    forcedOff: extra.forcedOff ?? false,
    previewVariant: extra.previewVariant ?? null
  });
  test('the account value applies on every device, with or without the lab query', () => {
    expect(resolveActiveColourBlindVariant(lab(false), true)).toBe(COLOUR_BLIND_ACTIVE_VARIANT);
    expect(resolveActiveColourBlindVariant(lab(true), true)).toBe(COLOUR_BLIND_ACTIVE_VARIANT);
  });
  test('account off (or a guest, which reads off) installs nothing, lab or not', () => {
    expect(resolveActiveColourBlindVariant(lab(true), false)).toBeNull();
    expect(resolveActiveColourBlindVariant(lab(false), false)).toBeNull();
  });
  test('a forced preview variant wins over the account value; the off switch beats everything', () => {
    expect(resolveActiveColourBlindVariant(lab(true, { previewVariant: 'c' }), false)).toBe('c');
    expect(resolveActiveColourBlindVariant(lab(false, { forcedOff: true }), true)).toBeNull();
  });
});

describe('who sees the Settings row', () => {
  const on = { enabled: true, forcedOff: false };
  const off = { enabled: false, forcedOff: false };
  test('a guest never (no stored setting for signed-out players)', () => {
    expect(isColourBlindSettingVisible(on, false, false)).toBe(false);
    expect(isColourBlindSettingVisible(on, false, true)).toBe(false);
  });
  test('a signed-in account with the lab on, or whose account already has the mode on', () => {
    expect(isColourBlindSettingVisible(on, true, false)).toBe(true);
    expect(isColourBlindSettingVisible(off, true, true)).toBe(true);
    expect(isColourBlindSettingVisible(off, true, false)).toBe(false);
    expect(isColourBlindSettingVisible({ enabled: false, forcedOff: true }, true, true)).toBe(false);
  });
});
