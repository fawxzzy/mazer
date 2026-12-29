import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const probe = readFileSync(resolve(root, 'scripts/test-harness/parity/probe.mjs'), 'utf8');
const menu = readFileSync(resolve(root, 'src/scenes/MenuScene.ts'), 'utf8');

/** Private MenuScene members the probe reads at run time. A rename must fail here, not blind the probe. */
const SCENE_FIELDS = [
  'layout',
  'maze',
  'mode',
  'menuStaticDrawLifecyclePhase',
  'boardTileLayer',
  'boardTileStyle',
  'levelAnnouncerLabelText',
  'levelAnnouncerNumberGraphics',
  'progressionState',
  'startPinwheelLayer',
  'goalBeaconGraphics',
  'boardDynamicGraphics',
  'backdropGraphics'
];
const SCENE_METHODS = ['resolveActiveLegacyProgressionTrackId'];

const declaration = (name: string) => new RegExp(String.raw`(?:private|public|protected|readonly)\s+(?:readonly\s+)?${name}\b`);
const word = (name: string) => new RegExp(String.raw`\b${name}\b`);
const call = (name: string) => new RegExp(String.raw`\b${name}\s*\(`);

describe('parity probe field names exist on the play scene', () => {
  test.each(SCENE_FIELDS)('MenuScene declares %s', (name) => {
    expect(menu, name).toMatch(declaration(name));
  });

  test.each(SCENE_METHODS)('MenuScene declares method %s', (name) => {
    expect(menu, name).toMatch(call(name));
  });

  test('the probe only reads scene fields that are pinned here', () => {
    const used = new Set<string>();
    for (const m of probe.matchAll(/(?<![\w.])scene\??\.([A-Za-z_]+)/g)) used.add(m[1]);
    const known = new Set([...SCENE_FIELDS, ...SCENE_METHODS]);
    const unpinned = [...used].filter((n) => !known.has(n));
    expect(unpinned, 'add these to SCENE_FIELDS (and check they exist on MenuScene)').toEqual([]);
  });

  test('layout fields the probe reads exist in the scene source', () => {
    for (const f of ['boardLeft', 'boardTop', 'boardWidth', 'boardHeight', 'tileSize']) {
      expect(menu, f).toMatch(word(f));
    }
  });
});
