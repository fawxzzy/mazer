import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildStreakBadgeMarkup } from '../../src/ui/streak/streakBadge';
import { STREAK_RAINBOW, STREAK_SPARK_TIERS, buildClaimCoinSvg, buildSparkSvg, buildStarPath, buildStreakColourVars } from '../../src/ui/streak/streakArt';

const root = resolve(__dirname, '../..');
const css = readFileSync(resolve(root, 'src/ui/streak/streakBadge.css'), 'utf8').split('\r').join('').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe('streak art: Star spark, eight tiers', () => {
  test('one tier per look, the star is a four-point spark', () => {
    expect(STREAK_SPARK_TIERS).toHaveLength(8);
    expect(buildStarPath(12, 12, 10)).toBe('M12 2L14 10L22 12L14 14L12 22L10 14L2 12L10 10Z');
  });

  test('every tier draws a star; broken is an outline, the rest are filled with a white core', () => {
    for (let tier = 0; tier <= 7; tier += 1) {
      const svg = buildSparkSvg(tier, 'u');
      expect(svg, `tier ${tier}`).toContain('class="mzs-star"');
      expect(svg).toContain('aria-hidden="true"');
      expect((svg.match(/class="mzs-tw"/g) ?? []).length).toBe(STREAK_SPARK_TIERS[tier]!.twinkles);
      if (tier === 0) {
        expect(svg).toContain('fill="none"');
        expect(svg).not.toContain('r="1.5"');
      } else {
        expect(svg).toContain('r="1.5"');
      }
    }
  });

  test('only the long streaks get a ring (day 30+); the orbit starts at day 100; the rainbow gradient id is per badge', () => {
    expect(buildSparkSvg(4, 'a')).not.toContain('mzs-ring');
    expect(buildSparkSvg(5, 'a')).toContain('mzs-ring');
    expect(buildSparkSvg(5, 'a')).not.toContain('class="mzs-orbit"');
    expect(buildSparkSvg(6, 'a')).toContain('class="mzs-orbit"');
    const a = buildSparkSvg(7, 'a');
    const b = buildSparkSvg(7, 'b');
    expect(a).toContain('id="mzsRa"');
    expect(a).toContain('url(#mzsRa)');
    expect(b).toContain('id="mzsRb"');
    expect(a).toContain(STREAK_RAINBOW[0]!);
    expect(buildSparkSvg(3, 'a')).not.toContain('linearGradient');
  });

  test('the colour variables carry the tier glow, number colour and the rainbow for the CSS', () => {
    const vars = buildStreakColourVars(7);
    expect(vars).toContain('--mzs-glow:rgba(255,230,107,.8)');
    expect(vars).toContain('--mzs-rainbow:linear-gradient(90deg,#ff5a7a');
    expect(buildStreakColourVars(99)).toBe(buildStreakColourVars(7));
    expect(buildStreakColourVars(-5)).toBe(buildStreakColourVars(0));
  });
});

describe('streak badge markup', () => {
  test('claim ready: the coin button carries the label and "+3"; the number and symbol are hidden from readers', () => {
    const html = buildStreakBadgeMarkup({ claimCoins: 3, claimReady: true, day: 7, uid: '1' });
    expect(html).toContain('<b class="mzs-n" aria-hidden="true">7</b>');
    expect(html).toContain('<button type="button" class="mzs-claim" aria-label="Claim 3 coins">');
    expect(html).toContain('<span class="mzs-claim-text" aria-hidden="true">+3</span>');
    expect(html).toContain(buildClaimCoinSvg());
  });

  test('claimed or broken: no coin at all', () => {
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: 7, uid: '1' })).not.toContain('mzs-claim');
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: 0, uid: '1' })).toContain('>0</b>');
  });

  test('a paid claim: the "+3" flash is the coin and text, not a button, hidden from readers (the live region says it)', () => {
    const html = buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: 7, earned: { coins: 3, fading: false }, uid: '1' });
    expect(html).toContain(`<span class="mzs-earned" aria-hidden="true">${buildClaimCoinSvg()}<span class="mzs-claim-text">+3</span></span>`);
    expect(html).not.toContain('<button');
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: 7, earned: { coins: 3, fading: true }, uid: '1' })).toContain('class="mzs-earned is-fading"');
    // Gone = no element at all (no empty slot left behind).
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: 7, earned: null, uid: '1' })).not.toContain('mzs-earned');
    // Never both: a waiting tap coin wins over a flash.
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: true, day: 7, earned: { coins: 3, fading: false }, uid: '1' })).not.toContain('mzs-earned');
  });

  test('junk day counts print 0, never NaN or a negative', () => {
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: Number.NaN, uid: '1' })).toContain('>0</b>');
    expect(buildStreakBadgeMarkup({ claimCoins: 3, claimReady: false, day: -4, uid: '1' })).toContain('>0</b>');
  });
});

describe('streak badge css (Zac: NO border around the coin and "+N")', () => {
  test('the claim carries no border, outline, box-shadow, background or radius', () => {
    const claim = rule('.mzs-claim');
    expect(claim).toMatch(/border:\s*0;/);
    expect(claim).toMatch(/box-shadow:\s*none;/);
    expect(claim).toMatch(/background:\s*none;/);
    expect(claim).toMatch(/outline:\s*0;/);
    expect(claim).not.toContain('border-radius');
    expect(rule('.mzs-claim::after')).not.toMatch(/border|background|box-shadow|outline/);
    expect(rule('.mzs-coin')).not.toMatch(/border|box-shadow|background|outline/);
    expect(rule('.mzs-claim:focus-visible')).not.toMatch(/border|box-shadow|background|outline/);
  });

  test('the pulse and the focus ring are shape glows (filter), never a box', () => {
    const keyframes = css.slice(css.indexOf('@keyframes mzsClaim'), css.indexOf('}\n\n', css.indexOf('@keyframes mzsClaim') + 40) + 1);
    expect(keyframes).toContain('filter: drop-shadow(');
    expect(keyframes).not.toContain('box-shadow');
    expect(css).not.toMatch(/box-shadow:(?!\s*none)/);
  });

  test('keeps the coin and "+N" on the pixels the bordered pick had (padding 0 10px 0 5px), with an invisible 44 px target', () => {
    expect(rule('.mzs-claim')).toMatch(/padding:\s*0 10px 0 5px;/);
    expect(rule('.mzs-claim')).toMatch(/height:\s*26px;/);
    expect(rule('.mzs-claim::after')).toMatch(/inset:\s*-9px -4px;/);
  });

  test('no colour literal in the css (colours come from streakArt.ts); reduced motion reads the root value, not the media query', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toContain('prefers-reduced-motion');
    expect(css).toContain(":root[data-mazer-motion='reduced'] .mzs-claim");
  });

  test('every fit step past "full" drops the "+N" text (the small step once forgot to: root 122 px wide at 320, regression)', () => {
    for (const step of ['is-fit-coin', 'is-fit-small']) {
      expect(css).toContain(`.mazer-streak-badge.${step} .mzs-claim-text`);
      expect(css).toContain(`.mazer-streak-badge.${step} .mzs-claim`);
    }
    expect(rule('.mazer-streak-badge.is-fit-small .mzs-ico')).toMatch(/width:\s*20px;/);
  });

  test('the badge never takes taps except the claim button', () => {
    expect(rule('.mazer-streak-badge')).toMatch(/pointer-events:\s*none;/);
    expect(rule('.mzs-claim')).toMatch(/pointer-events:\s*auto;/);
    expect(rule('.mzs-earned')).toMatch(/pointer-events:\s*none;/);
  });

  test('the paid "+N" (bug 2026-12-27): no pulse, no box, a 0.4 s fade that holds at 0; Reduce Motion skips the fade', () => {
    const earned = rule('.mzs-earned');
    expect(earned).not.toMatch(/animation|border|box-shadow|background/);
    expect(rule('.mzs-earned.is-fading')).toMatch(/animation:\s*mzsEarnedOut 0\.4s ease-out forwards;/);
    expect(css).toContain('@keyframes mzsEarnedOut');
    const reduced = rule(":root[data-mazer-motion='reduced'] .mzs-earned.is-fading");
    expect(reduced).toMatch(/animation:\s*none;/);
    expect(reduced).toMatch(/opacity:\s*0;/);
    expect(css).not.toMatch(/\.mzs-earned[^{]*\{[^}]*infinite/);
  });
});

describe('streak badge module boundaries', () => {
  const source = readFileSync(resolve(root, 'src/ui/streak/streakBadge.ts'), 'utf8');
  test('reads and writes no storage and imports no dom primitives', () => {
    expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|fetch\(/);
    expect(source).not.toMatch(/from '\.\.\/dom/);
  });
});
