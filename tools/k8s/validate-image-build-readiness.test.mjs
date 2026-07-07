import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyImageBuildReadiness,
  validateBuildReadinessDocument,
  validatePlaceholderSafety,
} from './validate-image-build-readiness.mjs';

const inventory = [
  {
    kind: 'Deployment',
    name: 'web',
    manifestPath: 'deploy/k8s/base/platform-core/web/deployment.yaml',
    image: 'web:phase-1-scaffold',
    packageName: '@veyviz/web',
    dockerfilePath: 'apps/web/Dockerfile',
    buildCommand: 'pnpm --filter @veyviz/web run build',
    localSmokeFakeImage: true,
    realImageMissing: true,
  },
  {
    kind: 'Deployment',
    name: 'ingest-api',
    manifestPath: 'deploy/k8s/base/external-ingest/ingest-api/deployment.yaml',
    image: 'external-ingest-api:phase-1-scaffold',
    packageName: 'missing service: external-ingest-api',
    dockerfilePath: 'missing',
    buildCommand: 'unknown',
    localSmokeFakeImage: false,
    realImageMissing: true,
  },
  {
    kind: 'Deployment',
    name: 'keycloak',
    manifestPath: 'deploy/k8s/base/platform-core/keycloak/deployment.yaml',
    image: 'quay.io/keycloak/keycloak:24.0.4',
    packageName: 'external: quay.io/keycloak/keycloak',
    dockerfilePath: 'n/a',
    buildCommand: 'n/a',
    localSmokeFakeImage: true,
    realImageMissing: false,
  },
  {
    kind: 'Deployment',
    name: 'synthetic-rtsp-source',
    manifestPath: 'deploy/k8s/overlays/media-proof/synthetic-rtsp/synthetic-rtsp-source.yaml',
    image: 'ghcr.io/linuxserver/ffmpeg:7.1.1',
    packageName: 'missing service: ghcr.io/linuxserver/ffmpeg',
    dockerfilePath: 'missing',
    buildCommand: 'unknown',
    localSmokeFakeImage: false,
    realImageMissing: false,
  },
];

test('classifies buildable, blocked, external, and test-only workload images', () => {
  const readiness = classifyImageBuildReadiness(inventory);

  assert.deepEqual(
    readiness.map((entry) => ({
      workload: entry.workload,
      category: entry.category,
      canBuildNow: entry.canBuildNow,
      blocker: entry.blocker,
    })),
    [
      {
        workload: 'Deployment/web',
        category: 'application',
        canBuildNow: true,
        blocker: 'image still uses scaffold tag; build and push immutable image before GKE use',
      },
      {
        workload: 'Deployment/ingest-api',
        category: 'blocked',
        canBuildNow: false,
        blocker: 'missing source package or Dockerfile',
      },
      {
        workload: 'Deployment/keycloak',
        category: 'external',
        canBuildNow: false,
        blocker: 'no local build required; approve upstream image, mirror policy, and digest before GKE use',
      },
      {
        workload: 'Deployment/synthetic-rtsp-source',
        category: 'test-only',
        canBuildNow: false,
        blocker: 'synthetic media proof image only; not a production application image',
      },
    ],
  );
});

test('requires readiness document coverage for every workload entry', () => {
  const readiness = classifyImageBuildReadiness(inventory);
  const completeDocument = [
    'No images were built or pushed for this plan.',
    'No registry credentials are stored or referenced here.',
    'Use <ARTIFACT_REGISTRY_HOST>/<IMAGE_NAME>:<GIT_SHA> for future image refs.',
    'Do not change live deployment manifests in this lane.',
    '',
    '| Workload | Manifest | Current Image | Source Path | Dockerfile | Build Command | Can Build Now | Blocker |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...readiness.map((entry) => {
      return `| ${entry.workload} | \`${entry.manifestPath}\` | \`${entry.image}\` | \`${entry.sourcePath}\` | \`${entry.dockerfilePath}\` | \`${entry.buildCommand}\` | ${entry.canBuildNow ? 'yes' : 'no'} | ${entry.blocker} |`;
    }),
  ].join('\n');

  assert.deepEqual(validateBuildReadinessDocument(completeDocument, readiness), []);

  const incompleteDocument = completeDocument.replace('Deployment/web', 'Deployment/web-missing');
  assert.match(validateBuildReadinessDocument(incompleteDocument, readiness).join('\n'), /Deployment\/web/);
});

test('rejects real cloud identifiers, registry hosts, credentials, and secrets in readiness docs', () => {
  assert.deepEqual(validatePlaceholderSafety('use <ARTIFACT_REGISTRY_HOST>/<IMAGE_NAME>:<GIT_SHA>'), []);

  const registryHost = ['us-central1-docker', 'pkg', 'dev'].join('.');
  const projectId = ['veyviz', 'phase', '3'].join('-');
  const secretLike = ['pass', 'word=secret'].join('');

  assert.match(validatePlaceholderSafety(`image: ${registryHost}/demo/repo/web`).join('\n'), /registry host/);
  assert.match(validatePlaceholderSafety(`project: ${projectId}`).join('\n'), /real project id/);
  assert.match(validatePlaceholderSafety(secretLike).join('\n'), /credential or secret/);
});
