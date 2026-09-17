import assert from 'node:assert/strict';
import test from 'node:test';

import { mergeFirstPartyBuildEvidence, parseArgs } from './merge-first-party-build-evidence.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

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
