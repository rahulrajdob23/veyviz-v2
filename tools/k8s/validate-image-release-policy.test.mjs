import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectImageReleaseTargets,
  validateDigestPlaceholderDocument,
  validateImageReleasePolicyDocument,
  validateMutableLatestUsage,
  validatePlaceholderSafety,
} from './validate-image-release-policy.mjs';

const readiness = [
  {
    workload: 'Deployment/web',
    image: 'web:phase-1-scaffold',
    category: 'application',
    canBuildNow: true,
  },
  {
    workload: 'Deployment/api-gateway-core',
    image: 'api-gateway:phase-1-scaffold',
    category: 'application',
    canBuildNow: true,
  },
  {
    workload: 'Deployment/ingest-api',
    image: 'external-ingest-api:phase-1-scaffold',
    category: 'blocked',
    canBuildNow: false,
  },
  {
    workload: 'Deployment/keycloak',
    image: 'quay.io/keycloak/keycloak:24.0.4',
    category: 'external',
    canBuildNow: false,
  },
  {
    workload: 'Deployment/synthetic-rtsp-source',
    image: 'ghcr.io/linuxserver/ffmpeg:7.1.1',
    category: 'test-only',
    canBuildNow: false,
  },
];

test('collects unique internal release targets and separates deferred and external images', () => {
  assert.deepEqual(collectImageReleaseTargets(readiness), {
    buildableInternalImages: ['api-gateway', 'web'],
    deferredImages: ['external-ingest-api'],
    externalImages: ['quay.io/keycloak/keycloak:24.0.4'],
    testOnlyImages: ['ghcr.io/linuxserver/ffmpeg:7.1.1'],
  });
});

test('requires release plan coverage for buildable, deferred, and external images', () => {
  const targets = collectImageReleaseTargets(readiness);
  const document = [
    'No images are pushed by this lane.',
    'Use <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA> for future release tags.',
    'Do not change live workload manifests to real images in this lane.',
    'SBOM, provenance, signing, and immutable digest evidence are required.',
    '',
    releasePlanHeader(),
    releasePlanRow('api-gateway', 'buildable-internal', 'required', 'required', 'required', 'required', 'required'),
    releasePlanRow('web', 'buildable-internal', 'required', 'required', 'required', 'required', 'required'),
    releasePlanRow('external-ingest-api', 'deferred', 'blocked', 'blocked', 'blocked', 'blocked', 'not-applicable'),
    releasePlanRow(
      'quay.io/keycloak/keycloak:24.0.4',
      'external-production',
      'not-applicable',
      'required-before-production',
      'required-before-production',
      'required-before-production',
      'required-before-production',
    ),
    releasePlanRow(
      'ghcr.io/linuxserver/ffmpeg:7.1.1',
      'test-only',
      'not-applicable',
      'required-before-shared-proof',
      'required-before-shared-proof',
      'required-before-shared-proof',
      'not-production',
    ),
  ].join('\n');

  assert.deepEqual(validateImageReleasePolicyDocument(document, targets), []);

  const missingWeb = document.replace('web', 'web-missing');
  assert.match(validateImageReleasePolicyDocument(missingWeb, targets).join('\n'), /web/);

  const externalWithoutDigest = document.replace(
    releasePlanRow(
      'quay.io/keycloak/keycloak:24.0.4',
      'external-production',
      'not-applicable',
      'required-before-production',
      'required-before-production',
      'required-before-production',
      'required-before-production',
    ),
    releasePlanRow(
      'quay.io/keycloak/keycloak:24.0.4',
      'external-production',
      'not-applicable',
      'required-before-production',
      'required-before-production',
      'required-before-production',
      'optional',
    ),
  );
  assert.match(
    validateImageReleasePolicyDocument(externalWithoutDigest, targets).join('\n'),
    /external.*digest/i,
  );
});

test('requires invalid placeholder digests for every buildable internal image', () => {
  const targets = collectImageReleaseTargets(readiness);
  const placeholderYaml = [
    'productionValid: false',
    'placeholderStatus: invalid-for-production',
    'images:',
    '  - name: api-gateway',
    '    image: <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/api-gateway',
    '    digest: <INVALID_SHA256_DIGEST_PENDING>',
    '  - name: web',
    '    image: <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/web',
    '    digest: <INVALID_SHA256_DIGEST_PENDING>',
  ].join('\n');

  assert.deepEqual(validateDigestPlaceholderDocument(placeholderYaml, targets), []);

  const realDigest = placeholderYaml.replace('<INVALID_SHA256_DIGEST_PENDING>', `sha256:${'a'.repeat(64)}`);
  assert.match(validateDigestPlaceholderDocument(realDigest, targets).join('\n'), /real sha256 digest/);
});

test('rejects mutable latest images and non-placeholder registry or credential values', () => {
  assert.deepEqual(validateMutableLatestUsage([{ path: 'deploy/k8s/overlays/prod/workload.yaml', text: 'image: web:v1' }]), []);
  assert.match(
    validateMutableLatestUsage([{ path: 'deploy/k8s/overlays/prod/workload.yaml', text: 'image: web:latest' }]).join(
      '\n',
    ),
    /latest/,
  );

  assert.deepEqual(validatePlaceholderSafety('use <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/web'), []);
  const registryHost = ['us-central1-docker', 'pkg', 'dev'].join('.');
  const projectId = ['veyviz', 'phase', '3'].join('-');
  const secretLike = ['client', 'secret=value'].join('_');

  assert.match(validatePlaceholderSafety(`image: ${registryHost}/repo/web`).join('\n'), /registry host/);
  assert.match(validatePlaceholderSafety(`project: ${projectId}`).join('\n'), /project id/);
  assert.match(validatePlaceholderSafety(secretLike).join('\n'), /credential or secret/);
});

function releasePlanHeader() {
  return [
    '| Image | Classification | Build | SBOM | Scan | Signing | Digest Pin |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ].join('\n');
}

function releasePlanRow(image, classification, build, sbom, scan, signing, digestPin) {
  return `| ${image} | ${classification} | ${build} | ${sbom} | ${scan} | ${signing} | ${digestPin} |`;
}
