import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';

// The Playbook release pin lives in two kinds of place that must agree:
//   scripts/playbook-runtime.mjs   DEFAULT_PLAYBOOK_VERSION + DEFAULT_OFFICIAL_FALLBACK_SHA256 (the URL is derived from the version)
//   .github/workflows/*.yml        env PLAYBOOK_OFFICIAL_FALLBACK_SPEC + PLAYBOOK_OFFICIAL_FALLBACK_SHA256 (today: verify.yml, the
//                                  Playbook clean-environment job)
// A pin changed in only one of them makes local verify and CI validate different Playbook builds (weekly digest, 2026-12-29).
// This test holds no pin literal, so a re-pin (repin.cjs edits the runtime script and the workflow env only) never edits it.
// PLAYBOOK_PIN_ROOT points it at another checkout, so a mutation proof can run on a scratch copy.

// COPIERS: change only these two constants (runtime script path and workflow folder); every workflow file in the folder is read.
const RUNTIME_SCRIPT = ['scripts', 'playbook-runtime.mjs'];
const WORKFLOW_DIR = ['.github', 'workflows'];

const root = process.env.PLAYBOOK_PIN_ROOT ?? resolve(__dirname, '..', '..');
const runtime = (await import(/* @vite-ignore */ pathToFileURL(resolve(root, ...RUNTIME_SCRIPT)).href)) as {
  DEFAULT_PLAYBOOK_VERSION: string;
  DEFAULT_OFFICIAL_FALLBACK_SPEC: string;
  DEFAULT_OFFICIAL_FALLBACK_SHA256: string;
};
const runtimeName = RUNTIME_SCRIPT.join('/');

type Pin = { file: string; line: number; value: string };

// Every .yml/.yaml workflow that names a pin env var or the runtime script is kept; a file that does neither cannot carry the pin.
const PIN_TOKENS = ['PLAYBOOK_OFFICIAL_FALLBACK_SPEC', 'PLAYBOOK_OFFICIAL_FALLBACK_SHA256', RUNTIME_SCRIPT[RUNTIME_SCRIPT.length - 1]];
const workflowDir = resolve(root, ...WORKFLOW_DIR);
const workflows = readdirSync(workflowDir)
  .filter((file) => /\.ya?ml$/.test(file))
  .sort()
  .map((file) => ({ file: `${WORKFLOW_DIR.join('/')}/${file}`, lines: readFileSync(resolve(workflowDir, file), 'utf8').split(/\r?\n/) }))
  .filter(({ lines }) => PIN_TOKENS.some((token) => lines.some((line) => line.includes(token))));

const envLines = (name: string): Pin[] =>
  workflows.flatMap(({ file, lines }) =>
    lines.flatMap((text, index) => {
      const match = text.match(new RegExp(`^\\s+${name}:\\s*(\\S+)\\s*$`));
      return match ? [{ file, line: index + 1, value: match[1] }] : [];
    })
  );

const specPins = envLines('PLAYBOOK_OFFICIAL_FALLBACK_SPEC');
const shaPins = envLines('PLAYBOOK_OFFICIAL_FALLBACK_SHA256');
const where = (pin: Pin) => `${pin.file}:${pin.line}`;

describe('Playbook pin: the runtime script and every CI workflow agree', () => {
  test('the runtime script itself is well formed', () => {
    expect(runtime.DEFAULT_PLAYBOOK_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(runtime.DEFAULT_OFFICIAL_FALLBACK_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('at least one workflow pins the fallback URL and sha256 (no vacuous pass)', () => {
    const names = workflows.map(({ file }) => file).join(', ') || 'none';
    expect(
      specPins.length,
      `no workflow file in ${WORKFLOW_DIR.join('/')} carries a PLAYBOOK_OFFICIAL_FALLBACK_SPEC env line (files naming the pin or ${runtimeName}: ${names}); ${runtimeName} says ${runtime.DEFAULT_OFFICIAL_FALLBACK_SPEC}`
    ).toBeGreaterThan(0);
    expect(
      shaPins.length,
      `no workflow file in ${WORKFLOW_DIR.join('/')} carries a PLAYBOOK_OFFICIAL_FALLBACK_SHA256 env line (files naming the pin or ${runtimeName}: ${names}); ${runtimeName} says ${runtime.DEFAULT_OFFICIAL_FALLBACK_SHA256}`
    ).toBeGreaterThan(0);
  });

  test('every workflow fallback URL equals the URL derived from the runtime script version', () => {
    for (const pin of specPins) {
      expect(
        pin.value,
        `${where(pin)} PLAYBOOK_OFFICIAL_FALLBACK_SPEC = ${pin.value} but ${runtimeName} DEFAULT_PLAYBOOK_VERSION ${runtime.DEFAULT_PLAYBOOK_VERSION} gives ${runtime.DEFAULT_OFFICIAL_FALLBACK_SPEC}`
      ).toBe(runtime.DEFAULT_OFFICIAL_FALLBACK_SPEC);
    }
  });

  test('every workflow fallback URL carries the runtime script version in both the tag and the file name', () => {
    for (const pin of specPins) {
      const [, tagVersion, fileVersion] = pin.value.match(/\/download\/v([^/]+)\/playbook-cli-(.+)\.tgz$/) ?? [];
      expect(
        tagVersion,
        `${where(pin)} URL tag version = ${tagVersion} but ${runtimeName} DEFAULT_PLAYBOOK_VERSION = ${runtime.DEFAULT_PLAYBOOK_VERSION}`
      ).toBe(runtime.DEFAULT_PLAYBOOK_VERSION);
      expect(
        fileVersion,
        `${where(pin)} URL file version = ${fileVersion} but ${runtimeName} DEFAULT_PLAYBOOK_VERSION = ${runtime.DEFAULT_PLAYBOOK_VERSION}`
      ).toBe(runtime.DEFAULT_PLAYBOOK_VERSION);
    }
  });

  test('every workflow fallback sha256 equals the runtime script DEFAULT_OFFICIAL_FALLBACK_SHA256', () => {
    for (const pin of shaPins) {
      expect(
        pin.value,
        `${where(pin)} PLAYBOOK_OFFICIAL_FALLBACK_SHA256 = ${pin.value} but ${runtimeName} DEFAULT_OFFICIAL_FALLBACK_SHA256 = ${runtime.DEFAULT_OFFICIAL_FALLBACK_SHA256}`
      ).toBe(runtime.DEFAULT_OFFICIAL_FALLBACK_SHA256);
    }
  });

  test('a workflow that pins the URL also pins the sha256 (and the reverse)', () => {
    const specFiles = new Set(specPins.map((pin) => pin.file));
    const shaFiles = new Set(shaPins.map((pin) => pin.file));
    expect([...specFiles].sort(), 'workflows with a fallback URL pin versus those with a sha256 pin').toEqual([...shaFiles].sort());
  });
});
