import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Mail matches the shared sheet (Zac 2026-12-20, "match the other dropdown menus"). Source pins on the look: the repo's
 * tests run in node (no browser), so the CSS and the sheet builder are read as text. A real-browser capture backs these in the PR.
 */
const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');
const css = read('src/ui/mail/mail.css');
const sheet = read('src/ui/mail/mailSheet.ts');
const help = read('src/ui/help/help.css');

describe('mail sheet look: the same card as Help, Settings and the Guide', () => {
  it('is the hairline mint card with the sheet radius, not the neon glow card', () => {
    expect(css).toContain('--mazer-neon-accent: var(--mazer-token-color-brand-mint);');
    expect(css).toContain('border-radius: var(--mazer-token-radius-sheet, 16px);');
    expect(css).toContain('border: var(--mazer-token-stroke-hairline, 1px) solid color-mix(in srgb, var(--mazer-neon-accent) 32%, transparent);');
    // Same card numbers as Help (one source of truth for the look).
    for (const line of ['border: var(--mazer-token-stroke-hairline, 1px) solid color-mix(in srgb, var(--mazer-neon-accent) 32%, transparent);', 'padding: var(--mazer-token-spacing-20, 20px);', 'gap: var(--mazer-token-spacing-16, 16px);']) {
      expect(help).toContain(line);
      expect(css).toContain(line);
    }
  });

  it('has no outer glow, inner wash or text glow left', () => {
    expect(css).not.toMatch(/text-shadow/);
    expect(css).not.toMatch(/box-shadow:\s*\n/);
    expect(css).not.toMatch(/inset 0 0/);
    expect(css).not.toMatch(/0 0 (14|22|12|10)px/);
  });

  it('the header is the centred title alone (no kicker); Close is in a foot only off the shell', () => {
    expect(sheet).toContain('head.append(heading);');
    expect(sheet).not.toContain('mazer-mail__kicker');
    expect(css).not.toContain('.mazer-mail__kicker');
    expect(sheet).toMatch(/if \(options\.shell !== true\) \{[\s\S]*?mazer-mail__close[\s\S]*?root\.append\(foot\);/);
    expect(css).toMatch(/\.mazer-mail__title \{[^}]*text-align: center;/);
  });

  it('on the shell the scrim is opaque and the card hangs from the frame variables, like Help', () => {
    expect(css).toContain('.mazer-mail-scrim--shell {');
    expect(css).toContain('background: var(--mazer-token-color-overlay-scrim);');
    for (const v of ['--mazer-sheet-left', '--mazer-sheet-top', '--mazer-sheet-width', '--mazer-sheet-max-height', '--mazer-sheet-exit-left', '--mazer-sheet-exit-top', '--mazer-sheet-exit-size']) {
      expect(css).toContain(v);
    }
    expect(css).toMatch(/\.mazer-mail__sheet-back \{[^}]*width: var\(--mazer-sheet-exit-size, 44px\);/);
  });

  it('reduced motion still removes the one transition', () => {
    expect(css).toContain("[data-mazer-motion='reduced'] .mazer-mail__footer::before");
  });
});
