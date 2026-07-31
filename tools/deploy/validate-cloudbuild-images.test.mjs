import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import yaml from 'js-yaml';

import { validateCloudBuildImages } from './validate-cloudbuild-images.mjs';

test('checked-in Cloud Build image config covers all internal images and provenance mode', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.images.yaml', 'utf8'));
  const dockerfiles = {};
  for (const step of config.steps) {
    const dockerfileIndex = step.args?.indexOf('-f') ?? -1;
    if (dockerfileIndex === -1) continue;

    dockerfiles[step.args[dockerfileIndex + 1]] = await fs.readFile(
      step.args[dockerfileIndex + 1],
      'utf8',
    );
  }
  const result = validateCloudBuildImages(config, dockerfiles);

  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('Cloud Build validator rejects explicit docker push steps', () => {
  const result = validateCloudBuildImages({
    options: { requestedVerifyOption: 'VERIFIED' },
    steps: [{ id: 'alerts-service', args: ['push', 'example'] }],
    images: [],
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /explicit docker push/);
});

test('Cloud Build validator rejects mutable builder and Node base images', () => {
  const result = validateCloudBuildImages(
    {
      options: { requestedVerifyOption: 'VERIFIED' },
      steps: [
        {
          id: 'alerts-service',
          name: 'gcr.io/cloud-builders/docker:latest',
          args: ['build', '-f', 'services/alerts/Dockerfile', '.'],
        },
      ],
      images: [],
    },
    { 'services/alerts/Dockerfile': 'FROM node:20-alpine AS builder\n' },
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /pin its builder image by digest/);
  assert.match(result.issues.join('\n'), /mutable Node base image/);
});

test('Cloud Build validator rejects quota-sensitive custom machine types', () => {
  const result = validateCloudBuildImages({
    options: { requestedVerifyOption: 'VERIFIED', machineType: 'E2_HIGHCPU_8' },
    steps: [],
    images: [],
  });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must not pin a custom machineType/);
});

test('focused camera-policy build uploads one source for exactly four affected images', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.camera-policy-stack.yaml', 'utf8'));
  const buildSteps = config.steps.filter((step) => step.id !== 'verify-release-provenance');

  assert.deepEqual(
    buildSteps.map((step) => step.id),
    ['api-gateway', 'runtime-config-controller', 'topology-service', 'alerts-service'],
  );
  assert.equal(config.serviceAccount, '${_RELEASE_SERVICE_ACCOUNT}');
  assert.equal(config.options.requestedVerifyOption, 'VERIFIED');
  assert.equal(config.images.length, 4);
  assert.match(JSON.stringify(config.steps[0].args), /_SOURCE_REVISION/u);
  assert.match(JSON.stringify(config.steps[0].args), /_RELEASE_CONFIG_DIGEST/u);
  for (const step of buildSteps) {
    assert.match(step.name, /@sha256:[a-f0-9]{64}$/u);
    assert.equal(step.args.at(-1), '.');
  }
});

test('Cloud Build and Docker ignore generated proof workspaces', async () => {
  const requiredIgnores = [
    '.tmp',
    '.worktrees',
    'outputs',
    'artifacts',
    'logs',
    'context',
    '**/.gradle',
    '**/.expo',
    '**/.cxx',
    '**/.idea',
    '**/Pods',
    '*.apk',
    '*.aab',
    '*.ipa',
    '*.keystore',
    '*.jks',
  ];
  const files = ['.gcloudignore', '.dockerignore'];

  for (const file of files) {
    const ignored = new Set(
      (await fs.readFile(file, 'utf8'))
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')),
    );

    for (const entry of requiredIgnores) {
      assert.ok(ignored.has(entry), `${file} must ignore generated ${entry}`);
    }
  }
});

test('Mobile Experience runtime pins fixed OpenSSL libraries and excludes npm tooling', async () => {
  const dockerfile = await fs.readFile('services/mobile-experience/Dockerfile', 'utf8');

  assert.match(dockerfile, /FROM node@sha256:[a-f0-9]{64} AS runner/u);
  assert.match(dockerfile, /libcrypto3=3\.5\.7-r0/u);
  assert.match(dockerfile, /libssl3=3\.5\.7-r0/u);
  assert.match(dockerfile, /sh \/strip-package-managers\.sh/u);
  assert.doesNotMatch(dockerfile, /FROM node:(?:latest|\d|alpine)/u);
});

// The package-manager removal used to be an inline `rm` list in each runner
// stage. It is now one script every image runs, so this is the only place the
// removal itself can be asserted -- and the script is what must keep npm and
// npx off a running container.
test('the shared package-manager strip removes npm tooling and fails closed', async () => {
  const strip = await fs.readFile('docker/strip-package-managers.sh', 'utf8');

  assert.match(strip, /\/usr\/local\/lib\/node_modules\/npm/u);
  assert.match(strip, /\/usr\/local\/bin\/npm\b/u);
  assert.match(strip, /\/usr\/local\/bin\/npx\b/u);
  assert.match(strip, /exit 1/u);
});
