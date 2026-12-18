import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP_CONTACT_EMAIL, HELP_CONTACT_HREF } from '../../src/ui/help/helpState';

/**
 * Privacy lane (2026-12-18, Zac: the public contact must be a fawxzzy.com address, not Gmail).
 *
 * Root cause of the drift risk: a contact address was typed into shipped text in more than one place. Today the player-
 * facing address lives in ONE constant (HELP_CONTACT_EMAIL) and the privacy/terms text lives in FawxzzyWeb. This guard
 * keeps it that way: no shipped file (src, index.html, public, manifest, service worker) may carry a mailbox except
 * that constant, so swapping the address is a one-line change plus the tests that pin it (listed in the privacy-delete
 * README), and a stray second copy fails here instead of shipping.
 *
 * It does NOT pretend the address is already a fawxzzy.com one: fawxzzy.com has no inbound mailbox yet (no MX record,
 * checked 2026-12-18), and inventing one would send players' mail nowhere. The swap is pending Zac; see the todo.
 */
const ROOT = resolve(__dirname, '..', '..');
const CONTACT_SOURCE = 'src/ui/help/helpState.ts';
const SHIPPED_ROOTS = ['src', 'public', 'index.html', 'vercel.json'];
const SCANNED_EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|json|html|webmanifest|txt|css|svg)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Not mailboxes: "name@2x.png" asset names and the internal "@mazer.local" fixture identities (QA / Level Preview).
const NOT_A_MAILBOX = /@\d|\.(png|jpe?g|webp|svg|gif|ico|local)$/i;

const walk = (path: string, out: string[]): string[] => {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (name === 'node_modules' || name === '.git') {
        continue;
      }
      walk(join(path, name), out);
    }
  } else if (SCANNED_EXTENSIONS.test(path)) {
    out.push(path);
  }
  return out;
};

const shippedFiles = (): string[] => SHIPPED_ROOTS.flatMap((entry) => walk(join(ROOT, entry), []));

const mailboxesIn = (file: string): string[] => (
  (readFileSync(file, 'utf8').match(EMAIL) ?? []).filter((hit) => !NOT_A_MAILBOX.test(hit))
);

describe('public contact address stays in one place', () => {
  it('scans a non-trivial set of shipped files (an empty scan would pass vacuously)', () => {
    expect(shippedFiles().length).toBeGreaterThan(100);
  });

  it('only the help contact constant carries a mailbox in shipped files', () => {
    const offenders = shippedFiles()
      .map((file) => ({ file: relative(ROOT, file).replace(/\\/g, '/'), hits: mailboxesIn(file) }))
      .filter((entry) => entry.hits.length > 0 && entry.file !== CONTACT_SOURCE);
    expect(offenders).toEqual([]);
  });

  it('the contact constant and its mailto link agree and are the only mailbox in its file', () => {
    expect(HELP_CONTACT_HREF).toBe(`mailto:${HELP_CONTACT_EMAIL}`);
    expect(new Set(mailboxesIn(join(ROOT, CONTACT_SOURCE)))).toEqual(new Set([HELP_CONTACT_EMAIL]));
  });

  it('the Gmail address appears nowhere in shipped text except that constant', () => {
    const gmail = shippedFiles()
      .filter((file) => relative(ROOT, file).replace(/\\/g, '/') !== CONTACT_SOURCE)
      .filter((file) => /gmail\.com/i.test(readFileSync(file, 'utf8')));
    expect(gmail.map((file) => relative(ROOT, file))).toEqual([]);
  });

  // Flip this to a real test when Zac names the fawxzzy.com support address and the mailbox exists (README: swap list):
  // expect(HELP_CONTACT_EMAIL).toMatch(/@fawxzzy\.com$/i)
  it.todo('the in-app contact address is a fawxzzy.com address (blocked: no fawxzzy.com mailbox exists yet)');
});
