import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const { parse } = createRequire(new URL('../../../package.json', import.meta.url))('yaml');
const { jobs } = parse(readFileSync(new URL('../../../.github/workflows/desktop-smoke.yml', import.meta.url), 'utf8'));
const regression = jobs['checkpoint-regression'];
const shards = regression.strategy.matrix.include;

function runsFor(matrix) {
  return regression.steps
    .filter(step => step.run && (!step.if || runInNewContext(step.if, { matrix })))
    .map(step => step.run);
}

test('Windows Web shards retain the full suite and leave only the five dedicated updater suites to Checks', () => {
  assert.equal(regression.strategy['fail-fast'], false);
  assert.equal(regression['runs-on'], 'windows-latest');
  assert.deepEqual(shards.map(({ shard }) => shard), [1, 2]);
  const updater = jobs['static-checks'].steps.find(step => step.run?.includes('desktopAutoUpdate.test.ts')).run;
  const excluded = updater.split(/\s+/).filter(file => file.startsWith('server/'));
  assert.equal(new Set(excluded).size, 5);
  for (const matrix of shards) {
    const suites = runsFor(matrix).filter(command => command.includes('exec vitest run'));
    assert.equal(suites.length, 1, 'Windows focused tests already run in the full suite');
    const command = suites[0].replace('${{ matrix.shard }}', String(matrix.shard));
    const [run, ...omitted] = command.trim().split(/\s+--exclude\s+/);
    assert.equal(run, `pnpm --dir ui exec vitest run --shard=${matrix.shard}/2`);
    assert.deepEqual(omitted.map(file => file.replaceAll("'", '')).sort(), [...excluded].sort());
  }
});

test('both shards build the Gateway and run native checks once across the Windows matrix', () => {
  for (const matrix of shards) assert.ok(runsFor(matrix).includes('pnpm run build'));
  const commands = shards.flatMap(runsFor);
  for (const spec of ['runtime/temp-path-diagnostic', 'agent/turn-environment', 'tool/workspace-command-environment',
    'tool/write-symlink-escape', 'tool/builtin/sendAttachment', 'tool/builtin/imageGeneration',
    'tool/bash-command-runner', 'tool/command-shell', 'task/background-task-runtime']) {
    assert.equal(commands.filter(run => run.includes(`dist/tests/${spec}.spec.js`)).length, 1, spec);
  }
  assert.equal(commands.filter(run => run.includes('dist/tests/pilot/writablePaths.test.js')).length, 1);
  for (const gate of ['pnpm run test:mcp', 'pnpm run test:checkpoints', 'pnpm run test:terminal',
    'pnpm run test:remote', 'node --test apps/desktop/scripts/computer-use.test.mjs',
    'node --test dist/tests/context/product-identity.spec.js']) {
    assert.equal(commands.filter(run => run === gate).length, 1, gate);
  }
});

test('Windows checks retain the fork branding, preview, browser and updater gates', () => {
  const commands = jobs['static-checks'].steps.map(step => step.run).filter(Boolean);
  for (const gate of ['node scripts/check-branding.mjs', 'node --test scripts/rebrand-tracked-files.test.mjs',
    'node --test packages/config/tests/*.test.cjs tests/scripts/*.test.mjs tests/app-icons.spec.mjs',
    'pnpm --dir ui run typecheck', 'pnpm --dir ui run build', 'node scripts/check-ui-build-graph.mjs']) {
    assert.ok(commands.includes(gate), gate);
  }
  assert.ok(commands.some(run => run.includes('playwright test -c e2e/mermaid.config.mjs')));
  const files = commands.filter(run => run.includes('exec vitest run'))
    .flatMap(command => command.split(/\s+/).filter(file => /^(server|src)\//.test(file)));
  assert.ok(files.includes('src/components/ui/BrandWordmark.spec.tsx'));
  assert.ok(files.includes('src/lib/legacyNamespace.spec.ts'));
  assert.ok(files.includes('src/components/code-editor/utils/fileSearch.spec.ts'));
  for (const file of files) {
    assert.match(file, /\.(test|spec)\.[jt]sx?$/);
    assert.ok(existsSync(new URL(`../../../ui/${file}`, import.meta.url)), file);
  }
});
