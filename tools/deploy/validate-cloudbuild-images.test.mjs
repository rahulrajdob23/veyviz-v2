import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import yaml from 'js-yaml';

import { validateCloudBuildImages } from './validate-cloudbuild-images.mjs';

test('checked-in Cloud Build image config covers all internal images and provenance mode', async () => {
  const config = yaml.load(await fs.readFile('cloudbuild.images.yaml', 'utf8'));
  const result = validateCloudBuildImages(config);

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
  const requiredIgnores = ['.tmp', '.worktrees', 'outputs'];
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
