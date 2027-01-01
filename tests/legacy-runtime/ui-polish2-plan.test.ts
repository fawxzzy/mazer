/**
 * UI polish pass 2 (polish-pass2-20270101): the first-tap audio stall.
 *
 * Measured root cause (dev build, Chromium phone emulation, fresh browser, Start tap on the menu): the first pointerdown ran
 * `new AudioContext()` inside the audio-unlock listener, a 250-480 ms synchronous task inside the tap that opens the
 * mode selector (and the menu, and Mail: any first tap). Fix behind ?polish2=on: build the context suspended ahead of the tap
 * (`prepare`), so the tap only calls `resume()`.
 */
import { describe, expect, test, vi } from 'vitest';
import { installLegacyAudioUnlock, createLegacySoundEffects, type LegacyAudioContextLike } from '../../src/legacy-runtime/legacySoundEffects';
import { MENU_AUDIO_PREPARE_DELAY_MS, resolveMenuAudioPrepareDelayMs } from '../../src/ui/polish/uiPolish2Plan';

const makeContext = (state = 'suspended') => ({
  currentTime: 0,
  destination: {},
  state,
  resume: vi.fn(async () => undefined),
  createOscillator: vi.fn(),
  createGain: vi.fn()
}) as unknown as LegacyAudioContextLike & { resume: ReturnType<typeof vi.fn> };

describe('polish2: menu audio prepare plan', () => {
  test('flag off: no early build (the context is built inside the first tap, as today)', () => {
    expect(resolveMenuAudioPrepareDelayMs(false)).toBeNull();
  });
  test('flag on: built ahead of the tap, after the chunk warm-up start (1200 ms mode-select prefetch)', () => {
    expect(resolveMenuAudioPrepareDelayMs(true)).toBe(MENU_AUDIO_PREPARE_DELAY_MS);
    expect(MENU_AUDIO_PREPARE_DELAY_MS).toBeGreaterThan(1200);
  });
});

describe('polish2: LegacySoundEffects.prepare', () => {
  test('builds the context once, does not resume it, and only while sound is enabled', () => {
    const context = makeContext();
    const factory = vi.fn(() => context);
    const effects = createLegacySoundEffects(factory);
    expect(effects.prepare(false)).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    expect(effects.hasContext()).toBe(false);
    expect(effects.prepare(true)).toBe(true);
    expect(effects.prepare(true)).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(context.resume).not.toHaveBeenCalled();
    expect(effects.hasContext()).toBe(true);
  });

  test('the first tap after prepare only resumes (no second build); the listener removes itself', () => {
    const context = makeContext();
    const factory = vi.fn(() => context);
    const effects = createLegacySoundEffects(factory);
    effects.prepare(true);
    const listeners = new Map<string, () => void>();
    const target = {
      addEventListener: (name: string, fn: () => void) => { listeners.set(name, fn); },
      removeEventListener: (name: string) => { listeners.delete(name); }
    };
    installLegacyAudioUnlock(effects, () => true, target as unknown as EventTarget);
    listeners.get('pointerdown')?.();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  test('a factory that returns null or throws marks audio failed without throwing; unlock then stays false', () => {
    const none = createLegacySoundEffects(() => null);
    expect(none.prepare(true)).toBe(false);
    expect(none.unlock(true)).toBe(false);
    const boom = createLegacySoundEffects(() => { throw new Error('no audio'); });
    expect(boom.prepare(true)).toBe(false);
  });

  test('flag-off behaviour is unchanged: unlock alone still builds and resumes in the tap', () => {
    const context = makeContext();
    const factory = vi.fn(() => context);
    const effects = createLegacySoundEffects(factory);
    expect(effects.unlock(true)).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalledTimes(1);
  });
});
