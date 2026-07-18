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
      out: 'out.json',
      errors: [],
    },
  );
});
