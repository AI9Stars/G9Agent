import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const { parse } = createRequire(new URL('../../../package.json', import.meta.url))('yaml');
const directory = new URL('../../../.github/workflows/', import.meta.url);
const workflow = name => parse(readFileSync(new URL(`${name}.yml`, directory), 'utf8'));

test('Windows Release is the sole publication entry point and always builds on manual dispatch', () => {
  const release = workflow('release');
  assert.equal(release.name, 'Windows Release');
  assert.deepEqual(Object.keys(release.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(release.jobs), ['detect', 'windows', 'release']);
  assert.equal(release.concurrency['cancel-in-progress'], false);
  const detect = release.jobs.detect.steps.find(step => step.id === 'detect');
  assert.equal(detect.env.FORCE_RELEASE, 'true');
  assert.equal(detect.env.G9AGENT_RELEASE_STARTED_AT, '${{ steps.started.outputs.started_at }}');
  assert.ok(release.jobs.detect.steps.find(step => step.id === 'started').run.includes('$GITHUB_RUN_ID'));
  assert.equal(release.jobs.windows.with.release_date, '${{ needs.detect.outputs.release_date }}');
  assert.equal(release.jobs.windows.with.revision, '${{ needs.detect.outputs.revision }}');
  const callers = readdirSync(directory).filter(name => name.endsWith('.yml')).flatMap(name => {
    const data = workflow(name.slice(0, -4));
    return Object.values(data.jobs).filter(job => job.uses?.includes('desktop-windows.yml')).map(() => name);
  });
  assert.deepEqual(callers.sort(), ['desktop-smoke.yml', 'release.yml']);
});

test('native Windows builds use only x64 and arm64 runners without release write access', () => {
  const data = workflow('desktop-windows');
  assert.deepEqual(Object.keys(data.on), ['workflow_call']);
  assert.equal(data.on.workflow_call.inputs.release_date.required, false);
  assert.equal(data.on.workflow_call.inputs.source_sha, undefined);
  assert.equal(data.permissions.contents, 'read');
  assert.deepEqual(data.jobs.build.strategy.matrix.include.map(({ arch, runner }) => [arch, runner]),
    [['x64', 'windows-latest'], ['arm64', 'windows-11-arm']]);
  const checkout = data.jobs.build.steps.find(step => step.uses?.startsWith('actions/checkout@'));
  assert.equal(checkout.with.ref, '${{ github.sha }}');
  assert.equal(checkout.with['persist-credentials'], false);
});

test('only main saves Python archives and PRs restore the same verified inputs', () => {
  const job = workflow('desktop-windows').jobs.build;
  const selected = ref => job.steps.filter(step => step.with?.path?.endsWith('/python-archives')
    && (!step.if || runInNewContext(step.if, { github: { ref } })));
  const main = selected('refs/heads/main');
  const pr = selected('refs/pull/123/merge');
  assert.deepEqual(pr.map(step => step.uses), ['actions/cache/restore@v6']);
  assert.deepEqual(main.map(step => step.uses), ['actions/cache@v6']);
  assert.deepEqual(pr[0].with, main[0].with);
  const build = job.steps.find(step => step.env?.G9AGENT_PYTHON_ARCHIVE_CACHE);
  assert.equal(build.env.G9AGENT_PYTHON_ARCHIVE_CACHE, pr[0].with.path);
  assert.ok(job.steps.indexOf(pr[0]) < job.steps.indexOf(build));
});

test('both Windows installers wait for the unsigned isolated NSIS fixture', () => {
  const build = workflow('desktop-windows').jobs.build;
  const index = build.steps.findIndex(step => step.run?.includes('verify-installer-e2e.cjs'));
  assert.ok(index >= 0);
  const fixture = build.steps[index];
  assert.equal(fixture.if, undefined);
  assert.equal(fixture['continue-on-error'], undefined);
  assert.match(fixture.run, /Process\]::Start[\s\S]+run build:runtime[\s\S]+finally [\s\S]+WaitForExit\(\)/);
  assert.match(fixture.run, /if \(\$fixture.ExitCode -ne 0\) \{ throw/);
  assert.ok(build.steps.findIndex(step => step.run?.includes('exec electron-builder')) > index);
});

test('PR checks reuse real Windows packaging without publication or secrets', () => {
  const pr = workflow('desktop-smoke');
  assert.equal(pr.permissions.contents, 'read');
  assert.ok(pr.jobs['static-checks']);
  assert.ok(pr.jobs['static-checks'].steps.some(step => step.run?.includes('run test')));
  assert.equal(pr.jobs['windows-package'].uses, './.github/workflows/desktop-windows.yml');
  assert.deepEqual(pr.jobs['windows-package'].needs, ['static-checks', 'checkpoint-regression']);
  for (const job of Object.values(pr.jobs)) {
    if (!job.uses) assert.equal(job['runs-on'], 'windows-latest');
    assert.equal(job.secrets, undefined);

    for (const step of job.steps ?? []) {
      assert.doesNotMatch(step.run ?? '', /\bdist:(?:win|mac|linux)\b/);
    }
  }
});

test('the fork has only Windows release, retry and PR workflows', () => {
  assert.deepEqual(readdirSync(directory).filter(name => name.endsWith('.yml')).sort(),
    ['desktop-smoke.yml', 'desktop-windows.yml', 'release-retry.yml', 'release.yml']);
});

test('only the final release job can publish after both Windows architectures succeed', () => {
  const release = workflow('release');
  assert.equal(release.permissions.contents, 'read');
  for (const [name, job] of Object.entries(release.jobs)) {
    assert.equal(job.permissions?.contents === 'write', name === 'release');
  }
  assert.deepEqual(release.jobs.release.needs, ['detect', 'windows']);
  const steps = release.jobs.release.steps;
  const download = steps.find(step => step.uses?.startsWith('actions/download-artifact@'));
  assert.equal(download.with.pattern, 'g9agent-desktop-windows-*');
  const verification = steps.findIndex(step => step.run?.includes('verify-release-assets.mjs'));
  const publication = steps.findIndex(step => step.run?.includes('gh release create'));
  assert.ok(verification >= 0 && publication > verification);
});

test('build retry watches the renamed manual Windows release', () => {
  const retry = workflow('release-retry');
  assert.equal(retry.permissions.checks, 'read');
  assert.deepEqual(retry.on.workflow_run.workflows, ['Windows Release']);
  assert.ok(retry.jobs.retry.if.includes("github.event.workflow_run.event == 'workflow_dispatch'"));
  assert.equal(retry.jobs.retry.if.includes('schedule'), false);
});

test('SSH worker binaries pass Gateway integration and checksum verification before Windows packaging', () => {
  const { worker, workers, build } = workflow('desktop-windows').jobs;
  assert.deepEqual(worker.strategy.matrix.include.map(target => [target.arch, target.runner]),
    [['x64', 'ubuntu-24.04'], ['arm64', 'ubuntu-24.04-arm']]);
  const compile = worker.steps.findIndex(step => step.run?.includes('build-remote-worker.mjs ${{ matrix.arch }}'));
  const integration = worker.steps.findIndex(step => step.run?.includes('pnpm run test:remote-worker'));
  const upload = worker.steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(compile >= 0 && integration > compile && upload > integration);
  assert.equal(worker.steps[integration].env.G9AGENT_TEST_WORKER_BINARY,
    '${{ github.workspace }}/resources/remote-worker/g9agent-worker-linux-${{ matrix.arch }}');
  assert.match(worker.steps[integration].run, /accessSync\(process.env.G9AGENT_TEST_WORKER_BINARY\)/);
  assert.equal(worker.steps[upload].with.name, 'desktop-remote-worker-${{ matrix.arch }}');
  assert.equal(workers.needs, 'worker');
  const download = workers.steps.findIndex(step => step.with?.pattern === 'desktop-remote-worker-*');
  const verify = workers.steps.findIndex(step => step.run?.includes('node scripts/build-remote-worker.mjs --verify'));
  const merged = workers.steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(download >= 0 && verify > download && merged > verify);
  assert.match(workers.steps[verify].run, /THIRD-PARTY-NOTICES\.txt/);
  assert.match(workers.steps[verify].run, /rust-licenses/);
  assert.equal(workers.steps[merged].with.name, 'desktop-remote-worker');
  const assets = build.steps.find(step => step.with?.path === 'resources/remote-worker');
  assert.equal(assets.with.name, workers.steps[merged].with.name);
  assert.equal(assets.with['run-id'], undefined);
  assert.ok(build.steps.findIndex(step => step.run?.includes('run build:runtime')) > build.steps.indexOf(assets));
});

test('both native targets reuse the verified renderer for the exact commit and version', () => {
  const { jobs } = workflow('desktop-windows');
  for (const job of Object.values(jobs)) {
    const checkout = job.steps.find(step => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with.ref, '${{ github.sha }}');
    assert.equal(checkout.with['persist-credentials'], false);
    assert.equal(job.permissions?.contents, undefined);
    assert.equal(job.secrets, undefined);
  }
  const { renderer, build } = jobs;
  const steps = renderer.steps;
  const metadata = steps.findIndex(step => step.id === 'metadata');
  const compile = steps.findIndex(step => step.run?.includes('g9agent-ui run build'));
  const check = steps.findIndex(step => step.run?.includes('check-ui-build-graph.mjs'));
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(metadata >= 0 && compile > metadata && check > compile && upload > check);
  assert.equal(steps[metadata].env.G9AGENT_RELEASE_DATE, '${{ inputs.release_date }}');
  assert.equal(steps[metadata].env.G9AGENT_RELEASE_REVISION, '${{ inputs.revision }}');
  assert.equal(steps[compile].env.VITE_G9AGENT_DESKTOP_BUILD, '${{ steps.metadata.outputs.version }}');
  assert.equal(steps[upload].with.name, 'desktop-renderer-${{ github.sha }}-${{ steps.metadata.outputs.version }}');
  assert.equal(steps[upload].with['include-hidden-files'], true);
  assert.equal(renderer.outputs.release_date, '${{ steps.metadata.outputs.release_date }}');
  assert.deepEqual(build.needs, ['workers', 'renderer']);
  assert.equal(build.env.G9AGENT_RELEASE_DATE, '${{ needs.renderer.outputs.release_date }}');
  assert.equal(build.env.G9AGENT_RELEASE_REVISION, '${{ inputs.revision }}');
  assert.equal(build.env.G9AGENT_DESKTOP_PREBUILT_UI, 'true');
  const download = build.steps.find(step => step.with?.path === 'ui/dist');
  assert.equal(download.with.name, steps[upload].with.name);
  assert.equal(download.with['run-id'], undefined);
  assert.ok(build.steps.indexOf(download) > build.steps.findIndex(step => step.id === 'metadata'));
});

test('both Windows installers exercise the packaged companion and differential updater before upload', () => {
  const { steps } = workflow('desktop-windows').jobs.build;
  const updater = steps.findIndex(step => step.run?.includes('verify-updater.cjs'));
  const verify = steps.findIndex(step => step.run?.includes('verify-companion.cjs'));
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'));
  assert.ok(updater >= 0 && verify > updater && upload > verify);
  assert.match(steps[verify].run, /verify-companion\.cjs .*app\.asar/);
  assert.ok(!steps[verify]['continue-on-error']);
  assert.ok(steps.slice(0, upload).some(step => step.run?.includes('verify-differential-update.cjs')));
  assert.ok(steps.slice(0, upload).some(step => step.run?.includes('computer-use-extract.test.mjs')));
  assert.ok(steps.slice(0, upload).some(step => step.run === 'pnpm run test:python' && step.env.G9AGENT_PYTHON_TEST_ROOT));
  assert.match(steps[upload].with.path, /\.exe\.blockmap/);
  assert.equal(steps[upload].with['compression-level'], 0);
  assert.equal(steps[upload].with['if-no-files-found'], 'error');
  const manifest = workflow('release').jobs.release.steps.find(step => step.run?.includes('create-release-manifest.mjs'));
  assert.equal(manifest.env.G9AGENT_DIFFERENTIAL_UPDATES, '${{ vars.G9AGENT_DIFFERENTIAL_UPDATES }}');
});
