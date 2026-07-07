import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EXPECTED_EXTERNAL_SOURCES,
  EXTERNAL_IMAGES,
  buildHelmImageValues,
} from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const REGISTRY = 'asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz';
const DIGEST = `sha256:${'a'.repeat(64)}`;

test('generates Helm image values from Cloud Build and external mirror evidence', () => {
  const result = buildHelmImageValues({
    registry: REGISTRY,
    build: {
      results: {
        images: EXPECTED_IMAGES.map((image) => ({
          name: `${REGISTRY}/${image}:release`,
          digest: DIGEST,
        })),
      },
    },
    external: {
      images: Object.fromEntries(
        EXTERNAL_IMAGES.map((image) => [
          image,
          {
            repository: `${REGISTRY}/${image}`,
            digest: DIGEST,
            source: EXPECTED_EXTERNAL_SOURCES.get(image),
          },
        ]),
      ),
    },
  });

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.values.imagePolicy.requireDigestImages, true);
  assert.equal(result.values.images.web.repository, `${REGISTRY}/web`);
  assert.equal(result.values.images.web.digest, DIGEST);
  assert.equal(result.values.images.mediamtx.repository, `${REGISTRY}/mediamtx`);
});

test('rejects missing, non-digest, and upstream external image evidence', () => {
  const result = buildHelmImageValues({
    registry: REGISTRY,
    build: {
      results: {
        images: [
          {
            name: `${REGISTRY}/web:release`,
            digest: 'sha256:not-a-real-digest',
          },
        ],
      },
    },
    external: {
      images: {
        mediamtx: {
          repository: 'docker.io/bluenviron/mediamtx',
          digest: DIGEST,
        },
      },
    },
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /missing Cloud Build digest for alerts-service/);
  assert.match(result.issues.join('\n'), /invalid sha256 digest for web/);
  assert.match(
    result.issues.join('\n'),
    /production image mediamtx must use mirrored Artifact Registry/,
  );
  assert.match(result.issues.join('\n'), /external image mediamtx must mirror approved source/);
});
