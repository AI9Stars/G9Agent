/** Rebuild G9Agent runtime artwork from the preserved fork logo. */
import sharp from 'sharp';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = await readFile(new URL('../ui/public/logo-256.png', import.meta.url));
const png = (size) => sharp(source).resize(size, size, { fit: 'contain' }).png().toBuffer();
const write = (name, bytes) => writeFile(`${root}${name}`, bytes);
const embedded = `data:image/png;base64,${source.toString('base64')}`;
const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><image width="256" height="256" href="${embedded}"/></svg>\n`;
for (const name of ['logo.svg', 'favicon.svg']) await write(`ui/public/${name}`, logoSvg);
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
  await write(`ui/public/${name}.png`, source);
}
for (const name of ['g9agent-logo', 'g9agent-logo-white']) await write(`ui/src/assets/${name}.png`, source);
for (const [theme, color] of [['light', '#252238'], ['dark', '#f5f3ff']]) {
  const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" width="660" height="144"><image x="0" y="0" width="144" height="144" href="${embedded}"/><text x="166" y="96" font-family="PingFang SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="64" font-weight="700" fill="${color}">G9Agent</text></svg>`;
  const bytes = await sharp(Buffer.from(wordmark)).png().toBuffer();
  await write(`ui/src/assets/g9agent-wordmark-${theme}.png`, bytes);
  if (theme === 'light') {
    await write('ui/public/g9agent-logo-lockup-transparent.png', bytes);
  }
}
await write('src/context/memory/edgeclaw-memory-core/ui-source/assets/brand/logo.png', source);
await write('apps/desktop/resources/icons/icon-source.png', source);
await write('scripts/computer-use/icon.png', source);
const traySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 256 256"><defs><filter id="template"><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter></defs><image width="256" height="256" href="${embedded}" filter="url(#template)"/></svg>\n`;
await write('apps/desktop/resources/icons/trayTemplate.svg', traySvg);
await write('ui/public/icons/badge.png', await sharp(Buffer.from(traySvg), { density: 384 }).png().toBuffer());
execFileSync(process.execPath, [`${root}apps/desktop/scripts/rebuild-tray-icon.mjs`], { stdio: 'inherit' });
execFileSync(process.execPath, [`${root}apps/desktop/scripts/rebuild-icon.mjs`], { stdio: 'inherit' });
// The shared icon builder also writes every native ICNS representation.
console.log('Rebuilt all G9Agent web, PWA, memory and desktop brand assets.');
