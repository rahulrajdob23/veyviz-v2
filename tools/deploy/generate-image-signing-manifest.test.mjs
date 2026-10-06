import assert from 'node:assert/strict';
import test from 'node:test';

import { EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES } from './generate-helm-image-values.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const registry = 'asia-south1-docker.pkg.dev/veyviz-product/veyviz';
const digest = `sha256:${'a'.repeat(64)}`;

test('creates one signing record for every first-party and mirrored support image', () => {
  const result = buildImageSigningManifest({
    firstPartyBuild: {
      id: 'first-party-build',
      results: {
        images: EXPECTED_IMAGES.map((key) => ({ name: `${registry}/${key}:release`, digest })),
      },
    },
    externalBuild: { id: 'external-build' },
    externalEvidence: {
      images: Object.fromEntries(
        EXTERNAL_IMAGES.map((key) => [
          key,
          {
            repository: `${registry}/${key}`,
            digest,
          },
        ]),
      ),
    },
  });

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.records.length, EXPECTED_IMAGES.length + EXTERNAL_IMAGES.length);
  assert.equal(result.records.find((entry) => entry.key === 'web').classification, 'first-party');
  assert.equal(
    result.records.find((entry) => entry.key === 'tailscale-proxy').mirroredSource,
    EXPECTED_EXTERNAL_SOURCES.get('tailscale-proxy'),
  );
  assert.ok(result.records.every((entry) => entry.imageRef.endsWith(`@${digest}`)));
});

test('fails closed when build ids or an image digest are missing', () => {
  const result = buildImageSigningManifest({
    firstPartyBuild: { results: { images: [] } },
    externalBuild: {},
    externalEvidence: { images: {} },
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /missing first-party digest for web/);
  assert.match(result.issues.join('\n'), /missing mirrored support digest for tailscale-proxy/);
  assert.match(result.issues.join('\n'), /Cloud Build id is missing/);
});

test('uses per-image Cloud Build origins for merged release evidence', () => {
  const imageOrigins = Object.fromEntries(
    EXPECTED_IMAGES.map((key) => [
      key,
      {
        buildId: key === 'iam-service' ? 'narrow-build' : 'base-build',
        sourceRevision: key === 'iam-service' ? 'new-revision' : 'base-revision',
        releaseConfigDigest: 'sha256:config',
      },
    ]),
  );
  const result = buildImageSigningManifest({
    firstPartyBuild: {
      imageOrigins,
      results: {
        images: EXPECTED_IMAGES.map((key) => ({ name: `${registry}/${key}:release`, digest })),
      },
    },
    externalBuild: { id: 'external-build' },
    externalEvidence: {
      images: Object.fromEntries(
        EXTERNAL_IMAGES.map((key) => [key, { repository: `${registry}/${key}`, digest }]),
      ),
    },
  });

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(
    result.records.find((entry) => entry.key === 'iam-service').originBuildId,
    'narrow-build',
  );
  assert.equal(result.records.find((entry) => entry.key === 'web').originBuildId, 'base-build');
  assert.equal(
    result.records.find((entry) => entry.key === 'iam-service').sourceRevision,
    'new-revision',
  );
});

test('retains reviewed mirrored source revisions across signing and Runtime regeneration', () => {
  const sourceRevision = 'b275164d7d41117ce8c6681eca31cb682ec16dee';
  const inputs = {
    firstPartyBuild: {
      id: 'fresh-first-party-build',
      results: { images: EXPECTED_IMAGES.map((key) => ({ name: `${registry}/${key}:release`, digest })) },
    },
    externalBuild: { id: 'fresh-external-build' },
    externalEvidence: {
      images: Object.fromEntries(EXTERNAL_IMAGES.map((key) => [key, {
        repository: `${registry}/${key}`, digest,
        ...(key === 'tailscale-proxy' ? { originBuildId: 'retained-external-build', sourceRevision } : {}),
      }])),
    },
  };
  const signed = buildImageSigningManifest(inputs);
  assert.equal(signed.valid, true, signed.issues.join('\n'));
  assert.deepEqual(buildImageSigningManifest(structuredClone(inputs)), signed);
  assert.deepEqual(signed.records.find((entry) => entry.key === 'tailscale-proxy'), {
    key: 'tailscale-proxy', imageRef: `${registry}/tailscale-proxy@${digest}`,
    classification: 'mirrored-support', originBuildId: 'retained-external-build', sourceRevision,
    mirroredSource: EXPECTED_EXTERNAL_SOURCES.get('tailscale-proxy'),
  });
  assert.equal(Object.hasOwn(signed.records.find((entry) => entry.key === 'mongodb'), 'sourceRevision'), false);
  for (const invalid of ['', null, 'HEAD', `${sourceRevision}0`, sourceRevision.toUpperCase()]) {
    inputs.externalEvidence.images['tailscale-proxy'].sourceRevision = invalid;
    const refused = buildImageSigningManifest(inputs);
    assert.equal(refused.valid, false);
    assert.match(refused.issues.join('\n'), /invalid mirrored support source revision for tailscale-proxy/);
  }
});
