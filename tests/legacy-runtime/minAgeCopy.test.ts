import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_AGE_GATE_COPY,
  LEGACY_MIN_AGE,
  LEGACY_MIN_AGE_RULE,
  LEGACY_NAME_RULES_HELP_ANSWER,
  LEGACY_NAME_SELF_HINT_COPY,
  LEGACY_NOT_PUBLIC_LINE,
  LEGACY_PUBLIC_NAME_LINE
} from '../../src/legacy-runtime/legacyMinAgeCopy';
import { buildLegacyLeaderboardViewModel, resolveSelfNameHint } from '../../src/legacy-runtime/legacyLeaderboardView';
import { HELP_FAQ_ROWS } from '../../src/ui/help/helpState';

/**
 * Min-age lane (Zac 2026-12-18 / 2026-12-20): ONE minimum-age sentence and ONE public line, identical on every surface that
 * carries them. This test reads each surface (the values it renders and, as text, its source) and fails when one says
 * something else. The sign-up and name fields on the account site (FawxzzyWeb) carry the same two sentences and pin them in
 * their own repo; the literals are repeated below on purpose so a copy edit in either repo has to change a test.
 */

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n?/g, '\n');
const walk = (dir: string): string[] => readdirSync(resolve(ROOT, dir)).flatMap((name) => {
  const rel = join(dir, name).split('\\').join('/');
  return statSync(resolve(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
});

const AGE_SENTENCE = 'You must be at least 13 years old to have a Mazer account.';
const PUBLIC_SENTENCE = 'Only your username and level are public.';

describe('the minimum-age sentence and the public line are one wording everywhere', () => {
  it('the constants are the policy sentences, word for word', () => {
    expect(LEGACY_MIN_AGE).toBe(13);
    expect(LEGACY_MIN_AGE_RULE).toBe(AGE_SENTENCE);
    expect(LEGACY_PUBLIC_NAME_LINE).toBe(PUBLIC_SENTENCE);
    expect(LEGACY_NOT_PUBLIC_LINE).toBe('Your email address and age stay private.');
  });

  it('Help: the age row is the rule and the name row starts with the public line', () => {
    const byId = new Map(HELP_FAQ_ROWS.map((row) => [row.id, row]));
    expect(byId.get('age')?.answer).toBe(AGE_SENTENCE);
    expect(byId.get('name')?.answer.startsWith(PUBLIC_SENTENCE)).toBe(true);
    expect(byId.get('names')?.answer).toBe(LEGACY_NAME_RULES_HELP_ANSWER);
  });

  it('Leaderboard: the You-row hint is the public line; the username gate carries the public line, the private line and the rule', () => {
    expect(resolveSelfNameHint('Zac')).toBe(PUBLIC_SENTENCE);
    const gate = buildLegacyLeaderboardViewModel({
      entries: [], selfRank: null, selfUsername: '', signedIn: true, status: 'ready', usernameGate: 'needs-username'
    } as unknown as Parameters<typeof buildLegacyLeaderboardViewModel>[0]);
    const text = (gate.state as { text?: string } | null)?.text ?? '';
    expect(text).toContain(PUBLIC_SENTENCE);
    expect(text).toContain(LEGACY_NOT_PUBLIC_LINE);
    expect(text).toContain(AGE_SENTENCE);
  });

  it('Age sheet: the rule line is the same sentence', () => {
    expect(LEGACY_AGE_GATE_COPY.rule).toBe(AGE_SENTENCE);
  });

  it('every in-app surface takes the sentence from legacyMinAgeCopy.ts: no second hand-written copy anywhere in src', () => {
    const offenders: string[] = [];
    for (const file of walk('src').filter((f) => /\.(ts|css|html)$/.test(f))) {
      if (file === 'src/legacy-runtime/legacyMinAgeCopy.ts') continue;
      const source = read(file);
      for (const pattern of [/at least 13 years old/i, /Only your username and level/i]) {
        if (pattern.test(source)) offenders.push(`${file}: ${pattern}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the surfaces import the copy instead of retyping it', () => {
    expect(read('src/ui/help/helpState.ts')).toMatch(/LEGACY_MIN_AGE_RULE/);
    expect(read('src/ui/help/helpState.ts')).toMatch(/LEGACY_PUBLIC_NAME_LINE/);
    expect(read('src/legacy-runtime/legacyLeaderboardView.ts')).toMatch(/LEGACY_PUBLIC_NAME_LINE/);
    expect(read('src/legacy-runtime/legacyLeaderboardView.ts')).toMatch(/LEGACY_MIN_AGE_RULE/);
    expect(read('src/ui/ageGate/ageGateMount.ts')).toMatch(/LEGACY_AGE_GATE_COPY/);
  });

  it('copy rules: one age (13), no law names, no promise the game cannot keep, nothing that hints at the answer that lets a player in', () => {
    const all = [
      LEGACY_MIN_AGE_RULE, LEGACY_PUBLIC_NAME_LINE, LEGACY_NOT_PUBLIC_LINE, LEGACY_NAME_RULES_HELP_ANSWER,
      ...Object.values(LEGACY_AGE_GATE_COPY), ...Object.values(LEGACY_NAME_SELF_HINT_COPY)
    ].join(' ');
    expect(all.match(/\b\d+ years? old\b/g)).toEqual(['13 years old', '13 years old']);
    expect(all).not.toMatch(/COPPA|GDPR|under 16|under 18|\b16\b|\b18\b|verif|guarantee|parent/i);
    // The neutral screen: the question is open, the fields start empty, and no line says "13 or older to continue".
    expect(LEGACY_AGE_GATE_COPY.question).toBe('When were you born?');
    expect(LEGACY_AGE_GATE_COPY.monthPlaceholder).toBe('Month');
    expect(LEGACY_AGE_GATE_COPY.yearPlaceholder).toBe('Year');
    expect(LEGACY_AGE_GATE_COPY.keepsOnly).toMatch(/birth date is never saved/);
  });

  it('the public line fits the one-line You-row hint at 320 px (about 50 characters), like every name hint', () => {
    expect(LEGACY_PUBLIC_NAME_LINE.length).toBeLessThanOrEqual(51);
    for (const line of Object.values(LEGACY_NAME_SELF_HINT_COPY)) expect(line.length).toBeLessThanOrEqual(51);
  });
});
