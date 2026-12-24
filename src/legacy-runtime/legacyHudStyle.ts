// HUD style (Zac 2026-12-20, picks R15 = B and R16 = D): the coin count floats with no box and no border, and the header key
// counter is replaced by ONE key slot beside the end tile that fills as the keys are taken.
//
// ON in the build (the owner wants it live). `?lab=hudclassic` (or the shared `?lab=off`) brings back the boxed coin pill and the
// header key counter for this load, so the two looks can be compared on the same build. Nothing is remembered on the device.
//
// The generation footprint (hudKeepOutFootprint.ts) does NOT read this style: the cells kept clear for the start, the star and
// the keys stay exactly what they were, so no seed builds a different maze because of it. Moving it is a generation change and
// belongs to a revision bump (tests/render/hud-style.test.ts pins both footprints equal).
//
// Pure: no Phaser. `window` is read once, guarded; node (tests) gets the classic look unless a test sets the style.

/** The build default. A literal `true` type: flipping it is a deliberate source change. */
export const LEGACY_HUD_STYLE_BUILD_DEFAULT = true as const;

export const LEGACY_HUD_STYLE_LAB_QUERY_PARAM = 'lab';
export const LEGACY_HUD_STYLE_LAB_CLASSIC = 'hudclassic';
export const LEGACY_HUD_STYLE_LAB_OFF = 'off';

export type LegacyKeySlotPlacement = 'header' | 'end';

export interface LegacyHudStyle {
  /** The coin pill draws no fill and no border (the icon and the count only). */
  readonly borderless: boolean;
  /** Where the key count lives: `header` = the pill right of the coin pill (classic), `end` = one slot beside the end tile. */
  readonly keySlot: LegacyKeySlotPlacement;
  readonly source: 'build' | 'classic';
}

export const LEGACY_HUD_STYLE_NEW: LegacyHudStyle = Object.freeze({ borderless: true, keySlot: 'end', source: 'build' });
export const LEGACY_HUD_STYLE_CLASSIC: LegacyHudStyle = Object.freeze({ borderless: false, keySlot: 'header', source: 'classic' });

const toSearchParams = (search?: string | URLSearchParams | null): URLSearchParams => {
  if (search instanceof URLSearchParams) return search;
  if (typeof search !== 'string' || search.length === 0) return new URLSearchParams();
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
};

/** Pure: the style for a query string. `buildDefault` is a test seam for the build constant. */
export const resolveLegacyHudStyle = (
  search?: string | URLSearchParams | null,
  buildDefault: boolean = LEGACY_HUD_STYLE_BUILD_DEFAULT
): LegacyHudStyle => {
  const labs = toSearchParams(search).getAll(LEGACY_HUD_STYLE_LAB_QUERY_PARAM);
  if (labs.includes(LEGACY_HUD_STYLE_LAB_CLASSIC) || labs.includes(LEGACY_HUD_STYLE_LAB_OFF)) return LEGACY_HUD_STYLE_CLASSIC;
  return buildDefault ? LEGACY_HUD_STYLE_NEW : LEGACY_HUD_STYLE_CLASSIC;
};

let current: LegacyHudStyle | null = null;

const readBrowserStyle = (): LegacyHudStyle => {
  if (typeof window === 'undefined') return LEGACY_HUD_STYLE_CLASSIC;
  let search: string | null = null;
  try {
    search = window.location.search;
  } catch {
    // Location blocked: no lab switch, the build default.
  }
  return resolveLegacyHudStyle(search);
};

/** The style this load draws with (read once from the query, then fixed). */
export const getLegacyHudStyle = (): LegacyHudStyle => {
  if (current === null) current = readBrowserStyle();
  return current;
};

/** Tests only: pin a style, or pass null to read the query again. */
export const setLegacyHudStyle = (next: LegacyHudStyle | null): void => {
  current = next;
};
