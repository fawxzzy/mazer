/**
 * UI polish pass 2 (polish-pass2-20270101): the ONE switch for the second smoothing pass.
 *
 *   ?polish2=on   the pass-2 smoothing is on: the root element gets `data-mazer-pass2="on"` and the JS smoothing reads `true`
 *                 through the pure plan resolvers (src/ui/polish/uiPolish2Plan.ts).
 *   ?polish2=off  (or absent: the build default) nothing changes; the game is the pass-1 game.
 *
 * This is the ONLY module that reads the flag (the query param or the root attribute). The attribute is named `pass2` on
 * purpose: the pass-1 containment test (tests/architecture/ui-polish-flag-contained.test.ts) bans the substring
 * `data-mazer-polish` outside uiPolishFlag.ts. tests/architecture/ui-polish2-flag-contained.test.ts keeps this one contained.
 * The resolver is pure; the two browser helpers take the window / document they need and never throw.
 */
export const UI_POLISH2_QUERY_PARAM = 'polish2';
/** The root dataset key (`document.documentElement.dataset.mazerPass2`), i.e. the attribute `data-mazer-pass2`. */
export const UI_POLISH2_ROOT_ATTRIBUTE = 'data-mazer-pass2';
/** Build default: OFF (Zac's pass-2 request is a preview first; flip this and only this to ship it). */
export const UI_POLISH2_BUILD_DEFAULT = false;

/** `polish2=on` is true; `polish2=off` is false; absent or unparsable = the build default (off). */
export const resolveUiPolish2Enabled = (search: string): boolean => {
  try {
    const value = new URLSearchParams(search).get(UI_POLISH2_QUERY_PARAM);
    if (value === 'on') return true;
    if (value === 'off') return false;
    return UI_POLISH2_BUILD_DEFAULT;
  } catch {
    return UI_POLISH2_BUILD_DEFAULT;
  }
};

interface Polish2RootLike {
  readonly documentElement?: { setAttribute(name: string, value: string): void; removeAttribute(name: string): void; getAttribute(name: string): string | null } | null;
}

/** Boot (src/boot/main.ts, before Phaser): publish the resolved flag on the root element. Off removes the attribute. */
export const installUiPolish2RootFlag = (
  win: { readonly location?: { readonly search?: string } | null } | undefined | null,
  doc: Polish2RootLike | undefined | null
): boolean => {
  let enabled = UI_POLISH2_BUILD_DEFAULT;
  try {
    enabled = resolveUiPolish2Enabled(win?.location?.search ?? '');
    const root = doc?.documentElement;
    if (root) {
      if (enabled) root.setAttribute(UI_POLISH2_ROOT_ATTRIBUTE, 'on');
      else root.removeAttribute(UI_POLISH2_ROOT_ATTRIBUTE);
    }
  } catch {
    // A locked-down document publishes nothing; runtime reads then see the pass as off.
  }
  return enabled;
};

/** Runtime read for scene / DOM code: true when boot published pass 2 on the root element. Call sites hand the result to a plan resolver. */
export const isUiPolish2Enabled = (doc?: Polish2RootLike | null): boolean => {
  try {
    const target = doc ?? (typeof document === 'undefined' ? null : document);
    return target?.documentElement?.getAttribute(UI_POLISH2_ROOT_ATTRIBUTE) === 'on';
  } catch {
    return false;
  }
};
