import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { verifyReleaseAssets } from './verify-release-assets.mjs';
import { describeReleaseAsset, compatibilityFeeds } from '../../../ui/shared/releaseArtifacts.js';

function fixture(differentialUpdates = true) {
  const directory = mkdtempSync(join(tmpdir(), 'g9agent-complete-release-'));
  const prefix = 'G9Agent-2026.1004.0';
  const assets = [];
  function add(name, contents) {
    const bytes = Buffer.from(contents);
    writeFileSync(join(directory, name), bytes);
    const asset = { name, ...describeReleaseAsset(name), size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), sha512: createHash('sha512').update(bytes).digest('base64') };
    assets.push(asset);
    return asset;
  }
  for (const file of ['win-x64-setup.exe', 'linux-x64.deb', 'linux-arm64.deb']) {
    const name = `${prefix}-${file}`;
    add(name, file);
  }
  const manifest = { schemaVersion: 1, artifactSchemaVersion: 1, buildTime: '2026-10-04T00:00:00Z',
    version: '2026.1004.0', assets, differentialUpdates };
  for (const { name, text } of compatibilityFeeds(manifest)) {
    add(name, text);
  }
  for (const payload of [...assets].filter(a => /\.(zip|exe)$/.test(a.name))) {
    add(`${payload.name}.blockmap`, gzipSync(JSON.stringify({ version: '2', files: [
      { name: 'file', offset: 0, sizes: [payload.size], checksums: ['synthetic-block'] },
    ] })));
  }
  writeFileSync(join(directory, 'release.json'), JSON.stringify(manifest));
  writeFileSync(join(directory, 'SHA256SUMS.txt'), assets.map(asset => `${asset.sha256}  ${asset.name}\n`).join(''));
  return { directory, prefix, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

function replaceFeed(directory, name, contents) {
  writeFileSync(join(directory, name), contents);
  // The release manifest is generated after feeds are downloaded. Update its
  // checksums as well so these cases exercise metadata validation, rather than
  // merely detecting a file edited after manifest generation.
  const manifestPath = join(directory, 'release.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const asset = manifest.assets.find(asset => asset.name === name);
  const bytes = Buffer.from(contents);
  Object.assign(asset, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), sha512: createHash('sha512').update(bytes).digest('base64') });
  writeFileSync(manifestPath, JSON.stringify(manifest));
  writeFileSync(join(directory, 'SHA256SUMS.txt'), manifest.assets.map(asset => `${asset.sha256}  ${asset.name}\n`).join(''));
}

test('accepts Windows x64 and both DEBs with matching update feeds', () => {
  const f = fixture();
  try { assert.deepEqual(verifyReleaseAssets(f.directory), { installers: 3, feeds: 3 }); }
  finally { f.cleanup(); }
});

for (const key of ['schemaVersion', 'artifactSchemaVersion', 'differentialUpdates']) {
  test(`rejects a release without ${key}`, () => {
    const f = fixture();
    try {
      const file = join(f.directory, 'release.json');
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      delete manifest[key];
      writeFileSync(file, JSON.stringify(manifest));
      assert.throws(() => verifyReleaseAssets(f.directory));
    } finally { f.cleanup(); }
  });
}

for (const enabled of [true, false]) {
  test(`validates maps even with differentialUpdates=${enabled}`, () => {
    const f = fixture(enabled);
    try {
      assert.deepEqual(verifyReleaseAssets(f.directory), { installers: 3, feeds: 3 });
      const file = `${f.prefix}-win-x64-setup.exe.blockmap`;
      rmSync(join(f.directory, file));
      assert.throws(() => verifyReleaseAssets(f.directory));
    } finally { f.cleanup(); }
  });
}
for (const [reason, contents] of [
  ['not gzip', Buffer.from('bad')],
  ['unknown version', gzipSync(JSON.stringify({ version: '3', files: [] }))],
  ['wrong total size', gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: ['x'], sizes: [1] }] }))],
  ['negative size', gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: ['x'], sizes: [-1] }] }))],
  ['mismatched block counts', gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: [], sizes: [1] }] }))],
]) {
  test(`refuses a checksummed blockmap with ${reason}`, () => {
    const f = fixture(true);
    try {
      replaceFeed(f.directory, `${f.prefix}-win-x64-setup.exe.blockmap`, contents);
      assert.throws(() => verifyReleaseAssets(f.directory));
    } finally { f.cleanup(); }
  });
}

for (const name of ["G9Agent-2026.1004.0-win-x64-setup.exe", "G9Agent-2026.1004.0-linux-x64.deb",
  "G9Agent-2026.1004.0-linux-arm64.deb", "latest-x64.yml", "latest-linux.yml", "latest-linux-arm64.yml"]) {
  test(`refuses publication when ${name} is absent`, () => {
    const f = fixture();
    try {
      rmSync(join(f.directory, name));
      assert.throws(() => verifyReleaseAssets(f.directory));
    } finally { f.cleanup(); }
  });
}

for (const [description, transform] of [
  ['wrong architecture', feed => feed.replaceAll('linux-arm64', 'linux-x64')],
  ['wrong version', feed => feed.replace('version: 2026.1004.0', 'version: 2026.1003.0')],
  ['wrong checksum', feed => feed.replace(/sha512: \S+/, `sha512: ${'A'.repeat(86)}==`)],
  ['wrong size', feed => feed.replace(/size: \d+/, 'size: 1')],
  ['unknown payload', feed => feed.replaceAll('G9Agent-', 'Unknown-')],
]) {
  test(`refuses a Linux ARM64 feed with ${description}`, () => {
    const f = fixture();
    try {
      const file = join(f.directory, 'latest-linux-arm64.yml');
      replaceFeed(f.directory, 'latest-linux-arm64.yml', transform(readFileSync(file, 'utf8')));
      assert.throws(() => verifyReleaseAssets(f.directory));
    } finally { f.cleanup(); }
  });
}

test('refuses a stale installer even when the current packages are present', () => {
  const f = fixture();
  try {
    writeFileSync(join(f.directory, 'G9Agent-2026.1003.0-win-x64-setup.exe'), 'stale');
    assert.throws(() => verifyReleaseAssets(f.directory), /Unexpected (installer|release files)/);
  } finally { f.cleanup(); }
});

for (const suffix of ['mac-arm64.dmg', 'win-arm64-setup.exe', 'linux-arm64.rpm', 'win-ia32-setup.exe']) {
  test(`refuses an extra unsupported installer: ${suffix}`, () => {
    const f = fixture();
    try {
      writeFileSync(join(f.directory, `${f.prefix}-${suffix}`), 'unsupported');
      assert.throws(() => verifyReleaseAssets(f.directory), /Unexpected (installer|release files)/);
    } finally { f.cleanup(); }
  });
}
