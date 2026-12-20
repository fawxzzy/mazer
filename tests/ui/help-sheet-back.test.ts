import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHelpSheetBackSvg, resolveHelpSheetBackSpec } from '../../src/ui/help/helpSheetBack';
import { MENU_TOGGLE_PLATE_PX } from '../../src/render/menuToggleArt';
import { resolveSheetBackArrowGeometry } from '../../src/render/sheetBackControl';

/**
 * Help's back arrow (design batch A part 2): the DOM sheet paints the same control as Settings/Guide/Leaderboard, from
 * the same numbers. The spec is pure; the SVG builder is exercised with a tiny fake document (the repo's tests run in node).
 */

interface FakeNode {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: FakeNode[];
  setAttribute: (name: string, value: string) => void;
  append: (...nodes: FakeNode[]) => void;
}

const fakeDoc = (): Document => ({
  createElementNS: (_ns: string, tag: string): FakeNode => {
    const node: FakeNode = {
      append: (...nodes) => { node.children.push(...nodes); },
      attrs: {},
      children: [],
      setAttribute: (name, value) => { node.attrs[name] = value; },
      tag
    };
    return node;
  }
}) as unknown as Document;

describe('help sheet back arrow', () => {
  it('fills a 44 px (or larger) exit box and never shrinks below the touch minimum', () => {
    expect(resolveHelpSheetBackSpec(44, 0x62d9d0).boxPx).toBe(44);
    expect(resolveHelpSheetBackSpec(52, 0x62d9d0).boxPx).toBe(52);
    expect(resolveHelpSheetBackSpec(10, 0x62d9d0).boxPx).toBe(44);
    expect(resolveHelpSheetBackSpec(Number.NaN, 0x62d9d0).boxPx).toBe(44);
  });

  it('uses the Beacon plate size, the theme accent and the shared arrow geometry', () => {
    const spec = resolveHelpSheetBackSpec(44, 0x62d9d0);
    expect(spec.plate.size).toBe(Math.min(MENU_TOGGLE_PLATE_PX, 44));
    expect(spec.plate.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(spec.arrow.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(spec.arrow.segments).toEqual(resolveSheetBackArrowGeometry(22, 22, 44).segments);
    expect(spec.arrow.lineWidth).toBe(resolveSheetBackArrowGeometry(22, 22, 44).lineWidth);
    // A different accent changes the plate, nothing else about the geometry.
    const other = resolveHelpSheetBackSpec(44, 0xff3d9a);
    expect(other.plate.color).not.toBe(spec.plate.color);
    expect(other.arrow.segments).toEqual(spec.arrow.segments);
  });

  it('builds a decorative SVG: plate rect, arrow lines, aria-hidden, sized to the box', () => {
    const spec = resolveHelpSheetBackSpec(44, 0x62d9d0);
    const svg = createHelpSheetBackSvg(spec, fakeDoc()) as unknown as FakeNode;
    expect(svg.tag).toBe('svg');
    expect(svg.attrs['aria-hidden']).toBe('true');
    expect(svg.attrs.width).toBe('44');
    expect(svg.attrs.viewBox).toBe('0 0 44 44');
    expect(svg.attrs.class).toBe('mazer-help__back-art');
    expect(svg.children.filter((n) => n.tag === 'line')).toHaveLength(spec.arrow.segments.length);
    expect(svg.children.some((n) => n.tag === 'rect' && n.attrs.fill === spec.plate.color)).toBe(true);
  });
});

describe('help sheet header after the restyle (Zac 2026-12-19: matches the shared sheet)', () => {
  const popup = readFileSync(resolve(process.cwd(), 'src/ui/help/helpPopup.ts'), 'utf8');

  it('the header holds only the centred title; Close sits in a foot, and only off the shell', () => {
    expect(popup).toContain('head.append(heading);');
    expect(popup).not.toContain('head.append(heading, close)');
    expect(popup).not.toContain('mazer-help__kicker');
    expect(popup).toMatch(/if \(options\.shell !== true\) \{[\s\S]*?foot\.append\(close\);[\s\S]*?root\.append\(foot\);/);
  });
});
