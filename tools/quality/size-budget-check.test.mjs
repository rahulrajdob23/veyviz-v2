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

// A baseline mixing a locally measurable bundle with two images no host here can reach,
// which is the shape the Cloud Build recipe feeds --observations.
function observationsRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-budget-obs-'));
  fs.writeFileSync(
    path.join(root, 'baseline.json'),
    JSON.stringify({
      unit: 'bytes',
      tolerancePercent: 5,
      artifacts: [
        { id: 'bundle:demo', kind: 'bundle', label: 'demo', path: 'dist', baselineBytes: null },
        {
          id: 'image:alerts-service',
          kind: 'image',
          label: 'a',
          imageName: 'a',
          baselineBytes: null,
        },
        { id: 'image:api-gateway', kind: 'image', label: 'b', imageName: 'b', baselineBytes: null },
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

// The whole point of the gate. One measurable artifact used to satisfy --strict while
// every other recorded budget went SKIPPED, which prints as a pass.
test('--strict fails when a recorded budget went unmeasured, even if another one did not', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-budget-strict-'));
  fs.mkdirSync(path.join(root, 'built'));
  fs.writeFileSync(path.join(root, 'built', 'main.js'), 'x'.repeat(10_000));
  fs.writeFileSync(
    path.join(root, 'baseline.json'),
    JSON.stringify({
      unit: 'bytes',
      tolerancePercent: 5,
      artifacts: [
        {
          id: 'bundle:built',
          kind: 'bundle',
          label: 'built',
          path: 'built',
          baselineBytes: 10_000,
          measured: true,
        },
        {
          id: 'bundle:missing',
          kind: 'bundle',
          label: 'missing',
          path: 'missing',
          baselineBytes: 10_000,
          measured: true,
        },
      ],
    }),
  );

  const messages = [];
  const log = { log: (m) => messages.push(m), error: (m) => messages.push(m) };
  assert.equal(runCheck(['--baseline=baseline.json', '--strict'], { root, log }), 1);
  assert.ok(
    messages.some((m) => m.includes('bundle:missing')),
    `expected the unmeasured budget to be named, got:\n${messages.join('\n')}`,
  );

  // Without --strict the same run still reports honestly and still exits 0, so a
  // developer checkout with no builds is not turned into a red gate.
  assert.equal(runCheck(['--baseline=baseline.json'], { root, log: silent }), 0);
});

// An empty directory measures 0 bytes, which read as a 100% saving and printed PASS.
test('a build that emitted nothing fails instead of passing at -100%', () => {
  const root = tempRoot(10_000, 10_000);
  fs.rmSync(path.join(root, 'dist', 'main.js'));

  const messages = [];
  const exitCode = runCheck(['--baseline=baseline.json'], {
    root,
    log: { log: (m) => messages.push(m), error: (m) => messages.push(m) },
  });

  assert.equal(exitCode, 1);
  assert.ok(
    messages.some((m) => m.startsWith('[EMPTY] bundle:demo')),
    `expected an EMPTY row, got:\n${messages.join('\n')}`,
  );
  assert.ok(messages.some((m) => /measured 0 bytes/.test(m)));
});

// The image job has no bundles and the bundle job has no Docker daemon. --kind lets a
// run own one half honestly instead of --strict failing it for the other half's work.
test('--kind scopes a strict run to one half without letting anything inside it slip', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-budget-kind-'));
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'main.js'), 'x'.repeat(10_000));
  fs.writeFileSync(
    path.join(root, 'baseline.json'),
    JSON.stringify({
      unit: 'bytes',
      tolerancePercent: 5,
      artifacts: [
        {
          id: 'bundle:demo',
          kind: 'bundle',
          label: 'demo',
          path: 'dist',
          baselineBytes: 10_000,
          measured: true,
        },
        {
          id: 'image:alerts-service',
          kind: 'image',
          label: 'a',
          imageName: 'a',
          baselineBytes: 120_000_000,
          measured: true,
        },
      ],
    }),
  );

  // Unscoped, the unmeasurable image is a recorded budget nothing measured: a breach.
  assert.equal(runCheck(['--baseline=baseline.json', '--strict'], { root, log: silent }), 1);
  // Scoped to the half this run built, it passes.
  assert.equal(
    runCheck(['--baseline=baseline.json', '--kind=bundle', '--strict'], { root, log: silent }),
    0,
  );
  // Scoping to the other half does not excuse it.
  assert.equal(
    runCheck(['--baseline=baseline.json', '--kind=image', '--strict'], { root, log: silent }),
    1,
  );
  assert.throws(
    () => runCheck(['--baseline=baseline.json', '--kind=images'], { root, log: silent }),
    /--kind must be "image" or "bundle"/,
  );

  // A scoped --update-baseline must not drop the other half out of the file.
  assert.equal(
    runCheck(['--baseline=baseline.json', '--kind=bundle', '--update-baseline'], {
      root,
      log: silent,
    }),
    0,
  );
  const updated = JSON.parse(fs.readFileSync(path.join(root, 'baseline.json'), 'utf8'));
  assert.equal(updated.artifacts.length, 2);
  assert.equal(updated.artifacts[1].id, 'image:alerts-service');
  assert.equal(updated.artifacts[1].baselineBytes, 120_000_000);
});

test('--update-baseline never records a 0-byte build as a budget', () => {
  const root = tempRoot(10_000, null);
  fs.rmSync(path.join(root, 'dist', 'main.js'));

  assert.equal(
    runCheck(['--baseline=baseline.json', '--update-baseline'], { root, log: silent }),
    0,
  );
  const updated = JSON.parse(fs.readFileSync(path.join(root, 'baseline.json'), 'utf8'));
  assert.equal(updated.artifacts[0].baselineBytes, null);
  assert.notEqual(updated.artifacts[0].measured, true);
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

test('--observations supplies image sizes measured on a host this process cannot reach', () => {
  const root = tempRoot(10_000, 10_000);
  fs.writeFileSync(
    path.join(root, 'baseline.json'),
    JSON.stringify({
      unit: 'bytes',
      tolerancePercent: 5,
      artifacts: [
        {
          id: 'image:alerts-service',
          kind: 'image',
          label: 'a',
          imageName: 'a',
          baselineBytes: null,
        },
        { id: 'image:api-gateway', kind: 'image', label: 'b', imageName: 'b', baselineBytes: null },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(root, 'sizes.json'),
    JSON.stringify({ 'image:alerts-service': 120_000_000 }),
  );

  const messages = [];
  const exitCode = runCheck(
    [
      '--baseline=baseline.json',
      '--observations=sizes.json',
      '--partial-observations',
      '--update-baseline',
    ],
    { root, log: { log: (m) => messages.push(m), error: (m) => messages.push(m) } },
  );

  assert.equal(exitCode, 0);
  const updated = JSON.parse(fs.readFileSync(path.join(root, 'baseline.json'), 'utf8'));
  assert.equal(updated.artifacts[0].baselineBytes, 120_000_000);
  assert.equal(updated.artifacts[0].measured, true);
  // An image absent from the observations file stays unrecorded rather than
  // inheriting a number from a sibling.
  assert.equal(updated.artifacts[1].baselineBytes, null);
  assert.ok(messages.some((m) => m.startsWith('[SKIPPED] image:api-gateway')));
});

// Every one of these used to fall through to null, which evaluate() reports as
// "not built in this checkout" — a PASS. A bad observations file must stop the build.
test('a malformed observations file stops the build instead of reading as "not built"', () => {
  const cases = [
    ['not an object', '42', /must hold a JSON object/],
    ['an array', '[120000000]', /must hold a JSON object/],
    ['null', 'null', /must hold a JSON object/],
    ['an unknown id', '{"alerts-service":120000000}', /not an artifact id in the baseline/],
    ['a bundle id', '{"bundle:demo":9000}', /may only supply image sizes/],
    ['zero bytes', '{"image:alerts-service":0}', /expected a positive whole number/],
    ['negative bytes', '{"image:alerts-service":-1}', /expected a positive whole number/],
    ['a string', '{"image:alerts-service":"120000000"}', /expected a positive whole number/],
    ['a boolean', '{"image:alerts-service":true}', /expected a positive whole number/],
    ['null bytes', '{"image:alerts-service":null}', /expected a positive whole number/],
    ['a fraction', '{"image:alerts-service":1.5}', /expected a positive whole number/],
    ['infinity', '{"image:alerts-service":1e999}', /expected a positive whole number/],
  ];

  for (const [label, body, expected] of cases) {
    const root = observationsRoot();
    fs.writeFileSync(path.join(root, 'sizes.json'), body);
    assert.throws(
      () =>
        runCheck(['--baseline=baseline.json', '--observations=sizes.json'], { root, log: silent }),
      expected,
      `${label} was accepted`,
    );
  }
});

test('an image missing from the observations file fails unless a partial run is asked for', () => {
  const root = observationsRoot();
  fs.writeFileSync(
    path.join(root, 'sizes.json'),
    JSON.stringify({ 'image:alerts-service': 1_000 }),
  );
  const args = ['--baseline=baseline.json', '--observations=sizes.json'];

  assert.throws(
    () => runCheck(args, { root, log: silent }),
    /missing 1 image\(s\): image:api-gateway/,
  );
  assert.equal(runCheck([...args, '--partial-observations'], { root, log: silent }), 0);
});

test('--observations= with no path is rejected rather than silently ignored', () => {
  const root = observationsRoot();
  assert.throws(
    () => runCheck(['--baseline=baseline.json', '--observations='], { root, log: silent }),
    /--observations= was given no path/,
  );
});

test('--strict --update-baseline refuses to record a run that measured nothing', () => {
  const root = tempRoot(10_000, 10_000);
  fs.rmSync(path.join(root, 'dist'), { recursive: true });
  const before = fs.readFileSync(path.join(root, 'baseline.json'), 'utf8');

  assert.equal(
    runCheck(['--baseline=baseline.json', '--strict', '--update-baseline'], { root, log: silent }),
    1,
  );
  assert.equal(fs.readFileSync(path.join(root, 'baseline.json'), 'utf8'), before);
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
    if (entry.kind === 'image') {
      assert.ok(entry.imageName, `missing imageName on ${entry.id}`);
      // The image job builds from this path. A renamed or deleted Dockerfile should
      // fail here in a second, not forty minutes into a CI run.
      assert.ok(entry.dockerfile, `missing dockerfile on ${entry.id}`);
      assert.ok(
        fs.existsSync(entry.dockerfile),
        `${entry.id} points at a missing ${entry.dockerfile}`,
      );
    }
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
