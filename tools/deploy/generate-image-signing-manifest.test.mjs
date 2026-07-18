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
