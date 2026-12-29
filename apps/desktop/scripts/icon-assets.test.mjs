import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import sharp from 'sharp';

const icons = new URL('../resources/icons/', import.meta.url);
const web = new URL('../../../ui/public/', import.meta.url);
const logo = fs.readFileSync(new URL('icon-source.png', icons));
const small = fs.readFileSync(new URL('logo-256.png', web));

test('native and UI images are derived from the vector master', async () => {
  const vector = fs.readFileSync(new URL('logo.svg', web));
  // Compare decoded artwork, independently of platform PNG compression.
  const master = await sharp(vector).ensureAlpha().raw().toBuffer();
  const rendered = await sharp(logo).ensureAlpha().raw().toBuffer();
  assert.equal(master.length, rendered.length);
  const difference = master.reduce((sum, channel, i) => sum + Math.abs(channel - rendered[i]), 0);
  assert.ok(difference / master.length < 0.1, 'raster master must match the blue ring');
  await checkLogo(small, 256);
});

async function checkLogo(input, size, { argb = false } = {}) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [size, size]);
  const expected = await sharp(logo).resize(size, size).ensureAlpha().raw().toBuffer();
  if (argb) {
    // iconutil returns straight RGBA. Compare premultiplied values to account
    // for rounding on translucent pixels in the two legacy ICNS slots.
    for (const pixels of [data, expected]) {
      for (let i = 0; i < pixels.length; i += 4) {
        for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(pixels[i + c] * pixels[i + 3] / 255);
      }
    }
  }
  assert.ok(data.equals(expected), 'each size must preserve the canonical blue ring, colors and transparency');
}

test('the shared high-resolution PNG retains the full canvas', async () => {
  const png = fs.readFileSync(new URL('icon.png', icons));
  await checkLogo(png, 1024);
});

test('macOS Dock, helper and packaged ICNS tiles use the original artwork', async () => {
  const dock = fs.readFileSync(new URL('icon-mac.png', icons));
  await checkLogo(dock, 1024);
  assert.ok(fs.readFileSync(new URL('../../../scripts/computer-use/icon.png', import.meta.url)).equals(small));
  const icns = fs.readFileSync(new URL('icon.icns', icons));
  assert.equal(icns.toString('ascii', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  const remaining = new Map(Object.entries({
    ic04: 16, ic05: 32, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
    ic11: 32, ic12: 64, ic13: 256, ic14: 512,
  }));
  for (let offset = 8; offset < icns.length;) {
    const type = icns.toString('ascii', offset, offset + 4);
    const length = icns.readUInt32BE(offset + 4);
    assert.ok(remaining.has(type) && length > 8 && offset + length <= icns.length);
    const payload = icns.subarray(offset + 8, offset + length);
    if (type === 'ic04' || type === 'ic05') {
      assert.equal(payload.toString('ascii', 0, 4), 'ARGB');
    } else {
      await checkLogo(payload, remaining.get(type));
    }
    if (type === 'ic10') assert.ok(dock.equals(payload), 'the development Dock and packaged 1024px icon must match');
    remaining.delete(type);
    offset += length;
  }
  assert.equal(remaining.size, 0);
});

test('macOS decodes all standard and Retina icons with the G9Agent logo intact', { skip: process.platform !== 'darwin' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g9agent-icns-'));
  try {
    const output = path.join(root, 'G9Agent.iconset');
    execFileSync('/usr/bin/iconutil', ['-c', 'iconset', '-o', output, fileURLToPath(new URL('icon.icns', icons))]);
    for (const points of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const file = `icon_${points}x${points}${scale === 2 ? '@2x' : ''}.png`;
        await checkLogo(fs.readFileSync(path.join(output, file)), points * scale, {
          argb: scale === 1 && points <= 32,
        });
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const [filename, expected] of [
  ['icon.ico', [256, 128, 96, 64, 48, 40, 32, 24, 20, 16]],
  ['installer-icon.ico', [128, 96, 64, 48, 40, 32, 24, 20, 16]],
  ['desktop.ico', [256, 128, 96, 64, 48, 40, 32, 24, 20, 16]],
]) test(`Windows ${filename} contains the G9Agent logo in all expected BMP sizes`, async () => {
  const ico = fs.readFileSync(new URL(filename, icons));
  const sizes = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + i * 16, size = ico[entry] || 256, offset = ico.readUInt32LE(entry + 12);
    assert.equal(ico.readUInt32LE(offset), 40, 'NSIS requires bitmap icon entries');
    const rgba = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const source = offset + 40 + ((size - y - 1) * size + x) * 4, target = (y * size + x) * 4;
      rgba[target] = ico[source + 2]; rgba[target + 1] = ico[source + 1]; rgba[target + 2] = ico[source]; rgba[target + 3] = ico[source + 3];
    }
    if (filename === 'desktop.ico') {
      const pixel = (x, y) => rgba.subarray(4 * (Math.floor(y * size) * size + Math.floor(x * size))).subarray(0, 4);
      assert.ok(pixel(0, 0)[3] < 20, 'rounded corners remain transparent');
      assert.ok(pixel(.5, .5).every(c => c > 225), 'the shortcut has a light tile');
      assert.ok(pixel(.5, .78)[2] > 200 && pixel(.5, .78)[0] < 80, 'the blue ring is visible');
    } else {
      await checkLogo(await sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer(), size);
    }
    sizes.push(size);
  }
  assert.deepEqual(sizes, expected);
});

test('Windows ships an explicit Start/Search tile with a matching background and full-size artwork', () => {
  const manifest = fs.readFileSync(new URL('../resources/G9Agent.VisualElementsManifest.xml', import.meta.url), 'utf8');
  assert.match(manifest, /BackgroundColor="#0B2353"/);
  for (const name of ['Square150x150Logo', 'Square70x70Logo']) assert.ok(manifest.includes(`${name}="resources\\icons\\icon.png"`));
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
  assert.ok(pkg.build.win.extraFiles.some(file => file.to === 'G9Agent.VisualElementsManifest.xml'));
});

test('Linux launcher assets preserve the original transparent margins at every size', async () => {
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
  const { convertIcon } = builderRequire('app-builder-lib/out/util/iconConverter.js');
  const desktop = fileURLToPath(new URL('../', import.meta.url));
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'g9agent-linux-icons-'));
  try {
    const { icons: resolved } = await convertIcon({ sources: ['resources/icons/linux'], fallbackSources: [],
      roots: [desktop], format: 'set', outDir: output });
    assert.deepEqual(resolved.map(icon => icon.size), [16, 32, 48, 64, 128, 256, 512]);
    for (const { file, size } of resolved) await checkLogo(file, size);
  } finally {
    assert.ok(path.resolve(output).startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(output, { recursive: true, force: true });
  }
});

test('Web manifest entries load at their advertised sizes and OS masks have opaque edges', async () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', web)));
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL('manifest.zh-CN.json', web))).icons, manifest.icons);
  for (const purpose of ['any', 'maskable']) {
    for (const size of [192, 512]) {
      assert.ok(manifest.icons.some(icon => icon.purpose === purpose && icon.sizes === `${size}x${size}`));
    }
  }
  for (const { src, sizes, purpose } of manifest.icons) {
    const file = fs.readFileSync(new URL('.' + src, web));
    const { width, height, format } = await sharp(file).metadata();
    assert.equal(format, 'png');
    assert.equal(`${width}x${height}`, sizes);
    if (purpose === 'maskable') {
      assert.equal((await sharp(file).stats()).isOpaque, true);
      const inset = width / 8;
      const inner = width - 2 * inset;
      const expected = await sharp(logo).resize(inner).flatten({ background: '#fff' }).raw().toBuffer();
      const tile = await sharp(file).extract({ left: inset, top: inset, width: inner, height: inner }).raw().toBuffer();
      assert.ok(tile.equals(expected), 'the original mark must fit inside the maskable safe zone');
    } else if (width === 152 || width === 180) {
      // These entries also serve as Apple touch icons, checked below.
      assert.equal(new URL('.' + src, web).pathname, new URL(`icons/icon-${width}x${width}.png`, web).pathname);
    } else {
      await checkLogo(file, width);
    }
  }
  for (const size of [152, 180]) {
    const file = fs.readFileSync(new URL(`icons/icon-${size}x${size}.png`, web));
    const expected = await sharp(logo).resize(size).flatten({ background: '#fff' }).raw().toBuffer();
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [size, size]);
    assert.ok(data.equals(expected), 'Apple touch icons must use the G9Agent artwork on opaque white');
  }
});

test('Linux tray uses compact color artwork and monochrome templates preserve transparency', async () => {
  for (const [name, size] of [['tray-linux.png', 24], ['tray-linux-badge-base.png', 32]]) {
    const linux = fs.readFileSync(new URL(name, icons));
    await checkLogo(linux, size);
  }
  for (const [url, size] of [
    [new URL('trayTemplate.png', icons), 18],
    [new URL('trayTemplate@2x.png', icons), 36],
    [new URL('icons/badge.png', web), 96],
  ]) {
    const { data, info } = await sharp(fs.readFileSync(url)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, size);
    assert.equal(info.height, size);
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      assert.equal(data[i] + data[i + 1] + data[i + 2], 0);
      if (data[i + 3] >= 128) opaque++;
    }
    assert.ok(opaque > size * size * 0.2 && opaque < size * size * 0.8, 'template must be a visible silhouette');
  }
});
