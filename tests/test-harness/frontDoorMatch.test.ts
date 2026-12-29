import { describe, expect, test } from 'vitest';
import { FRONT_DOOR_TOLERANCE_CSS, compareFrontDoorBoxes } from '../../scripts/test-harness/dailyMatch.mjs';

/*
 * Zac 2026-12-29: the mode select's mode name sits where MAZER sits, Enter where TAP TO PLAY sits, the Back X where the
 * dropdown menu button sits (harness box diff within 1 px). The harness reads the menu's boxes from the scene's QA hook and
 * the mode select's from the DOM; this pins the comparison itself.
 */
const menu = {
  menu: { h: 40, w: 40, x: 323, y: 14 },
  play: { h: 70, w: 295, x: 40, y: 580 },
  title: { h: 28, w: 116, x: 129.5, y: 30 }
};

describe('front door box match (mode select vs main menu)', () => {
  test('same boxes pass, a word box only needs the same line, letter height and centre', () => {
    const select = { ...menu, title: { h: 28, w: 164, x: 105.5, y: 30.4 } };
    const out = compareFrontDoorBoxes(menu, select, { menu: 'box', play: 'box', title: 'word' });
    expect(out.problems).toEqual([]);
    expect(out.notes).toHaveLength(3);
    expect(FRONT_DOOR_TOLERANCE_CSS).toBe(1);
  });

  test('a box off by more than 1 px fails with the edge named', () => {
    const out = compareFrontDoorBoxes(menu, { ...menu, play: { ...menu.play, y: 582 } }, { play: 'box' });
    expect(out.problems[0]).toMatch(/play off by more than 1 px \(top 580\.0 vs 582\.0\)/);
    const word = compareFrontDoorBoxes(menu, { ...menu, title: { h: 21, w: 116, x: 129.5, y: 30 } }, { title: 'word' });
    expect(word.problems[0]).toMatch(/height 28\.0 vs 21\.0/);
  });

  test('a missing box is a problem, never a pass', () => {
    const out = compareFrontDoorBoxes(menu, { play: menu.play }, { menu: 'box', play: 'box' });
    expect(out.problems).toEqual(['menu: box missing (main menu ok, mode select none)']);
    expect(compareFrontDoorBoxes(null, menu, { title: 'word' }).problems).toHaveLength(1);
  });
});
