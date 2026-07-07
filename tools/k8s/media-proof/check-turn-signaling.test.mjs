import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('passes TURN and signaling proof checks with checked/skipped/blocked summary', async () => {
  const result = await runCheck('--json');
  const report = JSON.parse(result.stdout);

  assert.equal(report.ok, true);
  assert.equal(report.summary.blocked, 0);
  assert.equal(report.summary.checked, 5);
  assert.equal(report.summary.skipped, 8);
  assert.equal(report.summary.total, 13);
  assert.deepEqual(
    report.sections.map((section) => section.id),
    [
      'local-manifest-checks',
      'stage-gke-checks',
      'external-browser-network-checks',
      'turn-public-listener-assumptions',
    ],
  );
  assertCheckStatus(report, 'signaling-service-present', 'checked');
  assertCheckStatus(report, 'websocket-path-placeholder-present', 'checked');
  assertCheckStatus(report, 'turn-config-placeholders-present', 'checked');
  assertCheckStatus(report, 'turn-not-on-public-https-ingress', 'checked');
  assertCheckStatus(report, 'turn-public-listener-assumptions-documented', 'checked');
  assertCheckStatus(report, 'stage-gke-signaling-presence', 'skipped');
  assertCheckStatus(report, 'external-browser-signaling-websocket', 'skipped');
});

test('prints a human checklist with checked, skipped, and blocked output', async () => {
  const result = await runCheck();

  assert.match(result.stdout, /Local manifest checks/);
  assert.match(result.stdout, /Stage\/GKE checks/);
  assert.match(result.stdout, /External browser\/network checks/);
  assert.match(result.stdout, /TURN public listener assumptions/);
  assert.match(result.stdout, /CHECKED signaling-service-present/);
  assert.match(result.stdout, /CHECKED turn-not-on-public-https-ingress/);
  assert.match(result.stdout, /SKIPPED stage-gke-signaling-presence/);
  assert.match(result.stdout, /Summary: checked=5 skipped=8 blocked=0 total=13/);
});

test('returns a blocked JSON report when manifest YAML parsing fails', async () => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-turn-signaling-bad-yaml-'));
  const manifestPath = path.join(baseDir, 'bad.yaml');
  await fs.writeFile(
    manifestPath,
    [
      'apiVersion: v1',
      'kind: ConfigMap',
      'metadata:',
      '  name: bad-turn-signaling-fixture',
      '  labels:',
      '    bad: [unterminated',
      '',
    ].join('\n'),
    'utf8',
  );

  const result = await runCheckFailure('--json', '--base-dir', baseDir);
  const report = JSON.parse(result.stdout);

  assert.equal(result.code, 1);
  assert.equal(report.ok, false);
  assert.equal(report.summary.checked, 0);
  assert.equal(report.summary.skipped, 0);
  assert.equal(report.summary.blocked, 1);
  assert.equal(report.summary.total, 1);
  assertCheckStatus(report, 'manifest-yaml-parsing', 'blocked');
  assert.match(JSON.stringify(report.sections), /bad\.yaml/);
});

function assertCheckStatus(report, id, status) {
  const check = report.sections
    .flatMap((section) => section.checks)
    .find((entry) => entry.id === id);
  assert.ok(check, `missing check ${id}`);
  assert.equal(check.status, status, `${id} should be ${status}`);
}

async function runCheck(...args) {
  return execFileAsync(
    process.execPath,
    ['tools/k8s/media-proof/check-turn-signaling.mjs', ...args],
    {
      cwd: repoRoot,
    },
  );
}

async function runCheckFailure(...args) {
  try {
    await runCheck(...args);
  } catch (error) {
    return {
      code: error.code,
      stdout: error.stdout,
      stderr: error.stderr,
    };
  }

  assert.fail('expected check-turn-signaling to fail');
}
