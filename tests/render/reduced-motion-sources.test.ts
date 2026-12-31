/**
 * Reduce Motion: System / On / Off, saved with the account's game settings, and ONE effective value that every
 * animation source reads (src/render/reducedMotion.ts, src/render/reducedMotionDom.ts).
 *
 * The regression this pins (2026-12-18 audit): DOM layers read `prefers-reduced-motion` themselves (five CSS
 * `@media` blocks, the control hint, the level-1 guide, the boot splash), so Settings > Reduce Motion "On" did not
 * reach them and a player could never choose full motion on a device that asks for reduced motion.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LEGACY_DEFAULTS, copyLegacySettings, type LegacySettings } from '../../src/legacy-runtime/legacyDefaults';
import {
  LEGACY_GAME_TOGGLE_STORAGE_KEY,
  canonicalizeGameToggleFingerprint,
  normalizeLegacyGameTogglePreferences,
  pickLegacyGameTogglePreferences,
  readLegacyGameToggleSettings,
  withLegacySoundDefaultOnMarker,
  writeLegacyGameToggleSettings
} from '../../src/legacy-runtime/legacyGameTogglePreferences';
import {
  applyLegacyOverlayToggleField,
  resolveLegacyOverlayToggleDisplayState
} from '../../src/legacy-runtime/legacyOverlayToggleFields';
import {
  resolveNextReducedMotionChoice,
  resolveReducedMotion,
  resolveReducedMotionChoice,
  resolveReducedMotionSource,
  resolveReducedMotionStateLabel,
  type ReducedMotionChoice
} from '../../src/render/reducedMotion';
import {
  MAZER_MOTION_ATTRIBUTE,
  publishMazerDeviceMotionAtBoot,
  publishMazerReducedMotion,
  readMazerReducedMotion
} from '../../src/render/reducedMotionDom';

const ROOT = resolve(__dirname, '../..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});
const SRC_FILES = walk(resolve(ROOT, 'src')).map((full) => relative(ROOT, full).replace(/\\/g, '/'));

class MemoryStorage {
  public values = new Map<string, string>();
  public getItem(key: string): string | null { return this.values.get(key) ?? null; }
  public setItem(key: string, value: string): void { this.values.set(key, value); }
}

const withChoice = (choice: ReducedMotionChoice): LegacySettings => ({
  ...copyLegacySettings(LEGACY_DEFAULTS),
  reducedMotionOff: choice === 'off',
  toggleReducedMotion: choice === 'on'
});

describe('the three choices and the effective value', () => {
  test('System follows the device; On and Off override it either way', () => {
    for (const device of [false, true]) {
      expect(resolveReducedMotion(device, false, false)).toBe(device);
      expect(resolveReducedMotion(device, true, false)).toBe(true);
      expect(resolveReducedMotion(device, false, true)).toBe(false);
    }
  });

  test('On wins when both stored booleans are set (two builds can never mean both)', () => {
    expect(resolveReducedMotionChoice(true, true)).toBe('on');
    expect(resolveReducedMotion(false, true, true)).toBe(true);
    expect(copyLegacySettings({ ...LEGACY_DEFAULTS, reducedMotionOff: true, toggleReducedMotion: true }).reducedMotionOff).toBe(false);
  });

  test('the default for a player who has not chosen is System', () => {
    expect(resolveReducedMotionChoice(LEGACY_DEFAULTS.toggleReducedMotion, LEGACY_DEFAULTS.reducedMotionOff)).toBe('system');
  });

  test('diagnostics source names the Off override', () => {
    expect(resolveReducedMotionSource(true, false, true)).toBe('setting-off');
    expect(resolveReducedMotionSource(false, false, true)).toBe('none');
    expect(resolveReducedMotionSource(true, true, false)).toBe('system+setting');
  });

  test('one tap flips the effective state and returns to System when that matches the device', () => {
    // Device with no preference: exactly the old System / On switch.
    expect(resolveNextReducedMotionChoice(false, 'system')).toBe('on');
    expect(resolveNextReducedMotionChoice(false, 'on')).toBe('system');
    // Device asking for reduced motion: System (reduced) -> Off (full motion) -> System.
    expect(resolveNextReducedMotionChoice(true, 'system')).toBe('off');
    expect(resolveNextReducedMotionChoice(true, 'off')).toBe('system');
    // A choice synced from another device still flips the effective state here.
    expect(resolveNextReducedMotionChoice(true, 'on')).toBe('off');
    expect(resolveNextReducedMotionChoice(false, 'off')).toBe('on');
    for (const device of [false, true]) {
      for (const choice of ['system', 'on', 'off'] as const) {
        const before = resolveReducedMotion(device, choice === 'on', choice === 'off');
        const next = resolveNextReducedMotionChoice(device, choice);
        expect(resolveReducedMotion(device, next === 'on', next === 'off')).toBe(!before);
      }
    }
  });

  test('state words: System / On / Off', () => {
    expect(resolveReducedMotionStateLabel('system')).toBe('System');
    expect(resolveReducedMotionStateLabel('on')).toBe('On');
    expect(resolveReducedMotionStateLabel('off')).toBe('Off');
  });
});

describe('the Settings row (one switch: effective state, word = choice)', () => {
  test('a device with no preference keeps today\'s row exactly (System off, On on)', () => {
    expect(resolveLegacyOverlayToggleDisplayState('toggleReducedMotion', withChoice('system'))).toEqual({ stateText: 'System', switchIsOn: false });
    const tapped = applyLegacyOverlayToggleField(withChoice('system'), 'toggleReducedMotion');
    expect(tapped).toMatchObject({ stateText: 'On', switchIsOn: true });
    expect(tapped.settings).toMatchObject({ reducedMotionOff: false, toggleReducedMotion: true });
    const back = applyLegacyOverlayToggleField(tapped.settings, 'toggleReducedMotion');
    expect(back).toMatchObject({ stateText: 'System', switchIsOn: false });
  });

  test('a reduced-motion device shows the switch lit on System, and a tap chooses Off (full motion)', () => {
    expect(resolveLegacyOverlayToggleDisplayState('toggleReducedMotion', withChoice('system'), true)).toEqual({ stateText: 'System', switchIsOn: true });
    const tapped = applyLegacyOverlayToggleField(withChoice('system'), 'toggleReducedMotion', true);
    expect(tapped).toMatchObject({ affectsBackdrop: true, affectsBoardDynamic: true, stateText: 'Off', switchIsOn: false });
    expect(tapped.settings).toMatchObject({ reducedMotionOff: true, toggleReducedMotion: false });
    const back = applyLegacyOverlayToggleField(tapped.settings, 'toggleReducedMotion', true);
    expect(back).toMatchObject({ stateText: 'System', switchIsOn: true });
    expect(back.settings).toMatchObject({ reducedMotionOff: false, toggleReducedMotion: false });
  });
});

describe('saved with the account game settings, compatible with older builds', () => {
  test('Off round-trips through the scoped store and the picked (synced) preferences', () => {
    const storage = new MemoryStorage();
    writeLegacyGameToggleSettings(storage, withChoice('off'));
    expect(JSON.parse(storage.getItem(LEGACY_GAME_TOGGLE_STORAGE_KEY) ?? '{}')).toMatchObject({ reducedMotionOff: true, toggleReducedMotion: false });
    expect(readLegacyGameToggleSettings(storage)).toMatchObject({ reducedMotionOff: true, toggleReducedMotion: false });
    expect(pickLegacyGameTogglePreferences(withChoice('off'))).toMatchObject({ reducedMotionOff: true, toggleReducedMotion: false });
  });

  test('a record from a build without Off reads as On or System, never the local Off', () => {
    const localOff = withChoice('off');
    expect(normalizeLegacyGameTogglePreferences({ toggleReducedMotion: false }, localOff).reducedMotionOff).toBe(false);
    expect(normalizeLegacyGameTogglePreferences({ toggleReducedMotion: true }, localOff)).toMatchObject({ reducedMotionOff: false, toggleReducedMotion: true });
    // A record with neither key keeps the fallback.
    expect(normalizeLegacyGameTogglePreferences({ hapticsEnabled: false }, localOff).reducedMotionOff).toBe(true);
    expect(normalizeLegacyGameTogglePreferences({ reducedMotionOff: true, toggleReducedMotion: true }).reducedMotionOff).toBe(false);
  });

  test('an account-sync fingerprint stored before Off is canonicalised, so the first load is not a phantom local edit', () => {
    const current = JSON.stringify(withLegacySoundDefaultOnMarker(pickLegacyGameTogglePreferences(LEGACY_DEFAULTS)));
    const parsed = JSON.parse(current) as Record<string, unknown>;
    delete parsed.reducedMotionOff;
    const older = JSON.stringify(parsed);
    expect(older).not.toBe(current);
    expect(canonicalizeGameToggleFingerprint(older)).toBe(current);
    expect(canonicalizeGameToggleFingerprint(current)).toBe(current);
  });
});

describe('the DOM value', () => {
  const fakeWindow = (deviceReduced: boolean) => {
    const attributes = new Map<string, string>();
    const root = {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) => { attributes.set(name, value); }
    };
    return { attributes, win: { document: { documentElement: root }, matchMedia: () => ({ matches: deviceReduced }) } };
  };

  test('boot seeds the device value; the published effective value wins over the device afterwards', () => {
    const { attributes, win } = fakeWindow(true);
    expect(readMazerReducedMotion(win)).toBe(true);
    publishMazerDeviceMotionAtBoot(win);
    expect(attributes.get(MAZER_MOTION_ATTRIBUTE)).toBe('reduced');
    publishMazerReducedMotion(win.document, false);
    expect(attributes.get(MAZER_MOTION_ATTRIBUTE)).toBe('full');
    expect(readMazerReducedMotion(win)).toBe(false);
    publishMazerDeviceMotionAtBoot(win);
    expect(attributes.get(MAZER_MOTION_ATTRIBUTE)).toBe('full');
  });
});

/* ------------------------------------------------------------------ */
/* Every animation source honours the one value                        */
/* ------------------------------------------------------------------ */

/** The only places allowed to read the device media query in code (the index.html pre-boot splash is outside src). */
const MEDIA_QUERY_READERS = new Set(['src/render/reducedMotionDom.ts', 'src/scenes/MenuScene.ts']);

const CSS_GATE_PREFIX = /^.*?(?::root(?:\[[^\]]*\])*\[data-mazer-motion='reduced'\](?:\[[^\]]*\])*|\.is-reduced-motion\b)\s*/;
/** The reduced attribute inside a compound root (`:root[data-mazer-polish='on'][data-mazer-motion='reduced'] .x`). */
const CSS_REDUCED_ATTR = "[data-mazer-motion='reduced']";
const CSS_FULL_ONLY =/^:root:not\(\[data-mazer-motion='reduced'\]\)\s+/;

/**
 * CSS motion that is NOT gated on purpose. Owner rule (Zac, 2026-11-12): reduced motion stops movement and pulsing,
 * never colour. Each entry: file | selector | why.
 */
const CSS_UNGATED_ALLOWED: ReadonlyArray<readonly [string, string, string]> = [
  ['src/ui/gameModeOptions/gameModeOptions.css', '.gm-v-peek .gm-item', 'border-color / box-shadow colour fade only'],
  ['src/ui/gameModeOptions/gameModeOptions.css', '.gm-v-type .gm-name', 'color fade only'],
  ['src/ui/gameModeOptions/gameModeOptions.css', '.gm-v-dial .gm-name', 'color fade only'],
  ['src/ui/modeSelect/modeSelect.css', '.mazer-mode-select', 'hue custom property: colour only'],
  ['src/ui/notice/inFlowNotice.css', '.mazer-inflow-notice', 'the scene passes reducedMotion: the --reduced class replaces it with a crossfade'],
  ['src/ui/notice/inFlowNotice.css', '.mazer-inflow-notice--reduced', 'the reduced-motion crossfade itself (opacity only)']
];

interface CssRule { readonly selector: string; readonly body: string }

const cssRules = (css: string): CssRule[] => {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const noKeyframes = noComments.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  return [...noKeyframes.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    body: match[2],
    selector: match[1].replace(/@media[^{]*$/, '').trim()
  }));
};

const isMotionDeclaration = (body: string): boolean => {
  const animation = /(?:^|;)\s*animation\s*:\s*([^;]+)/.exec(body)?.[1]?.trim();
  const transition = /(?:^|;)\s*transition\s*:\s*([^;]+)/.exec(body)?.[1]?.trim();
  return (animation !== undefined && animation !== 'none') || (transition !== undefined && transition !== 'none');
};

describe('every animation source honours the one reduced-motion value', () => {
  test('no source file reads prefers-reduced-motion except the DOM publisher and the scene listener', () => {
    const offenders = SRC_FILES
      .filter((file) => /\.(ts|css)$/.test(file) && !MEDIA_QUERY_READERS.has(file))
      .filter((file) => {
        const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /@media\s*\(\s*prefers-reduced-motion|matchMedia\s*\(\s*['"`]\(prefers-reduced-motion/.test(code);
      });
    expect(offenders).toEqual([]);
  });

  const scanCss = (): { ungated: string[]; usedAllowRows: Set<string> } => {
    const ungated: string[] = [];
    const usedAllowRows = new Set<string>();
    for (const file of SRC_FILES.filter((path) => path.endsWith('.css'))) {
      const rules = cssRules(read(file));
      const gated = new Set(rules.flatMap((rule) => rule.selector.split(',').map((part) => part.trim()))
        .filter((part) => CSS_GATE_PREFIX.test(part))
        // `.scope.is-reduced-motion .child` gates `.child`: drop everything up to and including the gate token.
        // `:root[data-mazer-polish='on'][data-mazer-motion='reduced'] .x` gates exactly `:root[data-mazer-polish='on'] .x`
        // (the same selector minus the reduced attribute, so the override can never lose on specificity).
        .flatMap((part) => {
          const stripped = part.replace(CSS_GATE_PREFIX, '').trim();
          const compound = /^:root\[(?!data-mazer-motion=)/.test(part) ? part.replace(CSS_REDUCED_ATTR, '').trim() : null;
          return compound ? [stripped, compound] : [stripped];
        }));
      for (const rule of rules.filter((candidate) => isMotionDeclaration(candidate.body))) {
        for (const part of rule.selector.split(',').map((piece) => piece.trim())) {
          if (CSS_GATE_PREFIX.test(part) || CSS_FULL_ONLY.test(part) || gated.has(part)) {
            continue;
          }
          const allowed = CSS_UNGATED_ALLOWED.some(([allowedFile, selector]) => allowedFile === file && selector === part);
          if (allowed) {
            usedAllowRows.add(`${file} ${part}`);
          } else {
            ungated.push(`${file} ${part}`);
          }
        }
      }
    }
    return { ungated, usedAllowRows };
  };

  test('every CSS animation or transition in src is gated by the root value, a class the scene sets, or listed as colour-only', () => {
    expect(scanCss().ungated).toEqual([]);
  });

  test('the allow-list has no stale rows (each row still names an ungated motion rule)', () => {
    const { usedAllowRows } = scanCss();
    const stale = CSS_UNGATED_ALLOWED.map(([file, selector]) => `${file} ${selector}`).filter((row) => !usedAllowRows.has(row));
    expect(stale).toEqual([]);
  });

  test('the DOM overlays and the boot splash read the published value, the scene folds in the Off choice and publishes', () => {
    for (const file of ['src/render/legacyControlHintOverlay.ts', 'src/render/legacyLevelOneGuide.ts', 'src/boot/bootSplash.ts']) {
      expect(read(file)).toContain('readMazerReducedMotion(');
    }
    const scene = read('src/scenes/MenuScene.ts');
    expect(scene).toMatch(/resolveReducedMotion\(\s*this\.legacyReducedMotionEnabled,\s*this\.settings\.toggleReducedMotion,\s*this\.settings\.reducedMotionOff\s*\)/);
    expect(scene).toContain('publishMazerReducedMotion(document, this.prefersLegacyReducedMotion())');
    expect(scene).toContain('applyLegacyOverlayToggleField(this.settings, fieldId, this.legacyReducedMotionEnabled)');
    expect(read('src/boot/main.ts')).toContain('publishMazerDeviceMotionAtBoot(window)');
  });

  test('the scene has one reduced-motion read: every gate goes through prefersLegacyReducedMotion()', () => {
    const scene = read('src/scenes/MenuScene.ts');
    expect(scene.match(/matchMedia\(\s*'\(prefers-reduced-motion: reduce\)'\s*\)/g)?.length).toBe(1);
    expect(scene.match(/resolveReducedMotion\(/g)?.length).toBe(1);
    // No Phaser camera shake, flash or particle emitter exists (each would need the gate).
    expect(scene).not.toMatch(/cameras\.main\.(shake|flash)\(|add\.particles\(/);
  });
});
