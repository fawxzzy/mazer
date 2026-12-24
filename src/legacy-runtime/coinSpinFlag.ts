/**
 * Coins (MAZER-ECON-002): the ONE coin query flag that ships, a diagnostic kill switch for the spin.
 *
 *   ?coinSpin=off   the board coins do NOT turn: each coin is drawn still, face-on, by the per-coin Graphics path (the same
 *                   still face Reduced Motion shows). Use it to rule the sprite spin in or out when a phone reports a coin
 *                   problem. Absent (the normal game) = the slow shared-phase turn (src/render/coinSpin.ts).
 *
 * Coins themselves have no flag: they are on for everyone. The compare-only lab flags (coinLook, coinCurve, coinIntro,
 * keyPill) were removed when Zac's picks were baked in (tinystar look, Scarce curve, key pill right of the coin pill, the Coin
 * card always offered). tests/architecture/coin-spin-flag-contained.test.ts keeps this the only module that reads the flag and
 * fails if any of the removed lab flag names comes back in src.
 * Pure: no Phaser or DOM; the caller hands in the query string.
 */
export const COIN_SPIN_QUERY_PARAM = 'coinSpin';

/** False only with `coinSpin=off`; true for every other search string (including an unparsable one). */
export const resolveCoinSpinEnabled = (search: string): boolean => {
  try {
    return new URLSearchParams(search).get(COIN_SPIN_QUERY_PARAM) !== 'off';
  } catch {
    return true;
  }
};
