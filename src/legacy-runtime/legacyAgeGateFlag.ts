/**
 * The age check sheet's flag (README decision 6 = option A; Zac's "ALL NINE = option A (recommended)" 2026-12-20).
 *
 * Default ON, and safe because the sheet only ever opens after the capability probe (legacyAgeConfirmSync.ts) read a clean
 * `{confirmed: false}` from `mazer_age_confirmation_state_v1`. While the SQL is not applied (the function is missing) the probe
 * answers "unavailable" and nothing shows, no error, no request repeated for the session. So shipping this build before the
 * SQL changes nothing for any player; applying the SQL (Zac's box) turns the sheet on with no new build.
 *
 * URL switches (this load only; nothing is stored):
 *   ?ageGate=off      never ask (a kill switch without a deploy)
 *   ?ageGate=preview  ask once with a built-in fake server, signed in or not, for the design check; nothing is sent anywhere
 */
export const MAZER_AGE_CONFIRM_ENABLED = true as const;

export const AGE_GATE_QUERY_PARAM = 'ageGate';

export type AgeGateMode = 'live' | 'preview' | 'off';

export const resolveAgeGateMode = (options: {
  readonly search?: string | null;
  readonly buildDefault?: boolean;
} = {}): AgeGateMode => {
  const raw = options.search ?? (typeof window === 'undefined' ? '' : (() => {
    try {
      return window.location.search;
    } catch {
      return '';
    }
  })());
  const value = new URLSearchParams(raw).get(AGE_GATE_QUERY_PARAM)?.trim().toLowerCase();
  if (value === 'off' || value === '0' || value === 'false') return 'off';
  if (value === 'preview') return 'preview';
  return (options.buildDefault ?? MAZER_AGE_CONFIRM_ENABLED) ? 'live' : 'off';
};
