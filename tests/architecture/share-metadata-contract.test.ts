import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = process.cwd();
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const manifestText = readFileSync(resolve(root, 'public', 'manifest.webmanifest'), 'utf8');
const ORIGIN = 'https://mazer.fawxzzy.com';
const PREVIEW_PATH = '/share/mazer-share-hero.png';
const SHARE_TITLE = 'Mazer: Arcade Maze Game';
const SHARE_DESCRIPTION = 'Maze game with coins and keys. Drag to move, reach the twin stars, and keep going.';

const tag = (attr: 'property' | 'name', key: string): string | undefined => {
  const match = new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(html);
  return match?.[1];
};

const pngSize = (path: string) => {
  const buf = readFileSync(path);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};

describe('web share metadata (MAZER-SHARE-001)', () => {
  test('canonical and Open Graph identity use the production origin', () => {
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/" />`);
    expect(tag('property', 'og:url')).toBe(`${ORIGIN}/`);
    expect(tag('property', 'og:type')).toBe('website');
    expect(tag('property', 'og:site_name')).toBe('Mazer');
    expect(tag('property', 'og:title')).toBe(SHARE_TITLE);
    expect(tag('property', 'og:description')).toBeTruthy();
  });

  test('page title is the share title; the home-screen label stays "Mazer"', () => {
    expect(/<title>([^<]*)<\/title>/.exec(html)?.[1]).toBe(SHARE_TITLE);
    expect(SHARE_TITLE.length).toBeLessThanOrEqual(60);
    expect(tag('name', 'apple-mobile-web-app-title')).toBe('Mazer');
    const manifest = JSON.parse(manifestText);
    expect(manifest.name).toBe('Mazer');
    expect(manifest.short_name).toBe('Mazer');
  });

  test('description says what the player does, is short, and matches meta + twitter + manifest', () => {
    const desc = tag('property', 'og:description') as string;
    const manifest = JSON.parse(manifestText);
    expect(desc).toBe(SHARE_DESCRIPTION);
    expect(desc.length).toBeLessThanOrEqual(155);
    expect(desc).not.toMatch(/pwa|mobile-clean|installable/i);
    expect(desc).toMatch(/maze/i);
    expect(tag('name', 'description')).toBe(desc);
    expect(tag('name', 'twitter:description')).toBe(desc);
    expect(manifest.description).toBe(desc);
  });

  test('no share or manifest copy says "neon" (title, descriptions, alt text, names, the picture tagline)', () => {
    const metaCopy = [...html.matchAll(/<meta [^>]*content="([^"]*)"/g)].map((m) => m[1] as string);
    metaCopy.push(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
    expect(metaCopy.length).toBeGreaterThan(10);
    for (const copy of metaCopy) expect(copy, copy).not.toMatch(/neon/i);
    expect(manifestText).not.toMatch(/neon/i);
    const generator = readFileSync(resolve(root, 'scripts', 'brand', 'generate-share-hero.mjs'), 'utf8');
    const lines = [...generator.matchAll(/SHARE_HERO_(?:TAGLINE|HEADLINE) = '([^']*)'/g)].map((m) => m[1] as string);
    expect(lines.length).toBe(2);
    for (const line of lines) expect(line).not.toMatch(/neon/i);
  });

  test('every share image URL is absolute, on the production origin, and the dedicated hero picture (not the app icon)', () => {
    const urls = [
      tag('property', 'og:image'),
      tag('property', 'og:image:secure_url'),
      tag('name', 'twitter:image')
    ];
    for (const url of urls) {
      expect(url, 'share image tag present').toBeTruthy();
      const parsed = new URL(url as string);
      expect(parsed.origin).toBe(ORIGIN);
      expect(parsed.pathname).toBe(PREVIEW_PATH);
    }
    expect(new Set(urls).size).toBe(1);
  });

  test('twitter card tags mirror the Open Graph tags', () => {
    expect(tag('name', 'twitter:card')).toBe('summary_large_image');
    expect(tag('name', 'twitter:title')).toBe(tag('property', 'og:title'));
    expect(tag('name', 'twitter:description')).toBe(tag('property', 'og:description'));
    expect(tag('name', 'twitter:image:alt')).toBe(tag('property', 'og:image:alt'));
    expect(tag('property', 'og:image:alt')).toBeTruthy();
  });

  test('share image alt text describes the picture (a real level, not the app icon)', () => {
    const alt = tag('property', 'og:image:alt') as string;
    expect(alt).toMatch(/level/i);
    expect(alt).not.toMatch(/app icon/i);
  });

  test('declared image type and size match the file that is served', () => {
    const file = resolve(root, 'public', PREVIEW_PATH.slice(1));
    expect(existsSync(file)).toBe(true);
    expect(tag('property', 'og:image:type')).toBe('image/png');
    const { width, height } = pngSize(file);
    expect(tag('property', 'og:image:width')).toBe(String(width));
    expect(tag('property', 'og:image:height')).toBe(String(height));
    expect([width, height]).toEqual([1200, 630]);
  });

  test('preview stays out of public/assets and the precache, and is small', () => {
    const viteConfig = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');
    expect(PREVIEW_PATH.startsWith('/assets/')).toBe(false);
    expect(viteConfig).not.toContain('share/mazer-share');
    // Chat apps skip or crop images over a few hundred KB; keep well under.
    expect(readFileSync(resolve(root, 'public', 'share', 'mazer-share-hero.png')).length).toBeLessThan(300_000);
  });
});

// Same-class sweep (Zac 2026-12-17: drop the word "neon" from everything players or link previews read). The word
// stays in code identifiers (CSS variables, function and file names), comments and internal design docs; it must not
// appear in a quoted string the game can show. This scans src/ for quoted strings containing "neon" as a word (not part
// of an identifier such as neon-tube or --mazer-neon-accent), minus a short reviewed allowlist.
describe('no "neon" in player-visible strings (sweep guard)', () => {
  const ALLOWED: Record<string, string> = {
    'src/render/keyLook.ts': 'lab-only key look presets chosen with ?keyPower=, never listed to players',
    'src/render/skinRegistry.ts': 'skin catalogue held for the future shop; not rendered anywhere yet (re-check when the shop reads it)',
    'src/ui/gameModeOptions/gameModeOptionsMain.ts': 'options-page dev surface, not part of the shipped app'
  };
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(resolve(dir, entry.name)) : /\.(ts|tsx|html)$/.test(entry.name) ? [resolve(dir, entry.name)] : []
    );
  const QUOTED = /(['"`])((?:\\.|(?!\1).)*)\1/g;
  const NEON_WORD = /(?<![\w-])neon(?![\w-])/i;
  const hasNeonString = (line: string) => [...line.matchAll(QUOTED)].some((m) => NEON_WORD.test(m[2] as string));

  test('the scan pattern flags a player string and ignores identifiers and comments', () => {
    expect(hasNeonString("const a = 'Dark look with neon purple accents.';")).toBe(true);
    expect(hasNeonString('const b = `A neon maze`;')).toBe(true);
    expect(hasNeonString("const c = 'neon-tube';")).toBe(false);
    expect(hasNeonString("el.style.setProperty('--mazer-neon-accent', x);")).toBe(false);
    expect(hasNeonString("import { NEON_TEXT_SKIN } from '../ui/skin/neonTextSkin';")).toBe(false);
  });

  test('no src string says neon outside the reviewed allowlist', () => {
    const offenders: string[] = [];
    for (const file of walk(resolve(root, 'src'))) {
      const rel = file.slice(root.length + 1).replace(/\\/g, '/');
      if (ALLOWED[rel]) continue;
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((raw, index) => {
        if (/^\s*(\*|\/\*)/.test(raw)) return;
        const line = raw.replace(/(^|\s)\/\/.*$/, '$1');
        if (hasNeonString(line)) offenders.push(`${rel}:${index + 1}: ${raw.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
