import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  LEGACY_SOUND_TOGGLE_MESSAGE_COPY,
  resolveLegacySoundToggleMessage
} from '../../src/legacy-runtime/legacySoundToggleMessage';

describe('F9: Menu Sound row toast (design batch A, 2026-12-19)', () => {
  test('says Sound on / Sound off under one id, success tone', () => {
    expect(LEGACY_SOUND_TOGGLE_MESSAGE_COPY).toEqual({ soundOff: 'Sound off.', soundOn: 'Sound on.' });
    expect(resolveLegacySoundToggleMessage(true)).toMatchObject({ copy: 'Sound on.', id: 'overlay.toggle.sound', source: 'overlay', tone: 'success' });
    expect(resolveLegacySoundToggleMessage(false)).toMatchObject({ copy: 'Sound off.', id: 'overlay.toggle.sound', tone: 'success' });
  });

  test('the Menu Sound toggle pushes it with the live setting', () => {
    const menuSceneSource = readFileSync(resolve(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');
    expect(menuSceneSource).toContain("import { resolveLegacySoundToggleMessage } from '../legacy-runtime/legacySoundToggleMessage';");
    expect(menuSceneSource).toContain('this.pushLegacyPlayerMessage(resolveLegacySoundToggleMessage(this.settings.soundEnabled));');
  });
});
