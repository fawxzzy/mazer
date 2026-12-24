import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The age check sheet is a DOM sheet without a jsdom suite in this repo (the Help sheet is pinned the same way, see
 * help-layout-source.test.ts), so its promises are pinned as source facts; the behaviour is checked in a real browser
 * (the PR body lists the captures).
 */
const read = (path: string): string => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r\n?/g, '\n');
const mount = read('src/ui/ageGate/ageGateMount.ts');
const css = read('src/ui/ageGate/ageGate.css');

describe('age check sheet source contract', () => {
  it('never sends, stores or logs the birth date', () => {
    expect(mount).not.toMatch(/console\.\w+\(|localStorage|sessionStorage|sendBeacon|fetch\(|XMLHttpRequest|recordTelemetry|trackEvent|document\.cookie/);
    // The confirm seam takes no argument: the answer given never leaves the sheet.
    expect(mount).toMatch(/confirm: \(\) => Promise<LegacyAgeConfirmResult>/);
    expect(mount).toMatch(/options\.confirm\(\)/);
  });

  it('is neutral: both lists start empty, Continue is disabled until both are picked, no tick box', () => {
    expect(mount).toMatch(/empty\.selected = true/);
    expect(mount).toMatch(/resolveLegacyAgeGateDecision\(answered\(\), now\(\)\) !== 'incomplete'/);
    expect(mount).not.toMatch(/type = 'checkbox'|checkbox/);
  });

  it('an answer under the minimum shows the calm message and sends nothing', () => {
    const under = mount.slice(mount.indexOf("decision === 'under-minimum'"), mount.indexOf('saving = true;'));
    expect(under).toMatch(/under\.hidden = false/);
    expect(under).not.toMatch(/options\.confirm/);
  });

  it('a failed save is the calm info notice, never red text', () => {
    expect(mount).toMatch(/createStatusBanner\(\{ message, tone: 'info'/);
    const code = (mount + css).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/error|danger|#[0-9a-fA-F]{3,8}\b|\bred\b|rgb\(/i);
  });

  it('Not now and Escape close the sheet without an answer, and it is a modal that keeps the game keys out', () => {
    expect(mount).toMatch(/close\('later'\)/);
    expect(mount).toMatch(/onEscape/);
    expect(mount).toMatch(/aria-modal/);
    expect(mount).toMatch(/installFeedbackKeyIsolation/);
    expect(mount).toMatch(/trapTabInside/);
  });
});
