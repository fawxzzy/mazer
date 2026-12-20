import { describe, expect, it } from 'vitest';
import {
  LEGACY_AGE_GATE_MONTHS,
  LEGACY_AGE_GATE_YEAR_SPAN,
  listLegacyAgeGateYears,
  resolveLegacyAgeGateDecision
} from '../../src/legacy-runtime/legacyAgeGateState';
import { AGE_GATE_QUERY_PARAM, MAZER_AGE_CONFIRM_ENABLED, resolveAgeGateMode } from '../../src/legacy-runtime/legacyAgeGateFlag';

// "Now" is fixed: 2026-12-20 UTC, so the 13th birthday month boundary is December 2013.
const NOW = new Date(Date.UTC(2026, 11, 20));

describe('age check sheet decision (month precision, safe side)', () => {
  it('needs both a month and a year', () => {
    expect(resolveLegacyAgeGateDecision({ month: null, year: null }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: 5, year: null }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: null, year: 2000 }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: 0, year: 2000 }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: 13, year: 2000 }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: 1.5, year: 2000 }, NOW)).toBe('incomplete');
  });

  it('refuses a year in the future or beyond the offered span', () => {
    expect(resolveLegacyAgeGateDecision({ month: 1, year: 2027 }, NOW)).toBe('incomplete');
    expect(resolveLegacyAgeGateDecision({ month: 1, year: 2026 - LEGACY_AGE_GATE_YEAR_SPAN - 1 }, NOW)).toBe('incomplete');
  });

  it('counts someone as 13 only once their 13th birthday month is over', () => {
    // Born December 2013: turns 13 during December 2026 (this month), so not yet counted; next month yes.
    expect(resolveLegacyAgeGateDecision({ month: 12, year: 2013 }, NOW)).toBe('under-minimum');
    expect(resolveLegacyAgeGateDecision({ month: 12, year: 2013 }, new Date(Date.UTC(2027, 0, 1)))).toBe('at-least-minimum');
    // Born November 2013: the 13th birthday month is over.
    expect(resolveLegacyAgeGateDecision({ month: 11, year: 2013 }, NOW)).toBe('at-least-minimum');
    // Born January 2014: 12 years 11 months old.
    expect(resolveLegacyAgeGateDecision({ month: 1, year: 2014 }, NOW)).toBe('under-minimum');
    expect(resolveLegacyAgeGateDecision({ month: 6, year: 2020 }, NOW)).toBe('under-minimum');
    expect(resolveLegacyAgeGateDecision({ month: 1, year: 1990 }, NOW)).toBe('at-least-minimum');
  });

  it('lists 101 years newest first, and the twelve month names', () => {
    const years = listLegacyAgeGateYears(NOW);
    expect(years[0]).toBe(2026);
    expect(years[years.length - 1]).toBe(2026 - LEGACY_AGE_GATE_YEAR_SPAN);
    expect(years).toHaveLength(LEGACY_AGE_GATE_YEAR_SPAN + 1);
    expect(LEGACY_AGE_GATE_MONTHS).toHaveLength(12);
  });
});

describe('age check sheet flag', () => {
  it('is on by default (safe: the sheet only opens after the capability probe)', () => {
    expect(MAZER_AGE_CONFIRM_ENABLED).toBe(true);
    expect(AGE_GATE_QUERY_PARAM).toBe('ageGate');
    expect(resolveAgeGateMode({ search: '' })).toBe('live');
    expect(resolveAgeGateMode({ search: '?other=1' })).toBe('live');
  });

  it('?ageGate=off is the kill switch and ?ageGate=preview is the design preview', () => {
    for (const value of ['off', 'OFF', '0', 'false']) expect(resolveAgeGateMode({ search: `?ageGate=${value}` })).toBe('off');
    expect(resolveAgeGateMode({ search: '?ageGate=preview' })).toBe('preview');
  });

  it('a build default of off turns the sheet off, a URL preview still wins', () => {
    expect(resolveAgeGateMode({ buildDefault: false, search: '' })).toBe('off');
    expect(resolveAgeGateMode({ buildDefault: false, search: '?ageGate=preview' })).toBe('preview');
  });
});
