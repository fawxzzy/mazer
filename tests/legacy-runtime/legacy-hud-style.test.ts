// HUD style flag (Zac 2026-12-20, picks R15 = B, R16 = D): ON in the build, `?lab=hudclassic` or `?lab=off` brings back the boxed coin
// pill and the header key counter for one load. Nothing is stored on the device.
import { afterEach, describe, expect, test } from 'vitest';
import {
  LEGACY_HUD_STYLE_BUILD_DEFAULT,
  LEGACY_HUD_STYLE_CLASSIC,
  LEGACY_HUD_STYLE_NEW,
  getLegacyHudStyle,
  resolveLegacyHudStyle,
  setLegacyHudStyle
} from '../../src/legacy-runtime/legacyHudStyle';

afterEach(() => setLegacyHudStyle(null));

describe('legacyHudStyle', () => {
  test('the build default is ON: borderless coin and one key slot at the end tile', () => {
    expect(LEGACY_HUD_STYLE_BUILD_DEFAULT).toBe(true);
    for (const search of [undefined, null, '', '?', '?previewLevel=10&seed=7', '?lab=firsttime', '?lab=help&lab=hazards']) {
      const style = resolveLegacyHudStyle(search);
      expect(style).toBe(LEGACY_HUD_STYLE_NEW);
      expect(style.borderless).toBe(true);
      expect(style.keySlot).toBe('end');
    }
  });

  test('?lab=hudclassic and the shared ?lab=off bring the old look back, riding with other labs', () => {
    for (const search of ['?lab=hudclassic', 'lab=hudclassic', '?lab=off', '?lab=help&lab=hudclassic', '?lab=off&lab=firsttime']) {
      const style = resolveLegacyHudStyle(search);
      expect(style).toBe(LEGACY_HUD_STYLE_CLASSIC);
      expect(style.borderless).toBe(false);
      expect(style.keySlot).toBe('header');
    }
  });

  test('a URLSearchParams works, and the build constant is the only other switch', () => {
    expect(resolveLegacyHudStyle(new URLSearchParams('lab=hudclassic'))).toBe(LEGACY_HUD_STYLE_CLASSIC);
    expect(resolveLegacyHudStyle('', false)).toBe(LEGACY_HUD_STYLE_CLASSIC);
    expect(resolveLegacyHudStyle('?lab=hudclassic', true)).toBe(LEGACY_HUD_STYLE_CLASSIC);
  });

  test('node (no window) reads the classic look; a test can pin either style and then reset', () => {
    expect(getLegacyHudStyle()).toBe(LEGACY_HUD_STYLE_CLASSIC);
    setLegacyHudStyle(LEGACY_HUD_STYLE_NEW);
    expect(getLegacyHudStyle()).toBe(LEGACY_HUD_STYLE_NEW);
    setLegacyHudStyle(null);
    expect(getLegacyHudStyle()).toBe(LEGACY_HUD_STYLE_CLASSIC);
  });

  test('nothing is stored: the module never touches storage', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/legacy-runtime/legacyHudStyle.ts', 'utf8'));
    expect(src).not.toMatch(/localStorage|sessionStorage|setItem|indexedDB/);
  });
});
