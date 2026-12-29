import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs harness module without type declarations
import { ANNOUNCER_FADE_IN_MS, DAILY_ANNOUNCER_MAX_WIDTH_SHARE, DAILY_ANNOUNCER_WORD, MATCH_CHANNEL_TOLERANCE, compareAnnouncers, compareBoardRects, compareBuildIns, compareMazeFacts, diffDomSignatures, diffRgba, diffScreens, summariseAnnouncer } from '../../scripts/test-harness/dailyMatch.mjs';
import { DAILY_GAME_LEVEL_LABEL, DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE } from '../../src/legacy-runtime/dailyGameRun';
import { TEST_SCENARIOS } from '../../src/testHarness/scenarios';

/** A width x height RGBA buffer filled with one colour. */
const solid = (width: number, height: number, rgb: [number, number, number]): Uint8Array => {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) out.set([...rgb, 255], i * 4);
  return out;
};

describe('daily redo v2 match check (scripts/test-harness/dailyMatch.mjs)', () => {
  test('identical frames differ nowhere', () => {
    const a = solid(4, 3, [10, 20, 30]);
    expect(diffRgba(a, a.slice(), 4, 3, [])).toEqual({ box: null, compared: 12, differing: 0, share: 0 });
  });

  test('a changed pixel outside the masks counts, inside a mask it does not', () => {
    const a = solid(4, 4, [0, 0, 0]);
    const b = a.slice();
    b.set([200, 0, 0, 255], ((1 * 4) + 2) * 4); // pixel (2, 1)
    const open = diffRgba(a, b, 4, 4, []);
    expect(open.differing).toBe(1);
    expect(open.box).toEqual({ x0: 2, x1: 2, y0: 1, y1: 1 });
    const masked = diffRgba(a, b, 4, 4, [{ x0: 2, x1: 3, y0: 0, y1: 2 }]);
    expect(masked.differing).toBe(0);
    expect(masked.compared).toBe(14);
  });

  test('channel noise up to the tolerance is not a difference', () => {
    const a = solid(2, 2, [100, 100, 100]);
    const b = solid(2, 2, [100 + MATCH_CHANNEL_TOLERANCE, 100, 100]);
    expect(diffRgba(a, b, 2, 2, []).differing).toBe(0);
    expect(diffRgba(a, solid(2, 2, [101 + MATCH_CHANNEL_TOLERANCE, 100, 100]), 2, 2, []).share).toBe(1);
  });

  test('strict mode counts a small mark on a lit floor that the speck split forgives (se10 route chevrons, 2026-12-28)', async () => {
    const w = 40;
    const h = 20;
    const floor = solid(w, h, [74, 125, 94]);
    const marked = floor.slice();
    // A 5x5 chevron-sized patch, brighter green on the green floor: lit on both sides, smaller than the speck size.
    for (let y = 4; y < 9; y += 1) for (let x = 6; x < 11; x += 1) marked.set([61, 220, 132, 255], ((y * w) + x) * 4);
    const dir = mkdtempSync(join(tmpdir(), 'mazer-strict-diff-'));
    const a = join(dir, 'a.png');
    const b = join(dir, 'b.png');
    await sharp(Buffer.from(floor), { raw: { channels: 4, height: h, width: w } }).png().toFile(a);
    await sharp(Buffer.from(marked), { raw: { channels: 4, height: h, width: w } }).png().toFile(b);
    const loose = await diffScreens(a, b, [], 1);
    expect(loose.differing).toBe(25);
    expect(loose.realShare).toBe(0);
    const strict = await diffScreens(a, b, [], 1, { strict: true });
    expect(strict.realPixels).toBe(25);
    expect(strict.realShare).toBeCloseTo(25 / (w * h), 6);
    expect(strict.realBox).toEqual({ x0: 6, x1: 10, y0: 4, y1: 8 });
  });

  test('a small star lit on both sides in another colour is a speck; a star that appears or a long ring is real', () => {
    const w = 40;
    const h = 20;
    const put = (buf: Uint8Array, x: number, y: number, rgb: [number, number, number]): void => { buf.set([...rgb, 255], ((y * w) + x) * 4); };
    const a = solid(w, h, [2, 4, 12]);
    const b = a.slice();
    // Recoloured star: 3x3 at (2,2), red on one side, blue on the other.
    for (let y = 2; y < 5; y += 1) for (let x = 2; x < 5; x += 1) { put(a, x, y, [220, 40, 40]); put(b, x, y, [40, 40, 220]); }
    const speckOnly = diffRgba(a, b, w, h, [], MATCH_CHANNEL_TOLERANCE, 8);
    expect(speckOnly.differing).toBe(9);
    expect(speckOnly.speckPatches).toBe(1);
    expect(speckOnly.realPixels).toBe(0);
    expect(speckOnly.realShare).toBe(0);
    // A star only Daily has (dark on the Endless side) is real even though it is small.
    const appear = b.slice();
    put(appear, 10, 10, [200, 200, 200]);
    expect(diffRgba(a, appear, w, h, [], MATCH_CHANNEL_TOLERANCE, 8).realPixels).toBe(1);
    // A ring segment wider than the speck size is real even when both sides are lit.
    const ringA = solid(w, h, [2, 4, 12]);
    const ringB = ringA.slice();
    for (let x = 5; x < 35; x += 1) { put(ringA, x, 15, [90, 90, 90]); put(ringB, x, 15, [200, 90, 90]); }
    const ring = diffRgba(ringA, ringB, w, h, [], MATCH_CHANNEL_TOLERANCE, 8);
    expect(ring.speckPatches).toBe(0);
    expect(ring.realPixels).toBe(30);
    expect(ring.realBox).toEqual({ x0: 5, x1: 34, y0: 15, y1: 15 });
  });

  test('DOM signature diff lists the lines only one side has', () => {
    expect(diffDomSignatures(['a', 'b'], ['b', 'c'])).toEqual({ onlyDaily: ['c'], onlyEndless: ['a'] });
    expect(diffDomSignatures(['a'], ['a'])).toEqual({ onlyDaily: [], onlyEndless: [] });
  });

  test('every drive step a scenario names exists in the runner', () => {
    const runner = readFileSync('scripts/test-harness/run.mjs', 'utf8');
    const steps = new Set(TEST_SCENARIOS.flatMap((s) => s.drive ?? []));
    for (const step of steps) expect(runner.includes(`'${step}':`) || runner.includes(`  ${step}:`) || runner.includes(`DRIVE_STEPS.${step} =`), step).toBe(true);
  });
});

describe('level announcer verdict (Daily shows DAILY LEVEL where Endless shows its number)', () => {
  const frame = (t: number, word: string | null, alpha: number, x = 40) => ({ alpha, bounds: word ? { h: 30, w: 100, x, y: 100 } : null, gameH: 600, gameW: 300, t, visible: word !== null && alpha > 0, word });
  const run = (word: string, from = 100, to = 900) => [frame(0, null, 0), ...Array.from({ length: 1 + ((to - from) / 50) }, (_, i) => frame(from + (i * 50), word, 1)), frame(to + 50, null, 0)];

  test('the harness word is the app constant', () => {
    expect(DAILY_ANNOUNCER_WORD).toBe(DAILY_GAME_LEVEL_LABEL);
  });

  test('a Daily build-in that shows DAILY LEVEL in the Endless window passes', () => {
    const e = summariseAnnouncer('endless', run('12'));
    const d = summariseAnnouncer('daily', run('DAILY LEVEL', 150, 950));
    expect(e.problems).toEqual([]);
    expect(d.problems).toEqual([]);
    expect(compareAnnouncers(e, d).problems).toEqual([]);
  });

  test('the Daily label starts its maze wait later than the Endless number and still passes; without the wait read it fails', () => {
    const e = summariseAnnouncer('endless', run('12'));
    const late = run('DAILY LEVEL', 1300, 2100);
    const waited = summariseAnnouncer('daily', late.map((f) => ({ ...f, mazeStart: { source: 'worker', waitedMs: 1200 } })));
    expect(compareAnnouncers(e, waited).problems).toEqual([]);
    expect(compareAnnouncers(e, summariseAnnouncer('daily', late)).problems.join()).toMatch(/announcer start differs/);
  });

  test('a missing Daily label fails (never drew)', () => {
    const d = summariseAnnouncer('daily', [frame(0, null, 0), frame(500, null, 0)]);
    expect(d.problems.join()).toMatch(/never drew/);
  });

  test('Daily showing the level number instead fails', () => {
    expect(summariseAnnouncer('daily', run('12')).problems.join()).toMatch(/expected only "DAILY LEVEL"/);
  });

  test('a word outside the screen fails', () => {
    const off = run('DAILY LEVEL').map((f) => (f.bounds ? { ...f, bounds: { ...f.bounds, x: -20 } } : f));
    expect(summariseAnnouncer('daily', off).problems.join()).toMatch(/outside the screen/);
  });

  test('a Daily label that comes late, flashes, or moves fails the comparison', () => {
    const e = summariseAnnouncer('endless', run('12'));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', run('DAILY LEVEL', 1500, 2300))).problems.join()).toMatch(/start differs/);
    expect(compareAnnouncers(e, summariseAnnouncer('daily', run('DAILY LEVEL', 100, 200))).problems.join()).toMatch(/up 100 ms/);
    const moved = run('DAILY LEVEL').map((f) => (f.bounds ? { ...f, bounds: { ...f.bounds, x: 60 } } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', moved)).problems.join()).toMatch(/centre differs/);
    expect(compareAnnouncers(e, undefined).problems.join()).toMatch(/reads missing/);
  });

  test('a Daily fade that differs from the Endless fade, or a smaller glyph, fails', () => {
    const e = summariseAnnouncer('endless', run('12'));
    const dim = run('DAILY LEVEL').map((f) => (f.word ? { ...f, alpha: 0.6 } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', dim)).problems.join()).toMatch(/fade differs/);
    const small = run('DAILY LEVEL').map((f) => (f.bounds ? { ...f, bounds: { ...f.bounds, h: 20, y: 105 } } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', small)).problems.join()).toMatch(/glyph height differs/);
  });

  test('a smaller glyph passes only when the label at the number size would not fit the width (largest whole cell)', () => {
    // Endless "1": cell 7 (h 49). Daily 66 columns on a 300 px screen: 7 px cells = 462 px, cannot fit 0.86 x 300 = 258.
    const e = summariseAnnouncer('endless', run('1').map((f) => (f.bounds ? { ...f, bounds: { h: 49, w: 35, x: 132, y: 85 } } : f)));
    const fitted = run('DAILY LEVEL').map((f) => (f.bounds ? { ...f, bounds: { h: 21, w: 198, x: 51, y: 99 } } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', fitted)).problems).toEqual([]);
    // 2 px cells would leave room for 3 px ones: not width-bound, so it is just too small.
    const tooSmall = run('DAILY LEVEL').map((f) => (f.bounds ? { ...f, bounds: { h: 14, w: 132, x: 84, y: 102 } } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', tooSmall)).problems.join()).toMatch(/glyph height differs/);
    expect(DAILY_ANNOUNCER_MAX_WIDTH_SHARE).toBe(DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE);
  });

  test('the fade is compared head on the start and tail on the end, so a longer hold (bigger maze) still matches', () => {
    const fade = (from: number, to: number) => [frame(0, null, 0), ...Array.from({ length: 1 + ((to - from) / 50) }, (_, i) => {
      const t = from + (i * 50);
      return frame(t, 'w', Math.min(1, (t - from) / 300, (to - t) / 300 + 0.01));
    })];
    const e = summariseAnnouncer('endless', fade(100, 1900).map((f) => (f.word ? { ...f, word: '1' } : f)));
    const d = summariseAnnouncer('daily', fade(100, 2900).map((f) => (f.word ? { ...f, word: 'DAILY LEVEL' } : f)));
    expect(compareAnnouncers(e, d).problems).toEqual([]);
  });

  test('a reduced-motion 200 ms crossfade is compared on the engine clock, so a long first frame on the wall clock passes', () => {
    // Same engine timeline (digitAlpha = 1 - t / 200) on both sides; Daily's wall clock squeezes it into 3 frames.
    const cross = (word: string, walls: number[], scenes: number[]) => walls.map((t, i) => ({ ...frame(t, word, Number((1 - (scenes[i] / 200)).toFixed(3))), scene: 5000 + scenes[i] }));
    const e = summariseAnnouncer('endless', cross('1', [177, 200, 230, 260, 290, 311], [17, 50, 83, 117, 150, 183]));
    const d = summariseAnnouncer('daily', cross('DAILY LEVEL', [73, 85, 96], [17, 100, 183]));
    expect(e.clock).toBe('scene');
    const verdict = compareAnnouncers(e, d);
    expect(verdict.problems).toEqual([]);
    expect(verdict.notes.join()).toMatch(/span \(engine clock\): endless 166 ms, daily 166 ms/);
    // The engine clock still catches a Daily label cut short.
    const cut = summariseAnnouncer('daily', cross('DAILY LEVEL', [73, 85, 96], [17, 33, 50]));
    expect(compareAnnouncers(e, cut).problems.join()).toMatch(/up 33 ms vs endless 166 ms on the engine clock/);
  });
});

describe('announcer fade on the intro clock (QA introElapsedMs)', () => {
  // Full-motion shape: fade in over 300 ms, hold, fade out over 300 ms ending 600 ms before play-ready.
  const alphaAt = (e: number, ready: number) => Math.max(0, Math.min(1, e / 300, (ready - 600 - e) / 300));
  const frames = (word: string, ready: number, es: number[]) => es.map((e, i) => {
    const alpha = Number(alphaAt(e, ready).toFixed(3));
    return { alpha, bounds: alpha > 0 ? { h: 30, w: 100, x: 40, y: 100 } : null, expectedReadyMs: ready, gameH: 600, gameW: 300, intro: e, mode: 'play', phase: 'building', scene: 9000 + e, t: 100 + e + (i * 3), visible: alpha > 0.02, word: alpha > 0.02 ? word : null };
  });
  const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + (i * step));

  test('a long first frame that skips the fade-in head no longer counts as a different fade', () => {
    const e = summariseAnnouncer('endless', frames('1', 2500, every(170, 2400, 17)));
    const d = summariseAnnouncer('daily', frames('DAILY LEVEL', 3700, every(17, 3600, 17)));
    const v = compareAnnouncers(e, d);
    expect(v.problems).toEqual([]);
    expect(v.notes.join()).toMatch(/fade \(intro clock\): mean alpha gap 0 over/);
  });

  test('a Daily label cut short on the intro clock fails', () => {
    const e = summariseAnnouncer('endless', frames('1', 2500, every(17, 2400, 17)));
    const cut = frames('DAILY LEVEL', 3700, every(17, 3600, 17)).map((f) => (f.intro > 900 ? { ...f, alpha: 0, bounds: null, visible: false, word: null } : f));
    expect(compareAnnouncers(e, summariseAnnouncer('daily', cut)).problems.join()).toMatch(/fade differs on the intro clock/);
  });

  test('the fade-in input of each build (QA digitAlreadyVisible) is reported; it shapes only the head, so a differing head still passes', () => {
    // Endless faded in during a deconstruct (word up at the build start); the Daily faded in from 0 (the Endless rule too).
    const up = frames('1', 2500, every(17, 2400, 17)).map((f) => ({ ...f, alpha: f.intro < 300 ? 1 : f.alpha, armed: true, visible: true, word: '1' }));
    const fromZero = frames('DAILY LEVEL', 3700, every(17, 3600, 17)).map((f) => ({ ...f, armed: false }));
    const v = compareAnnouncers(summariseAnnouncer('endless', up), summariseAnnouncer('daily', fromZero));
    expect(v.problems).toEqual([]);
    expect(v.notes.join()).toMatch(/fade-in input differs \(word already up at the build start: endless true, daily false\)/);
    expect(v.notes.join()).toMatch(/intro curve heads: endless 17:1 .*; daily 17:0\.06/);
  });

  test('differing fade-in inputs leave the 900 ms fade-in head out of the mean (desktop-720 flipped endless/daily armed run to run), but a cut-short Daily still fails', () => {
    // The real fade-in lasts 900 ms: one side already up at the build start, the other rising from 0.
    const rise = (e: number) => Math.max(0, Math.min(1, e / 900));
    const shape = (word: string, ready: number, es: number[], armed: boolean) => es.map((e, i) => {
      const alpha = Number(Math.max(0, Math.min(armed ? 1 : rise(e), (ready - 600 - e) / 300)).toFixed(3));
      return { alpha, armed, bounds: alpha > 0 ? { h: 30, w: 100, x: 40, y: 100 } : null, expectedReadyMs: ready, gameH: 600, gameW: 300, intro: e, mode: 'play', phase: 'building', scene: 9000 + e, t: 100 + e + (i * 3), visible: alpha > 0.02, word: alpha > 0.02 ? word : null };
    });
    const up = shape('1', 2500, every(17, 2400, 17), true);
    const fromZero = shape('DAILY LEVEL', 3700, every(17, 3600, 17), false);
    const v = compareAnnouncers(summariseAnnouncer('endless', up), summariseAnnouncer('daily', fromZero));
    expect(v.problems).toEqual([]);
    expect(v.notes.join()).toMatch(/fade-in input differs/);
    const cut = fromZero.map((f) => (f.intro > 1500 ? { ...f, alpha: 0, bounds: null, visible: false, word: null } : f));
    expect(compareAnnouncers(summariseAnnouncer('endless', up), summariseAnnouncer('daily', cut)).problems.join()).toMatch(/fade differs on the intro clock/);
    // The harness mirror of the fade-in length must stay the source value.
    expect(readFileSync('src/render/levelAnnouncerFade.ts', 'utf8')).toMatch(new RegExp(`LEVEL_ANNOUNCER_FADE_IN_MS = ${ANNOUNCER_FADE_IN_MS};`));
  });

  test('a reduced-motion crossfade sampled in one frame is noted, a full-motion one with no shared frames fails', () => {
    const cross = (word: string, es: number[]) => es.map((e) => ({ alpha: Number((1 - (e / 200)).toFixed(3)), bounds: { h: 30, w: 100, x: 40, y: 100 }, expectedReadyMs: 200, gameH: 600, gameW: 300, intro: e, mode: 'play', phase: 'building', scene: 9000 + e, t: 100 + e, visible: true, word }));
    const v = compareAnnouncers(summariseAnnouncer('endless', cross('1', [17, 50, 83, 117, 150, 183])), summariseAnnouncer('daily', cross('DAILY LEVEL', [180])));
    expect(v.problems).toEqual([]);
    expect(v.notes.join()).toMatch(/reduced-motion crossfade sampled in \d shared frames, not compared/);
    const e = summariseAnnouncer('endless', frames('1', 2500, every(17, 2400, 17)));
    const sparse = summariseAnnouncer('daily', frames('DAILY LEVEL', 3700, [17, 1500, 3600]));
    expect(compareAnnouncers(e, sparse).problems.join()).toMatch(/only \d+ Endless frames line up/);
  });

  test('a reduced-motion build spanned by one long frame is "not sampled"; one normal frame to an idle board still fails', () => {
    const s = (t: number, scene: number, mode: string, phase: string, ready = false) => ({ alpha: 0, bounds: null, expectedReadyMs: 200, gameH: 600, gameW: 300, intro: null, mode, phase, ready, scene, t, visible: false, word: null });
    const straddled = summariseAnnouncer('endless', [s(0, 1000, 'menu', 'settled'), s(50, 1050, 'menu', 'settled'), s(1300, 2250, 'play', 'settled', true)]);
    expect(straddled.problems).toEqual([]);
    expect(straddled.unsampled).toBe(true);
    expect(straddled.notes.join()).toMatch(/build-in not sampled: one frame spanned 1200 ms/);
    const skipped = summariseAnnouncer('daily', [s(0, 1000, 'menu', 'settled'), s(17, 1017, 'play', 'idle', true)]);
    expect(skipped.problems.join()).toMatch(/never drew/);
    expect(skipped.problems.join()).toMatch(/never built in/);
    expect(compareBuildIns(straddled, summariseAnnouncer('daily', frames('DAILY LEVEL', 200, [20, 60]))).problems).toEqual([]);
  });

  test('the measured build starts at the intro clock origin, so a late first building frame does not shorten it', () => {
    const late = frames('1', 2500, every(229, 2483, 17)).concat([{ ...frames('1', 2500, [2483])[0], intro: null, phase: 'settled', ready: true, scene: 9000 + 2500 }]);
    expect(summariseAnnouncer('endless', late).sceneToReadyMs).toBe(2500);
  });
});

describe('build-in verdict (Daily builds the board in exactly like Endless)', () => {
  // menu frames, then play: idle -> building from..to -> settled, ready from readyAt.
  const timeline = (build: { from: number; to: number } | null, readyAt: number) => [
    ...[0, 50].map((t) => ({ alpha: 0, bounds: null, gameH: 600, gameW: 300, mode: 'menu', phase: 'settled', ready: false, t, visible: false, word: null })),
    ...Array.from({ length: 40 }, (_, i) => 100 + (i * 50)).map((t) => ({
      alpha: 0, bounds: null, gameH: 600, gameW: 300, mode: 'play',
      phase: build === null ? 'idle' : t < build.from ? 'idle' : t <= build.to ? 'building' : 'settled',
      ready: t >= readyAt, t, visible: false, word: null
    }))
  ];

  // A Daily try's frames carry the QA maze-start read (how long it waited for its worker-built maze after the tap).
  const asDaily = <T extends { mode: string }>(frames: T[], waitedMs = 0, source = 'worker') => frames
    .map((f) => (f.mode === 'play' ? { ...f, mazeStart: { source, waitedMs } } : f));

  test('the same build-in passes', () => {
    const e = summariseAnnouncer('endless', timeline({ from: 150, to: 1200 }, 1300));
    const d = summariseAnnouncer('daily', asDaily(timeline({ from: 200, to: 1250 }, 1350)));
    expect(e.phases).toEqual(['idle', 'building', 'settled']);
    expect(compareBuildIns(e, d).problems).toEqual([]);
  });

  test('a Daily that skips the build-in fails (the 2026-12-28 bug: straight to an idle board)', () => {
    const d = summariseAnnouncer('daily', timeline(null, 100));
    expect(d.problems.join()).toMatch(/never built in/);
    const e = summariseAnnouncer('endless', timeline({ from: 150, to: 1200 }, 1300));
    expect(compareBuildIns(e, d).problems.join()).toMatch(/daily skipped the build-in/);
  });

  test('a shorter build, a later start or an earlier play-ready fails', () => {
    const e = summariseAnnouncer('endless', timeline({ from: 150, to: 1200 }, 1300));
    expect(compareBuildIns(e, summariseAnnouncer('daily', timeline({ from: 150, to: 400 }, 1300))).problems.join()).toMatch(/build-in length differs/);
    expect(compareBuildIns(e, summariseAnnouncer('daily', timeline({ from: 900, to: 1950 }, 2050))).problems.join()).toMatch(/build-in start differs/);
    expect(compareBuildIns(e, summariseAnnouncer('daily', timeline({ from: 150, to: 1200 }, 200))).problems.join()).toMatch(/time to play-ready differs/);
  });

  // With the QA hook's engine numbers: each side against its own formula, on the engine clock (scene = t + 5000).
  const engine = (build: { from: number; to: number }, readyAt: number, expectedReadyMs: number, tiles: number) => timeline(build, readyAt)
    .map((f) => ({ ...f, buildTiles: f.phase === 'building' ? tiles : 0, expectedReadyMs: f.phase === 'building' ? expectedReadyMs : 0, scene: f.t + 5000 }));

  test('a bigger Daily maze that builds longer by the engine formula passes; one off its formula fails', () => {
    const e = summariseAnnouncer('endless', engine({ from: 150, to: 1200 }, 1300, 1150, 120));
    expect(e.sceneToReadyMs).toBe(1150);
    const longer = summariseAnnouncer('daily', asDaily(engine({ from: 150, to: 1700 }, 1800, 1650, 200)));
    expect(compareBuildIns(e, longer).problems).toEqual([]);
    const off = summariseAnnouncer('daily', engine({ from: 150, to: 1200 }, 1300, 1650, 200));
    expect(compareBuildIns(e, off).problems.join()).toMatch(/daily: build start to play-ready 1150 ms, the engine formula says 1650/);
    // Ready read late only because one long frame straddled the hand-over: the frame before it is in the formula, so it passes
    // with a note; the same late read after a normal frame still fails.
    const onTime = asDaily(engine({ from: 150, to: 1700 }, 1800, 1650, 200));
    const lastBuild = onTime.filter((f) => f.phase === 'building').at(-1)!;
    const straddled = onTime.map((f) => (f.ready ? { ...f, scene: lastBuild.scene + 260, t: f.t + 210 } : f)).filter((f, i, all) => !f.ready || f === all.find((g) => g.ready));
    const s = summariseAnnouncer('daily', straddled);
    expect(s.sceneToReadyMs).toBeGreaterThan(1650 + 150);
    const r = compareBuildIns(e, s);
    expect(r.problems.join()).not.toMatch(/engine formula says/);
    expect(r.notes.join()).toMatch(/within its resolution/);
    const never = summariseAnnouncer('daily', engine({ from: 150, to: 2100 }, 9999, 1650, 200));
    expect(compareBuildIns(e, never).problems.join()).toMatch(/daily: play-ready not seen/);
  });

  test('the Daily waits for its worker maze after the tap: the wait is taken off the start, held to its budget, and a frozen frame fails', () => {
    const e = summariseAnnouncer('endless', timeline({ from: 150, to: 1200 }, 1300));
    // Built 800 ms later than Endless, all of it the reported maze wait, the page kept drawing: passes, with the wait in a note.
    const waited = summariseAnnouncer('daily', asDaily(timeline({ from: 350, to: 1400 }, 1450), 200));
    expect(waited.mazeWaitMs).toBe(200);
    const ok = compareBuildIns(e, waited);
    expect(ok.problems).toEqual([]);
    expect(ok.notes.join()).toMatch(/daily maze: waited 200 ms for the worker build/);
    // The pre-salt-early wait (about 0.8 s) is over the 400 ms budget now.
    expect(compareBuildIns(e, summariseAnnouncer('daily', asDaily(timeline({ from: 950, to: 2000 }, 2050), 800))).problems.join()).toMatch(/waited 800 ms for its maze/);
    // The same late start without the wait read fails twice (no read, start differs).
    const unread = compareBuildIns(e, summariseAnnouncer('daily', timeline({ from: 950, to: 2000 }, 2050)));
    expect(unread.problems.join()).toMatch(/no maze-start read/);
    expect(unread.problems.join()).toMatch(/build-in start differs/);
    // Over the wait budget fails.
    expect(compareBuildIns(e, summariseAnnouncer('daily', asDaily(timeline({ from: 950, to: 2000 }, 2050), 3000))).problems.join()).toMatch(/waited 3000 ms for its maze/);
    // The 2026-12-28 stall: one ~1 s frame before the build-in (the maze built on the main thread) fails.
    const frozen = asDaily(timeline({ from: 950, to: 2000 }, 2050), 800, 'inline').filter((f) => f.t <= 100 || f.t >= 1000);
    expect(compareBuildIns(e, summariseAnnouncer('daily', frozen)).problems.join()).toMatch(/daily froze 900 ms in one frame/);
    // The same gap, flagged as the runner's own screenshot (harnessShot), is not the game freezing.
    const shot = frozen.map((f) => (f.t >= 1000 && f.t < 1050 ? { ...f, harnessShot: true } : f));
    expect(compareBuildIns(e, summariseAnnouncer('daily', shot)).problems.join()).not.toMatch(/froze/);
  });
});

describe('same-engine proof: a Daily try and Endless at the same seed and level are the same maze', () => {
  const facts = (over = {}) => ({ daily: false, gates: [{ axis: 'x', line: 3, x: 4, y: 5 }], goal: { x: 9, y: 2 }, gridDigest: '21x45:abc', height: 45, keys: { cells: [{ x: 1, y: 1 }], collected: 0, locked: true }, level: '100', seed: 7, start: { x: 0, y: 0 }, width: 21, ...over });

  test('identical facts pass, and the note says identical', () => {
    const r = compareMazeFacts(facts(), facts({ daily: true }));
    expect(r.problems).toEqual([]);
    expect(r.notes[0]).toContain('identical');
  });

  test('a different tile grid, size, key or Switch fails (a second maze source)', () => {
    expect(compareMazeFacts(facts(), facts({ daily: true, gridDigest: '21x45:def' })).problems.join()).toContain('gridDigest');
    expect(compareMazeFacts(facts(), facts({ daily: true, height: 21, width: 21 })).problems.join()).toContain('height');
    expect(compareMazeFacts(facts(), facts({ daily: true, keys: { cells: [], collected: 0, locked: false } })).problems.join()).toContain('keys differ');
    expect(compareMazeFacts(facts(), facts({ daily: true, gates: [] })).problems.join()).toContain('Switches differ');
  });

  test('fails fast when a side is missing or the Daily side is not a Daily try', () => {
    expect(compareMazeFacts(null, facts({ daily: true })).problems).toHaveLength(1);
    expect(compareMazeFacts(facts(), facts()).problems.join()).toContain('not a Daily try');
  });

  test('the board rect must match within half a css px; the note gives the gaps to each screen edge', () => {
    const view = { height: 800, width: 400 };
    const b = { h: 780, w: 400, x: 0, y: 10 };
    const same = compareBoardRects(b, { ...b, x: 0.3 }, view);
    expect(same.problems).toEqual([]);
    expect(same.notes[0]).toContain('"left":0');
    expect(compareBoardRects(b, { ...b, w: 300, x: 50 }, view).problems.length).toBeGreaterThan(0);
  });
});
