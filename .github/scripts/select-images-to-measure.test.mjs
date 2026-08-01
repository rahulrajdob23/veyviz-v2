import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./select-images-to-measure.mjs', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function baselineFile(images) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-images-'));
  const file = path.join(dir, 'baseline.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      artifacts: [
        { id: 'bundle:web', kind: 'bundle', path: 'apps/web/.next/static' },
        ...images.map((image) => ({ kind: 'image', ...image })),
      ],
    }),
  );
  return file;
}

function run(baseline, changed, requested) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: changed.join('\n'),
    encoding: 'utf8',
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      SIZE_BUDGET_BASELINE: baseline,
      REQUESTED_IMAGES: requested ?? '',
    },
  });
  return {
    status: result.status,
    stderr: result.stderr,
    plan: result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t')[1]),
  };
}

const alerts = {
  id: 'image:alerts-service',
  imageName: 'alerts-service',
  dockerfile: 'services/alerts/Dockerfile',
  measured: false,
};
const web = {
  id: 'image:web',
  imageName: 'web',
  dockerfile: 'apps/web/Dockerfile',
  measured: false,
};

test('only the images whose own directory changed are built', () => {
  const baseline = baselineFile([alerts, web]);
  assert.deepEqual(run(baseline, ['services/alerts/src/app.service.ts']).plan, ['alerts-service']);
  assert.deepEqual(run(baseline, ['README.md']).plan, []);
});

// A recorded budget nobody measures is a budget that cannot fail, so it is never
// subject to the "did its directory change" narrowing.
test('an image with a recorded baseline is built whether it changed or not', () => {
  const baseline = baselineFile([{ ...alerts, measured: true, baselineBytes: 1 }, web]);
  assert.deepEqual(run(baseline, ['README.md']).plan, ['alerts-service']);
  assert.deepEqual(run(baseline, ['apps/web/next.config.mjs']).plan, ['alerts-service', 'web']);
});

test('a sweeping change defers the unrecorded tail rather than running for ninety minutes', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({
    id: `image:svc-${i}`,
    imageName: `svc-${i}`,
    dockerfile: `services/svc-${i}/Dockerfile`,
    measured: false,
  }));
  const result = run(
    baselineFile(many),
    many.map((entry) => `services/${entry.imageName}/src/index.ts`),
  );
  assert.equal(result.plan.length, 8);
  assert.match(result.stderr, /defers them: svc-8, svc-9/);
});

test('an unknown requested image name fails loudly instead of building nothing', () => {
  const baseline = baselineFile([alerts, web]);
  assert.deepEqual(run(baseline, [], 'web').plan, ['web']);
  assert.deepEqual(run(baseline, [], 'all').plan, ['alerts-service', 'web']);

  const unknown = run(baseline, [], 'alerts');
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /no image named alerts/);
});
