import assert from 'node:assert/strict';
import test from 'node:test';
import retry from './retry-release-build.cjs';

const run = {
  id: 34277867930, name: 'Desktop Release', path: '.github/workflows/release.yml',
  head_repository: { full_name: 'AI9Stars/G9Agent' }, head_branch: 'main',
  head_sha: '17aa46d0c55b83ae1d35658971ecc1c2a1e4ce14',
  event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', run_attempt: 1,
};
const job = (name, conclusion) => ({ name, conclusion, status: 'completed' });
const jobs = [
  job('detect', 'success'), job('Packages / Windows x64', 'success'), job('Packages / DEB arm64', 'failure'),
  job('release', 'skipped'),
];

function fixture({ event = run, current = event, results = jobs } = {}) {
  const calls = [];
  const github = {
    paginate: async (route, params) => { calls.push({ route, params }); return results; },
    request: async (route, params) => {
      calls.push({ route, params });
      return { data: route.startsWith('GET ') ? current : undefined };
    },
  };
  const context = { repo: { owner: 'AI9Stars', repo: 'G9Agent' }, payload: { workflow_run: event } };
  return { github, context, calls, execute: () => retry.retryReleaseBuild({ github, context }) };
}

for (const event of ['workflow_dispatch']) {
  test(`${event}: retries the failed build and dependents using the original run`, async () => {
    const f = fixture({ event: { ...run, event } });
    assert.equal((await f.execute()).retried, true);
    assert.deepEqual(f.calls, [
      {
        route: 'GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/jobs',
        params: { owner: 'AI9Stars', repo: 'G9Agent', run_id: run.id, attempt_number: 1, per_page: 100 },
      },
      { route: 'GET /repos/{owner}/{repo}/actions/runs/{run_id}', params: { owner: 'AI9Stars', repo: 'G9Agent', run_id: run.id } },
      { route: 'POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs', params: { owner: 'AI9Stars', repo: 'G9Agent', run_id: run.id } },
    ]);
  });
}

test('failed Windows and Linux packages are retried with one request', async () => {
  const f = fixture({ results: jobs.map(j => j.name === 'Packages / Windows x64' ? { ...j, conclusion: 'timed_out' } : j) });
  assert.equal((await f.execute()).retried, true);
  assert.equal(f.calls.filter(c => c.route.startsWith('POST ')).length, 1);
});

test('retries desktop builds without retrying publication failures', async () => {
  const results = jobs;
  const f = fixture({ results });
  assert.equal((await f.execute()).retried, true);
  const failedPublication = fixture({ results: results.map(j => j.name === 'release' ? job('release', 'failure') : j) });
  assert.equal((await failedPublication.execute()).retried, false);
  const cancelled = fixture({ results: results.map(j => j.name === 'Packages / DEB arm64' ? job(j.name, 'cancelled') : j) });
  assert.equal((await cancelled.execute()).retried, false);
});

for (const [name, patch] of [
  ['second attempt', { run_attempt: 2 }], ['later manual attempt', { run_attempt: 3 }],
  ['missing attempt', { run_attempt: undefined }], ['successful run', { conclusion: 'success' }],
  ['cancelled run', { conclusion: 'cancelled' }], ['unfinished run', { status: 'in_progress' }],
  ['another branch', { head_branch: 'feature' }], ['PR event', { event: 'pull_request' }],
  ['scheduled event', { event: 'schedule' }], ['old daily workflow', { name: 'Daily Release' }],
  ['another repository', { head_repository: { full_name: 'someone/G9Agent' } }],
  ['another workflow', { name: 'Desktop Smoke' }], ['another workflow path', { path: '.github/workflows/other.yml' }],
]) {
  test(`ignores ${name} without requesting a rerun`, async () => {
    const f = fixture({ event: { ...run, ...patch } });
    assert.equal((await f.execute()).retried, false);
    assert.deepEqual(f.calls, []);
  });
}

for (const [name, results] of [
  ['detection failure', jobs.map(j => j.name === 'detect' ? job(j.name, 'failure') : j)],
  ['publication failure', jobs.map(j => j.name === 'release' ? job(j.name, 'failure') : j)],
  ['publication already succeeded', jobs.map(j => j.name === 'release' ? job(j.name, 'success') : j)],
  ['cancelled sibling build', jobs.map(j => j.name === 'Packages / Windows x64' ? job(j.name, 'cancelled') : j)],
  ['all builds succeeded', jobs.map(j => j.name === 'Packages / DEB arm64' ? job(j.name, 'success') : j)],
  ['legacy platform failure', [...jobs, job('macOS / arm64', 'failure')]],
  ['unknown failed job', [...jobs, job('new-stage', 'failure')]],
  ['unfinished job', jobs.map(j => j.name === 'release' ? { ...j, status: 'queued' } : j)],
  ['missing jobs', []], ['missing release job', jobs.filter(j => j.name !== 'release')],
]) {
  test(`does not retry ${name}`, async () => {
    const f = fixture({ results });
    assert.equal((await f.execute()).retried, false);
    assert.equal(f.calls.some(c => c.route.startsWith('POST ')), false);
  });
}

for (const patch of [{ run_attempt: 2 }, { status: 'queued' }, { conclusion: 'cancelled' }, { head_sha: 'different' }]) {
  test(`rechecks the live run before retrying: ${JSON.stringify(patch)}`, async () => {
    const f = fixture({ current: { ...run, ...patch } });
    assert.equal((await f.execute()).retried, false);
    assert.equal(f.calls.some(c => c.route.startsWith('POST ')), false);
  });
}

test('a completed retry cannot trigger a third attempt', async () => {
  const f = fixture();
  assert.equal((await f.execute()).retried, true);
  const next = fixture({ event: { ...run, run_attempt: 2 } });
  assert.equal((await next.execute()).retried, false);
  assert.deepEqual(next.calls, []);
});

test('API errors remain failures instead of reporting a successful retry', async () => {
  const f = fixture();
  f.github.request = async () => { throw new Error('GitHub API unavailable'); };
  await assert.rejects(f.execute, /GitHub API unavailable/);
});

test('a shared build prerequisite can retry before either installer starts', async () => {
  for (const name of ['Remote worker x64', 'Remote worker arm64', 'Verify remote workers', 'renderer']) {
    const f = fixture({ results: [
      job('detect', 'success'), job('Packages / ' + name, 'failure'),
      job('Packages / Windows x64', 'skipped'), job('Packages / DEB arm64', 'skipped'), job('release', 'skipped'),
    ] });
    assert.equal((await f.execute()).retried, true, name);
    assert.equal(f.calls.filter(c => c.route.startsWith('POST ')).length, 1);
  }
});

const unassigned = {
  ...job('Packages / DEB arm64', 'cancelled'), id: 123, runner_id: 0, runner_name: '', steps: [],
};
const unavailable = {
  annotation_level: 'failure',
  message: 'The job was not acquired by Runner of type hosted even after multiple attempts',
};
function allocationFixture({ cancelled = unassigned, annotations = [unavailable], extra = [], current = run } = {}) {
  const results = jobs.filter(j => j.name !== cancelled.name && j.conclusion !== 'failure'
    && !extra.some(replacement => replacement.name === j.name));
  results.push(cancelled, ...extra);
  const f = fixture({ results, current });
  const paginate = f.github.paginate;
  f.github.paginate = async (route, params) => {
    if (!route.endsWith('/annotations')) return paginate(route, params);
    f.calls.push({ route, params });
    return annotations;
  };
  return f;
}

test('retries only the unassigned hosted job and its dependents when GitHub confirms allocation failure', async () => {
  const f = allocationFixture();
  assert.equal((await f.execute()).retried, true);
  assert.deepEqual(f.calls[1], {
    route: 'GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations',
    params: { owner: 'AI9Stars', repo: 'G9Agent', check_run_id: 123, per_page: 100 },
  });
  assert.match(f.calls[2].route, /runs\/{run_id}$/);
  assert.deepEqual(f.calls.slice(3), [{
    route: 'POST /repos/{owner}/{repo}/actions/jobs/{job_id}/rerun',
    params: { owner: 'AI9Stars', repo: 'G9Agent', job_id: 123 },
  }]);
});

test('never treats a manual cancellation, mixed failure or stale attempt as an allocation retry', async () => {
  for (const options of [
    { annotations: [] },
    { annotations: [{ ...unavailable, annotation_level: 'notice' }] },
    { annotations: [{ ...unavailable, message: 'The operation was canceled.' }] },
    { cancelled: { ...unassigned, runner_id: 1 } },
    { cancelled: { ...unassigned, steps: [{ name: 'Set up job' }] } },
    { extra: [job('Packages / Windows x64', 'failure')] },
    { extra: [job('Packages / Windows x64', 'cancelled')] },
    { extra: [job('release', 'success')] },
    { current: { ...run, run_attempt: 2 } },
  ]) {
    const f = allocationFixture(options);
    assert.equal((await f.execute()).retried, false);
    assert.equal(f.calls.some(c => c.route.startsWith('POST ')), false);
  }
});
