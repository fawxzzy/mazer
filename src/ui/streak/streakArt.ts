/**
 * Colours and shapes of the play streak badge (Zac's pick 2026-12-18: symbol C "Star spark"). This is the one file that
 * holds the badge's colour literals (an allow-listed colour-definition file, like palette.ts); the CSS carries none and
 * reads them from inline custom properties. Pure: no DOM, no storage.
 *
 * The star is a four-point spark that grows with the day count: grey outline when broken, then green, cyan, gold, a
 * brighter gold, an icy star with a dashed ring, a pink star with an orbit, and a rainbow star. Up to three small twinkles
 * circle it as the streak gets longer.
 */

/** Rainbow of the day-365+ look (also the number's fill). */
export const STREAK_RAINBOW: readonly string[] = ['#ff5a7a', '#ffb84a', '#ffe66b', '#6bf0a0', '#4ad8ff', '#9a7bff'];

export interface StreakSparkTier {
  /** Star fill (`rainbow` = the gradient). */
  readonly fill: string;
  /** Glow colour behind the symbol and number. */
  readonly glow: string;
  /** Number colour. */
  readonly num: string;
  /** Size scale of the star. */
  readonly scale: number;
  /** Small twinkling stars around it. */
  readonly twinkles: number;
  /** Dashed ring colour (`rainbow` = the gradient), or null. */
  readonly ring: string | null;
}

export const STREAK_RAINBOW_FILL = 'rainbow';

export const STREAK_SPARK_TIERS: readonly StreakSparkTier[] = [
  { fill: '#55636d', glow: 'transparent', num: '#7d8a93', scale: 0.96, twinkles: 0, ring: null },
  { fill: '#6bf0a0', glow: 'rgba(107,240,160,0)', num: '#8af5b6', scale: 0.9, twinkles: 0, ring: null },
  { fill: '#4ad8ff', glow: 'rgba(74,216,255,.35)', num: '#7ee3ff', scale: 0.82, twinkles: 1, ring: null },
  { fill: '#ffd25a', glow: 'rgba(255,210,90,.5)', num: '#ffdf85', scale: 0.9, twinkles: 1, ring: null },
  { fill: '#ffd25a', glow: 'rgba(255,210,90,.6)', num: '#ffdf85', scale: 0.96, twinkles: 2, ring: null },
  { fill: '#e9fbff', glow: 'rgba(74,216,255,.7)', num: '#bff1ff', scale: 1, twinkles: 2, ring: '#4ad8ff' },
  { fill: '#ff7ad9', glow: 'rgba(196,110,255,.75)', num: '#f0a6ff', scale: 1.04, twinkles: 3, ring: '#b47bff' },
  { fill: STREAK_RAINBOW_FILL, glow: 'rgba(255,230,107,.8)', num: '#ffe27a', scale: 1.08, twinkles: 3, ring: STREAK_RAINBOW_FILL }
];

const BROKEN_OUTLINE = '#8a96a0';
const CORE = '#ffffff';
const COIN_FILL = '#ffc83d';
const COIN_RIM = '#fff0a8';
const COIN_STAR = '#fff6cf';
const CLAIM_TEXT = '#ffe27a';
/** The coin's glow while it waits to be claimed. */
const CLAIM_GLOW = 'rgba(255,200,61,.55)';

/** Four-point star path centred on (cx, cy) with outer radius r (waist k = r / 5). */
export const buildStarPath = (cx: number, cy: number, r: number): string => {
  const k = r * 0.2;
  return `M${cx} ${cy - r}L${cx + k} ${cy - k}L${cx + r} ${cy}L${cx + k} ${cy + k}L${cx} ${cy + r}L${cx - k} ${cy + k}L${cx - r} ${cy}L${cx - k} ${cy - k}Z`;
};

/** The twinkles: [x, y, radius, animation delay in seconds]. */
const TWINKLES: readonly (readonly [number, number, number, number])[] = [
  [4.5, 5.5, 2.1, 0.4],
  [19.5, 18.5, 1.8, 0.9],
  [19, 5, 1.5, 1.3]
];

export const clampStreakTier = (tier: number): number => Math.max(0, Math.min(STREAK_SPARK_TIERS.length - 1, Math.trunc(Number.isFinite(tier) ? tier : 0)));

/** Colour variables the root element carries (the CSS reads them; it holds no colour of its own). */
export const buildStreakColourVars = (tier: number): string => {
  const t = STREAK_SPARK_TIERS[clampStreakTier(tier)]!;
  const rainbow = `linear-gradient(90deg,${STREAK_RAINBOW.join(',')})`;
  return `--mzs-glow:${t.glow};--mzs-num:${t.num};--mzs-claim:${CLAIM_TEXT};--mzs-claim-glow:${CLAIM_GLOW};--mzs-rainbow:${rainbow}`;
};

const gradientId = (uid: string): string => `mzsR${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`;

const gradientDef = (uid: string): string => {
  const last = STREAK_RAINBOW.length - 1;
  const stops = STREAK_RAINBOW.map((c, i) => `<stop offset="${(i / last).toFixed(2)}" stop-color="${c}"/>`).join('');
  return `<defs><linearGradient id="${gradientId(uid)}" x1="0" y1="1" x2="1" y2="0">${stops}</linearGradient></defs>`;
};

/** The symbol: 26 px tall svg, drawn on a 24 x 24 box. `uid` keeps the day-365+ gradient id unique per badge. */
export const buildSparkSvg = (tier: number, uid: string): string => {
  const index = clampStreakTier(tier);
  const p = STREAK_SPARK_TIERS[index]!;
  const paint = (value: string): string => (value === STREAK_RAINBOW_FILL ? `url(#${gradientId(uid)})` : value);
  const broken = index === 0;
  const ring = p.ring === null
    ? ''
    : `<circle class="mzs-ring" cx="12" cy="12" r="10.2" fill="none" stroke="${paint(p.ring)}" stroke-width=".9" stroke-dasharray="2.2 2.4"/>`;
  const star = `<path class="mzs-star" d="${buildStarPath(12, 12, 8.4)}" fill="${broken ? 'none' : paint(p.fill)}"${broken ? ` stroke="${BROKEN_OUTLINE}" stroke-width="1.8" stroke-linejoin="round"` : ''}/>`;
  const core = broken ? '' : `<circle cx="12" cy="12" r="1.5" fill="${CORE}" opacity=".9"/>`;
  const twinkles = TWINKLES.slice(0, p.twinkles)
    .map(([x, y, r, d]) => `<path class="mzs-tw" d="${buildStarPath(x, y, r)}" fill="${p.fill === STREAK_RAINBOW_FILL ? STREAK_RAINBOW[Math.round(d * 3) % STREAK_RAINBOW.length]! : p.fill}" style="animation-delay:${d}s"/>`)
    .join('');
  return `<svg class="mzs-ico" viewBox="0 0 24 24" style="--mzs-s:${p.scale}" aria-hidden="true" focusable="false">${index === 7 ? gradientDef(uid) : ''}${ring}${star}${core}<g class="${index >= 6 ? 'mzs-orbit' : ''}">${twinkles}</g></svg>`;
};

/** The claim coin: a gold coin with a small star (the coin's own rim is part of the picture, not a border on the chip). */
export const buildClaimCoinSvg = (): string =>
  `<svg class="mzs-coin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="${COIN_FILL}" stroke="${COIN_RIM}" stroke-width="1.4"/><path d="${buildStarPath(12, 12, 5)}" fill="${COIN_STAR}"/></svg>`;
