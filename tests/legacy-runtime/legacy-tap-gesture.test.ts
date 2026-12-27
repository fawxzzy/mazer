import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import {
  LEGACY_TAP_SLOP_PX,
  LegacyTapGesture,
  bindLegacyTap,
  resolveLegacyTapGesture,
  type LegacyTapPointer
} from '../../src/legacy-runtime/legacyTapGesture';

// Live audit 2026-12-26: a scroll or drag that started on the Menu button, a Menu row or a sheet button fired it,
// because every canvas button acted on pointerdown. A tap is now press + release within the slop.

type Listener = (pointer: LegacyTapPointer) => void;
const emitter = () => {
  const listeners = new Map<string, Listener[]>();
  return {
    emit(event: string, pointer: LegacyTapPointer) {
      for (const listener of listeners.get(event) ?? []) {
        listener(pointer);
      }
    },
    on(event: string, listener: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return this;
    }
  };
};
const pointer = (x: number, y: number, extra: Partial<LegacyTapPointer> = {}): LegacyTapPointer => ({ id: 1, x, y, ...extra });

describe('LegacyTapGesture (pure)', () => {
  test('press and release on the same key within the slop is a tap', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 100, 100);
    gesture.move(1, 103, 104);
    expect(gesture.release(1, 'a', 103, 104, false)).toBe(true);
  });

  test('a drag past the slop is not a tap, even when it comes back to the start', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 100, 100);
    gesture.move(1, 100, 100 + LEGACY_TAP_SLOP_PX + 1);
    gesture.move(1, 100, 100);
    expect(gesture.release(1, 'a', 100, 100, false)).toBe(false);
  });

  test('a release past the slop with no moves seen (a press from a DOM sheet) is not a tap', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 100, 100);
    expect(gesture.release(1, 'a', 100, 180, false)).toBe(false);
  });

  test('a cancelled touch or a cancelled gesture (sheet scroll) never taps', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 100, 100);
    expect(gesture.release(1, 'a', 100, 100, true)).toBe(false);
    gesture.press(1, 'a', 100, 100);
    gesture.cancel(1);
    expect(gesture.release(1, 'a', 100, 100, false)).toBe(false);
  });

  test('release on another key, or with no press, is not a tap; the press is consumed', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 100, 100);
    expect(gesture.pressedKey(1)).toBe('a');
    expect(gesture.release(1, 'b', 100, 100, false)).toBe(false);
    expect(gesture.isPressed(1)).toBe(false);
    expect(gesture.release(1, 'a', 100, 100, false)).toBe(false);
  });

  test('pointers are tracked apart', () => {
    const gesture = new LegacyTapGesture();
    gesture.press(1, 'a', 0, 0);
    gesture.press(2, 'b', 50, 50);
    gesture.move(2, 200, 50);
    expect(gesture.release(1, 'a', 0, 0, false)).toBe(true);
    expect(gesture.release(2, 'b', 50, 50, false)).toBe(false);
  });
});

describe('bindLegacyTap (wiring)', () => {
  const setup = () => {
    const input = emitter();
    const scene = { input };
    const button = emitter();
    const onTap = vi.fn();
    const onPress = vi.fn();
    bindLegacyTap(scene, button, 'menu-toggle', onTap, { onPress });
    // The scene-wide pointerup clears the press after the button read it (registered by the first bind, so it runs after).
    const release = (p: LegacyTapPointer) => {
      button.emit('pointerup', p);
      input.emit('pointerup', p);
    };
    return { button, input, onPress, onTap, release, scene };
  };

  test('a press alone never acts (the old bug); the release completes the tap', () => {
    const { button, onPress, onTap, release } = setup();
    button.emit('pointerdown', pointer(10, 10));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onTap).not.toHaveBeenCalled();
    release(pointer(11, 10));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  test('a scroll that starts on the button does nothing', () => {
    const { button, input, onTap, release } = setup();
    button.emit('pointerdown', pointer(10, 10));
    input.emit('pointermove', pointer(10, 60));
    release(pointer(10, 90));
    expect(onTap).not.toHaveBeenCalled();
  });

  test('a drag out and back onto the button does nothing', () => {
    const { button, input, onTap, release } = setup();
    button.emit('pointerdown', pointer(10, 10));
    input.emit('pointermove', pointer(60, 10));
    input.emit('pointermove', pointer(10, 10));
    release(pointer(10, 10));
    expect(onTap).not.toHaveBeenCalled();
  });

  test('a press released elsewhere is forgotten, so a later release on the button alone is not a tap', () => {
    const { button, input, onTap, release } = setup();
    button.emit('pointerdown', pointer(10, 10));
    input.emit('pointerup', pointer(12, 10)); // released on no button
    release(pointer(10, 10));
    expect(onTap).not.toHaveBeenCalled();
  });

  test('a rebuilt button with the same key completes the tap; another key does not', () => {
    const { button, onTap, scene } = setup();
    const rebuilt = emitter();
    bindLegacyTap(scene, rebuilt, 'menu-toggle', onTap);
    const other = emitter();
    const otherTap = vi.fn();
    bindLegacyTap(scene, other, 'menu-row:settings', otherTap);
    button.emit('pointerdown', pointer(10, 10));
    rebuilt.emit('pointerup', pointer(10, 10));
    expect(onTap).toHaveBeenCalledTimes(1);
    button.emit('pointerdown', pointer(10, 10));
    other.emit('pointerup', pointer(10, 10));
    expect(otherTap).not.toHaveBeenCalled();
  });

  test('a sheet scroll cancel and gameout stop the tap', () => {
    const { button, input, onTap, release, scene } = setup();
    button.emit('pointerdown', pointer(10, 10));
    resolveLegacyTapGesture(scene).cancel(1);
    release(pointer(10, 10));
    button.emit('pointerdown', pointer(10, 10));
    input.emit('gameout', pointer(10, 10));
    release(pointer(10, 10));
    expect(onTap).not.toHaveBeenCalled();
  });

  test('a scene without an input plugin still binds (render test doubles)', () => {
    const button = emitter();
    const onTap = vi.fn();
    bindLegacyTap({}, button, 'x', onTap);
    button.emit('pointerdown', pointer(0, 0));
    button.emit('pointerup', pointer(0, 0));
    expect(onTap).toHaveBeenCalledTimes(1);
  });
});

describe('same-class sweep: no canvas button acts on the press (source pin)', () => {
  const dropdown = readFileSync('src/render/menuDropdownButtons.ts', 'utf8');
  const scene = readFileSync('src/scenes/MenuScene.ts', 'utf8');

  test('the Menu dropdown (toggle, quick chips, scrim, rows) binds taps only', () => {
    expect(dropdown).not.toMatch(/background\.on\('pointerdown'/);
    for (const key of ["'menu-toggle'", '`menu-quick:${item.id}`', "'menu-scrim'", '`menu-row:${row.item.id}`']) {
      expect(dropdown).toContain(`bindLegacyTap(scene, background, ${key}`);
    }
  });

  test('every MenuScene button factory binds taps only', () => {
    expect(scene).not.toMatch(/background\.on\('pointerdown'/);
    for (const key of ['`settings-row:${input.label}`', '`sheet-exit:${kind}`', '`board-tab:${tab.id}`', '`action:${text}`', '`button:${options.semanticAction ?? text}`']) {
      expect(scene).toContain(`bindLegacyTap(this, background, ${key}`);
    }
  });

  test('a started sheet scroll cancels the tap; the scrim close and tap-anywhere start act on the release', () => {
    expect(scene).toContain('resolveLegacyTapGesture(this).cancel(pointer.id);');
    expect(scene).toContain("this.legacySceneTap.press(pointer.id, 'overlay-scrim', point.x, point.y);");
    expect(scene).toContain("this.legacySceneTap.press(pointer.id, 'front-door-anywhere', point.x, point.y);");
    expect(scene).toContain('if (this.handleLegacySceneTapRelease(pointer, currentlyOver.length)) {');
    // Absence pin as a regex: the press-time start call is gone in any form.
    expect(scene).not.toMatch(/handleFrontDoorTapAnywhere\(\s*pointer\s*,\s*currentlyOver\.length\s*\)/);
    // The play Menu button (fixed touch control): arm on press, open on the release, on both the Phaser and DOM paths.
    expect(scene).toContain("this.legacySceneTap.press(pointerId ?? -1, 'play-pause', x, y);");
    expect(scene).toContain('if (this.releaseLegacyPlayPauseTap(pointer.id, point.x, point.y, pointer.wasCanceled === true)) {');
    expect(scene).toContain("const releasedPause = this.releaseLegacyPlayPauseTap(event.pointerId, releasePoint.x, releasePoint.y, event.type === 'pointercancel');");
  });
});
