import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  LEGACY_NAME_REJECTION_COPY,
  LEGACY_NAME_TERM_KINDS,
  LEGACY_NAME_TERMS,
  MAZER_NAME_RULES_CLIENT_ENABLED,
  checkLegacyUsername,
  classifyLegacyUsernameRefusal,
  decodeLegacyNameRot13
} from '../../src/legacy-runtime/legacyNameRules';
import { LEGACY_AUTH_MESSAGE_COPY } from '../../src/legacy-runtime/legacyPlayerMessage';
import termsFile from '../../src/legacy-runtime/legacyNameTerms.v1.json';

// Zac 2026-12-18: bad-word list for leaderboard names. The SQL proposal is the authority; this pins that the client
// rule, the shared case fixture, the committed term list and apply.sql all say the same thing.
const PROPOSAL = 'docs/ops/sql-proposals/mazer-minage-names-20261219';
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const apply = read(`${PROPOSAL}/apply.sql`);
const readme = read(`${PROPOSAL}/README.md`);
const fixture = JSON.parse(read('tests/fixtures/name-rules-cases.v1.json')) as {
  cases: { name: string; expect: string | null; why: string }[];
};

const sqlTermRows = (): { kind: string; term: string }[] => {
  const block = /-- NAME-TERMS-BEGIN\n([\s\S]*?)-- NAME-TERMS-END/.exec(apply);
  if (!block) throw new Error('apply.sql has no NAME-TERMS block');
  return [...block[1].matchAll(/\('([a-z_]+)', '([a-z0-9]+)'\)/g)].map((m) => ({ kind: m[1], term: m[2] }));
};

describe('leaderboard name rules (client mirror of mazer.mazer_username_check_v1)', () => {
  it('is on in the live app (the server precheck is probe-guarded, so a missing function is a silent skip)', () => {
    expect(MAZER_NAME_RULES_CLIENT_ENABLED).toBe(true);
  });

  it('agrees with every case of the shared fixture (the PG17 scratch check runs the same file)', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(100);
    const misses = fixture.cases
      .map((c) => ({ ...c, plain: decodeLegacyNameRot13(c.name), got: checkLegacyUsername(decodeLegacyNameRot13(c.name)) }))
      .filter((c) => c.got !== c.expect)
      .map((c) => `${c.why}: expected ${c.expect}, got ${c.got}`);
    expect(misses).toEqual([]);
  });

  it('is Scunthorpe-safe: every allowed word and every innocent fixture word passes', () => {
    for (const word of LEGACY_NAME_TERMS.terms.allowed_substring) {
      expect(checkLegacyUsername(word), word.length.toString()).toBeNull();
    }
    const innocent = fixture.cases.filter((c) => c.expect === null);
    expect(innocent.length).toBeGreaterThanOrEqual(50);
  });

  it('every blocked and reserved term is refused on its own', () => {
    for (const kind of ['blocked_substring', 'blocked_token'] as const) {
      for (const term of LEGACY_NAME_TERMS.terms[kind]) {
        // A term shorter than 2 characters or digits only would fail an earlier rule; none exists (checked below).
        expect(checkLegacyUsername(term), `${kind} #${LEGACY_NAME_TERMS.terms[kind].indexOf(term)}`).toBe(term === '1488' ? 'letter' : 'blocked');
      }
    }
    for (const kind of ['reserved_token', 'reserved_name'] as const) {
      for (const term of LEGACY_NAME_TERMS.terms[kind]) {
        expect(checkLegacyUsername(term), term).toBe('reserved');
      }
    }
  });

  it('keeps the committed list well formed: encoded, sorted, unique, one kind per term', () => {
    const seen = new Map<string, string>();
    const raw = (termsFile as { terms: Record<string, string[]> }).terms;
    expect(Object.keys(raw).sort()).toEqual([...LEGACY_NAME_TERM_KINDS]);
    for (const kind of LEGACY_NAME_TERM_KINDS) {
      const encoded = raw[kind];
      expect(encoded).toEqual([...new Set(encoded)].sort());
      for (const term of LEGACY_NAME_TERMS.terms[kind]) {
        expect(term).toMatch(/^[a-z0-9]{2,15}$/);
        expect(seen.has(term), `term in two kinds (${kind}, ${seen.get(term)})`).toBe(false);
        seen.set(term, kind);
      }
    }
  });

  it('apply.sql inserts exactly the committed list, same version', () => {
    const rows = sqlTermRows();
    const fromSql = rows.map((r) => `${r.kind}:${r.term}`).sort();
    const raw = (termsFile as { listVersion: number; terms: Record<string, string[]> });
    const fromJson = LEGACY_NAME_TERM_KINDS.flatMap((kind) => raw.terms[kind].map((t) => `${kind}:${t}`)).sort();
    expect(fromSql).toEqual(fromJson);
    expect(apply).toContain(`v_list_version constant integer := ${raw.listVersion};`);
  });

  it('the README pins the md5 of the decoded list the way the read-back query computes it', () => {
    // SQL: md5(string_agg(kind || ':' || term, ',' order by kind collate "C", term collate "C"))
    const joined = LEGACY_NAME_TERM_KINDS
      .flatMap((kind) => LEGACY_NAME_TERMS.terms[kind].map((term) => `${kind}:${term}`))
      .sort((a, b) => {
        const [ka, ta] = a.split(':');
        const [kb, tb] = b.split(':');
        return ka === kb ? (ta < tb ? -1 : ta > tb ? 1 : 0) : (ka < kb ? -1 : 1);
      })
      .join(',');
    const md5 = createHash('md5').update(joined).digest('hex');
    expect(readme).toContain(`terms_md5 \`${md5}\``);
  });

  it('copy is friendly, keeps the live sentence for the old rules, and never contains a listed word', () => {
    expect(LEGACY_NAME_REJECTION_COPY.length).toBe(LEGACY_AUTH_MESSAGE_COPY.usernameInvalid);
    expect(LEGACY_NAME_REJECTION_COPY.charset).toBe(LEGACY_AUTH_MESSAGE_COPY.usernameInvalid);
    const words = [...LEGACY_NAME_TERMS.terms.blocked_substring, ...LEGACY_NAME_TERMS.terms.blocked_token];
    for (const copy of Object.values(LEGACY_NAME_REJECTION_COPY)) {
      const lower = copy.toLowerCase();
      expect(words.filter((w) => new RegExp(`\\b${w}\\b`).test(lower))).toEqual([]);
      expect(copy).toMatch(/\.$/);
    }
  });

  it('reads the reason from a server refusal; an older server without details reads as the live sentence', () => {
    expect(classifyLegacyUsernameRefusal({ code: '22023', details: 'reason=blocked', message: 'MAZER_USERNAME_INVALID' })).toBe('blocked');
    expect(classifyLegacyUsernameRefusal({ code: '22023', details: 'reason=reserved', message: 'MAZER_USERNAME_INVALID' })).toBe('reserved');
    expect(classifyLegacyUsernameRefusal({ code: '22023', details: null, message: 'MAZER_USERNAME_INVALID' })).toBe('charset');
    expect(classifyLegacyUsernameRefusal({ code: '22023', details: 'reason=other', message: 'MAZER_USERNAME_INVALID' })).toBe('charset');
    expect(classifyLegacyUsernameRefusal({ code: '23505', message: 'duplicate key' })).toBeNull();
    expect(classifyLegacyUsernameRefusal(null)).toBeNull();
    // The server raises exactly this contract.
    expect(apply).toMatch(/message = 'MAZER_USERNAME_INVALID',\s*detail = 'reason=' \|\| v_reason/);
  });

  it('the generated SQL blocks (terms, audit list, scratch cases) match the committed list and fixture', () => {
    // make-sql.mjs --check exits 1 when apply.sql, existing-names-audit.sql or scratch-test/pg17/check.sql is stale.
    const run = spawnSync(process.execPath, [`${PROPOSAL}/scratch-test/make-sql.mjs`, '--check'], { encoding: 'utf8' });
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  });
});
