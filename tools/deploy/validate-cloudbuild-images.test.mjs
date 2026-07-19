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
