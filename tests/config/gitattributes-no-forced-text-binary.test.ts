import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// Root cause (2026-12-11): `scripts/** text eol=lf` forced text mode on every file under scripts/, so ~30 PNGs were rewritten.
// A forced-text rule (text / eol=) must name text extensions; binary extensions must be marked binary / -text.
const BINARY_EXTENSIONS = [
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'woff', 'woff2', 'ttf', 'otf', 'mp4', 'webm', 'mp3', 'ogg', 'wav', 'zip', 'pdf', 'glb'
];

type Rule = { pattern: string; attrs: string[] };

const rules: Rule[] = readFileSync(resolve(__dirname, '..', '..', '.gitattributes'), 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    const [pattern, ...attrs] = line.split(/\s+/);
    return { pattern, attrs };
  });

const forcesText = (r: Rule) => r.attrs.some((a) => a === 'text' || a.startsWith('eol='));
// Last path segment of the glob, as a regex.
const segmentRegex = (pattern: string) => {
  const last = pattern.split('/').pop() as string;
  const escaped = last.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
};

describe('.gitattributes', () => {
  const textRules = rules.filter(forcesText);

  test('has forced-text rules to check', () => {
    expect(textRules.length).toBeGreaterThan(0);
  });

  test.each(textRules.map((r) => [r.pattern, r] as const))('forced-text glob %s covers no binary extension', (_name, rule) => {
    const re = segmentRegex(rule.pattern);
    const hits = BINARY_EXTENSIONS.filter((ext) => re.test(`file.${ext}`));
    expect(hits).toEqual([]);
  });

  test.each(BINARY_EXTENSIONS)('.%s is marked binary or -text', (ext) => {
    const marked = rules.filter((r) => segmentRegex(r.pattern).test(`file.${ext}`) && r.pattern.startsWith('*.'));
    expect(marked.some((r) => r.attrs.includes('binary') || r.attrs.includes('-text'))).toBe(true);
  });
});
