/**
 * UI polish pass (ui-polish-20261230): the ONE switch for the consistency and motion snaps.
 *
 *   ?polish=on    (or absent: the build default) the polish pass is on: the root element gets `data-mazer-polish="on"`, the one CSS file
 *                 (src/styles/uiPolish.css) applies its snaps under `:root[data-mazer-polish='on']`, and the canvas /
 *                 JS snaps get `true` through the pure plan resolvers (src/ui/polish/uiPolishPlan.ts).
 *   ?polish=off   the escape hatch: nothing changes; the game is the pre-polish game (the flag-off baseline the harness proves).
 *
 * This is the ONLY module that reads the flag (the query param or the root attribute).
 * tests/architecture/ui-polish-flag-contained.test.ts fails when any other src file reads either, so the pass stays one
 * switch that a later pick can flip or remove in one place.
 * The resolver is pure; the two browser helpers take the window / document they need and never throw.
 */
export const UI_POLISH_QUERY_PARAM = 'polish';
/** The root dataset key (`document.documentElement.dataset.mazerPolish`), i.e. the attribute `data-mazer-polish`. */
export const UI_POLISH_ROOT_ATTRIBUTE = 'data-mazer-polish';
/** Build default: ON for players (Zac OK 2026-12-31). Flip this (and only this) to take the pass off again; `?polish=off` is the per-visit escape hatch. */
export const UI_POLISH_BUILD_DEFAULT = true;

/** `polish=on` is true; `polish=off` is false; absent or unparsable = the build default (on). */
export const resolveUiPolishEnabled = (search: string): boolean => {
  try {
    const value = new URLSearchParams(search).get(UI_POLISH_QUERY_PARAM);
    if (value === 'on') return true;
    if (value === 'off') return false;
    return UI_POLISH_BUILD_DEFAULT;
  } catch {
    return UI_POLISH_BUILD_DEFAULT;
  }
};

interface PolishRootLike {
  readonly documentElement?: { setAttribute(name: string, value: string): void; removeAttribute(name: string): void; getAttribute(name: string): string | null } | null;
}

/** Boot (src/boot/main.ts, before Phaser): publish the resolved flag on the root element. Off removes the attribute. */
export const installUiPolishRootFlag = (
  win: { readonly location?: { readonly search?: string } | null } | undefined | null,
  doc: PolishRootLike | undefined | null
): boolean => {
  let enabled = UI_POLISH_BUILD_DEFAULT;
  try {
    enabled = resolveUiPolishEnabled(win?.location?.search ?? '');
    const root = doc?.documentElement;
    if (root) {
      if (enabled) root.setAttribute(UI_POLISH_ROOT_ATTRIBUTE, 'on');
      else root.removeAttribute(UI_POLISH_ROOT_ATTRIBUTE);
    }
  } catch {
    // A locked-down document publishes nothing; runtime reads then see the pass as off.
  }
  return enabled;
};

/**
 * Runtime read for scene / DOM code: true when boot published the pass on the root element. Call sites pass the result
 * into a plan resolver; they never read the query param or the attribute themselves.
 */
export const isUiPolishEnabled = (doc?: PolishRootLike | null): boolean => {
  try {
    const target = doc ?? (typeof document === 'undefined' ? null : document);
    return target?.documentElement?.getAttribute(UI_POLISH_ROOT_ATTRIBUTE) === 'on';
  } catch {
    return false;
  }
};
