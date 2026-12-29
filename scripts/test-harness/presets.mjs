/**
 * Device presets for scripts/test-harness/run.mjs: ONE data file (the `devices` of docs/emulation-harness.json point here).
 * `category` is one of the seven emulation-harness categories; `engine` is the Playwright browser; `insets` are CSS
 * safe-area insets in px (a notch or home bar), emulated by run.mjs through a `--test-safe-*` override plus CDP
 * `Emulation.setSafeAreaInsetsOverride` on Chromium (WebKit gets the CSS variable only: documented limit).
 * Nothing here is a real device: it is an emulation of size, pixel ratio, touch, engine and standalone mode.
 */
export const PRESET_CATEGORIES = ['iphone-small', 'iphone-large', 'ipad', 'android', 'desktop', 'safari-webkit', 'standalone'];

export const PRESETS = [
  { id: 'iphone-se', category: 'iphone-small', engine: 'chromium', width: 375, height: 667, dpr: 2, touch: true, mobile: true, insets: { top: 20, right: 0, bottom: 0, left: 0 } },
  { id: 'iphone-13-mini', category: 'iphone-small', engine: 'chromium', width: 375, height: 812, dpr: 3, touch: true, mobile: true, insets: { top: 50, right: 0, bottom: 34, left: 0 } },
  { id: 'phone-320', category: 'iphone-small', engine: 'chromium', width: 320, height: 568, dpr: 2, touch: true, mobile: true, insets: { top: 20, right: 0, bottom: 0, left: 0 } },
  { id: 'iphone-15', category: 'iphone-large', engine: 'chromium', width: 393, height: 852, dpr: 3, touch: true, mobile: true, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { id: 'iphone-pro-max', category: 'iphone-large', engine: 'chromium', width: 430, height: 932, dpr: 3, touch: true, mobile: true, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { id: 'ipad-portrait', category: 'ipad', engine: 'chromium', width: 820, height: 1180, dpr: 2, touch: true, mobile: true, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
  { id: 'ipad-landscape', category: 'ipad', engine: 'chromium', width: 1180, height: 820, dpr: 2, touch: true, mobile: true, insets: { top: 24, right: 0, bottom: 20, left: 0 } },
  { id: 'android-small', category: 'android', engine: 'chromium', width: 360, height: 800, dpr: 3, touch: true, mobile: true, insets: { top: 24, right: 0, bottom: 0, left: 0 } },
  { id: 'android-large', category: 'android', engine: 'chromium', width: 412, height: 915, dpr: 2.625, touch: true, mobile: true, insets: { top: 24, right: 0, bottom: 0, left: 0 } },
  { id: 'desktop-720', category: 'desktop', engine: 'chromium', width: 1280, height: 720, dpr: 1, touch: false, mobile: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: 'desktop-900', category: 'desktop', engine: 'chromium', width: 1440, height: 900, dpr: 1, touch: false, mobile: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: 'iphone-15-webkit', category: 'safari-webkit', engine: 'webkit', width: 393, height: 852, dpr: 3, touch: true, mobile: true, insets: { top: 59, right: 0, bottom: 34, left: 0 } },
  { id: 'desktop-webkit', category: 'safari-webkit', engine: 'webkit', width: 1280, height: 720, dpr: 1, touch: false, mobile: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { id: 'iphone-15-standalone', category: 'standalone', engine: 'chromium', width: 393, height: 852, dpr: 3, touch: true, mobile: true, standalone: true, insets: { top: 59, right: 0, bottom: 34, left: 0 } }
];

/** The default `--preset` (one per category, fast): `all` runs every row. */
export const DEFAULT_PRESET_IDS = ['iphone-se', 'iphone-15', 'ipad-portrait', 'android-small', 'desktop-720', 'iphone-15-webkit', 'iphone-15-standalone'];

export const findPreset = (id) => PRESETS.find((p) => p.id === id) ?? null;
