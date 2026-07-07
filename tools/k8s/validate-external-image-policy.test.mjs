#!/usr/bin/env node
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectExternalImagePolicyTargets,
  validateExternalImagePolicyDocument,
  validatePlaceholderSafety,
} from './validate-external-image-policy.mjs';

const inventory = [
  {
    kind: 'Deployment',
    name: 'mediamtx',
    manifestPath: 'deploy/k8s/base/live-video/mediamtx/workload.yaml',
    image: 'bluenviron/mediamtx:1.15.5',
    packageName: 'external: bluenviron/mediamtx',
  },
  {
    kind: 'Deployment',
    name: 'keycloak',
    manifestPath: 'deploy/k8s/base/platform-core/keycloak/deployment.yaml',
    image: 'quay.io/keycloak/keycloak:24.0.4',
    packageName: 'external: quay.io/keycloak/keycloak',
  },
  {
    kind: 'Deployment',
    name: 'synthetic-rtsp-source',
    manifestPath: 'deploy/k8s/overlays/media-proof/synthetic-rtsp/synthetic-rtsp-source.yaml',
    image: 'ghcr.io/linuxserver/ffmpeg:7.1.1',
    packageName: 'missing service: ghcr.io/linuxserver/ffmpeg',
  },
];

test('collects production external and test-only image policy targets', () => {
  assert.deepEqual(
    collectExternalImagePolicyTargets(inventory).map((target) => ({
      image: target.image,
      classification: target.classification,
      sourceRegistry: target.sourceRegistry,
      workloadCount: target.workloads.length,
    })),
    [
      {
        image: 'bluenviron/mediamtx:1.15.5',
        classification: 'production',
        sourceRegistry: 'docker.io',
        workloadCount: 1,
      },
      {
        image: 'quay.io/keycloak/keycloak:24.0.4',
        classification: 'production',
        sourceRegistry: 'quay.io',
        workloadCount: 1,
      },
      {
        image: 'ghcr.io/linuxserver/ffmpeg:7.1.1',
        classification: 'test-only',
        sourceRegistry: 'ghcr.io',
        workloadCount: 1,
      },
    ],
  );
});

test('requires production external image policy fields and test-only scoping', () => {
  const targets = collectExternalImagePolicyTargets(inventory);
  const completeDocument = [
    policyHeader(),
    policyRow({
      image: 'bluenviron/mediamtx:1.15.5',
      classification: 'production',
      sourceRegistry: 'docker.io',
      owner: 'media-platform-owner',
      approvalStatus: 'pending-owner-approval',
      scanRequirement: 'required before production workload use',
      mirrorRequirement: 'required before production using <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/mediamtx',
      digestPinRequirement: 'required before deployment using <MIRRORED_IMAGE>@sha256:<DIGEST>',
      licenseSecurityReviewStatus: 'pending-license-and-CVE-review',
      allowedUsageScope: 'live-video private media plane only',
      remainingBlocker: 'owner approval, scan report, mirror digest, overlay pin',
    }),
    policyRow({
      image: 'quay.io/keycloak/keycloak:24.0.4',
      classification: 'production',
      sourceRegistry: 'quay.io',
      owner: 'identity-platform-owner',
      approvalStatus: 'pending-owner-approval',
      scanRequirement: 'required before production workload use',
      mirrorRequirement: 'required before production using <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/keycloak',
      digestPinRequirement: 'required before deployment using <MIRRORED_IMAGE>@sha256:<DIGEST>',
      licenseSecurityReviewStatus: 'pending-license-and-CVE-review',
      allowedUsageScope: 'platform-core identity only',
      remainingBlocker: 'owner approval, scan report, mirror digest, overlay pin',
    }),
    policyRow({
      image: 'ghcr.io/linuxserver/ffmpeg:7.1.1',
      classification: 'test-only',
      sourceRegistry: 'ghcr.io',
      owner: 'media-proof-owner',
      approvalStatus: 'test-only-allowed',
      scanRequirement: 'required before live proof if mirrored',
      mirrorRequirement: 'optional for local synthetic proof; required before shared live proof',
      digestPinRequirement: 'required before shared live proof',
      licenseSecurityReviewStatus: 'test-only-review-required',
      allowedUsageScope: 'test-only media-proof synthetic RTSP overlay',
      remainingBlocker: 'not allowed as a production workload image',
    }),
  ].join('\n');

  assert.deepEqual(validateExternalImagePolicyDocument(completeDocument, targets), []);

  const missingOwner = completeDocument.replace('media-platform-owner', '');
  assert.match(validateExternalImagePolicyDocument(missingOwner, targets).join('\n'), /owner/);

  const unscopedTestOnly = completeDocument.replace(
    'test-only media-proof synthetic RTSP overlay',
    'shared workload image',
  );
  assert.match(validateExternalImagePolicyDocument(unscopedTestOnly, targets).join('\n'), /test-only/);
});

test('rejects private registry hosts, project ids, credentials, and key material', () => {
  assert.deepEqual(validatePlaceholderSafety('mirror to <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>'), []);

  const registryHost = ['us-central1-docker', 'pkg', 'dev'].join('.');
  const projectId = ['veyviz', 'phase', '3'].join('-');
  const secretLike = ['pass', 'word=value'].join('');

  assert.match(validatePlaceholderSafety(`mirror ${registryHost}/repo/image`).join('\n'), /registry host/);
  assert.match(validatePlaceholderSafety(`project ${projectId}`).join('\n'), /real project id/);
  assert.match(validatePlaceholderSafety(secretLike).join('\n'), /credential or secret/);
});

function policyHeader() {
  return [
    '| Image | Classification | Source Registry | Owner | Approval Status | Scan Requirement | Mirror Requirement | Digest Pin Requirement | License/Security Review Status | Allowed Usage Scope | Remaining Blocker |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ].join('\n');
}

function policyRow(values) {
  return [
    '',
    values.image,
    values.classification,
    values.sourceRegistry,
    values.owner,
    values.approvalStatus,
    values.scanRequirement,
    values.mirrorRequirement,
    values.digestPinRequirement,
    values.licenseSecurityReviewStatus,
    values.allowedUsageScope,
    values.remainingBlocker,
    '',
  ].join(' | ');
}
