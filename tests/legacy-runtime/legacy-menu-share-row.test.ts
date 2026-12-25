import { describe, expect, it } from 'vitest';
import {
  LEGACY_MENU_ROW_LABELS,
  LEGACY_MENU_ROW_SEMANTIC_ACTIONS,
  LEGACY_PLAY_MENU_ROW_IDS,
  LEGACY_SHARE_MENU_ROW_ID,
  buildLegacyMenuRows,
  resolveLegacyMenuRowIds
} from '../../src/legacy-runtime/legacyMenuRows';
import { buildLegacyPlayMenuRows } from '../../src/legacy-runtime/legacyPlayMenu';
import { LEGACY_GUIDE_ROWS } from '../../src/legacy-runtime/legacyGuideContent';
import { MENU_ROW_ICON_SOURCES } from '../../src/render/menuRowIcons';

const play = { quitArmed: false, resetArmed: false, resetAvailable: true, soundEnabled: true };

describe('Share last level row (pick 2D: menu row always)', () => {
  it('leads the in-game dropdown when the scene passes shareRow, and is absent otherwise', () => {
    expect(resolveLegacyMenuRowIds('play', { shareRow: { available: true } })).toEqual([LEGACY_SHARE_MENU_ROW_ID, ...LEGACY_PLAY_MENU_ROW_IDS]);
    expect(resolveLegacyMenuRowIds('play', { helpAvailable: true, shareRow: { available: false } })).toEqual(['share', 'reset-level', 'main-menu', 'settings', 'help']);
    expect(resolveLegacyMenuRowIds('play')).toEqual(LEGACY_PLAY_MENU_ROW_IDS);
    expect(resolveLegacyMenuRowIds('play', { shareRow: null })).toEqual(LEGACY_PLAY_MENU_ROW_IDS);
  });

  it('is left out, with Main menu, while the first-maze tutorial runs (nothing cleared, nowhere to go back to)', () => {
    expect(resolveLegacyMenuRowIds('play', { helpAvailable: true, shareRow: { available: false }, tutorial: true })).toEqual(['reset-level', 'settings', 'help']);
    expect(buildLegacyPlayMenuRows({ ...play, helpAvailable: true, shareRow: { available: false }, tutorial: true }).map((r) => r.id)).toEqual(['reset-level', 'settings', 'help']);
    // Off (or absent) is today's list; the main menu never reads the flag.
    expect(resolveLegacyMenuRowIds('play', { shareRow: { available: true }, tutorial: false })).toEqual([LEGACY_SHARE_MENU_ROW_ID, ...LEGACY_PLAY_MENU_ROW_IDS]);
    expect(resolveLegacyMenuRowIds('main', { tutorial: true })).toEqual(resolveLegacyMenuRowIds('main'));
  });

  it('never appears on the main menu', () => {
    expect(resolveLegacyMenuRowIds('main', { shareRow: { available: true } })).not.toContain('share');
  });

  it('is dim and inert until a level was cleared this session', () => {
    const dim = buildLegacyPlayMenuRows({ ...play, shareRow: { available: false } })[0]!;
    expect(dim.id).toBe('share');
    expect(dim.disabled).toBe(true);
    const lit = buildLegacyPlayMenuRows({ ...play, shareRow: { available: true } })[0]!;
    expect(lit.disabled).toBe(false);
    expect(lit.label).toBe('Share last level');
    expect(lit.semanticAction).toBe('Share');
  });

  it('leaves every other row byte-for-byte as before', () => {
    const without = buildLegacyMenuRows('play', play);
    const withShare = buildLegacyMenuRows('play', { ...play, shareRow: { available: true } });
    expect(withShare.slice(1)).toEqual(without);
  });

  it('has a label, a semantic name and the game share icon', () => {
    expect(LEGACY_MENU_ROW_LABELS.share).toBe('Share last level');
    expect(LEGACY_MENU_ROW_SEMANTIC_ACTIONS.share).toBe('Share');
    expect(MENU_ROW_ICON_SOURCES.share).toEqual({ iconId: 'share', kind: 'vector' });
  });

  it('the Guide names the row (Guide stays in sync)', () => {
    const row = LEGACY_GUIDE_ROWS.find((r) => r.id === 'menu-play');
    expect(row?.text).toContain('Share last level');
    expect(row?.text).toContain('Reset level');
    expect(row?.text).toContain('Main menu');
  });
});
