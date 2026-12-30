import { describe, expect, it } from 'vitest';
import { dailyShareText, formatDailyTime } from '../../src/ui/daily/dailyShare';

// The share text takes plain facts (the Mazer Generator's maze is not square and has no Daily-only wrap tiles); a route grid
// is optional and never invented.
const moves = 'RRDDLURD';
const base = { dateKey: '2026-12-17', grid: null, hasSwitch: true, moves, place: 7, size: '21x21', streak: 3, timeMs: 61_234 } as const;

describe('daily share text', () => {
  it('formats the time as m:ss.t', () => {
    expect(formatDailyTime(0)).toBe('0:00.0');
    expect(formatDailyTime(83_456)).toBe('1:23.4');
  });
  it('is deterministic and the header carries date, size, time, moves, place, streak', () => {
    const text = dailyShareText(base);
    expect(dailyShareText(base)).toBe(text);
    expect(text).toContain('Mazer Daily 2026-12-17 · 21x21 · Switch');
    expect(text).toContain(`1:01.2 · ${moves.length} moves · #7`);
    expect(text).toContain('3-day streak');
  });
  it('a size that is not square prints as played (WxH)', () => {
    expect(dailyShareText({ ...base, size: '21x33' })).toContain('21x33');
  });
  it('no grid unless the caller passes rows; rows go in as given', () => {
    expect(dailyShareText(base).split('\n')).toHaveLength(3);
    const text = dailyShareText({ ...base, grid: ['🟦🟩', '⬛🏁'] });
    expect(text.split('\n').slice(-2)).toEqual(['🟦🟩', '⬛🏁']);
  });
  it('omits place, the switch tag and a one-day streak', () => {
    const text = dailyShareText({ ...base, hasSwitch: false, place: null, streak: 1 });
    expect(text).not.toContain('#');
    expect(text).not.toContain('streak');
    expect(text).not.toContain('Switch');
  });
});
