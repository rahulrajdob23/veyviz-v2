import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import yaml from 'js-yaml';

import {
  EXPECTED_EXTERNAL_SOURCES,
  EXTERNAL_IMAGES,
  buildHelmImageValues,
} from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const REGISTRY = 'asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const externalBuild = yaml.load(
  fs.readFileSync(new URL('../../cloudbuild.external-images.yaml', import.meta.url), 'utf8'),
);
const chartValues = yaml.load(
  fs.readFileSync(new URL('../../deploy/helm/veyviz-hub/values.yaml', import.meta.url), 'utf8'),
);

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
  assert.equal(result.values.images['cloud-sdk'].repository, `${REGISTRY}/cloud-sdk`);
  assert.equal(
    result.values.images['redis-publisher-gateway'].repository,
    `${REGISTRY}/redis-publisher-gateway`,
  );
  assert.equal(result.values.images.keycloak.repository, `${REGISTRY}/keycloak`);
});

test('each first-party image carries the commit it was built from, per image', () => {
  const runRevision = 'a'.repeat(40);
  const carriedRevision = 'b'.repeat(40);
  const result = buildHelmImageValues({
    registry: REGISTRY,
    build: {
      id: 'this-run',
      substitutions: { _SOURCE_REVISION: runRevision },
      // A merged evidence file carries a per-image origin; a reused image keeps its OWN.
      imageOrigins: { web: { buildId: 'older-run', sourceRevision: carriedRevision } },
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
  assert.equal(result.values.images.web.sourceRevision, carriedRevision);
  assert.equal(result.values.images.web.originBuildId, 'older-run');
  assert.equal(result.values.images['iam-service'].sourceRevision, runRevision);
  assert.equal(result.values.images['iam-service'].originBuildId, 'this-run');
  // External mirrors are not built from this repository, so they claim no commit.
  assert.equal(result.values.images.mediamtx.sourceRevision, undefined);
  // A build with no revision at all must omit the key rather than write an empty claim.
  const unprovenanced = buildHelmImageValues({
    registry: REGISTRY,
    build: {
      results: { images: [{ name: `${REGISTRY}/web:release`, digest: DIGEST }] },
    },
    external: { images: {} },
  });
  assert.equal(unprovenanced.values.images.web.sourceRevision, undefined);
  assert.equal(unprovenanced.values.images.web.originBuildId, undefined);
});

test('covers every chart image with one first-party build or approved external mirror', () => {
  const chartImages = Object.keys(chartValues.images).sort();
  const generatedImages = new Set([...EXPECTED_IMAGES, ...EXTERNAL_IMAGES]);

  assert.deepEqual(
    chartImages.filter((image) => !generatedImages.has(image)),
    [],
  );
  assert.deepEqual(
    EXPECTED_IMAGES.filter((image) => EXTERNAL_IMAGES.includes(image)),
    [],
  );
  assert.equal(EXPECTED_IMAGES.includes('keycloak'), true);
  assert.equal(EXTERNAL_IMAGES.includes('keycloak'), false);
});

test('external mirror config matches the approved source map', () => {
  const expectedOutputs = EXTERNAL_IMAGES.map((image) => `\${_REGISTRY}/${image}:\${_MIRROR_TAG}`);

  assert.deepEqual(externalBuild.images.sort(), expectedOutputs.sort());
  assert.deepEqual(
    externalBuild.steps.map((step) => step.id).sort(),
    [
      ...EXTERNAL_IMAGES.flatMap((image) => [`pull-${image}`, `tag-${image}`]),
      'verify-release-provenance',
    ].sort(),
  );

  for (const image of EXTERNAL_IMAGES) {
    const source = EXPECTED_EXTERNAL_SOURCES.get(image);
    assert.match(source, /@sha256:[a-f0-9]{64}$/);
    assert.deepEqual(externalBuild.steps.find((step) => step.id === `pull-${image}`).args, [
      'pull',
      '--platform=linux/amd64',
      source,
    ]);
    assert.deepEqual(externalBuild.steps.find((step) => step.id === `tag-${image}`).args, [
      'tag',
      source,
      `\${_REGISTRY}/${image}:\${_MIRROR_TAG}`,
    ]);
  }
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
