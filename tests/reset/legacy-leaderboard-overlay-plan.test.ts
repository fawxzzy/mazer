import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LEGACY_DEFAULT_GAME_MODE_ID } from '../../src/legacy-runtime/legacyGameModes';
import { LEGACY_LEADERBOARD_ELLIPSIS, fitLegacyLeaderboardEllipsis } from '../../src/legacy-runtime/legacyLeaderboardNameFit';
import { buildLegacyLeaderboardModeTabs } from '../../src/legacy-runtime/legacyLeaderboardModeTabs';
import type { LegacyLeaderboardEntry } from '../../src/legacy-runtime/legacyLeaderboard';
import {
  LEGACY_LEADERBOARD_PLAN_VIEWPORTS,
  LEGACY_LEADERBOARD_SHEET_SIZES,
  buildLegacyLeaderboardOverlayPlan,
  resolveLegacyLeaderboardRowScreenRect,
  type LegacyLeaderboardOverlayPlan,
  type LegacyLeaderboardPlanRect
} from '../../src/legacy-runtime/legacyLeaderboardOverlayPlan';
import {
  buildLegacyLeaderboardViewModel,
  type LegacyLeaderboardViewState
} from '../../src/legacy-runtime/legacyLeaderboardView';
import {
  LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX,
  layoutLegacyLeaderboardOnlineCounter,
  resolveLegacyLeaderboardOnlineDisplay
} from '../../src/legacy-runtime/legacyLeaderboardOnlineCounter';
import { buildLegacySettingsSheetPlan, LEGACY_SETTINGS_SIZES } from '../../src/legacy-runtime/legacySettingsSheetPlan';
import { LEGACY_UI_MIN_TOUCH_TARGET } from '../../src/legacy-runtime/legacyUiStandards';

const entries = (count: number): LegacyLeaderboardEntry[] => (
  Array.from({ length: count }, (_, i) => ({
    isRequestingUser: false,
    playerLevel: String(500 - i),
    rank: String(i + 1),
    username: `player${i + 1}`
  }))
);

const baseState = (patch: Partial<LegacyLeaderboardViewState> = {}): LegacyLeaderboardViewState => ({
  entries: entries(50),
  errorMessage: null,
  online: true,
  selfRank: { hasUsername: true, playerLevel: '68', rank: '57' },
  selfUsername: 'qa-player',
  signedIn: true,
  status: 'ready',
  usernameGate: 'ok',
  ...patch
});

const SHAPES: Array<[string, Partial<LegacyLeaderboardViewState>]> = [
  ['ready, you outside top N', {}],
  ['ready, no self rank', { selfRank: null }],
  ['ready, 3 rows', { entries: entries(3) }],
  ['loading', { status: 'loading' }],
  ['empty', { entries: [], status: 'empty' }],
  ['error', { status: 'error' }],
  ['offline', { online: false, status: 'error' }],
  ['signed out', { signedIn: false }],
  ['needs username', { usernameGate: 'needs-username' }]
];

// The header Menu button's frame (40 px glyph at the trailing edge of the header row), as the scene resolves it.
const headerControlFor = (width: number): LegacyLeaderboardPlanRect => ({ height: 40, left: width - 56, top: 12, width: 40 });

const plans = LEGACY_LEADERBOARD_PLAN_VIEWPORTS.flatMap(({ height, width }) => (
  SHAPES.map(([label, patch]) => ({
    label: `${width}x${height} ${label}`,
    plan: buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(baseState(patch)), width, height, {}, { headerControl: headerControlFor(width) }),
    height,
    width
  }))
));

const inside = (inner: LegacyLeaderboardPlanRect, outer: LegacyLeaderboardPlanRect): boolean => (
  inner.left >= outer.left - 0.5
  && inner.top >= outer.top - 0.5
  && inner.left + inner.width <= outer.left + outer.width + 0.5
  && inner.top + inner.height <= outer.top + outer.height + 0.5
);
const overlaps = (a: LegacyLeaderboardPlanRect, b: LegacyLeaderboardPlanRect): boolean => (
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
);

describe.each(plans)('leaderboard plan: $label', ({ plan, height, width }) => {
  test('the card is centred horizontally, hangs under the header X and stays inside the viewport', () => {
    expect(plan.card.left).toBeGreaterThanOrEqual(0);
    expect(plan.card.left + plan.card.width).toBeLessThanOrEqual(width);
    expect(plan.card.top).toBeGreaterThanOrEqual(0);
    expect(plan.card.top + plan.card.height).toBeLessThanOrEqual(height);
    expect(Math.abs((plan.card.left + (plan.card.width / 2)) - (width / 2))).toBeLessThanOrEqual(1);
    const header = headerControlFor(width);
    expect(plan.card.top).toBeGreaterThanOrEqual(header.top + header.height + LEGACY_LEADERBOARD_SHEET_SIZES.headerGap);
  });

  test('the header X is >= 44 x 44, on screen and clear of the card; every action is >= 44 and inside the card', () => {
    expect(plan.exit.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(plan.exit.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(inside(plan.exit, { height, left: 0, top: 0, width })).toBe(true);
    expect(overlaps(plan.exit, plan.card)).toBe(false);
    if (plan.stateBlock?.action) {
      const action = plan.stateBlock.action;
      expect(action.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
      expect(action.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
      expect(inside(action, plan.card)).toBe(true);
    }
  });

  test('rows are at least 44 px; list, header and You row are disjoint and inside the card', () => {
    expect(LEGACY_LEADERBOARD_SHEET_SIZES.rowHeight).toBeGreaterThanOrEqual(44);
    expect(LEGACY_LEADERBOARD_SHEET_SIZES.selfRowHeight).toBeGreaterThanOrEqual(44);
    if (plan.list !== null) {
      for (const row of plan.list.rows) {
        expect(row.rect.height).toBeGreaterThanOrEqual(44);
      }
      expect(inside(plan.list.viewport, plan.card)).toBe(true);
      expect(overlaps(plan.list.viewport, plan.exit)).toBe(false);
      if (plan.columnHeader) {
        expect(overlaps(plan.list.viewport, plan.columnHeader.rect)).toBe(false);
        expect(inside(plan.columnHeader.rect, plan.card)).toBe(true);
      }
      if (plan.selfRow) {
        expect(plan.selfRow.rect.height).toBeGreaterThanOrEqual(44);
        expect(inside(plan.selfRow.rect, plan.card)).toBe(true);
        expect(overlaps(plan.selfRow.rect, plan.list.viewport)).toBe(false);
        expect(plan.selfRow.rect.top).toBeGreaterThanOrEqual(plan.list.viewport.top + plan.list.viewport.height);
      }
    }
  });

  test('the rail exists only when the rows truly overflow the list viewport', () => {
    if (plan.list === null) {
      return;
    }
    expect(plan.list.scrollable).toBe(plan.list.contentHeight > plan.list.viewport.height);
    expect(plan.list.maxScrollOffset).toBe(Math.max(0, plan.list.contentHeight - plan.list.viewport.height));
    // The rail sits in the card padding, never over the rows.
    expect(plan.list.railViewport.left + plan.list.railViewport.width)
      .toBeLessThan(plan.card.left + plan.card.width);
    if (!plan.list.scrollable) {
      expect(plan.card.height).toBe(Math.round(plan.naturalCardHeight));
    }
  });

  test('row columns never collide and keep room for the name', () => {
    for (const row of plan.list?.rows.slice(0, 1) ?? []) {
      expect(row.nameLeft).toBeGreaterThan(row.rankCenterX + 24);
      expect(row.nameMaxWidth).toBeGreaterThanOrEqual(80);
      expect(row.nameLeft + row.nameMaxWidth).toBeLessThanOrEqual(row.levelRight - row.levelMaxWidth);
    }
  });
});

describe('leaderboard plan: specifics', () => {
  const find = (label: string): LegacyLeaderboardOverlayPlan => plans.find((p) => p.label === label)!.plan;

  test('uses the Settings sheet card, padding, exit height and rail overhang (cannot drift)', () => {
    const lb = find('390x844 ready, you outside top N');
    const settings = buildLegacySettingsSheetPlan({ context: 'menu', height: 844, signedIn: true, width: 390 });
    expect(lb.card.width).toBe(settings.card.width);
    expect(lb.card.left).toBe(settings.card.left);
    expect(lb.cardPadding).toBe(settings.cardPadding);
    expect(lb.title.centerY - lb.card.top).toBe(settings.title.centerY - settings.card.top);
    expect(lb.list!.railViewport.width - lb.list!.viewport.width).toBe(LEGACY_SETTINGS_SIZES.scrollRailOverhang);
  });

  test('the You row is pinned under the list and present even when the player is outside the top 50', () => {
    for (const { label } of plans.filter((p) => p.label.endsWith('ready, you outside top N'))) {
      const plan = find(label);
      expect(plan.selfRow).not.toBeNull();
      expect(plan.selfRow!.model.rankText).toBe('57');
      expect(plan.selfRow!.model.inList).toBe(false);
      expect(plan.list!.scrollable).toBe(true);
    }
  });

  test('at 320x568 the list still shows several rows under the header X, tabs and You row', () => {
    const plan = find('320x568 ready, you outside top N');
    expect(plan.list!.viewport.height).toBeGreaterThanOrEqual(LEGACY_LEADERBOARD_SHEET_SIZES.rowHeight * 4);
    // Layout C: the header X row costs one of the five rows the old Back to menu layout kept at 320x568 (the lab C capture showed the same).
    // The card hangs from the header row, so it fills the space UNDER the header X.
    expect(plan.card.top + plan.card.height).toBe(plan.panel.top + plan.panel.height);
  });

  test('3 rows shrink the card to its content instead of leaving an empty full-height card', () => {
    const plan = find('390x844 ready, 3 rows');
    expect(plan.list!.scrollable).toBe(false);
    expect(plan.card.height).toBeLessThan(plan.panel.height);
  });

  test('scroll offset moves rows inside the viewport and is clamped', () => {
    const plan = find('390x844 ready, you outside top N');
    const row = plan.list!.rows[10]!;
    const at0 = resolveLegacyLeaderboardRowScreenRect(plan, row, 0);
    const at100 = resolveLegacyLeaderboardRowScreenRect(plan, row, 100);
    expect(at0.top - at100.top).toBe(100);
    const clamped = resolveLegacyLeaderboardRowScreenRect(plan, row, 1e9);
    expect(at0.top - clamped.top).toBe(plan.list!.maxScrollOffset);
  });

  test('state phases have a state block, no list, no You row and one action at most', () => {
    for (const label of ['empty', 'error', 'offline', 'signed out', 'needs username']) {
      const plan = find(`390x844 ${label}`);
      expect(plan.list).toBeNull();
      expect(plan.selfRow).toBeNull();
      expect(plan.stateBlock).not.toBeNull();
      expect(plan.card.height).toBeLessThan(plan.panel.height);
    }
    // No name editor on the leaderboard (MAZER-ACCT-047): the empty board has no action.
    expect(find('390x844 empty').stateBlock!.action).toBeNull();
    expect(find('390x844 needs username').stateBlock!.action).toBeNull();
    expect(find('390x844 error').stateBlock!.action).not.toBeNull();
  });

  test('loading keeps the header slot (for the status line) and draws skeleton rows', () => {
    const plan = find('390x844 loading');
    expect(plan.columnHeader).not.toBeNull();
    expect(plan.list!.skeletonRows.length).toBeGreaterThan(0);
    expect(plan.list!.rows).toHaveLength(0);
  });

  test('measured body lines grow the state block (so wrapped copy is never clipped)', () => {
    const view = buildLegacyLeaderboardViewModel(baseState({ status: 'error' }));
    const one = buildLegacyLeaderboardOverlayPlan(view, 390, 844, {}, { measureBodyLines: () => 1 });
    const four = buildLegacyLeaderboardOverlayPlan(view, 390, 844, {}, { measureBodyLines: () => 4 });
    expect(four.naturalCardHeight - one.naturalCardHeight).toBe(3 * LEGACY_LEADERBOARD_SHEET_SIZES.stateBodyLineHeight);
    expect((four.stateBlock!.action!.top - four.card.top) - (one.stateBlock!.action!.top - one.card.top)).toBe(3 * LEGACY_LEADERBOARD_SHEET_SIZES.stateBodyLineHeight);
  });

  test('safe-area insets shrink the panel without breaking the plan', () => {
    const view = buildLegacyLeaderboardViewModel(baseState());
    const plan = buildLegacyLeaderboardOverlayPlan(view, 390, 844, { bottom: 34, top: 47 });
    expect(plan.panel.top).toBeGreaterThanOrEqual(47);
    expect(plan.card.top + plan.card.height).toBeLessThanOrEqual(844 - 34);
  });
});

// Layout C "Menu X" (Zac 2026-12-19, final): the header Menu button turns into an X, the card hangs under it, one underline
// tab, and the meaning line on its own row (online count at its right end). Replaces the 2026-12-09 centred block.
describe('leaderboard plan: tab strip, meaning row and online counter (layout C)', () => {
  const planFor = (patch: Partial<LegacyLeaderboardViewState>, width = 390, height = 844) => (
    buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(baseState(patch)), width, height, {}, { headerControl: headerControlFor(width) })
  );

  test('view model: the header is on every board body; the counter only on a loaded board', () => {
    for (const [label, patch] of SHAPES) {
      const view = buildLegacyLeaderboardViewModel(baseState(patch));
      const board = label !== 'signed out' && label !== 'needs username';
      expect(view.modeHeader !== null, label).toBe(board);
      expect(view.showsOnlineCount, label).toBe(label.startsWith('ready'));
    }
    expect(buildLegacyLeaderboardViewModel(baseState()).modeHeader).toEqual({
      accessibilityLabel: 'Endless leaderboard: highest level rankings',
      caption: 'Highest level rankings',
      eyebrow: 'ENDLESS'
    });
  });

  test('sizes: bold 15 px tab, 13 px meaning line, a >= 44 px tab strip and a visible gap before the meaning line', () => {
    const z = LEGACY_LEADERBOARD_SHEET_SIZES;
    expect([z.modeEyebrowFontSize, z.modeCaptionFontSize, z.onlineFontSize]).toEqual([15, 13, 12]);
    expect(z.tabHeight).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(z.tabsToMeta).toBeGreaterThanOrEqual(12);
    const header = planFor({}).modeHeader!;
    expect(header.eyebrow).toMatchObject({ fontSize: 15, text: 'ENDLESS' });
    expect(header.caption).toMatchObject({ fontSize: 13, text: 'Highest level rankings' });
    expect(header.tab.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(header.tabItem.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
    expect(header.tabItem.width).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
  });

  test.each(LEGACY_LEADERBOARD_PLAN_VIEWPORTS)('$width x $height: tab on its own row, meaning line on its own row below it, counter at the right end of the meaning row', ({ width, height }) => {
    const plan = planFor({}, width, height);
    const header = plan.modeHeader!;
    const online = plan.online!;
    const z = LEGACY_LEADERBOARD_SHEET_SIZES;
    // Order top to bottom: title, tab strip, gap, meaning row, column header.
    expect(plan.title.centerY).toBeLessThan(header.tab.top);
    expect(header.eyebrow.centerY).toBeLessThan(header.caption.centerY - (z.modeCaptionHeight / 2));
    expect(header.caption.centerY - (z.modeCaptionHeight / 2) - (header.tab.top + header.tab.height)).toBe(z.tabsToMeta);
    expect(header.caption.centerY + (z.modeCaptionHeight / 2)).toBeLessThanOrEqual(plan.columnHeader!.rect.top);
    // The tab sits inside the strip, the strip inside the card.
    expect(inside(header.tabItem, header.tab)).toBe(true);
    expect(inside(header.tab, plan.card)).toBe(true);
    // Counter and meaning line share a row without touching: the caption's room ends where the counter's room starts.
    expect(online.centerY).toBe(header.caption.centerY);
    expect(header.caption.left + header.caption.maxWidth).toBeLessThanOrEqual(online.centerX - (online.maxWidth / 2) + 40);
    expect(header.caption.maxWidth).toBe(header.rect.width - 8 - z.onlineRoom);
    expect(online.centerX + 34).toBe(header.rect.left + header.rect.width);
    expect(Number.isInteger(online.centerY) && Number.isInteger(header.eyebrow.centerY)).toBe(true);
    // The rule is the hairline on the strip's bottom edge, full inner width.
    expect(header.rule).toEqual({ centerY: header.tab.top + header.tab.height - 0.5, left: header.rect.left, right: header.rect.left + header.rect.width });
    expect(overlaps(header.rect, plan.exit)).toBe(false);
  });

  test('the Back to menu row is gone: the X is the exit, and nothing in the card is an exit', () => {
    const plan = planFor({});
    expect(overlaps(plan.exit, plan.card)).toBe(false);
    // Title -> tabs -> meaning -> columns: no 48 px row between the title and the tabs any more.
    const z = LEGACY_LEADERBOARD_SHEET_SIZES;
    expect(plan.modeHeader!.tab.top - plan.title.centerY).toBeLessThan(z.tabHeight + 24);
  });

  test('no counter slot on loading, empty, error, offline, signed-out or username-gate bodies; the rows below do not move for a count', () => {
    for (const [label, patch] of SHAPES.filter(([l]) => !l.startsWith('ready'))) {
      expect(planFor(patch).online, label).toBeNull();
    }
    // The meaning line keeps the full row when there is no counter.
    const loading = planFor({ status: 'loading' }).modeHeader!;
    expect(loading.caption.maxWidth).toBe(loading.rect.width - 8);
  });

  test('the counter is identical for every mode tab: its slot depends on no mode field', () => {
    const plan = planFor({});
    expect(Object.keys(plan.online!).sort()).toEqual(['centerX', 'centerY', 'fontSize', 'maxWidth']);
  });
});

// Zac 2026-12-19: "whenever the leaderboard opens it ALWAYS loads on the Level tab (never remembers the last tab)".
// Live there is one board (Endless, the highest-level board); the open tab comes from the registry default, never from
// storage, the URL or earlier state. This pins that, so a second tab can never start remembering the last choice.
describe('leaderboard always opens on the default tab', () => {
  test('every body of the view model selects the registry default, whatever else the state says', () => {
    for (const [label, patch] of SHAPES) {
      const view = buildLegacyLeaderboardViewModel({ ...baseState(patch), selectedMode: 'streak', mode: 'coins' } as unknown as LegacyLeaderboardViewState);
      if (view.modeTabs !== null) {
        expect(view.modeTabs.selectedId, label).toBe(LEGACY_DEFAULT_GAME_MODE_ID);
        expect(view.modeTabs.tabs.filter((tab) => tab.selected).map((tab) => tab.id), label).toEqual([LEGACY_DEFAULT_GAME_MODE_ID]);
      }
    }
  });

  test('the tab model resolves unknown or remembered values to the default', () => {
    for (const remembered of ['streak', 'coins', 'hazards', '', null, undefined, 3]) {
      expect(buildLegacyLeaderboardModeTabs(remembered).selectedId).toBe(LEGACY_DEFAULT_GAME_MODE_ID);
    }
  });

  test('the scene never reads or writes a remembered leaderboard tab', () => {
    const scene = readFileSync(join(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');
    const start = scene.indexOf('private buildLeaderboardOverlay');
    const end = scene.indexOf('private resolveLegacyLeaderboardHeaderHost');
    const body = scene.slice(start, end);
    expect(body).not.toMatch(/localStorage|sessionStorage|selectedMode|leaderboardTab|lastTab/);
    expect(scene).not.toMatch(/(?:local|session)Storage[^\n]*leaderboard[^\n]*(?:tab|mode)/i);
  });
});

describe('leaderboard name fit (legacyLeaderboardNameFit.ts)', () => {
  const glyph = 9;
  const measure = (text: string): number => text.length * glyph;
  const columns = [
    ['320x568 name column', 320],
    ['390x844 name column', 390]
  ] as const;

  test.each(columns)('%s: a 15-character name ends in an ellipsis inside its column and never touches the score', (_label, width) => {
    const plan = buildLegacyLeaderboardOverlayPlan(buildLegacyLeaderboardViewModel(baseState()), width, 844);
    const row = plan.list!.rows[0]!;
    const room = row.nameMaxWidth;
    // The widest case at the minimum font: 15 glyphs wider than the column.
    const name = 'W'.repeat(15);
    const wide = (text: string): number => text.length * 14;
    expect(wide(name)).toBeGreaterThan(room);
    const fit = fitLegacyLeaderboardEllipsis(name, wide, room);
    expect(fit.endsWith(LEGACY_LEADERBOARD_ELLIPSIS)).toBe(true);
    expect(wide(fit)).toBeLessThanOrEqual(room);
    // And the text's right edge stays left of the level column.
    expect(row.nameLeft + wide(fit)).toBeLessThanOrEqual(row.levelRight - row.levelMaxWidth);
  });

  test('short names are returned untouched; the longest fitting prefix is kept; never empty', () => {
    expect(fitLegacyLeaderboardEllipsis('nova', measure, 100)).toBe('nova');
    expect(fitLegacyLeaderboardEllipsis('moonlitwanderer', measure, 90)).toBe('moonlitwa…');
    expect(fitLegacyLeaderboardEllipsis('moonlitwanderer', measure, 1)).toBe('\u2026');
    expect(fitLegacyLeaderboardEllipsis('a b c d e f g h i j', measure, 60)).not.toMatch(/ \u2026$/);
  });

  test('every name+score painter in the scene passes the ellipsis option (same-class guard)', () => {
    const scene = readFileSync(join(process.cwd(), 'src/scenes/MenuScene.ts'), 'utf8');
    const paints = scene.match(/addLegacyLeaderboardText\([^;]*usernameText[^;]*;/g) ?? [];
    expect(paints.length).toBeGreaterThanOrEqual(2);
    for (const call of paints) {
      expect(call, call.slice(0, 80)).toContain('ellipsis: true');
    }
  });
});


describe('leaderboard online counter (legacyLeaderboardOnlineCounter.ts)', () => {
  test('shows nothing unless the presence frame is visible with a count of at least 1 (never 0, never unknown)', () => {
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 7, visible: true })).toEqual({ alpha: 1, countText: '7', visible: true });
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 1234, visible: true }).countText).toBe('1.2k');
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 1, value: 9999, visible: true }).countText).toBe('9.9k');
    expect(resolveLegacyLeaderboardOnlineDisplay({ alpha: 0.4, value: 7, visible: true }).alpha).toBe(0.4);
    for (const frame of [
      { alpha: 1, value: 0, visible: true },
      { alpha: 1, value: null, visible: true },
      { alpha: 1, value: 7, visible: false },
      { alpha: 0, value: 7, visible: true }
    ]) {
      expect(resolveLegacyLeaderboardOnlineDisplay(frame), JSON.stringify(frame)).toEqual({ alpha: 0, countText: null, visible: false });
    }
  });

  test('layout: dot, number, word are one group centred on centerX on whole px', () => {
    const layout = layoutLegacyLeaderboardOnlineCounter({ centerY: 120, maxWidth: 96, numberWidth: 7.4, centerX: 200, wordWidth: 36.2 });
    expect(Math.abs(((layout.left + layout.right) / 2) - 200)).toBeLessThanOrEqual(1);
    expect(Number.isInteger(layout.left) && Number.isInteger(layout.numberLeft) && Number.isInteger(layout.wordLeft!)).toBe(true);
    expect(layout.dot.centerX).toBe(layout.left + 4);
    expect(layout.numberLeft).toBe(layout.left + 8 + 7);
    expect(layout.wordLeft).toBe(Math.round(layout.numberLeft + 7.4 + LEGACY_LEADERBOARD_ONLINE_WORD_GAP_PX));
    expect(Math.abs((layout.wordLeft! + 36.2) - layout.right)).toBeLessThanOrEqual(1);
    expect(layout.dot.centerY).toBe(120);
  });

  test('layout: a group wider than its row drops the word and stays centred', () => {
    const layout = layoutLegacyLeaderboardOnlineCounter({ centerY: 0, maxWidth: 60, numberWidth: 30, centerX: 150, wordWidth: 36 });
    expect(layout.wordLeft).toBeNull();
    expect(layout.right - layout.left).toBeLessThanOrEqual(60);
    expect(Math.abs(((layout.left + layout.right) / 2) - 150)).toBeLessThanOrEqual(1);
  });
});
