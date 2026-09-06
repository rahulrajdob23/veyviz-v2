#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

export const EXPECTED_IMAGES = [
  'alerts-service',
  'analytics-service',
  'api-gateway',
  'cloud-processor',
  'device-identity-service',
  'forensics-service',
  'integration-dispatcher',
  'iam-service',
  'keycloak',
  'lpr-service',
  'legal-service',
  'policy-audit-service',
  'live-transcoder',
  'mqtt-bridge',
  'operations-ledger-service',
  'mobile-experience-service',
  'recordings-service',
  'redis-publisher-bridge',
  'redis-publisher-lifecycle-service',
  'reports-service',
  'runtime-config-controller',
  'signaling',
  'tenancy-service',
  'topology-service',
  'vernemq',
  'watchlist-service',
  'web',
];

const IMMUTABLE_IMAGE_REF = /@sha256:[a-f0-9]{64}$/u;
const FIXED_NODE_OPENSSL_RUNTIME =
  /RUN apk add --no-cache\s+\\\s*'libcrypto3=3\.5\.8-r0'\s+\\\s*'libssl3=3\.5\.8-r0'/gu;
const DOCKERFILE_STAGE_HEADER = /^FROM[ \t]+[^\r\n]+$/gimu;
const NODE_RUNNER_STAGE_HEADER =
  /^FROM[ \t]+node@sha256:[a-f0-9]{64}[ \t]+AS[ \t]+runner[ \t]*(?:#.*)?$/imu;

function nodeRunnerStages(dockerfile) {
  const headers = [...dockerfile.matchAll(DOCKERFILE_STAGE_HEADER)];
  return headers
    .map((header, index) => ({
      header: header[0],
      source: dockerfile.slice(header.index, headers[index + 1]?.index ?? dockerfile.length),
    }))
    .filter((stage) => NODE_RUNNER_STAGE_HEADER.test(stage.header));
}

export function validateCloudBuildImages(config, dockerfiles = {}) {
  const issues = [];
  const steps = Array.isArray(config.steps) ? config.steps : [];
  const images = Array.isArray(config.images) ? config.images : [];

  if (config?.options?.requestedVerifyOption !== 'VERIFIED') {
    issues.push(
      'Cloud Build provenance verification must use options.requestedVerifyOption=VERIFIED',
    );
  }

  if (config?.options?.machineType) {
    issues.push(
      'Cloud Build image config must not pin a custom machineType; use the regional default worker to avoid project quota coupling',
    );
  }

  const explicitPush = JSON.stringify(steps).match(/\bdocker\s+push\b|["']push["']/i);
  if (explicitPush) {
    issues.push(
      'Cloud Build config must not use explicit docker push steps; use top-level images for provenance',
    );
  }

  for (const step of steps) {
    if (!IMMUTABLE_IMAGE_REF.test(String(step?.name ?? ''))) {
      issues.push(
        `Cloud Build step ${step?.id ?? '<unnamed>'} must pin its builder image by digest`,
      );
    }

    const dockerfileIndex = Array.isArray(step?.args) ? step.args.indexOf('-f') : -1;
    if (dockerfileIndex < 0) {
      continue;
    }
    const dockerfilePath = step.args[dockerfileIndex + 1];
    const dockerfile = dockerfiles[dockerfilePath];
    if (typeof dockerfile !== 'string') {
      issues.push(`missing Dockerfile source for Cloud Build step ${step.id}: ${dockerfilePath}`);
      continue;
    }
    if (/^FROM\s+node:[^\s]+/imu.test(dockerfile)) {
      issues.push(
        `Cloud Build step ${step.id} uses a mutable Node base image in ${dockerfilePath}`,
      );
    }
    for (const runnerStage of nodeRunnerStages(dockerfile)) {
      const patchCount = runnerStage.source.match(FIXED_NODE_OPENSSL_RUNTIME)?.length ?? 0;
      if (patchCount !== 1) {
        issues.push(
          `Cloud Build step ${step.id} must install the fixed Node runtime OpenSSL packages exactly once in the runner stage of ${dockerfilePath}; found ${patchCount}`,
        );
      }
    }
  }

  for (const image of EXPECTED_IMAGES) {
    if (!steps.some((step) => step.id === image)) {
      issues.push(`missing build step for ${image}`);
    }
    if (!images.some((entry) => entry.includes(`/${image}:`))) {
      issues.push(`missing top-level images entry for ${image}`);
    }
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

async function main() {
  const configPath = path.resolve(repoRoot, process.argv[2] ?? 'cloudbuild.images.yaml');
  const config = yaml.load(await fs.readFile(configPath, 'utf8'));
  const dockerfiles = {};
  for (const step of config.steps ?? []) {
    const dockerfileIndex = Array.isArray(step?.args) ? step.args.indexOf('-f') : -1;
    if (dockerfileIndex < 0) {
      continue;
    }
    const dockerfilePath = step.args[dockerfileIndex + 1];
    dockerfiles[dockerfilePath] = await fs.readFile(path.join(repoRoot, dockerfilePath), 'utf8');
  }
  const result = validateCloudBuildImages(config, dockerfiles);

  if (!result.valid) {
    console.error('FAIL Cloud Build image config validation');
    for (const issue of result.issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`OK Cloud Build image config validation: ${EXPECTED_IMAGES.length} images`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
