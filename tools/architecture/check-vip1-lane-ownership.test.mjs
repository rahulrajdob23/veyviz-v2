import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { findViolations, isOwned, LANE_OWNERSHIP } from './check-vip1-lane-ownership.mjs';

const checkerPath = 'tools/architecture/check-vip1-lane-ownership.mjs';

function run(extraArgs) {
  return spawnSync(process.execPath, [checkerPath, ...extraArgs], { encoding: 'utf8' });
}

function runFiles(lane, files) {
  return run(['--lane', lane, '--files', files.join(',')]);
}

test('web lane owns its own tree', () => {
  const result = runFiles('web', ['apps/web/app/[locale]/login/page.tsx']);
  assert.equal(result.status, 0);
});

test('web lane changing a tenancy service file is refused (cross-lane edit)', () => {
  const result = runFiles('web', ['services/tenancy/src/tenancy.service.ts']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not own/);
  assert.match(result.stderr, /services\/tenancy\/src\/tenancy\.service\.ts/);
});

test('files under the program docs or context/ are open to every lane', () => {
  const result = runFiles('alerts', [
    'context/CURRENT_TASK.md',
    'docs/platform/veyviz-intelligence-program/contract-requests/req-1.md',
  ]);
  assert.equal(result.status, 0);
});

test("certification lane may touch a spec file inside another lane's tree", () => {
  const result = runFiles('certification', ['services/alerts/src/alerts.service.spec.ts']);
  assert.equal(result.status, 0);
});

test('certification lane may not touch a non-test implementation file', () => {
  const result = runFiles('certification', ['services/alerts/src/alerts.service.ts']);
  assert.equal(result.status, 1);
});

test('contracts lane owns a new observation-domain file under libs/shared but not an unrelated one', () => {
  const owned = runFiles('contracts', ['libs/shared/src/domain/observation-record.ts']);
  assert.equal(owned.status, 0);

  const notOwned = runFiles('contracts', ['libs/shared/src/domain/enums.ts']);
  assert.equal(notOwned.status, 1);
});

test('unknown lane is a usage error, distinct from an ownership violation', () => {
  const result = runFiles('nonexistent-lane', ['context/CURRENT_TASK.md']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown lane/);
});

test('missing --lane is a usage error', () => {
  const result = run(['--files', 'context/CURRENT_TASK.md']);
  assert.equal(result.status, 2);
});

test('a run with no cross-lane files reports zero violations and exits 0', () => {
  const result = runFiles('deploy', [
    'deploy/helm/veyviz-hub/values.yaml',
    'cloudbuild.images.yaml',
  ]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /0 out of ownership/);
});

// The negative case the mutation-proving bar asks for: this must go RED if the validator ever
// stops refusing a genuine cross-lane edit. Exercised directly against the exported function too,
// so a change to the CLI's exit-code plumbing can't hide a broken isOwned/findViolations.
test('findViolations flags a file no lane pattern covers for that lane', () => {
  const violations = findViolations(
    ['services/topology/src/topology.service.ts', 'services/tenancy/src/tenancy.service.ts'],
    'topology',
  );
  assert.deepEqual(violations, ['services/tenancy/src/tenancy.service.ts']);
});

test('every lane in the ownership table is reachable and non-empty', () => {
  for (const lane of Object.keys(LANE_OWNERSHIP)) {
    assert.ok(LANE_OWNERSHIP[lane].length > 0, `${lane} has no ownership patterns`);
  }
});

test('isOwned throws on an unknown lane rather than silently allowing', () => {
  assert.throws(() => isOwned('context/CURRENT_TASK.md', 'not-a-real-lane'), /unknown lane/);
});
