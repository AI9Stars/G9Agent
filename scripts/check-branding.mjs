import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parse } = require('yaml');
const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const app = json('apps/desktop/package.json');
assert.equal(json('package.json').name, 'g9agent');
assert.equal(json('ui/package.json').name, 'g9agent-ui');
assert.equal(json('packages/config/package.json').name, '@g9agent/config');
assert.equal(app.name, 'g9agent-desktop');
assert.equal(app.productName, 'G9Agent');
assert.equal(app.build.productName, 'G9Agent');
assert.equal(app.build.executableName, 'G9Agent');
assert.equal(app.build.appId, 'cn.g9agent.desktop');
assert.equal(app.build.copyright, 'Copyright © Ai9Star');
assert.equal(app.build.win.legalTrademarks, undefined);
assert.equal(app.build.publish.url, 'https://github.com/AI9Stars/G9Agent/releases/latest/download');
const { manifestRepository, releaseRepositoryMatches } = await import('../ui/shared/releaseRepository.js');
assert.equal(manifestRepository('AI9Stars/G9Agent'), 'AI9Stars/9GClaw');
assert.ok(releaseRepositoryMatches('AI9Stars/9GClaw', 'AI9Stars/G9Agent'));
assert.ok(!releaseRepositoryMatches('another/repository', 'AI9Stars/G9Agent'));
for (const filename of [app.build.executableName, app.build.artifactName, app.build.nsis.artifactName, app.build.portable.artifactName]) {
  assert.match(filename, /^[\x20-\x7e]+$/, 'Generated application filenames must be ASCII');
}
const logoHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const vector = fs.readFileSync('ui/public/logo.svg', 'utf8').replaceAll('\r\n', '\n');
assert.equal(createHash('sha256').update(vector).digest('hex'), 'ff0d7ee231aedae66417432408b6e3fa015ccca1d83950ed0ecc5db7c9264e38', 'Check the canonical blue ring artwork');
assert.equal(logoHash('ui/public/favicon.svg'), logoHash('ui/public/logo.svg'));
for (const suffix of ['', '-dark']) {
  const banner = 'assets/banner-compact' + suffix + '.svg';
  const artwork = fs.readFileSync(banner, 'utf8');
  assert.ok(artwork.includes('<title>九格智能体</title>') && !artwork.includes('<text'), 'README lettering must be outlined');
  for (const readme of ['README.md', 'README.zh.md']) assert.ok(fs.readFileSync(readme, 'utf8').includes(banner));
}
assert.equal(logoHash('scripts/computer-use/icon.png'), logoHash('ui/public/logo-256.png'));
assert.equal(logoHash('ui/public/g9agent-icon-128.png'), logoHash('ui/public/icons/icon-128x128.png'));
assert.match(fs.readFileSync('ui/index.html', 'utf8'), /href="\/g9agent-icon-128\.png\?v=__G9AGENT_ICONS__"/);
assert.equal(json('ui/public/manifest.json').name, 'G9Agent');
assert.equal(json('ui/public/manifest.zh-CN.json').name, '九格智能体');
assert.equal(app.build.nsis.differentialPackage, true);
assert.equal(app.build.nsis.guid, require('../packages/config/legacyNamespace.cjs').LEGACY_INSTALLER_GUID);
const installerCopy = fs.readFileSync('apps/desktop/resources/installer-pages.nsh', 'utf8');
assert.match(installerCopy, /LangString PD_StartApplication 1033 "Start G9Agent"/);
assert.match(installerCopy, /LangString PD_StartApplication 2052 "启动 九格智能体"/);
for (const file of fs.readdirSync('ui/src/i18n/locales/en').filter(name => name.endsWith('.json'))) {
  const inspect = value => {
    if (typeof value === 'string') assert.doesNotMatch(value, /九格智能体|9GClaw/, `English display copy must use G9Agent: ${file}`);
    else if (value && typeof value === 'object') Object.values(value).forEach(inspect);
  };
  inspect(json(`ui/src/i18n/locales/en/${file}`));
}
const workflowNames = fs.readdirSync('.github/workflows').filter(name => name.endsWith('.yml')).sort();
assert.deepEqual(workflowNames, ['desktop-packages.yml', 'desktop-smoke.yml', 'release-retry.yml', 'release.yml']);
const checks = parse(fs.readFileSync('.github/workflows/desktop-smoke.yml', 'utf8'));
for (const job of Object.values(checks.jobs)) {
  if (job.uses) assert.equal(job.uses, './.github/workflows/desktop-packages.yml');
  else assert.equal(job['runs-on'], 'windows-latest');
}
assert.equal(app.build.win.signExecutable, false);
assert.equal(app.build.win.verifyUpdateCodeSignature, false);
assert.deepEqual(app.build.linux.target, ['deb']);
assert.ok(app.build.deb.depends.includes('libc6 (>= 2.31)'));
for (const platform of ['mac', 'rpm']) assert.equal(app.build[platform], undefined);
const release = parse(fs.readFileSync('.github/workflows/release.yml', 'utf8'));
assert.deepEqual(Object.keys(release.on), ['workflow_dispatch']);
assert.deepEqual(Object.keys(release.jobs), ['detect', 'packages', 'release']);

// Run the namespace audit in CI as well as local upstream-sync worktrees.
let upstream;
try { upstream = execFileSync('git', ['remote', 'get-url', 'upstream'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
{
  const previousName = upstream
    ? path.posix.basename(upstream).replace(/\.git$/, '').toLowerCase()
    : 'PilotDeck'.toLowerCase();
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0');
  for (const file of files) {
    if (!file || !fs.existsSync(file) || /^README[^/]*\.md$/.test(file) || file.startsWith('assets/')) continue;
    const compatibility = new Set(['scripts/check-branding.mjs', 'scripts/rebrand-tracked-files.mjs', 'packages/config/legacyNamespace.cjs', 'packages/config/tests/legacyNamespace.test.cjs', 'ui/shared/releaseRepository.js', 'ui/shared/legacyNamespace.js', 'ui/src/lib/legacyNamespace.spec.ts']);
    assert.ok(!file.toLowerCase().includes(previousName), `Previous namespace in filename: ${file}`);
    const bytes = fs.readFileSync(file), text = bytes.toString('utf8');
    if (!bytes.includes(0) && Buffer.from(text).equals(bytes) && !compatibility.has(file)) {
      assert.doesNotMatch(text, /9gclaw|ninegclaw/i, `Legacy fork namespace in text: ${file}`);
      assert.ok(!text.toLowerCase().includes(previousName), `Previous namespace in text: ${file}`);
    }
  }
}
console.log('Branding, ASCII artifact paths and desktop workflows verified.');
