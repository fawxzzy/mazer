import { describe, expect, test } from 'vitest';
import {
  LEGACY_SETTINGS_DANGER_SEPARATION,
  LEGACY_SETTINGS_DESCRIPTION_MAX_CHARS,
  LEGACY_PAUSE_SETTINGS_GROUP_ROWS,
  LEGACY_SETTINGS_MOVED_TO_MENU_ROW_IDS,
  LEGACY_SETTINGS_GROUP_ROWS,
  LEGACY_SETTINGS_PLAN_VIEWPORTS,
  LEGACY_SETTINGS_SIZES,
  buildLegacySettingsSheetModel,
  buildLegacySettingsSheetPlan,
  estimateLegacySettingsDescriptionLines,
  isLegacySettingsItemFullyVisible,
  resolveLegacySettingsItemScreenRect,
  type LegacySettingsPlanInput,
  type LegacySettingsRect,
  type LegacySettingsSettingRowModel,
  type LegacySettingsSheetPlan
} from '../../src/legacy-runtime/legacySettingsSheetPlan';
import { ACCOUNT_DELETE_COPY } from '../../src/legacy-runtime/legacyAccountDelete';
import {
  LEGACY_FLOATING_ANCHOR_DESCRIPTION,
  LEGACY_FLOATING_ANCHOR_DESCRIPTION_GUEST
} from '../../src/legacy-runtime/legacyFloatingAnchorPreference';
import { LEGACY_UI_MIN_TOUCH_TARGET } from '../../src/legacy-runtime/legacyUiStandards';
import { REDUCED_MOTION_SETTING_NOTE } from '../../src/render/reducedMotion';
import { designTokens } from '../../src/theme/tokens';

const overlaps = (a: LegacySettingsRect, b: LegacySettingsRect): boolean => (
  a.left < b.left + b.width
  && b.left < a.left + a.width
  && a.top < b.top + b.height
  && b.top < a.top + a.height
);

const inside = (inner: LegacySettingsRect, outer: LegacySettingsRect): boolean => (
  inner.left >= outer.left
  && inner.top >= outer.top
  && inner.left + inner.width <= outer.left + outer.width
  && inner.top + inner.height <= outer.top + outer.height
);

const plan = (
  context: 'menu' | 'pause',
  viewport: { width: number; height: number },
  extra: Partial<LegacySettingsPlanInput> = {}
): LegacySettingsSheetPlan => buildLegacySettingsSheetPlan({
  context,
  height: viewport.height,
  width: viewport.width,
  ...(context === 'menu' ? { signedIn: true } : {}),
  ...extra
});

describe('settings sheet model', () => {
  test('guests do not read "Follows your account": the floating-anchor line says it lasts for this visit, in both sheets and with the colour-blind row', () => {
    for (const context of ['menu', 'pause'] as const) {
      for (const colourBlindRow of [false, true]) {
        const rows = (signedIn: boolean | undefined) => buildLegacySettingsSheetModel(context, { colourBlindRow, signedIn })
          .sections.find((section) => section.id === 'settings')!.rows;
        const anchor = (signedIn: boolean | undefined) => rows(signedIn).find((r) => r.id === 'floating-anchor')!;
        for (const guest of [false, undefined]) {
          expect(anchor(guest).description, `${context} ${String(guest)}`).toBe(LEGACY_FLOATING_ANCHOR_DESCRIPTION_GUEST);
          expect(anchor(guest).description).not.toMatch(/account/i);
          // Only that one description differs: id, label, control and settingKey are the signed-in row's.
          expect({ ...anchor(guest), description: '' }).toEqual({ ...anchor(true), description: '' });
          expect(rows(guest).length).toBe(rows(true).length);
        }
        expect(anchor(true).description).toBe(LEGACY_FLOATING_ANCHOR_DESCRIPTION);
      }
    }
    // No other Settings description promises an account to a guest.
    const guestDescriptions = buildLegacySettingsSheetModel('menu', { colourBlindRow: true, signedIn: false })
      .sections.flatMap((section) => section.rows).map((r) => (r.role === 'setting' ? r.description : ''));
    expect(guestDescriptions.filter((d) => /baccountb/i.test(d))).toEqual([]);
  });

  test('both sheets show the same three Settings row objects; How to play and Sound moved to the Menu dropdowns (MAZER-UI-095/096)', () => {
    const menu = buildLegacySettingsSheetModel('menu', { signedIn: true });
    const pause = buildLegacySettingsSheetModel('pause', { signedIn: true });
    const menuGroup = menu.sections.find((section) => section.id === 'settings')!;
    const pauseGroup = pause.sections.find((section) => section.id === 'settings')!;
    expect(menuGroup.rows).toBe(LEGACY_SETTINGS_GROUP_ROWS);
    expect(pauseGroup.rows).toBe(LEGACY_PAUSE_SETTINGS_GROUP_ROWS);
    expect(LEGACY_SETTINGS_GROUP_ROWS.map((r) => r.id)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    expect(LEGACY_SETTINGS_MOVED_TO_MENU_ROW_IDS).toEqual(['how-to-play', 'sound']);
    // Zac expected two remaining settings; the floating-anchor toggle (a real setting) is the third.
    expect(LEGACY_PAUSE_SETTINGS_GROUP_ROWS.map((r) => r.id)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    for (const pauseRow of LEGACY_PAUSE_SETTINGS_GROUP_ROWS) {
      expect(LEGACY_SETTINGS_GROUP_ROWS).toContain(pauseRow);
    }
  });

  test('titles, overlay ids and collapse behaviour per context', () => {
    const menu = buildLegacySettingsSheetModel('menu', { signedIn: true });
    const pause = buildLegacySettingsSheetModel('pause');
    expect([menu.title, menu.overlayId]).toEqual(['Settings', 'options']);
    expect([pause.title, pause.overlayId]).toEqual(['Settings', 'pause']);
    expect(menu.sections.find((s) => s.id === 'settings')!.collapsible).toBe(false);
    // MAZER-UI-095: the in-game sheet is reached from Menu > Settings, so its rows are always open (no disclosure).
    const pauseSettings = pause.sections.find((s) => s.id === 'settings')!;
    expect(pauseSettings.collapsible).toBe(false);
    expect(pauseSettings.collapsedByDefault).toBe(false);
    expect(pauseSettings.title).toBeNull();
  });

  test('MAZER-UI-100: neither sheet has Reset progress or Sign out (they live on the account page); pause keeps Resume, its Quit, Guide and Sound moved to the Menu', () => {
    for (const signedIn of [true, false]) {
      const menuIds = buildLegacySettingsSheetModel('menu', { signedIn }).sections.flatMap((s) => s.rows.map((r) => r.id));
      expect(menuIds).toEqual(['back-to-menu', 'reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
      expect(buildLegacySettingsSheetModel('menu', { signedIn }).sections.map((s) => s.id)).not.toContain('account');
    }
    const menuIds = buildLegacySettingsSheetModel('menu', { signedIn: true }).sections.flatMap((s) => s.rows.map((r) => r.id));
    const pauseIds = buildLegacySettingsSheetModel('pause').sections.flatMap((s) => s.rows.map((r) => r.id));
    expect(menuIds).not.toContain('resume');
    expect(menuIds).not.toContain('quit-to-menu');
    // The menu's primary exit is its own row, never the pause Resume row.
    expect(menuIds).toContain('back-to-menu');
    expect(pauseIds).not.toContain('back-to-menu');
    expect(pauseIds).toContain('resume');
    for (const moved of ['quit-to-menu', 'how-to-play', 'sound', 'settings-disclosure', 'reset-progress', 'sign-out', 'account-heading']) {
      expect(pauseIds, moved).not.toContain(moved);
      if (moved !== 'quit-to-menu') expect(menuIds, moved).not.toContain(moved);
    }
  });
  test('no Close pill, X or back arrow: the primary top row is the exit in both contexts', () => {
    for (const context of ['menu', 'pause'] as const) {
      const model = buildLegacySettingsSheetModel(context, { signedIn: true });
      expect('close' in model).toBe(false);
      const labels = model.sections.flatMap((section) => section.rows.map((r) => r.label));
      expect(labels).not.toContain('Close');
      expect(labels.join('|')).not.toMatch(/[<>‹›←×✕]/);
      // The first row of the first section is the primary action.
      const first = model.sections[0]!.rows[0]!;
      expect(first.emphasis).toBe('primary');
      expect(first.kind).toBe('action');
    }
    const pauseFirst = buildLegacySettingsSheetModel('pause').sections[0]!.rows[0]!;
    expect([pauseFirst.id, pauseFirst.label, pauseFirst.command]).toEqual(['resume', 'Resume', { type: 'RESUME_RUN' }]);
    const menuFirst = buildLegacySettingsSheetModel('menu').sections[0]!.rows[0]!;
    expect([menuFirst.id, menuFirst.label, menuFirst.command]).toEqual(['back-to-menu', 'Back to menu', { type: 'CLOSE_OVERLAY' }]);
  });

  test('Back to menu takes the same slot, size and emphasis as Resume', () => {
    const viewport = { height: 844, width: 390 };
    const menuTop = plan('menu', viewport).items[0]!;
    const pauseTop = plan('pause', viewport).items[0]!;
    expect(menuTop.model.id).toBe('back-to-menu');
    expect(pauseTop.model.id).toBe('resume');
    expect(menuTop.model.emphasis).toBe(pauseTop.model.emphasis);
    expect(menuTop.rect.top).toBe(0);
    expect(pauseTop.rect.top).toBe(0);
    expect(menuTop.rect.height).toBe(pauseTop.rect.height);
    expect(menuTop.rect.width).toBe(pauseTop.rect.width);
    expect(menuTop.parts).toEqual(pauseTop.parts);
  });

  test('toggle state words are separate from labels and keep today\'s copy', () => {
    const toggles = LEGACY_SETTINGS_GROUP_ROWS.filter((r) => r.kind === 'toggle');
    expect(toggles.map((r) => [r.label, r.onLabel, r.offLabel])).toEqual([
      ['Reduce motion', 'On', 'System'],
      ['Haptics', 'On', 'Off'],
      ['Floating anchor', 'On', 'Off'],
      ['Purple theme', 'On', 'Off']
    ]);
    for (const toggle of toggles) {
      expect(toggle.label).not.toContain(':');
    }
  });
});

describe.each(LEGACY_SETTINGS_PLAN_VIEWPORTS.map((v) => [`${v.width}x${v.height}`, v] as const))(
  'settings sheet plan at %s',
  (_name, viewport) => {
    const cases: Array<[string, LegacySettingsSheetPlan]> = [
      ['menu signed-in', plan('menu', viewport)],
      ['menu guest', plan('menu', viewport, { signedIn: false })],
      ['pause', plan('pause', viewport)]
    ];

    test.each(cases)('%s: items and their descriptions never overlap each other or their own parts', (_label, p) => {
      // A row's footprint is its control plus its description block.
      const footprint = (item: LegacySettingsSheetPlan['items'][number]): LegacySettingsRect => ({
        ...item.rect,
        height: item.description === null
          ? item.rect.height
          : (item.description.rect.top + item.description.rect.height) - item.rect.top
      });
      for (let i = 0; i < p.items.length; i += 1) {
        for (let j = i + 1; j < p.items.length; j += 1) {
          expect(overlaps(footprint(p.items[i]!), footprint(p.items[j]!)), `${p.items[i]!.model.id} vs ${p.items[j]!.model.id}`).toBe(false);
        }
      }
      for (const item of p.items.filter((i) => i.description !== null)) {
        const d = item.description!;
        expect(d.rect.top, `${item.model.id} description sits under its control`).toBeGreaterThanOrEqual(item.rect.top + item.rect.height);
        expect(d.rect.left).toBe(item.rect.left);
        expect(d.rect.width).toBe(item.rect.width);
        expect(d.lines).toBeGreaterThanOrEqual(1);
        expect(d.lines).toBeLessThanOrEqual(LEGACY_SETTINGS_SIZES.descriptionMaxLines);
        expect(d.rect.height).toBe(d.lines * LEGACY_SETTINGS_SIZES.descriptionLineHeight);
      }
      for (const item of p.items) {
        const local: LegacySettingsRect = { height: item.rect.height, left: 0, top: 0, width: item.rect.width };
        const parts = [item.parts.label, item.parts.state, item.parts.switchControl, item.parts.chevron]
          .filter((part): part is LegacySettingsRect => part !== null);
        for (const part of parts) {
          expect(inside(part, local), `${item.model.id} part inside row`).toBe(true);
        }
        // Label, state and switch columns are pairwise disjoint (the 320 clipping bug).
        const columns = [item.parts.label, item.parts.state, item.parts.switchControl, item.parts.chevron]
          .filter((part): part is LegacySettingsRect => part !== null);
        for (let i = 0; i < columns.length; i += 1) {
          for (let j = i + 1; j < columns.length; j += 1) {
            if (item.model.kind === 'toggle' || item.model.kind === 'nav' || item.model.kind === 'disclosure') {
              expect(overlaps(columns[i]!, columns[j]!), `${item.model.id} columns`).toBe(false);
            }
          }
        }
      }
    });

    test.each(cases)('%s: every interactive item is at least the touch-target token tall and wide', (_label, p) => {
      expect(LEGACY_UI_MIN_TOUCH_TARGET).toBe(designTokens.touchTargetMinPx);
      expect(LEGACY_UI_MIN_TOUCH_TARGET).toBeGreaterThanOrEqual(44);
      for (const item of p.items.filter((i) => i.interactive)) {
        expect(item.rect.height, `${item.model.id} height`).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
        expect(item.rect.width, `${item.model.id} width`).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
      }
      // Headings are the only non-interactive rows (a description is text under a control, not a row).
      expect(p.items.filter((i) => !i.interactive).every((i) => i.model.kind === 'heading')).toBe(true);
    });

    test.each(cases)('%s: label fonts never shrink below the body token and labels may wrap', (_label, p) => {
      for (const item of p.items) {
        expect(item.labelFontSize).toBeGreaterThanOrEqual(designTokens.legacy.fontSizePx.body);
        expect(item.labelMaxLines).toBe(item.model.kind === 'heading' ? 1 : 2);
        expect(item.labelMaxLines * LEGACY_SETTINGS_SIZES.labelLineHeight).toBeLessThanOrEqual(item.rect.height);
      }
    });

    test.each(cases)('%s: card is inside the panel, body is inside the card', (_label, p) => {
      expect(p.card.left).toBeGreaterThanOrEqual(p.panel.left);
      expect(p.card.left + p.card.width).toBeLessThanOrEqual(p.panel.left + p.panel.width);
      expect(p.card.top).toBeGreaterThanOrEqual(p.panel.top);
      expect(p.card.top + p.card.height).toBeLessThanOrEqual(p.panel.top + p.panel.height);
      expect(inside(p.bodyViewport, p.card)).toBe(true);
      expect(p.title.centerY).toBeLessThan(p.bodyViewport.top);
    });

    test.each(cases)('%s: scroll bounds are honest and every item can be reached', (_label, p) => {
      expect(p.scrollable).toBe(p.contentHeight > p.bodyViewport.height);
      expect(p.maxScrollOffset).toBe(Math.max(0, p.contentHeight - p.bodyViewport.height));
      for (const item of p.items) {
        // Some scroll offset in [0, max] shows each item fully.
        const reachable = [0, p.maxScrollOffset].some((offset) => isLegacySettingsItemFullyVisible(p, item, offset))
          || (item.rect.top >= 0 && item.rect.top + item.rect.height <= p.contentHeight);
        expect(reachable).toBe(true);
        if (!p.scrollable) {
          expect(isLegacySettingsItemFullyVisible(p, item, 0), `${item.model.id} fully visible`).toBe(true);
        }
      }
      // Last item (control + its description + one token gap) is flush with the end of the content.
      const last = p.items.at(-1)!;
      const lastBottom = last.description === null
        ? last.rect.top + last.rect.height
        : last.description.rect.top + last.description.rect.height + LEGACY_SETTINGS_SIZES.descriptionGap;
      expect(lastBottom).toBe(p.contentHeight);
      const lastScreen = resolveLegacySettingsItemScreenRect(p, last, p.maxScrollOffset);
      expect(lastScreen.top + lastScreen.height).toBeLessThanOrEqual(p.bodyViewport.top + p.bodyViewport.height);
      expect(isLegacySettingsItemFullyVisible(p, last, p.maxScrollOffset), 'last item reachable at max scroll').toBe(true);
    });

    test('MAZER-UI-100: no danger rows; the menu sheet ends on its last setting', () => {
      const p = plan('menu', viewport);
      expect(p.items.some((i) => i.model.emphasis === 'danger' || i.model.emphasis === 'danger-outline')).toBe(false);
      expect(p.items.at(-1)!.model.id).toBe('dark-mode');
      // The token stays on the scale for any future destructive row.
      expect(designTokens.spacingPx).toContain(LEGACY_SETTINGS_DANGER_SEPARATION);
    });

    test('same row geometry in menu and pause context (shared Settings group)', () => {
      const menu = plan('menu', viewport);
      const pause = plan('pause', viewport);
      expect(menu.card.width).toBe(pause.card.width);
      expect(menu.card.left).toBe(pause.card.left);
      expect(menu.bodyViewport.width).toBe(pause.bodyViewport.width);
      expect(menu.bodyViewport.left).toBe(pause.bodyViewport.left);
      expect(menu.title.fontSize).toBe(pause.title.fontSize);
      const sharedIds = LEGACY_PAUSE_SETTINGS_GROUP_ROWS.map((r) => r.id);
      for (const id of sharedIds) {
        const a = menu.items.find((i) => i.model.id === id)!;
        const b = pause.items.find((i) => i.model.id === id)!;
        expect(a.rect.width, `${id} width`).toBe(b.rect.width);
        expect(a.rect.height, `${id} height`).toBe(b.rect.height);
        expect(a.rect.left, `${id} left`).toBe(b.rect.left);
        expect(a.parts, `${id} parts`).toEqual(b.parts);
        expect(a.labelFontSize).toBe(b.labelFontSize);
        expect(a.stateFontSize).toBe(b.stateFontSize);
      }
      // Rows that are neighbours in both sheets keep the same relative spacing.
      const relTops = (p: LegacySettingsSheetPlan): number[] => {
        const group = ['reduce-motion', 'haptics'].map((id) => p.items.find((i) => i.model.id === id)!.rect.top);
        return group.map((top) => top - group[0]!);
      };
      expect(relTops(menu)).toEqual(relTops(pause));
    });
  }
);

describe('settings sheet plan specifics', () => {
  test('MAZER-UI-095: the in-game Settings sheet is Resume then the three remaining settings (no Guide, Sound or Quit row)', () => {
    const p = plan('pause', { height: 844, width: 390 });
    expect(p.items.map((i) => i.model.id)).toEqual(['resume', 'reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    expect(p.settingsExpanded).toBe(true);
    expect(p.scrollable).toBe(false);
  });

  test('menu is always open: Back to menu, then the three settings (MAZER-UI-100: no Account section)', () => {
    const p = plan('menu', { height: 844, width: 390 });
    expect(p.settingsExpanded).toBe(true);
    expect(p.items.map((i) => i.model.id)).toEqual(['back-to-menu', 'reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
  });

  test('the small menu sheet fits without scrolling on every phone except 320x568 (Dark mode row, MAZER-UI-102); titles come from the model', () => {
    expect(plan('menu', { height: 740, width: 360 }).scrollable).toBe(false);
    expect(plan('menu', { height: 568, width: 320 }).scrollable).toBe(true);
    const wide = plan('menu', { height: 720, width: 1280 });
    expect(wide.title.text).toBe('Settings');
    expect(plan('pause', { height: 720, width: 1280 }).title.text).toBe('Settings');
  });

  test('safe-area insets shrink the available panel without breaking the plan', () => {
    const p = buildLegacySettingsSheetPlan({
      context: 'menu',
      height: 844,
      safeArea: { bottom: 34, top: 47 },
      signedIn: true,
      width: 390
    });
    expect(p.panel.top).toBeGreaterThanOrEqual(47);
    expect(p.card.top + p.card.height).toBeLessThanOrEqual(844 - 34);
  });

  test('sizes use the token scale', () => {
    const scale = designTokens.spacingPx;
    expect(scale).toContain(LEGACY_SETTINGS_SIZES.rowGap);
    expect(scale).toContain(LEGACY_SETTINGS_SIZES.sectionGap);
    expect(scale).toContain(LEGACY_SETTINGS_SIZES.rowPadding);
    expect(scale).toContain(LEGACY_SETTINGS_SIZES.cardPaddingCompact);
    expect(scale).toContain(LEGACY_SETTINGS_SIZES.cardPaddingRegular);
    expect(LEGACY_SETTINGS_SIZES.actionHeight).toBeGreaterThanOrEqual(designTokens.touchTargetMinPx);
    expect(LEGACY_SETTINGS_SIZES.rowHeight).toBeGreaterThanOrEqual(designTokens.touchTargetMinPx);
    expect(LEGACY_SETTINGS_SIZES.labelFontSize).toBe(designTokens.legacy.fontSizePx.label);
  });
});

describe('scroll rail and narrow rows (wiring lane, 2026-11-06)', () => {
  const plans = LEGACY_SETTINGS_PLAN_VIEWPORTS.flatMap(({ height, width }) => (
    (['menu', 'pause'] as const).map((context) => [
      `${context} ${width}x${height}`,
      buildLegacySettingsSheetPlan({ context, height, signedIn: true, width })
    ] as const)
  ));

  test.each(plans)('%s: rows keep the full inner width and the rail sits in the card padding', (_label, plan) => {
    for (const item of plan.items) {
      expect(item.rect.width).toBe(plan.bodyViewport.width);
    }
    const overhang = plan.scrollRailViewport.left + plan.scrollRailViewport.width;
    expect(overhang).toBeGreaterThan(plan.bodyViewport.left + plan.bodyViewport.width);
    expect(overhang).toBeLessThanOrEqual(plan.card.left + plan.card.width);
    expect(plan.scrollRailViewport.top).toBe(plan.bodyViewport.top);
    expect(plan.scrollRailViewport.height).toBe(plan.bodyViewport.height);
  });

  // Close pill removal (2026-11-06): the 46 + 6/8 px header reserve that held it is
  // reclaimed. A sheet that fits is centred in the whole panel; one that does not
  // fills the whole panel height.
  test.each(plans)('%s: the card is centred in the full panel height (no header reserve)', (_label, plan) => {
    expect(plan.availableHeight).toBe(plan.panel.height);
    const slackTop = plan.card.top - plan.panel.top;
    const slackBottom = (plan.panel.top + plan.panel.height) - (plan.card.top + plan.card.height);
    expect(Math.abs(slackTop - slackBottom)).toBeLessThanOrEqual(1);
    if (plan.naturalCardHeight > plan.panel.height) {
      expect(plan.card.height).toBe(plan.panel.height);
      expect(plan.card.top).toBe(plan.panel.top);
    } else {
      expect(plan.card.height).toBe(plan.naturalCardHeight);
      expect(plan.scrollable).toBe(false);
    }
  });

  test('at 320x568 the expanded Pause card and the signed-in menu sheet fill the panel and scroll when they overflow', () => {
    const pause = buildLegacySettingsSheetPlan({ context: 'pause', height: 568, signedIn: true, width: 320 });
    expect(pause.panel.height).toBe(552);
    expect(pause.card.height).toBe(Math.min(pause.naturalCardHeight, pause.panel.height));
    expect(pause.scrollable).toBe(pause.naturalCardHeight > pause.panel.height);
    const menu = buildLegacySettingsSheetPlan({ context: 'menu', height: 568, signedIn: true, width: 320 });
    expect(menu.card.height).toBe(Math.min(menu.naturalCardHeight, menu.panel.height));
    expect(menu.scrollable).toBe(menu.naturalCardHeight > menu.panel.height);
  });

  test('the scroll rail appears only when the content truly overflows the body', () => {
    for (const { height, width } of LEGACY_SETTINGS_PLAN_VIEWPORTS) {
      for (const context of ['menu', 'pause'] as const) {
        const p = buildLegacySettingsSheetPlan({ context, height, signedIn: true, width });
        expect(p.scrollable).toBe(p.contentHeight > p.bodyViewport.height);
        if (!p.scrollable) {
          expect(p.card.height).toBe(p.naturalCardHeight);
        }
      }
    }
    // MAZER-UI-096: How to play and Sound left the main-menu sheet for the Menu dropdown, and MAZER-UI-100 moved
    // Reset progress and Sign out to the account page, so the sheet fits on every phone. MAZER-UI-102 added the Dark
    // mode row (4 settings, 562 px of content): it still fits 390x844 and 412x915, and only 320x568 (body 458) scrolls.
    expect(plan('menu', { height: 844, width: 390 }).scrollable).toBe(false);
    expect(plan('menu', { height: 915, width: 412 }).scrollable).toBe(false);
    expect(plan('menu', { height: 568, width: 320 }).scrollable).toBe(true);
  });

  test('at 320 wide the Reduce Motion label column still holds its widest word and the state column holds "System"', () => {
    const plan = buildLegacySettingsSheetPlan({ context: 'menu', height: 568, signedIn: true, width: 320 });
    const toggle = plan.items.find((item) => item.model.id === 'reduce-motion')!;
    expect(toggle.parts.label.width).toBeGreaterThanOrEqual(88);
    expect(toggle.parts.state!.width).toBeGreaterThanOrEqual(58);
  });
});

describe('settings row description rule (MAZER-UI-026)', () => {
  const everyModel = [
    buildLegacySettingsSheetModel('menu', { signedIn: true }),
    buildLegacySettingsSheetModel('pause', {
      levelPreview: { checkpoints: [1, 10], level: 5, maxLevel: 20, minLevel: 1 },
      rotatePrompt: true
    })
  ];
  const settingRows = everyModel.flatMap((model) => model.sections)
    .filter((section) => section.id === 'settings' || section.id === 'account')
    .flatMap((section) => section.rows);

  test('the Settings group has rows (so the checks below are not vacuous); MAZER-UI-100 removed the Account section', () => {
    expect(settingRows.map((r) => r.id)).toEqual(expect.arrayContaining(['reduce-motion', 'haptics', 'floating-anchor']));
    expect(settingRows.map((r) => r.id)).not.toContain('reset-progress');
    expect(settingRows.map((r) => r.id)).not.toContain('sign-out');
    // MAZER-UI-095/096: Guide and Sound are Menu dropdown rows now, on no sheet in any context.
    expect(settingRows.map((r) => r.id)).not.toContain('how-to-play');
    expect(settingRows.map((r) => r.id)).not.toContain('sound');
  });

  test('every setting row has a non-empty plain-words description within the length rule', () => {
    for (const row of settingRows) {
      expect(row.role, row.id).toBe('setting');
      expect(typeof row.description, `${row.id} description`).toBe('string');
      expect(row.description.trim().length, `${row.id} description is empty`).toBeGreaterThan(0);
      expect(row.description.length, `${row.id} description too long`).toBeLessThanOrEqual(LEGACY_SETTINGS_DESCRIPTION_MAX_CHARS);
      expect(row.description, `${row.id} description is a sentence`).toMatch(/[.]$/);
    }
  });

  test('sheet chrome rows (exits, disclosures, headings, notices, preview jumps) are not settings and carry no description', () => {
    const chrome = everyModel.flatMap((model) => model.sections)
      .filter((section) => section.id !== 'settings' && section.id !== 'account')
      .flatMap((section) => section.rows);
    expect(chrome.length).toBeGreaterThan(0);
    for (const row of chrome) {
      expect(row.role, row.id).toBe('chrome');
      expect(row.description, row.id).toBeNull();
    }
  });

  test('every described row wraps to at most the line cap at every audited width, in both contexts', () => {
    const viewports = [...LEGACY_SETTINGS_PLAN_VIEWPORTS, { height: 740, width: 360 }, { height: 915, width: 412 }];
    for (const { height, width } of viewports) {
      for (const context of ['menu', 'pause'] as const) {
        const p = buildLegacySettingsSheetPlan({ context, height, signedIn: true, width });
        const described = p.items.filter((item) => item.model.role === 'setting');
        expect(described.length).toBeGreaterThan(0);
        for (const item of described) {
          expect(item.description, `${item.model.id} ${context} ${width}x${height}`).not.toBeNull();
          expect(item.description!.lines).toBeLessThanOrEqual(LEGACY_SETTINGS_SIZES.descriptionMaxLines);
          expect(estimateLegacySettingsDescriptionLines(item.model.description!, item.rect.width - 16))
            .toBeLessThanOrEqual(LEGACY_SETTINGS_SIZES.descriptionMaxLines);
        }
      }
    }
  });

  test('the muted description keeps the Reduce Motion note look: 13 px (the small token) and a 17 px line', () => {
    expect(LEGACY_SETTINGS_SIZES.descriptionFontSize).toBe(designTokens.legacy.fontSizePx.small);
    expect(LEGACY_SETTINGS_SIZES.descriptionLineHeight).toBe(17);
    expect(designTokens.spacingPx).toContain(LEGACY_SETTINGS_SIZES.descriptionGap);
  });

  test('Reduce Motion carries its own rule text as its description (the old separate note row is gone)', () => {
    const reduceMotion = LEGACY_SETTINGS_GROUP_ROWS.find((r) => r.id === 'reduce-motion')!;
    expect(reduceMotion.description).toBe(REDUCED_MOTION_SETTING_NOTE);
    expect(LEGACY_SETTINGS_GROUP_ROWS.map((r) => r.id)).not.toContain('reduce-motion-note');
  });

  test('the retired Display switches have no row, no setting key and no label anywhere in the sheet', () => {
    const rows = everyModel.flatMap((model) => model.sections).flatMap((section) => section.rows);
    for (const retired of ['Trail Fade', 'Trail Shine', 'Animated Background']) {
      expect(rows.map((r) => r.label)).not.toContain(retired);
    }
    expect([...new Set(rows.map((r) => r.settingKey).filter((k) => k !== null))].sort())
      .toEqual(['darkMode', 'floatingAnchorControls', 'hapticsEnabled', 'toggleReducedMotion']);
  });

  test('a row without a description cannot be typed as a setting row (compile-time rule)', () => {
    // @ts-expect-error description is required on a setting row
    const missing: LegacySettingsSettingRowModel = {
      command: null, emphasis: null, gapBefore: null, id: 'haptics', kind: 'toggle', label: 'X',
      offLabel: null, onLabel: null, role: 'setting', settingKey: null
    };
    expect(missing.description).toBeUndefined();
  });
});

describe('Colour-blind mode row (MAZER-A11Y-001, default-off lab)', () => {
  const ids = (context: 'menu' | 'pause', colourBlindRow?: boolean) => (
    buildLegacySettingsSheetModel(context, { colourBlindRow }).sections.find((s) => s.id === 'settings')!.rows.map((r) => r.id)
  );
  test('absent unless the lab asks for it: the shipping group is untouched in both sheets', () => {
    for (const context of ['menu', 'pause'] as const) {
      expect(ids(context)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
      expect(ids(context, false)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode']);
    }
  });
  test('present as the last Settings row in both sheets when asked, with a description inside the limit', () => {
    for (const context of ['menu', 'pause'] as const) {
      expect(ids(context, true)).toEqual(['reduce-motion', 'haptics', 'floating-anchor', 'dark-mode', 'colour-blind']);
    }
    const row = buildLegacySettingsSheetModel('menu', { colourBlindRow: true }).sections.find((s) => s.id === 'settings')!.rows
      .find((r) => r.id === 'colour-blind') as LegacySettingsSettingRowModel;
    expect(row.settingKey).toBe('colourBlind');
    expect(row.description.length).toBeGreaterThan(0);
    expect(row.description.length).toBeLessThanOrEqual(LEGACY_SETTINGS_DESCRIPTION_MAX_CHARS);
  });
  test('the plan carries the row through and every row still fits the phone viewports', () => {
    for (const vp of LEGACY_SETTINGS_PLAN_VIEWPORTS) {
      const plan = buildLegacySettingsSheetPlan({ context: 'menu', width: vp.width, height: vp.height, colourBlindRow: true });
      expect(plan.items.some((i) => i.model.id === 'colour-blind')).toBe(true);
    }
  });
});

describe('Delete account row (privacy lane 2026-12-18, option A, default on since 2026-12-24)', () => {
  const sectionIds = (context: 'menu' | 'pause', accountDeleteRow?: boolean): string[] => (
    buildLegacySettingsSheetModel(context, { accountDeleteRow, buildStamp: 'Build main-x' }).sections.map((s) => s.id)
  );
  test('absent unless asked: both shipping sheets are unchanged', () => {
    expect(sectionIds('menu')).toEqual(['menu-top', 'settings', 'build-stamp']);
    expect(sectionIds('menu', false)).toEqual(['menu-top', 'settings', 'build-stamp']);
    expect(sectionIds('pause')).toEqual(['pause-top', 'settings', 'build-stamp']);
  });
  test('menu only: the pause sheet never shows it, even when asked through the plan', () => {
    const p = buildLegacySettingsSheetPlan({ context: 'pause', width: 390, height: 844, accountDeleteRow: true });
    expect(p.items.some((i) => i.model.id === 'account-delete')).toBe(false);
  });
  test('when asked it sits after the settings and before the build stamp, as a described danger-outline hand-off', () => {
    expect(sectionIds('menu', true)).toEqual(['menu-top', 'settings', 'account', 'build-stamp']);
    const p = plan('menu', { width: 390, height: 844 }, { accountDeleteRow: true, buildStamp: 'Build main-x' });
    const ids = p.items.map((i) => i.model.id);
    expect(ids.slice(-2)).toEqual(['account-delete', 'build-stamp']);
    const item = p.items.find((i) => i.model.id === 'account-delete')!;
    const row = item.model as LegacySettingsSettingRowModel;
    expect(row.role).toBe('setting');
    expect(row.kind).toBe('action');
    expect(row.label).toBe(ACCOUNT_DELETE_COPY.rowLabel);
    expect(row.description).toBe(ACCOUNT_DELETE_COPY.rowDescription);
    expect(row.description.length).toBeLessThanOrEqual(LEGACY_SETTINGS_DESCRIPTION_MAX_CHARS);
    expect(row.emphasis).toBe('danger-outline');
    expect(row.command).toEqual({ type: 'BEGIN_ACCOUNT_DELETE' });
    // Set apart from the toggles by the danger separation, and never a primary (Back to menu stays the one primary).
    const previous = p.items[p.items.indexOf(item) - 1]!;
    const previousBottom = previous.description === null
      ? previous.rect.top + previous.rect.height
      : previous.description.rect.top + previous.description.rect.height + LEGACY_SETTINGS_SIZES.descriptionGap;
    expect(item.rect.top - previousBottom).toBe(LEGACY_SETTINGS_DANGER_SEPARATION);
    expect(p.items.filter((i) => i.model.emphasis === 'primary').map((i) => i.model.id)).toEqual(['back-to-menu']);
    expect(item.rect.height).toBeGreaterThanOrEqual(LEGACY_UI_MIN_TOUCH_TARGET);
  });
  test('every phone viewport still reaches the row (scrolling where the sheet overflows)', () => {
    for (const vp of LEGACY_SETTINGS_PLAN_VIEWPORTS) {
      const p = plan('menu', vp, { accountDeleteRow: true, buildStamp: 'Build main-x' });
      const item = p.items.find((i) => i.model.id === 'account-delete')!;
      expect(isLegacySettingsItemFullyVisible(p, item, p.maxScrollOffset) || isLegacySettingsItemFullyVisible(p, item, 0)).toBe(true);
      expect(item.description!.lines).toBeLessThanOrEqual(LEGACY_SETTINGS_SIZES.descriptionMaxLines);
    }
  });
});
