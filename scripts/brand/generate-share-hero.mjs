// Regenerates public/share/mazer-share-hero.png (1200x630, the Open Graph / Twitter large-card size):
// one hero gameplay frame (level 7, real game render, no account) in a phone outline, with the MAZER wordmark,
// "Reach the twin stars." and a one-line tagline. Zac picked this card on 2026-12-17 (Share Options, picture B).
//
// Source frame: src/brand/source-art/share-hero-L7.png, a real capture of the app (1170x2532, DPR 3, 390x844 css)
// from `npm run dev` at `/?previewLevel=7` (the sandbox flag: fixed board seed, no account writes). The "PREVIEW L7"
// label sits below the part of the frame the card shows, so it never appears in the picture.
//
// Text is drawn by headless Chromium (playwright), so unlike the icon generators this one is NOT part of a
// byte-for-byte `--check` (fonts differ per machine); tests/architecture/share-metadata-contract.test.ts pins the
// size, the weight and the copy instead. The image lives in public/share (not public/assets, not precached).
//
// The card must never contain the word "neon" (Zac 2026-12-17): the tagline below is checked here and by the test.
//
// Usage: node scripts/brand/generate-share-hero.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';

export const SHARE_HERO_WIDTH = 1200;
export const SHARE_HERO_HEIGHT = 630;
export const SHARE_HERO_TAGLINE = 'An arcade maze game for your phone.';
export const SHARE_HERO_HEADLINE = 'Reach the twin stars.';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRAME_PATH = resolve(ROOT, 'src', 'brand', 'source-art', 'share-hero-L7.png');
const OUTPUT_RELATIVE = 'public/share/mazer-share-hero.png';
const OUTPUT = resolve(ROOT, OUTPUT_RELATIVE);

const PHONE_LEFT = 770;
const PHONE_WIDTH = 330;
const BEZEL = 5;

const html = (frameDataUri) => `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${SHARE_HERO_WIDTH}px; height: ${SHARE_HERO_HEIGHT}px; overflow: hidden; background: #02080f; }
  body { position: relative; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    background: radial-gradient(ellipse 70% 90% at 78% 40%, rgba(61,219,212,0.20), rgba(61,219,212,0) 70%), #02080f; }
  .word { position: absolute; left: 70px; top: 160px; font: 900 112px/1 "Segoe UI Black", "Arial Black", Arial, sans-serif;
    letter-spacing: 0.2em; background: linear-gradient(90deg, #ff5e6c 0%, #ffd84a 28%, #8de25a 50%, #34d8c4 72%, #4ab8ff 100%);
    -webkit-background-clip: text; background-clip: text; color: transparent; white-space: nowrap; }
  .head { position: absolute; left: 70px; top: 296px; font-weight: 700; font-size: 46px; color: #eefcf6; letter-spacing: -0.5px; }
  .tag { position: absolute; left: 70px; top: 368px; font-size: 28px; color: #8fd9d0; }
  .phone { position: absolute; left: ${PHONE_LEFT}px; top: -${BEZEL}px; width: ${PHONE_WIDTH}px; height: ${SHARE_HERO_HEIGHT + 40}px;
    box-sizing: border-box; border: ${BEZEL}px solid #2f5a5c; border-radius: 46px; overflow: hidden; background: #02060c;
    box-shadow: 0 0 60px rgba(61,219,212,0.28); }
  .phone img { display: block; width: 100%; }
</style></head><body>
  <div class="word">MAZER</div>
  <div class="head">${SHARE_HERO_HEADLINE}</div>
  <div class="tag">${SHARE_HERO_TAGLINE}</div>
  <div class="phone"><img src="${frameDataUri}" alt=""></div>
</body></html>`;

export const renderShareHero = async () => {
  if (/neon/i.test(`${SHARE_HERO_TAGLINE} ${SHARE_HERO_HEADLINE}`)) throw new Error('share card copy must not say "neon"');
  const frame = await readFile(FRAME_PATH);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { height: SHARE_HERO_HEIGHT, width: SHARE_HERO_WIDTH } });
    await page.setContent(html(`data:image/png;base64,${frame.toString('base64')}`));
    await page.evaluate(() => document.fonts.ready);
    const shot = await page.screenshot({ type: 'png' });
    return sharp(shot).removeAlpha().png({ colours: 192, compressionLevel: 9, effort: 10, palette: true, quality: 90 }).toBuffer();
  } finally {
    await browser.close();
  }
};

const main = async () => {
  const payload = await renderShareHero();
  await writeFile(OUTPUT, payload);
  console.log(`wrote ${OUTPUT_RELATIVE} (${payload.length} bytes)`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
