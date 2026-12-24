/**
 * Public-name rules for Mazer usernames (leaderboard names), client half. Pure: no Phaser, no DOM, no network.
 *
 * Zac 2026-12-18 approved a bad-word list for leaderboard names and usernames plus the DB change. The SERVER is the
 * authority: `docs/ops/sql-proposals/mazer-minage-names-20261219/apply.sql` adds `mazer.mazer_username_check_v1`, a
 * trigger on `mazer.mazer_profiles` that refuses a new or changed name with SQLSTATE 22023, message
 * `MAZER_USERNAME_INVALID` (the message the live rename path already uses) and DETAIL `reason=<reason>`. This module is
 * the same rule, step for step, so a client can explain a refusal before it asks, and so a test can prove both sides
 * agree on one shared fixture (`tests/fixtures/name-rules-cases.v1.json`, run by vitest here and by the PG17 scratch
 * check there). The term list lives ONCE in `legacyNameTerms.v1.json`; apply.sql carries the same rows, pinned by
 * `tests/legacy-runtime/nameRules.test.ts`.
 *
 * Status: the SQL is PROPOSED (not applied); this half is ON (`MAZER_NAME_RULES_CLIENT_ENABLED`, Zac 2026-12-20: all nine
 * README decisions = option A). The app has no name field: sign-up and renames live on the account site (FawxzzyWeb). Here the
 * mirror does two things: it tells the owner of a saved name that breaks the rule (a one-line hint under the Leaderboard You
 * row, legacyLeaderboardView.ts; other players' names are never hidden, README decision 3 = off), and it answers a name
 * check for any form (legacyNamePrecheck.ts: this rule first, then the server precheck through a capability probe).
 *
 * Rule (both engines, in this order; the first hit is the reason):
 *  1. `length`   : after trimming spaces (PostgreSQL `btrim(x, ' ')`), 2..15 characters (live rule, unchanged).
 *  2. `charset`  : only `A-Z a-z 0-9 . _ -` (live rule, unchanged). ASCII only, so look-alike letters from other
 *                  alphabets are refused here, before any word check.
 *  3. `letter`   : at least one letter (new: a name of digits or dots reads like a rank, not a player).
 *  4. `blocked`  : a bad word (see the forms below).
 *  5. `reserved` : a name that would pass for the game team or a system label (admin, mazer, fawxzzy, null, ...).
 *
 * Forms of a name `v` (all lower case):
 *  - `joined`      : `v` without `. _ -`;            `joinedLeet`: `joined` with digits read as letters (0o 1i 3e 4a 5s 7t 8b 9g).
 *  - `collapsed`   : `joinedLeet` with every run of one letter cut to one (`fuuuck` -> `fuck`).
 *  - tokens        : `v` split at a lower-to-upper case change (`BigAss` -> `big`, `ass`) and at `. _ -`; each part as is
 *                    and read as leet; every run of letters (`ass69` -> `ass`); plus `joined` and `joinedLeet`.
 * Matching (Scunthorpe-safe by construction):
 *  - `blocked_substring` terms (long, unambiguous words only) match anywhere in `joined`, `joinedLeet`, or, for a term
 *    with no double letter, in `collapsed`; words in `allowed_substring` (`scunthorpe`, `snigger`, ...) are blanked out
 *    of each form first, longest first.
 *  - `blocked_token` and `reserved_token` terms match a WHOLE token only (`ass` blocks `Big_Ass` and `a55`, never
 *    `Bass`, `Classic` or `Assassin`); a token with a run of three or more of one letter also matches after collapsing
 *    runs on both sides (`asss`, `admiiin`; a double such as `Mood` never collapses into `mod`).
 *  - `reserved_name` terms match only the whole name (`null`, `N.u.l.l`; never `NullPointer`).
 */
import termsFile from './legacyNameTerms.v1.json';

export type LegacyNameRejectReason = 'length' | 'charset' | 'letter' | 'blocked' | 'reserved';

export type LegacyNameTermKind =
  | 'allowed_substring'
  | 'blocked_substring'
  | 'blocked_token'
  | 'reserved_name'
  | 'reserved_token';

export const LEGACY_NAME_TERM_KINDS: readonly LegacyNameTermKind[] = [
  'allowed_substring',
  'blocked_substring',
  'blocked_token',
  'reserved_name',
  'reserved_token'
];

/** On (Zac 2026-12-20, README decision 3 = option A: tell the owner of a refused saved name, hide nobody else's). */
export const MAZER_NAME_RULES_CLIENT_ENABLED = true;

export const LEGACY_NAME_MIN_LENGTH = 2;
export const LEGACY_NAME_MAX_LENGTH = 15;

/** Letters only are rotated; digits and separators are unchanged. The list is stored encoded so source and diffs never spell a slur. */
export const decodeLegacyNameRot13 = (value: string): string => value.replace(/[a-zA-Z]/g, (c) => {
  const base = c <= 'Z' ? 65 : 97;
  return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
});

export interface LegacyNameTermList {
  listVersion: number;
  terms: Readonly<Record<LegacyNameTermKind, readonly string[]>>;
}

/** The decoded list (plain lower-case terms). */
export const loadLegacyNameTerms = (): LegacyNameTermList => {
  const raw = termsFile as { listVersion: number; terms: Record<string, string[]> };
  const terms = {} as Record<LegacyNameTermKind, readonly string[]>;
  for (const kind of LEGACY_NAME_TERM_KINDS) {
    terms[kind] = (raw.terms[kind] ?? []).map(decodeLegacyNameRot13);
  }
  return { listVersion: raw.listVersion, terms };
};

const LEET_FROM = '01345789';
const LEET_TO = 'oieastbg';

/** PostgreSQL `translate(s, '01345789', 'oieastbg')`. */
export const legacyNameLeet = (value: string): string => value.replace(/[01345789]/g, (d) => LEET_TO[LEET_FROM.indexOf(d)]);

/** PostgreSQL `regexp_replace(s, '(.)\1+', '\1', 'g')`. */
export const legacyNameCollapse = (value: string): string => value.replace(/(.)\1+/g, '$1');

const hasTripleRun = (value: string): boolean => /(.)\1\1/.test(value);

export interface LegacyNameForms {
  joined: string;
  joinedLeet: string;
  collapsed: string;
  tokens: readonly string[];
}

export const resolveLegacyNameForms = (name: string): LegacyNameForms => {
  const split = name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
  const parts = split.split(/[._-]+/).filter((part) => part.length > 0);
  const joined = name.toLowerCase().replace(/[._-]/g, '');
  const joinedLeet = legacyNameLeet(joined);
  const tokens = new Set<string>();
  for (const part of parts) {
    tokens.add(part);
    tokens.add(legacyNameLeet(part));
  }
  for (const run of split.match(/[a-z]+/g) ?? []) {
    tokens.add(run);
  }
  tokens.add(joined);
  tokens.add(joinedLeet);
  tokens.delete('');
  return { collapsed: legacyNameCollapse(joinedLeet), joined, joinedLeet, tokens: [...tokens].sort() };
};

const blankAllowed = (form: string, allowed: readonly string[]): string => {
  let out = form;
  for (const word of allowed) {
    out = out.split(word).join('|');
  }
  return out;
};

/** Allowed words in the order both engines blank them: longest first, then code-unit order (SQL `collate "C"`). */
const orderAllowed = (allowed: readonly string[]): string[] => [...allowed].sort((a, b) => (
  b.length - a.length || (a < b ? -1 : a > b ? 1 : 0)
));

const tokenMatches = (tokens: readonly string[], term: string): boolean => tokens.some((token) => (
  token === term || (hasTripleRun(token) && legacyNameCollapse(token) === legacyNameCollapse(term))
));

/** Trim spaces only, like PostgreSQL `btrim(x, ' ')` (a tab or newline then fails the charset rule on both sides). */
const trimSpaces = (value: string): string => value.replace(/^ +| +$/g, '');

/**
 * Null when the name may be saved and shown; otherwise the first reason it is refused. Mirrors
 * `mazer.mazer_username_check_v1` exactly (shared fixture test).
 */
export const checkLegacyUsername = (
  raw: string | null | undefined,
  list: LegacyNameTermList = LEGACY_NAME_TERMS
): LegacyNameRejectReason | null => {
  if (typeof raw !== 'string') {
    return 'length';
  }
  const name = trimSpaces(raw);
  const length = Array.from(name).length;
  if (length < LEGACY_NAME_MIN_LENGTH || length > LEGACY_NAME_MAX_LENGTH) {
    return 'length';
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    return 'charset';
  }
  if (!/[a-zA-Z]/.test(name)) {
    return 'letter';
  }
  const forms = resolveLegacyNameForms(name);
  const allowed = orderAllowed(list.terms.allowed_substring);
  const plain = blankAllowed(forms.joined, allowed);
  const leet = blankAllowed(forms.joinedLeet, allowed);
  const collapsed = blankAllowed(forms.collapsed, allowed);
  const substringHit = list.terms.blocked_substring.some((term) => (
    plain.includes(term)
    || leet.includes(term)
    || (legacyNameCollapse(term) === term && collapsed.includes(term))
  ));
  if (substringHit || list.terms.blocked_token.some((term) => tokenMatches(forms.tokens, term))) {
    return 'blocked';
  }
  if (
    list.terms.reserved_token.some((term) => tokenMatches(forms.tokens, term))
    || list.terms.reserved_name.some((term) => forms.joined === term || forms.joinedLeet === term)
  ) {
    return 'reserved';
  }
  return null;
};

export const LEGACY_NAME_TERMS: LegacyNameTermList = loadLegacyNameTerms();

/**
 * Player copy for a refused name. Friendly, says what to do next, and never repeats the refused name or the word that
 * matched (a refused slur is never echoed back). `length` and `charset` keep the live sentence
 * (`LEGACY_AUTH_MESSAGE_COPY.usernameInvalid`), so the rules a player already knows read the same.
 */
export const LEGACY_NAME_REJECTION_COPY: Readonly<Record<LegacyNameRejectReason, string>> = {
  blocked: 'That name is not allowed on the leaderboard. Please pick a different one.',
  charset: 'Use 2-15 letters, numbers, periods, underscores, or hyphens.',
  length: 'Use 2-15 letters, numbers, periods, underscores, or hyphens.',
  letter: 'Add at least one letter to your name.',
  reserved: 'That name is kept for the Mazer team. Please pick a different one.'
};

/**
 * The reason inside a server refusal: PostgREST returns SQLSTATE 22023 with `message` `MAZER_USERNAME_INVALID` and
 * `details` `reason=<reason>`. An older server (before the SQL is applied) sends no details: that reads as `charset`,
 * which is the live sentence, so the copy never claims a word filter that is not running.
 */
export const classifyLegacyUsernameRefusal = (
  error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined
): LegacyNameRejectReason | null => {
  if (!error || error.code !== '22023' || !/MAZER_USERNAME_INVALID/.test(error.message ?? '')) {
    return null;
  }
  const match = /(?:^|\s)reason=(length|charset|letter|blocked|reserved)(?:\s|$)/.exec(error.details ?? '');
  return match ? (match[1] as LegacyNameRejectReason) : 'charset';
};
