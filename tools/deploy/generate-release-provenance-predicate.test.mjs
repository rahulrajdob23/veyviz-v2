import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildReleaseProvenancePredicate,
  parseImageDigestRef,
} from './generate-release-provenance-predicate.mjs';

const digest = 'a'.repeat(64);
const imageRef = `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/web@sha256:${digest}`;

test('release provenance predicate is bound to an immutable image digest', () => {
  const predicate = buildReleaseProvenancePredicate({
    imageRef,
    project: 'vevyiz-tenants',
    region: 'asia-south1',
    commitSha: 'abc123',
    branch: 'codex/product-readiness-integration',
    remoteUrl: 'https://github.com/accumenbridge/veyviz_Phase2_k8s_tenant_provision_flow.git',
    buildId: 'build-1',
    generatedAt: '2026-07-05T00:00:00.000Z',
  });

  assert.equal(predicate.buildType, 'https://cloudbuild.googleapis.com/CloudBuild/v1');
  assert.equal(
    predicate.builder.id,
    'https://cloudbuild.googleapis.com/projects/vevyiz-tenants/locations/asia-south1',
  );
  assert.equal(predicate.invocation.parameters.imageRef, imageRef);
  assert.equal(predicate.invocation.parameters.signingMode, 'GCP_KMS_COSIGN');
  assert.equal(predicate.invocation.configSource.entryPoint, 'cloudbuild.sign-image.yaml');
  assert.equal(predicate.materials[1].digest.sha256, digest);
  assert.equal(predicate.metadata.buildInvocationId, 'build-1');
  assert.equal(predicate.veyvizRelease.codexOidcRequired, false);
  assert.equal(predicate.veyvizRelease.keycloakUsedForImageSigning, false);
});

test('release provenance predicate rejects mutable image tags', () => {
  assert.throws(
    () => parseImageDigestRef('asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/web:latest'),
    /immutable/,
  );
});
