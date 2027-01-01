import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { accentHex, accentInt, accentKey, accentRgba, onAccentChange, liveAccent, liveAccentRgb, setLiveAccent, TOKEN_ACCENT_NUMBER, getLiveAccent } from '../../src/theme/liveAccent';
import { themeIconColor } from '../../src/theme/themes';
import { BLEED_GATE_LIT, resolveBleedGateDrawPlan } from '../../src/render/bleedGateRenderer';
import { resolveBleedGateBracketStyle } from '../../src/render/bleedGateTileLook';
import { applyCoinShopLooks } from '../../src/render/coinShopLooks';
import { designTokens } from '../../src/theme/tokens';

afterEach(() => setLiveAccent(null));

describe('live accent seam (coin shop accent reaches the canvas)', () => {
  it('the seam remaps exactly the token teal', () => {
    expect(TOKEN_ACCENT_NUMBER).toBe(parseInt(designTokens.color['semantic.info'].slice(1), 16));
    expect(BLEED_GATE_LIT).toBe(TOKEN_ACCENT_NUMBER);
  });

  it('default accent: every function returns its input unchanged (pixel-identical look)', () => {
    expect(getLiveAccent()).toBeNull();
    for (const c of [TOKEN_ACCENT_NUMBER, 0, 0xffffff, 0x123456]) expect(liveAccent(c)).toBe(c);
    expect(liveAccentRgb('107, 232, 225')).toBe('107, 232, 225');
    expect(themeIconColor(TOKEN_ACCENT_NUMBER)).toBe(TOKEN_ACCENT_NUMBER);
    setLiveAccent(TOKEN_ACCENT_NUMBER);
    expect(getLiveAccent()).toBeNull();
    setLiveAccent(Number.NaN);
    expect(getLiveAccent()).toBeNull();
  });

  it('a chosen accent replaces the teal only, and nothing else', () => {
    setLiveAccent(0xff8a4c);
    expect(liveAccent(TOKEN_ACCENT_NUMBER)).toBe(0xff8a4c);
    expect(liveAccent(0x123456)).toBe(0x123456);
    expect(liveAccentRgb('107, 232, 225')).toBe('255, 138, 76');
    expect(themeIconColor(TOKEN_ACCENT_NUMBER)).toBe(0xff8a4c);
  });

  it('the maze Switch ring and brackets follow the accent, and return to teal on reset', () => {
    const plan = (lit?: boolean) => resolveBleedGateDrawPlan({ axis: 'horizontal', centerX: 0, centerY: 0, tileSize: 40, activation: 1, timeSec: 0, lit } as never);
    const bracket = () => resolveBleedGateBracketStyle({ activation: 1, timeSec: 0, reducedMotion: true } as never);
    const before = [JSON.stringify(plan()), JSON.stringify(plan(false)), JSON.stringify(bracket())];
    setLiveAccent(0xaf79ff);
    expect(JSON.stringify(plan())).not.toBe(before[0]);
    expect(JSON.stringify(plan(false))).not.toBe(before[1]);
    expect(bracket().color).toBe(0xaf79ff);
    setLiveAccent(null);
    expect([JSON.stringify(plan()), JSON.stringify(plan(false)), JSON.stringify(bracket())]).toEqual(before);
  });

  it('equipping an accent in the shop sets the seam; the default teal clears it', () => {
    const doc = { documentElement: { style: { setProperty: () => undefined, removeProperty: () => '' } } };
    applyCoinShopLooks({ accent: 'accent.rose', playerColour: null }, doc);
    expect(getLiveAccent()).toBe(0xff8fb8);
    applyCoinShopLooks({ accent: 'accent.teal', playerColour: null }, doc);
    expect(getLiveAccent()).toBeNull();
  });
});

describe('the one accent API', () => {
  it('reads the token teal by default and the chosen accent after a change', () => {
    expect(accentHex()).toBe(designTokens.color['semantic.info'].toUpperCase());
    expect(accentInt()).toBe(TOKEN_ACCENT_NUMBER);
    expect(accentRgba(0.5)).toBe('rgba(107, 232, 225, 0.5)');
    expect(accentKey()).toBe('');
    setLiveAccent(0xaf79ff);
    expect(accentHex()).toBe('#AF79FF');
    expect(accentInt()).toBe(0xaf79ff);
    expect(accentRgba(2)).toBe('rgba(175, 121, 255, 1)');
    expect(accentKey()).toBe('-af79ff');
  });

  it('tells subscribers once per real change, and stops after unsubscribe', () => {
    const seen: number[] = [];
    const off = onAccentChange((c) => seen.push(c));
    setLiveAccent(0xff8a4c);
    setLiveAccent(0xff8a4c);
    setLiveAccent(null);
    off();
    setLiveAccent(0xaf79ff);
    expect(seen).toEqual([0xff8a4c, TOKEN_ACCENT_NUMBER]);
  });

  it('a throwing subscriber does not block the change', () => {
    const off = onAccentChange(() => { throw new Error('x'); });
    setLiveAccent(0xf4c84a);
    expect(accentInt()).toBe(0xf4c84a);
    off();
  });
});

describe('no new literal teal in canvas code', () => {
  const root = resolve(__dirname, '..', '..', 'src');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  // Files that may name the token teal: the token/palette definitions, the shop's own swatch table, DOM-only stylesheet
  // fallbacks (CSS cannot use the canvas seam), and comments/documentation of the seam.
  const ALLOWED = new Set([
    'theme/tokens.css', 'theme/liveAccent.ts', 'theme/colourBlind/colourBlindPalettes.ts', 'render/coinShopLooks.ts',
    'legacy-runtime/coinShopCatalog.ts', 'styles/base.css', 'ui/dom/primitives.css',
    // DOM overlay (CSS string) and a baked, once-painted glow texture: listed in MAZER-COIN-SHOP.md as not following.
    'render/browserTutorialOverlay.ts', 'render/menuPlayLabelAttention.ts', 'render/bleedGateTileLook.ts'
  ]);
  it('only the allowlisted files hold #6BE8E1 / rgb(107,232,225), so canvas teal can only come from the token via the seam', () => {
    const offenders = walk(root)
      .filter((f) => /\.(ts|tsx|css|js)$/.test(f))
      .filter((f) => /6be8e1|107,\s*232,\s*225/i.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f).split(sep).join('/'))
      .filter((f) => !ALLOWED.has(f));
    expect(offenders).toEqual([]);
  });
});
