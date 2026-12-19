import { describe, expect, it } from 'vitest';
import {
  LEGACY_PHONE_PLAY_LABEL_RISE_PX,
  resolveFrontDoorLabelReveal,
  resolvePhonePlayLabelCell
} from '../../src/legacy-runtime/legacyFrontDoorLabelReveal';

/** Walk a demo-board lifecycle (build 0 -> 1, deconstruct 1 -> 0, rebuild) and return what the label draws at. */
const drive = (sequence: readonly number[], resetAt: ReadonlySet<number> = new Set()): number[] => {
  let latched = false;
  return sequence.map((rawProgress, index) => {
    if (resetAt.has(index)) {
      latched = false;
    }
    const reveal = resolveFrontDoorLabelReveal({ rawProgress, latched });
    latched = reveal.latched;
    return reveal.progress;
  });
};

describe('TAP TO PLAY reveal latch (letter drop-out fix)', () => {
  const build = [0, 0.2, 0.5, 0.8, 1];
  const deconstruct = [1, 0.75, 0.4, 0.1, 0];

  it('still builds in with the board on entry', () => {
    expect(drive(build)).toEqual(build);
  });

  it('keeps every letter while the demo board deconstructs and rebuilds', () => {
    const drawn = drive([...build, ...deconstruct, ...build, ...deconstruct]);
    expect(drawn.slice(build.length)).toEqual(new Array(drawn.length - build.length).fill(1));
  });

  it('replays the entrance build after the scene left the menu', () => {
    const sequence = [...build, ...deconstruct, ...build];
    const drawn = drive(sequence, new Set([build.length + deconstruct.length]));
    expect(drawn.slice(build.length + deconstruct.length)).toEqual(build);
  });

  it('treats a bad progress as hidden, never as built', () => {
    expect(resolveFrontDoorLabelReveal({ rawProgress: Number.NaN, latched: false })).toEqual({ progress: 0, latched: false });
  });
});

describe('smaller, raised phone TAP TO PLAY', () => {
  it('draws at 3/4 of the fitted cell, never under 3 px unless the box is smaller', () => {
    expect(resolvePhonePlayLabelCell(4)).toBe(3);
    expect(resolvePhonePlayLabelCell(5)).toBe(4);
    expect(resolvePhonePlayLabelCell(8)).toBe(6);
    expect(resolvePhonePlayLabelCell(3)).toBe(3);
    expect(resolvePhonePlayLabelCell(2)).toBe(2);
  });

  it('sits higher than the MAZER-UI-050 spot', () => {
    expect(LEGACY_PHONE_PLAY_LABEL_RISE_PX).toBeGreaterThan(14);
  });
});
