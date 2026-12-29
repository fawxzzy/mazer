import { describe, expect, it } from 'vitest';
import {
  formatDailyTimeLeftHm,
  frontDoorBoxesToCss,
  isFrontDoorBoxesUsable,
  resolveDailyTimeChip,
  resolveDailyTimeWording,
  resolveFrontDoorCssVars,
  type FrontDoorBoxes
} from '../../src/legacy-runtime/frontDoorBoxes';

const boxes: FrontDoorBoxes = {
  menu: { height: 40, left: 320, top: 12, width: 40 },
  play: { cell: 5, height: 63, left: 40, top: 580, width: 295 },
  title: { cell: 4, height: 28, left: 120, top: 30, width: 116 }
};

describe('front door boxes (flag dailyRedo: the mode select lines up with the main menu)', () => {
  it('maps game px to CSS px through the canvas rectangle (1:1 on a plain RESIZE page)', () => {
    expect(frontDoorBoxesToCss(boxes, { height: 667, width: 375 }, { height: 667, left: 0, top: 0, width: 375 })).toEqual(boxes);
    const half = frontDoorBoxesToCss(boxes, { height: 667, width: 375 }, { height: 333.5, left: 10, top: 5, width: 187.5 });
    expect(half.menu).toEqual({ height: 20, left: 170, top: 11, width: 20 });
    expect(half.title.cell).toBe(2);
    expect(half.play.cell).toBe(2.5);
  });

  it('writes one custom property per box edge, centred title x', () => {
    const vars = resolveFrontDoorCssVars(boxes);
    expect(vars['--mms-fd-title-center-x']).toBe('178px');
    expect(vars['--mms-fd-title-top']).toBe('30px');
    expect(vars['--mms-fd-play-width']).toBe('295px');
    expect(vars['--mms-fd-menu-left']).toBe('320px');
    expect(Object.keys(vars)).toHaveLength(11);
  });

  it('refuses boxes a scene that has not laid out would give', () => {
    expect(isFrontDoorBoxesUsable(boxes)).toBe(true);
    expect(isFrontDoorBoxesUsable(null)).toBe(false);
    expect(isFrontDoorBoxesUsable({ ...boxes, play: { ...boxes.play, width: 0 } })).toBe(false);
    expect(isFrontDoorBoxesUsable({ ...boxes, title: { ...boxes.title, top: Number.NaN } })).toBe(false);
    expect(isFrontDoorBoxesUsable({ ...boxes, play: { ...boxes.play, cell: 0 } })).toBe(false);
  });
});

describe('Daily time left as hours:minutes (Zac 2026-12-29)', () => {
  const at = (h: number, m: number, s = 0): number => Date.UTC(2026, 11, 29, h, m, s);
  it('counts down to 00:00 UTC, floored, two digits each, never 24:00', () => {
    expect(formatDailyTimeLeftHm(at(15, 0))).toBe('09:00');
    expect(formatDailyTimeLeftHm(at(15, 0, 30))).toBe('08:59');
    expect(formatDailyTimeLeftHm(at(23, 59, 59))).toBe('00:00');
    expect(formatDailyTimeLeftHm(at(0, 0))).toBe('23:59');
  });

  it('three wordings, ENDS by default, flipped by ?dailyTime=', () => {
    expect(resolveDailyTimeWording('')).toBe('ends');
    expect(resolveDailyTimeWording('?dailyTime=time')).toBe('time');
    expect(resolveDailyTimeWording('?dailyTime=bare')).toBe('bare');
    expect(resolveDailyTimeWording('?dailyTime=nope')).toBe('ends');
    expect(resolveDailyTimeChip(at(15, 0), 'ends')).toEqual({ label: 'Ends', value: '09:00' });
    expect(resolveDailyTimeChip(at(15, 0), 'time')).toEqual({ label: 'Time:', value: '09:00' });
    expect(resolveDailyTimeChip(at(15, 0), 'bare')).toEqual({ label: '', value: '09:00' });
  });
});
