/**
 * Rebuild desktop and installer icons from the G9Agent artwork.
 *
 * icon.ico        – full multi-res ICO (256..16) for app exe (rcedit)
 * installer-icon.ico – multi-res ICO (128..16 BMP only) for NSIS installer
 * icon-mac.png    – Dock and dialog artwork matching the macOS ICNS
 * icon.png        – 1024x1024 PNG for Windows tiles and general use
 * linux/          – standard PNG sizes installed into the Linux hicolor theme
 *
 * All ICO entries use BMP encoding (no PNG compression) for maximum
 * NSIS compatibility. NSIS 3.x cannot reliably use PNG-in-ICO for the
 * installer exe title bar icon.
 *
 * Usage:  node scripts/rebuild-icon.mjs
 */

import sharp from "sharp";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeIcns } from "../../../scripts/lib/app-icons.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = join(__dirname, "..", "resources", "icons");
const SOURCE = join(ICONS_DIR, "icon-source.png");

const ICO_SIZES = [256, 128, 96, 64, 48, 40, 32, 24, 20, 16];

async function makeIcon(size, source = SOURCE) {
  const buf = await sharp(source)
    .resize(size, size, {
      fit: "cover",
      kernel: sharp.kernel.lanczos3,
    })
    .ensureAlpha()
    .raw()
    .toBuffer();

  return { rgba: buf, size };
}

/**
 * Convert RGBA pixel buffer to BMP-encoded ICO entry.
 * ICO BMP format: BITMAPINFOHEADER (40 bytes) + BGRA pixels (bottom-up) + AND mask.
 */
function rgbaToBmpIcoEntry(rgba, size) {
  const bpp = 32;
  const rowBytes = size * 4;
  const andMaskRowBytes = Math.ceil(size / 8);
  const andMaskRowPadded = (andMaskRowBytes + 3) & ~3;
  const andMaskSize = andMaskRowPadded * size;
  const pixelDataSize = rowBytes * size;

  // BITMAPINFOHEADER (40 bytes)
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);          // biSize
  header.writeInt32LE(size, 4);         // biWidth
  header.writeInt32LE(size * 2, 8);     // biHeight (doubled for ICO: XOR + AND)
  header.writeUInt16LE(1, 12);          // biPlanes
  header.writeUInt16LE(bpp, 14);        // biBitCount
  header.writeUInt32LE(0, 16);          // biCompression = BI_RGB
  header.writeUInt32LE(pixelDataSize + andMaskSize, 20); // biSizeImage
  // Remaining fields (biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant) = 0

  // Pixel data: convert RGBA (top-down) to BGRA (bottom-up)
  const pixels = Buffer.alloc(pixelDataSize);
  for (let y = 0; y < size; y++) {
    const srcRow = y * rowBytes;
    const dstRow = (size - 1 - y) * rowBytes;
    for (let x = 0; x < size; x++) {
      const srcOff = srcRow + x * 4;
      const dstOff = dstRow + x * 4;
      pixels[dstOff + 0] = rgba[srcOff + 2]; // B
      pixels[dstOff + 1] = rgba[srcOff + 1]; // G
      pixels[dstOff + 2] = rgba[srcOff + 0]; // R
      pixels[dstOff + 3] = rgba[srcOff + 3]; // A
    }
  }

  // AND mask: 1-bit per pixel (0 = opaque, 1 = transparent), bottom-up
  const andMask = Buffer.alloc(andMaskSize, 0);
  for (let y = 0; y < size; y++) {
    const srcRow = y * rowBytes;
    const dstRow = (size - 1 - y) * andMaskRowPadded;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[srcRow + x * 4 + 3];
      if (alpha < 128) {
        const byteIdx = dstRow + (x >> 3);
        const bitIdx = 7 - (x & 7);
        andMask[byteIdx] |= (1 << bitIdx);
      }
    }
  }

  return Buffer.concat([header, pixels, andMask]);
}

/**
 * Pack image entries into a Windows ICO file.
 * All sizes use BMP encoding for NSIS compatibility.
 */
function buildIco(entries) {
  const headerSize = 6;
  const dirEntrySize = 16;
  const count = entries.length;
  let dataOffset = headerSize + dirEntrySize * count;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  const dataBlobs = [];

  for (const entry of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1);
    dir.writeUInt8(0, 2);
    dir.writeUInt8(0, 3);
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(entry.data.length, 8);
    dir.writeUInt32LE(dataOffset, 12);
    dataOffset += entry.data.length;
    dirEntries.push(dir);
    dataBlobs.push(entry.data);
  }

  return Buffer.concat([header, ...dirEntries, ...dataBlobs]);
}

async function main() {
  mkdirSync(ICONS_DIR, { recursive: true });

  console.log("Generating icons from", SOURCE);

  const icoEntries = [];

  for (const size of ICO_SIZES) {
    const { rgba, size: s } = await makeIcon(size);

    // All sizes use BMP encoding for maximum NSIS compatibility.
    // PNG-in-ICO causes NSIS to fail setting the .exe title bar icon.
    const bmpData = rgbaToBmpIcoEntry(rgba, s);
    icoEntries.push({ size, data: bmpData });
    console.log(`  ${size}x${size}: ${bmpData.length} bytes (BMP)`);

  }

  // Write full icon.ico (all sizes, for app exe via rcedit)
  const icoPath = join(ICONS_DIR, "icon.ico");
  const icoBuf = buildIco(icoEntries);
  writeFileSync(icoPath, icoBuf);
  console.log(`Wrote ${icoPath} (${icoBuf.length} bytes)`);

  // Include actual high-DPI Explorer sizes while keeping NSIS entries BMP-only.
  const installerEntries = icoEntries.filter((e) => e.size <= 128);
  const installerIcoPath = join(ICONS_DIR, "installer-icon.ico");
  const installerIcoBuf = buildIco(installerEntries);
  writeFileSync(installerIcoPath, installerIcoBuf);
  console.log(`Wrote ${installerIcoPath} (${installerIcoBuf.length} bytes)`);

  // Only the desktop shortcut gets the light tile. The executable, taskbar
  // and tray use the unframed ring to keep small icons legible.
  const plate = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <defs><linearGradient id="plate" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#e6efff"/></linearGradient></defs>
    <rect x="12" y="12" width="1000" height="1000" rx="226" fill="url(#plate)" stroke="#dbe6fb" stroke-width="9"/>
  </svg>`);
  const face = await sharp(SOURCE).resize(734).png().toBuffer();
  const desktop = await sharp(plate).composite([{ input: face, gravity: 'center' }]).png().toBuffer();
  const desktopEntries = [];
  for (const size of ICO_SIZES) {
    const { rgba } = await makeIcon(size, desktop);
    desktopEntries.push({ size, data: rgbaToBmpIcoEntry(rgba, size) });
  }
  writeFileSync(join(ICONS_DIR, "desktop.ico"), buildIco(desktopEntries));

  // Keep the complete canonical canvas at high DPI; never add a white plate.
  const png = await sharp(SOURCE).resize(1024, 1024).png().toBuffer();
  await sharp(SOURCE).resize(24, 24).png().toFile(join(ICONS_DIR, "tray-linux.png"));
  await sharp(SOURCE).resize(32, 32).png().toFile(join(ICONS_DIR, "tray-linux-badge-base.png"));
  const pngPath = join(ICONS_DIR, "icon.png");
  writeFileSync(pngPath, png);
  console.log(`Wrote ${pngPath} (${png.length} bytes)`);

  // A single PNG is installed only at its original size by electron-builder.
  // Supply the complete icon set for standard Linux launcher and HiDPI sizes.
  const linuxIcons = join(ICONS_DIR, 'linux');
  mkdirSync(linuxIcons, { recursive: true });
  for (const size of [16, 32, 48, 64, 128, 256, 512]) {
    await sharp(SOURCE).resize(size, size).png().toFile(join(linuxIcons, `${size}x${size}.png`));
  }

  const icnsPath = join(ICONS_DIR, 'icon.icns');
  await writeIcns(SOURCE, icnsPath);
  writeFileSync(join(ICONS_DIR, 'icon-mac.png'), png);
  console.log(`Wrote ${icnsPath}`);

  console.log("Done!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
