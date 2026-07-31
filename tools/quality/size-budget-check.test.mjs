import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_BASELINE_PATH,
  applyBaselineUpdate,
  directoryBytes,
  evaluate,
  resolveImageRef,
  runCheck,
} from './size-budget-check.mjs';

const silent = { log() {}, error() {} };

function tempRoot(bundleBytes, baselineBytes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-budget-'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'main.js'), 'x'.repeat(bundleBytes));
  fs.writeFileSync(
    path.join(root, 'baseline.json'),
    JSON.stringify({
      unit: 'bytes',
      tolerancePercent: 5,
      artifacts: [
        { id: 'bundle:demo', kind: 'bundle', label: 'demo-service', path: 'dist', baselineBytes },
      ],
    }),
  );
  return root;
}

test('a planted bundle regression fails and names service, baseline, new value and percent over', () => {
  const root = tempRoot(13_000, 10_000);
  const messages = [];
  const exitCode = runCheck(['--baseline=baseline.json'], {
    root,
    log: { log: (m) => messages.push(m), error: (m) => messages.push(m) },
  });

  assert.equal(exitCode, 1);
  const failure = messages.find((m) => m.startsWith('[FAIL]'));
  assert.ok(failure, `expected a FAIL row, got:\n${messages.join('\n')}`);
  assert.match(failure, /demo-service \(bundle\)/);
  assert.match(failure, /baseline 0\.01 MB/);
  assert.match(failure, /now 0\.01 MB/);
  assert.match(failure, /30\.0% over baseline/);
  assert.match(failure, /budget allows \+5\.0%/);
});

test('a bundle at its baseline passes, and so does one inside the tolerance band', () => {
  const atBaseline = { root: tempRoot(10_000, 10_000), log: silent };
  const insideTolerance = { root: tempRoot(10_400, 10_000), log: silent };
  assert.equal(runCheck(['--baseline=baseline.json'], atBaseline), 0);
  assert.equal(runCheck(['--baseline=baseline.json'], insideTolerance), 0);
});

test('an artifact that was never built is skipped, not failed', () => {
  const root = tempRoot(10_000, 10_000);
  fs.rmSync(path.join(root, 'dist'), { recursive: true });
  const messages = [];
  const exitCode = runCheck(['--baseline=baseline.json'], {
    root,
    log: { log: (m) => messages.push(m), error: (m) => messages.push(m) },
  });

  assert.equal(exitCode, 0);
  assert.ok(messages.some((m) => m.startsWith('[SKIPPED] bundle:demo')));
});

test('--strict fails when nothing at all could be measured', () => {
  const root = tempRoot(10_000, 10_000);
  fs.rmSync(path.join(root, 'dist'), { recursive: true });
  assert.equal(runCheck(['--baseline=baseline.json', '--strict'], { root, log: silent }), 1);
});

test('a measurement with no committed baseline is reported, not failed', () => {
  const root = tempRoot(10_000, null);
  const messages = [];
  assert.equal(
    runCheck(['--baseline=baseline.json'], {
      root,
      log: { log: (m) => messages.push(m), error: (m) => messages.push(m) },
    }),
    0,
  );
  assert.ok(messages.some((m) => m.startsWith('[UNRECORDED] bundle:demo')));
});

test('--update-baseline rewrites the committed file so the increase is reviewable', () => {
  const root = tempRoot(13_000, 10_000);
  const update = ['--baseline=baseline.json', '--update-baseline'];
  assert.equal(runCheck(update, { root, log: silent }), 0);

  const updated = JSON.parse(fs.readFileSync(path.join(root, 'baseline.json'), 'utf8'));
  assert.equal(updated.artifacts[0].baselineBytes, 13_000);
  assert.equal(updated.artifacts[0].measured, true);
  assert.match(updated.artifacts[0].measuredAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(runCheck(['--baseline=baseline.json'], { root, log: silent }), 0);
});

test('applyBaselineUpdate leaves an unmeasured artifact untouched', () => {
  const baseline = {
    artifacts: [{ id: 'image:x', kind: 'image', label: 'x', baselineBytes: null, measured: false }],
  };
  const updated = applyBaselineUpdate(baseline, [{ id: 'image:x', observed: null }]);
  assert.deepEqual(updated.artifacts[0], baseline.artifacts[0]);
});

test('directoryBytes sums a tree and returns null for a missing path', () => {
  const root = tempRoot(2_000, 10_000);
  fs.mkdirSync(path.join(root, 'dist', 'nested'));
  fs.writeFileSync(path.join(root, 'dist', 'nested', 'chunk.js'), 'y'.repeat(500));
  assert.equal(directoryBytes(path.join(root, 'dist')), 2_500);
  assert.equal(directoryBytes(path.join(root, 'nope')), null);

  // A build that ran and emitted nothing must be distinguishable from a healthy
  // one. The size-guardrails workflow rejects a measured bundle on this being 0,
  // so it is 0 and not null on purpose.
  fs.mkdirSync(path.join(root, 'emptied'));
  assert.equal(directoryBytes(path.join(root, 'emptied')), 0);
});

test('image refs assume no GCP project and honour the repo/tag overrides', () => {
  const entry = { imageName: 'alerts-service' };
  assert.equal(resolveImageRef(entry, {}), 'local/veyviz/alerts-service:ci');
  assert.equal(
    resolveImageRef(entry, { SIZE_BUDGET_IMAGE_REPO: 'reg/x', SIZE_BUDGET_IMAGE_TAG: 'abc' }),
    'reg/x/alerts-service:abc',
  );
});

test('the committed baseline is well formed and honest about what was measured', () => {
  const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE_PATH, 'utf8'));
  assert.ok(baseline.artifacts.length > 0);

  const ids = new Set();
  for (const entry of baseline.artifacts) {
    assert.ok(!ids.has(entry.id), `duplicate artifact id ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.label, `missing label on ${entry.id}`);
    assert.ok(entry.kind === 'image' || entry.kind === 'bundle', `bad kind on ${entry.id}`);
    if (entry.kind === 'image') assert.ok(entry.imageName, `missing imageName on ${entry.id}`);
    if (entry.kind === 'bundle') assert.ok(entry.path, `missing path on ${entry.id}`);
    if (entry.measured !== true) {
      assert.equal(
        entry.baselineBytes,
        null,
        `${entry.id} carries a number without measured:true — an estimate must never be committed as a measurement`,
      );
    }
  }

  // Placeholders must not silently become a gate that always passes.
  const { rows } = evaluate(baseline, Object.fromEntries(baseline.artifacts.map((a) => [a.id, 1])));
  assert.ok(rows.every((row) => row.status !== 'pass' || row.measured === true));
});
