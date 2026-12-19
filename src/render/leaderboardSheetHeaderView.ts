/**
 * Phaser view of the Leaderboard sheet's header block (layout C "Menu X", owner pick 2026-12-19):
 *
 *   Leaderboard                         [X]   (title row; the X is drawn by the scene)
 *   LEVEL                                      (left underline tab: mint label, mint indicator, 1 px hairline)
 *   -----------------------------------
 *   Highest level reached          ● 12 online (meaning line on its own row; counter on the right)
 *
 * Geometry comes from the plan (legacyLeaderboardOverlayPlan.ts) and the counter's pure layout
 * (legacyLeaderboardOnlineCounter.ts); this module only creates and repaints the objects.
 *
 * The counter repaints IN PLACE from the presence tick (`refresh`); the scene never rebuilds the sheet for a count step.
 */
import type Phaser from 'phaser';
import {
  LEGACY_LEADERBOARD_ONLINE_NAME,
  LEGACY_LEADERBOARD_ONLINE_WORD,
  layoutLegacyLeaderboardOnlineCounter,
  resolveLegacyLeaderboardOnlineDisplay
} from '../legacy-runtime/legacyLeaderboardOnlineCounter';
import { LEGACY_LEADERBOARD_SHEET_SIZES, type LegacyLeaderboardOverlayPlan } from '../legacy-runtime/legacyLeaderboardOverlayPlan';
import { resolveLegacyPresenceDotAlpha } from '../legacy-runtime/legacyPresenceCounterLayout';
import type { PresenceDisplayFrame } from '../legacy-runtime/legacyPresenceDisplay';
import { drawPresenceDot } from './presenceCounterView';

export interface LeaderboardSheetHeaderHost {
  /**
   * One sheet text cell (the scene's leaderboard text helper): `x` is the VISIBLE glyph edge for the origin, the text
   * carries `textPadX` of padding on each side, and it is torn down with the rest of the sheet on rebuild.
   */
  readonly addText: (
    x: number,
    y: number,
    text: string,
    color: number,
    fontSize: number,
    originX: number,
    maxWidth: number,
    options?: { bold?: boolean }
  ) => Phaser.GameObjects.Text;
  /** A Graphics owned by the sheet (destroyed on rebuild). */
  readonly addGraphics: () => Phaser.GameObjects.Graphics;
  /** Horizontal padding each text carries (the compact UI text pad). */
  readonly textPadX: number;
}

export interface LeaderboardSheetHeaderColors {
  readonly eyebrow: number;
  readonly caption: number;
  readonly number: number;
  readonly word: number;
  readonly dot: number;
  /** The sheet's hairline colour (LEGACY_CYBER_PANEL_STROKE_ALT, as the column header rule) and its alpha. */
  readonly rule: number;
  readonly ruleAlpha: number;
}

/** Object name prefix of each boards-lab tab label (`leaderboard-board-tab-<id>`). */
export const LEADERBOARD_BOARD_TAB_NAME_PREFIX = 'leaderboard-board-tab-';

/**
 * Paints the underline tab strip and the left-aligned meaning line (display-only text; the strip is a hairline with the
 * selected tab's mint indicator on it). Static: nothing here animates, so Reduce Motion needs no branch.
 */
export const paintLeaderboardModeHeader = (
  host: LeaderboardSheetHeaderHost,
  header: NonNullable<LegacyLeaderboardOverlayPlan['modeHeader']>,
  colors: LeaderboardSheetHeaderColors
): { caption: Phaser.GameObjects.Text; eyebrow: Phaser.GameObjects.Text; rules: Phaser.GameObjects.Graphics } => {
  const { eyebrow: e, caption: c, rule: r, tabItem } = header;
  let eyebrow: Phaser.GameObjects.Text;
  if (header.boardTabs === null) {
    eyebrow = host.addText(e.centerX, e.centerY, e.text, colors.eyebrow, e.fontSize, 0.5, e.maxWidth, { bold: true });
    eyebrow.setName('leaderboard-mode-eyebrow');
  } else {
    // Boards lab: one label per board tab; the selected one is mint + bold, the others muted. `eyebrow` stays the
    // selected label so callers that read it keep working.
    const labels = header.boardTabs.map((tab) => {
      const l = tab.label;
      const text = host.addText(l.centerX, l.centerY, l.text, tab.selected ? colors.eyebrow : colors.caption, l.fontSize, 0.5, l.maxWidth, { bold: tab.selected });
      text.setName(`${LEADERBOARD_BOARD_TAB_NAME_PREFIX}${tab.id}`);
      return { selected: tab.selected, text };
    });
    eyebrow = (labels.find((label) => label.selected) ?? labels[0]!).text;
  }
  const caption = host.addText(c.left, c.centerY, c.text, colors.caption, c.fontSize, 0, c.maxWidth);
  caption.setName('leaderboard-mode-caption');
  const rules = host.addGraphics().setName('leaderboard-mode-rules');
  rules.lineStyle(1, colors.rule, colors.ruleAlpha);
  rules.lineBetween(r.left, r.centerY, r.right, r.centerY);
  const inset = LEGACY_LEADERBOARD_SHEET_SIZES.tabIndicatorInset;
  const thick = LEGACY_LEADERBOARD_SHEET_SIZES.tabIndicatorThickness;
  rules.fillStyle(colors.eyebrow, 1);
  rules.fillRoundedRect(tabItem.left + inset, tabItem.top + tabItem.height - thick, Math.max(1, tabItem.width - (inset * 2)), thick, thick / 2);
  rules.setData('rules', { y: r.centerY, left: r.left, right: r.right });
  return { caption, eyebrow, rules };
};

/** The one "● 12 online" counter on the sheet. Create once per sheet build; call `refresh` every presence tick. */
export class LeaderboardOnlineCounterView {
  private drawnKey = '';

  private constructor(
    private readonly slot: NonNullable<LegacyLeaderboardOverlayPlan['online']>,
    private readonly dot: Phaser.GameObjects.Graphics,
    private readonly number: Phaser.GameObjects.Text,
    private readonly word: Phaser.GameObjects.Text,
    private readonly textPadX: number,
    private readonly dotColor: number
  ) {}

  public static create(
    host: LeaderboardSheetHeaderHost,
    slot: NonNullable<LegacyLeaderboardOverlayPlan['online']>,
    colors: LeaderboardSheetHeaderColors
  ): LeaderboardOnlineCounterView {
    const dot = host.addGraphics().setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-dot`);
    // Placeholders: positions and the number are set on the first refresh; nothing shows until a count is known.
    const number = host.addText(slot.centerX, slot.centerY, '0', colors.number, slot.fontSize, 0, slot.maxWidth, { bold: true })
      .setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-number`)
      .setVisible(false);
    const word = host.addText(slot.centerX, slot.centerY, LEGACY_LEADERBOARD_ONLINE_WORD, colors.word, slot.fontSize, 0, slot.maxWidth)
      .setName(`${LEGACY_LEADERBOARD_ONLINE_NAME}-word`)
      .setVisible(false);
    return new LeaderboardOnlineCounterView(slot, dot, number, word, host.textPadX, colors.dot);
  }

  /** False once the sheet was torn down (the caller drops its reference). */
  public isAlive(): boolean {
    return this.dot.active && this.number.active && this.word.active;
  }

  /** Repaints only when the text, fade or pulse changed. Returns false when the objects are gone. */
  public refresh(frame: Pick<PresenceDisplayFrame, 'alpha' | 'value' | 'visible'>, timeMs: number, reducedMotion: boolean): boolean {
    if (!this.isAlive()) {
      return false;
    }
    const display = resolveLegacyLeaderboardOnlineDisplay(frame);
    const dotAlpha = display.visible ? resolveLegacyPresenceDotAlpha(true, timeMs, reducedMotion) * display.alpha : 0;
    const key = `${display.countText ?? ''}|${display.alpha.toFixed(2)}|${dotAlpha.toFixed(2)}`;
    if (key === this.drawnKey) {
      return true;
    }
    this.drawnKey = key;
    this.dot.clear();
    if (!display.visible || display.countText === null) {
      this.number.setVisible(false);
      this.word.setVisible(false);
      return true;
    }
    if (this.number.text !== display.countText) {
      this.number.setText(display.countText);
    }
    const pad = this.textPadX;
    const layout = layoutLegacyLeaderboardOnlineCounter({
      centerY: this.slot.centerY,
      maxWidth: this.slot.maxWidth,
      numberWidth: Math.max(0, this.number.width - (pad * 2)),
      centerX: this.slot.centerX,
      wordWidth: Math.max(0, this.word.width - (pad * 2))
    });
    drawPresenceDot(this.dot, this.dotColor, layout.dot.centerX, layout.dot.centerY, layout.dot.radius, dotAlpha, true);
    this.number.setPosition(layout.numberLeft - pad, this.slot.centerY).setAlpha(display.alpha).setVisible(true);
    if (layout.wordLeft === null) {
      this.word.setVisible(false);
    } else {
      this.word.setPosition(layout.wordLeft - pad, this.slot.centerY).setAlpha(display.alpha).setVisible(true);
    }
    return true;
  }
}
