/**
 * Look flags (2026-12-26): three look changes Zac has not picked yet, each behind one query flag whose default is today's look.
 * These tests pin the default (nothing set = today, byte for byte), the parsing, and that each flag reaches the code that draws
 * the thing (a flag nobody reads is the failure this file exists to catch).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  LOOK_DEMO_LEVEL_CAPTION,
  LOOK_MAIL_GAP_EXTRA_PX,
  LOOK_OPTIONS,
  TODAY_LOOK_FLAGS,
  resolveLookDemoLevelMode,
  resolveLookFlags,
  resolveLookMailGapExtraPx
} from '../../src/legacy-runtime/lookFlags';
import { resolveMailSymbolPlan } from '../../src/render/mailArt';

const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

describe('look flags: parsing', () => {
  test('no flag, an empty search or an unparsable one is today on all three', () => {
    for (const search of ['', '?', '?previewLevel=30', '?lookMailGap=', '%E0%A4%A']) {
      expect(resolveLookFlags(search)).toEqual(TODAY_LOOK_FLAGS);
    }
    expect(TODAY_LOOK_FLAGS).toEqual({ demoLevel: 'a', mailGap: 'a', modePeek: 'a' });
  });

  test('each flag takes a, b, c or d on its own and anything else is a', () => {
    for (const option of LOOK_OPTIONS) {
      expect(resolveLookFlags(`?lookMailGap=${option}`)).toEqual({ ...TODAY_LOOK_FLAGS, mailGap: option });
      expect(resolveLookFlags(`?lookModePeek=${option}`)).toEqual({ ...TODAY_LOOK_FLAGS, modePeek: option });
      expect(resolveLookFlags(`?lookDemoLevel=${option}`)).toEqual({ ...TODAY_LOOK_FLAGS, demoLevel: option });
    }
    for (const junk of ['e', 'B', 'bb', '1', 'on', ' b']) {
      expect(resolveLookFlags(`?lookMailGap=${junk}&lookModePeek=${junk}&lookDemoLevel=${junk}`)).toEqual(TODAY_LOOK_FLAGS);
    }
  });

  test('the three flags combine', () => {
    expect(resolveLookFlags('?runtimeDiagnostics=1&lookMailGap=c&lookModePeek=d&lookDemoLevel=b')).toEqual({ demoLevel: 'b', mailGap: 'c', modePeek: 'd' });
  });
});

describe('look flags: mail gap', () => {
  test('today adds nothing and each step adds 4 px', () => {
    expect(LOOK_MAIL_GAP_EXTRA_PX).toEqual({ a: 0, b: 4, c: 8, d: 12 });
    expect(resolveLookMailGapExtraPx('a')).toBe(0);
  });

  test('the envelope plan moves left by exactly the extra gap and the default plan is unchanged', () => {
    const input = { centerX: 340, centerY: 40, openProgress: 0, panelOpen: false, plateSize: 40, size: 36 };
    const today = resolveMailSymbolPlan(input);
    expect(resolveMailSymbolPlan({ ...input, extraGapPx: 0 })).toEqual(today);
    for (const option of LOOK_OPTIONS) {
      const extra = resolveLookMailGapExtraPx(option);
      const moved = resolveMailSymbolPlan({ ...input, extraGapPx: extra });
      expect(moved.x).toBe(today.x - extra);
      expect(moved.y).toBe(today.y);
    }
  });
});

describe('look flags: demo level', () => {
  test('a = today, b = caption, c = hidden, d = the player level', () => {
    expect(resolveLookDemoLevelMode('a')).toBe('today');
    expect(resolveLookDemoLevelMode('b')).toBe('caption');
    expect(resolveLookDemoLevelMode('c')).toBe('hidden');
    expect(resolveLookDemoLevelMode('d')).toBe('player');
    expect(LOOK_DEMO_LEVEL_CAPTION).toBe('DEMO LEVEL');
  });
});

describe('look flags: each flag reaches the code that draws the thing', () => {
  const scene = read('src/scenes/MenuScene.ts');
  const announcer = scene.slice(scene.indexOf('private drawLegacyLevelAnnouncer('), scene.indexOf('private drawLegacyLevelAnnouncerNumberGlyph('));

  test('the announcer only changes for the menu demo track, never for the player track', () => {
    expect(announcer).toContain("trackId === 'ai-runner' ? resolveLookDemoLevelMode(readLookFlags().demoLevel) : 'today'");
    expect(announcer).toContain("demoLevelMode === 'hidden'");
    expect(announcer).toContain("demoLevelMode === 'player' ? 'player' : trackId");
    expect(announcer).toContain("demoLevelMode === 'caption'");
    expect(announcer).toContain('LOOK_DEMO_LEVEL_CAPTION');
  });

  test('the caption draws into the same graphics without clearing it, so the number stays', () => {
    const caption = announcer.slice(announcer.indexOf("demoLevelMode === 'caption'"));
    expect(caption).toMatch(/drawLegacyGlyphWordTileBlock\(\s*this\.levelAnnouncerNumberGraphics,[\s\S]*?revealProgress,\s*false\s*\)/);
  });

  test('the Menu toggle gets the mail gap from the flag', () => {
    expect(scene).toContain('mailGapExtraPx: resolveLookMailGapExtraPx(readLookFlags().mailGap)');
  });

  test('the mode picker sets data-look-peek only for b, c and d, and the CSS answers each', () => {
    const mount = read('src/ui/modeSelect/modeSelectMount.ts');
    expect(mount).toContain("if (lookPeek !== 'a') layer.dataset.lookPeek = lookPeek;");
    const css = read('src/ui/modeSelect/modeSelect.css');
    for (const option of ['b', 'c', 'd']) {
      expect(css).toContain(`.mazer-mode-select[data-look-peek="${option}"]`);
    }
    // Today's rules are untouched: the base tile width and slot margin are still what the redesign pinned.
    expect(css).toContain('--mms-item-w: min(62cqw, 250px, 34vh);');
    expect(css).toMatch(/\.mms-slot \{[^}]*flex: 0 0 var\(--mms-item-w\);[^}]*margin: 0 8px;/);
    // The variants sit inside the portrait query, so landscape (short screens) keeps its own sizes.
    const block = css.slice(css.indexOf('Look flag lookModePeek'));
    expect(block).toContain('@media (min-height: 561px)');
  });
});
