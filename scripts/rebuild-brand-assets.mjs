/** Rebuild G9Agent runtime artwork from the blue ring and outlined Chinese lettering. */
import sharp from 'sharp';
import { require as requireTS } from 'tsx/cjs/api';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { CHINESE_PRODUCT_NAME, WORDMARK_VIEWBOX, WORDMARK_PATH } = requireTS('../apps/desktop/src/brand.ts', import.meta.url);
const svg = await readFile(new URL('../ui/public/logo.svg', import.meta.url), 'utf8');
const source = await sharp(Buffer.from(svg)).png().toBuffer();
const png = (size) => sharp(source).resize(size, size, { fit: 'contain' }).png().toBuffer();
const write = (name, bytes) => writeFile(`${root}${name}`, bytes);
const mark = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
const small = await png(256);
await write('ui/public/favicon.svg', svg);
await write('ui/public/logo-256.png', small);
await write('ui/public/logo-128.png', await png(128));
await write('ui/public/g9agent-icon-128.png', await png(128));
await write('ui/public/favicon.png', await png(64));
for (const size of [72, 96, 128, 144, 192, 384, 512]) {
  await write(`ui/public/icons/icon-${size}x${size}.png`, await png(size));
}
// Apple touch icons need opaque backgrounds. Maskable icons also keep the
// original mark inside the central safe circle (80% of the canvas diameter).
for (const size of [152, 180, 192, 512]) {
  const maskable = size === 192 || size === 512;
  const inset = maskable ? size / 8 : 0;
  const background = '#fff';
  const tile = sharp(source).resize(size - 2 * inset).flatten({ background });
  if (inset) tile.extend({ top: inset, bottom: inset, left: inset, right: inset, background });
  const filename = maskable ? `maskable-${size}` : `icon-${size}x${size}`;
  await write(`ui/public/icons/${filename}.png`, await tile.png().toBuffer());
}
for (const name of ['g9agent-p-mark-compact', 'g9agent-p-mark-transparent', 'g9agent-p-mark-transparent-v2']) {
  await write(`ui/public/${name}.png`, small);
}
for (const name of ['g9agent-logo', 'g9agent-logo-white']) await write(`ui/src/assets/${name}.png`, small);
for (const [theme, color] of [['light', '#0a1c40'], ['dark', '#f7faff']]) {
  const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400" viewBox="0 0 800 200">
  <title>${CHINESE_PRODUCT_NAME}</title>
  <svg x="12" y="8" width="184" height="184" viewBox="0 0 280 280">${mark}</svg>
  <svg x="229" y="45" width="559" height="110" viewBox="${WORDMARK_VIEWBOX}">
    <path fill="none" stroke="${color}" stroke-width="11.6" stroke-linecap="round" stroke-linejoin="round" d="${WORDMARK_PATH}"/>
  </svg>
</svg>\n`;
  const bytes = await sharp(Buffer.from(wordmark)).png().toBuffer();
  const banner = 'assets/banner-compact' + (theme === 'dark' ? '-dark' : '');
  await write(`${banner}.svg`, wordmark);
  await write(`${banner}.png`, bytes);
  await write(`ui/src/assets/g9agent-wordmark-${theme}.png`, bytes);
  if (theme === 'light') {
    await write('ui/public/g9agent-logo-lockup-transparent.png', bytes);
    await write('assets/banner.png', bytes);
  }
}
await write('src/context/memory/edgeclaw-memory-core/ui-source/assets/brand/logo.png', small);
await write('apps/desktop/resources/icons/icon-source.png', source);
await write('scripts/computer-use/icon.png', small);
const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 280 280">${mark.replace(/fill="url\(#[a-z]+\)"/g, 'fill="black"')}</svg>\n`;
await write('apps/desktop/resources/icons/trayTemplate.svg', traySvg);
await write('ui/public/icons/badge.png', await sharp(Buffer.from(traySvg), { density: 384 }).png().toBuffer());
execFileSync(process.execPath, [`${root}apps/desktop/scripts/rebuild-tray-icon.mjs`], { stdio: 'inherit' });
execFileSync(process.execPath, [`${root}apps/desktop/scripts/rebuild-icon.mjs`], { stdio: 'inherit' });
// The shared icon builder also writes every native ICNS representation.
console.log('Rebuilt all G9Agent web, PWA, memory and desktop brand assets.');
