import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { mergeFirstPartyBuildEvidence, mergeSelectedFirstPartyBuildEvidence, parseArgs } from './merge-first-party-build-evidence.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const REGISTRY = 'asia-south1-docker.pkg.dev/veyviz-product/veyviz';

function build(id, keys, digest, revision = '1'.repeat(40)) {
  return {
    id,
    status: 'SUCCESS',
    substitutions: {
      _SOURCE_REVISION: revision,
      _RELEASE_CONFIG_DIGEST: `sha256:${'c'.repeat(64)}`,
    },
    results: {
      images: keys.map((key) => ({ name: `${REGISTRY}/${key}:release`, digest })),
    },
  };
}

test('merges narrow image results while preserving each image build origin', () => {
  const narrowKeys = ['iam-service', 'mobile-experience-service'];
  const base = build(
    'base-build',
    EXPECTED_IMAGES.filter((key) => !narrowKeys.includes(key)),
    DIGEST_A,
  );
  const narrow = build('iam-build', narrowKeys, DIGEST_B, '2'.repeat(40));
  const result = mergeFirstPartyBuildEvidence({ base, narrowBuilds: [narrow] });

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.evidence.results.images.length, EXPECTED_IMAGES.length);
  assert.equal(
    result.evidence.results.images.find((entry) => entry.name.includes('/iam-service:')).digest,
    DIGEST_B,
  );
  assert.equal(result.evidence.imageOrigins['iam-service'].buildId, 'iam-build');
  assert.equal(result.evidence.imageOrigins['api-gateway'].buildId, 'base-build');
  assert.equal(result.evidence.imageOrigins['iam-service'].sourceRevision, '2'.repeat(40));
});

test('rejects incomplete base and unproven narrow evidence', () => {
  const base = build('base-build', ['web'], DIGEST_A);
  const narrow = build('', ['iam-service'], 'mutable');
  delete narrow.substitutions._SOURCE_REVISION;
  const result = mergeFirstPartyBuildEvidence({ base, narrowBuilds: [narrow] });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /merged evidence is missing api-gateway/);
  assert.match(result.issues.join('\n'), /narrow\[0\] Cloud Build id is missing/);
  assert.match(result.issues.join('\n'), /narrow\[0\] source revision is missing/);
  assert.match(result.issues.join('\n'), /invalid digest for iam-service/);
});

test('parses repeatable narrow evidence inputs', () => {
  assert.deepEqual(
    parseArgs([
      '--base',
      'base.json',
      '--narrow',
      'a.json',
      '--narrow',
      'b.json',
      '--out',
      'out.json',
    ]),
    {
      base: 'base.json',
      narrow: ['a.json', 'b.json'],
      reuse: '',
      registry: '',
      out: 'out.json',
      selection: '',
      selectionSha: '',
      errors: [],
    },
  );
});

test('a build-set plan can supply the floor instead of a base build', () => {
  assert.deepEqual(
    parseArgs(['--reuse', 'plan.json', '--narrow', 'a.json', '--out', 'out.json']).errors,
    [],
  );
  assert.deepEqual(parseArgs(['--narrow', 'a.json', '--out', 'out.json']).errors, [
    '--base or --reuse is required',
  ]);
});

test('reused digests fill the images this run did not build, and keep their own commit', () => {
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const built = 'alerts-service';
  const narrow = {
    id: 'narrow-build',
    status: 'SUCCESS',
    substitutions: {
      _SOURCE_REVISION: 'f'.repeat(40),
      _RELEASE_CONFIG_DIGEST: `sha256:${'e'.repeat(64)}`,
    },
    results: {
      images: [{ name: `${registry}/${built}:tag`, digest: `sha256:${'1'.repeat(64)}` }],
    },
  };
  const reuse = EXPECTED_IMAGES.filter((key) => key !== built).map((key) => ({
    image: key,
    repository: `${registry}/${key}`,
    digest: `sha256:${'2'.repeat(64)}`,
    from: 'd'.repeat(40),
    originBuildId: 'older-build',
  }));

  // The built image is listed in BOTH lists. A plan should never emit that, but the merge is
  // what decides which digest ships, so it must prefer what this run actually built rather
  // than the digest it just replaced - and nothing else in the suite creates the collision.
  reuse.push({
    image: built,
    repository: `${registry}/${built}`,
    digest: `sha256:${'9'.repeat(64)}`,
    from: 'd'.repeat(40),
    originBuildId: 'older-build',
  });

  const result = mergeFirstPartyBuildEvidence({ narrowBuilds: [narrow], reuse, registry });
  assert.deepEqual(result.issues, []);
  assert.equal(result.valid, true);
  assert.equal(
    result.evidence.results.images.find((entry) => entry.name.includes(`/${built}:`)).digest,
    `sha256:${'1'.repeat(64)}`,
    'the built digest must win over the reused one',
  );
  assert.equal(result.evidence.imageOrigins[built].buildId, 'narrow-build');
  assert.equal(result.evidence.results.images.length, EXPECTED_IMAGES.length);
  assert.equal(result.evidence.imageOrigins[built].sourceRevision, 'f'.repeat(40));
  assert.equal(result.evidence.imageOrigins.web.sourceRevision, 'd'.repeat(40));
  assert.equal(result.evidence.imageOrigins.web.buildId, 'older-build');
  assert.equal(result.evidence.id, 'narrow-build');
});

test('a reused digest without provenance, off-registry, or unknown is refused', () => {
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const digest = `sha256:${'2'.repeat(64)}`;
  const issues = mergeFirstPartyBuildEvidence({
    narrowBuilds: [],
    registry,
    reuse: [
      { image: 'web', repository: `${registry}/web`, digest, from: 'not-a-commit' },
      {
        image: 'iam-service',
        repository: 'docker.io/veyviz/iam-service',
        digest,
        from: 'd'.repeat(40),
      },
      { image: 'not-an-image', repository: `${registry}/x`, digest, from: 'd'.repeat(40) },
      {
        image: 'legal-service',
        repository: `${registry}/legal-service`,
        digest: 'sha256:nope',
        from: 'd'.repeat(40),
      },
    ],
  }).issues;
  assert.ok(issues.some((issue) => /reuse image web carries no source revision/u.test(issue)));
  assert.ok(
    issues.some((issue) => /reuse image iam-service is outside the release registry/u.test(issue)),
  );
  assert.ok(
    issues.some((issue) => /reuse contains unexpected first-party image not-an-image/u.test(issue)),
  );
  assert.ok(issues.some((issue) => /reuse contains invalid digest for legal-service/u.test(issue)));
});

function selectionFixture() {
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const native = build('actual-new-build', EXPECTED_IMAGES, DIGEST_B, '2'.repeat(40));
  native.results.images.forEach(entry => { entry.name = entry.name.replace(REGISTRY, registry); });
  const inventory = { revision: 139, images: Object.fromEntries([...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].map(key => [key, {
    repository: `${registry}/${key}`, digest: DIGEST_A,
    ...(EXPECTED_IMAGES.includes(key) ? { originBuildId: 'actual-retained-build', sourceRevision: '1'.repeat(40) } : {}),
  }])) };
  const now = Date.now(), snapshot = {
    capturedUtc: new Date(now - 1000).toISOString(), namespace: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    helm: { revision: 139, status: 'deployed' },
    workloads: [{ containers: [{ image: `${registry}/web@${DIGEST_A}` }] }],
  };
  const bytes = value => Buffer.from(JSON.stringify(value)), nativeBytes = bytes(native), inventoryBytes = bytes(inventory), snapshotBytes = bytes(snapshot);
  const pin = (path, value) => ({ path, sha256: createHash('sha256').update(value).digest('hex') });
  return { selection: {
    schemaVersion: 1, rootReviewed: true, authorizedBy: 'root', project: 'veyviz-staging',
    selectedKeys: ['iam-service', 'tenancy-service', 'web'],
    nativeBuild: pin('native.json', nativeBytes), liveInventory: pin('inventory.json', inventoryBytes), liveSnapshot: pin('snapshot.json', snapshotBytes),
  }, nativeBytes, inventoryBytes, snapshotBytes, now };
}

test('reviewed subset changes only selected images and keeps actual native/retained origins', () => {
  const input = selectionFixture(), before = Buffer.from(input.nativeBytes);
  const result = mergeSelectedFirstPartyBuildEvidence(input);
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.evidence.results.images.length, EXPECTED_IMAGES.length);
  for (const entry of result.evidence.results.images) {
    const key = entry.name.split('/').at(-1).split(':')[0];
    const selected = input.selection.selectedKeys.includes(key), origin = result.evidence.imageOrigins[key];
    assert.equal(entry.digest, selected ? DIGEST_B : DIGEST_A);
    assert.equal(origin.buildId, selected ? 'actual-new-build' : 'actual-retained-build');
    assert.equal(origin.sourceRevision, (selected ? '2' : '1').repeat(40));
    assert.equal(origin.releaseConfigDigest, selected ? `sha256:${'c'.repeat(64)}` : '');
  }
  assert.deepEqual(input.nativeBytes, before);
  assert.deepEqual(result.evidence.reviewedSelection, input.selection);
});

test('selection refuses unreviewed, duplicate, external, absent and unbound native inputs', () => {
  for (const mutate of [
    input => { input.selection.rootReviewed = false; },
    input => { input.selection.selectedKeys.push('web'); },
    input => { input.selection.selectedKeys = ['clamav']; },
    input => { input.nativeBytes = Buffer.from('{}'); },
    input => { input.selection.nativeBuild.sha256 = '0'.repeat(64); },
    input => {
      const native = JSON.parse(input.nativeBytes); native.status = 'FAILURE';
      input.nativeBytes = Buffer.from(JSON.stringify(native)); input.selection.nativeBuild.sha256 = createHash('sha256').update(input.nativeBytes).digest('hex');
    },
    input => {
      const native = JSON.parse(input.nativeBytes); native.results.images = native.results.images.filter(entry => !entry.name.includes('/web:'));
      input.nativeBytes = Buffer.from(JSON.stringify(native)); input.selection.nativeBuild.sha256 = createHash('sha256').update(input.nativeBytes).digest('hex');
    },
  ]) { const input = selectionFixture(); mutate(input); assert.equal(mergeSelectedFirstPartyBuildEvidence(input).valid, false); }
});

test('selection refuses stale, partial, unsettled, mismatched and originless live baselines', () => {
  for (const mutate of [
    (inventory, snapshot) => { snapshot.capturedUtc = new Date(0).toISOString(); },
    (inventory, snapshot) => { snapshot.capturedUtc = new Date(Date.now() + 60000).toISOString(); },
    inventory => { delete inventory.images.clamav; },
    (inventory, snapshot) => { snapshot.helm.status = 'pending-upgrade'; },
    (inventory, snapshot) => { snapshot.helm.revision++; },
    (inventory, snapshot) => { snapshot.workloads[0].containers[0].image = snapshot.workloads[0].containers[0].image.replace(DIGEST_A, DIGEST_B); },
    inventory => { delete inventory.images['api-gateway'].originBuildId; },
    inventory => { delete inventory.images['api-gateway'].sourceRevision; },
  ]) {
    const input = selectionFixture(), inventory = JSON.parse(input.inventoryBytes), snapshot = JSON.parse(input.snapshotBytes);
    mutate(inventory, snapshot); input.inventoryBytes = Buffer.from(JSON.stringify(inventory)); input.snapshotBytes = Buffer.from(JSON.stringify(snapshot));
    input.selection.liveInventory.sha256 = createHash('sha256').update(input.inventoryBytes).digest('hex');
    input.selection.liveSnapshot.sha256 = createHash('sha256').update(input.snapshotBytes).digest('hex');
    assert.equal(mergeSelectedFirstPartyBuildEvidence(input).valid, false);
  }
});

test('selected CLI inputs require a pinned review and cannot mix ordinary merge inputs', () => {
  assert.deepEqual(parseArgs(['--selection', 'review.json', '--selection-sha', 'a'.repeat(64), '--out', 'derived.json']).errors, []);
  assert.match(parseArgs(['--selection', 'review.json', '--out', 'derived.json']).errors.join('\n'), /selection-sha is required/u);
  assert.match(parseArgs(['--selection', 'review.json', '--selection-sha', 'a'.repeat(64), '--narrow', 'native.json', '--out', 'derived.json']).errors.join('\n'), /cannot mix/u);
});

test('actual selected CLI writes a derivative once and never overwrites the native evidence', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-selected-merge-'));
  try {
    const input = selectionFixture(), before = Buffer.from(input.nativeBytes);
    for (const [pin, bytes] of [[input.selection.nativeBuild, input.nativeBytes], [input.selection.liveInventory, input.inventoryBytes], [input.selection.liveSnapshot, input.snapshotBytes]]) {
      pin.path = path.join(directory, pin.path); fs.writeFileSync(pin.path, bytes);
    }
    const selection = path.join(directory, 'selection.json'), output = path.join(directory, 'effective.json');
    fs.writeFileSync(selection, JSON.stringify(input.selection));
    const sha = createHash('sha256').update(fs.readFileSync(selection)).digest('hex');
    const run = destination => spawnSync(process.execPath, ['--max-old-space-size=64', 'tools/deploy/merge-first-party-build-evidence.mjs', '--selection', selection, '--selection-sha', sha, '--out', destination], { encoding: 'utf8', windowsHide: true });
    assert.equal(run(output).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(output)).imageOrigins['api-gateway'].buildId, 'actual-retained-build');
    assert.equal(run(input.selection.nativeBuild.path).status, 1);
    assert.deepEqual(fs.readFileSync(input.selection.nativeBuild.path), before);
    assert.equal(run(output).status, 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
