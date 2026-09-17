import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

test('Signaling focused build is provenance-bound to veyviz-product', () => {
  const config = yaml.load(fs.readFileSync('cloudbuild.signaling.yaml', 'utf8'));
  assert.equal(config.substitutions._REGISTRY, 'asia-south1-docker.pkg.dev/veyviz-product/veyviz');
  assert.equal(config.serviceAccount, '${_RELEASE_SERVICE_ACCOUNT}');
  assert.equal(config.options.logging, 'CLOUD_LOGGING_ONLY');
  assert.equal(config.options.requestedVerifyOption, 'VERIFIED');
  assert.equal(config.steps[0].id, 'verify-release-provenance');
  assert.match(JSON.stringify(config.steps[0].args), /_SOURCE_REVISION/);
  assert.match(JSON.stringify(config.steps[0].args), /_RELEASE_CONFIG_DIGEST/);
  const imageStep = config.steps.find((step) => step.id === 'signaling');
  assert.ok(imageStep);
  assert.match(imageStep.name, /@sha256:[a-f0-9]{64}$/);
  assert.ok(imageStep.args.includes('services/signaling/Dockerfile'));
  assert.deepEqual(config.images, ['${_REGISTRY}/signaling:${_TAG}']);

  const dockerfile = fs.readFileSync('services/signaling/Dockerfile', 'utf8');
  const patchedNodeDigest = '16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2';
  assert.equal(
    [...dockerfile.matchAll(/^FROM node@sha256:([a-f0-9]{64}) AS (?:base|runner)$/gmu)].every(
      ([, digest]) => digest === patchedNodeDigest,
    ),
    true,
  );
  // The removals moved out of the Dockerfile into docker/strip-package-managers.sh, which
  // is STRICTER than the inlined `rm -rf` this used to assert: it also exits non-zero if
  // any package manager is still on PATH afterwards. So the check follows them rather than
  // being dropped - the runner stage must run the script, and the script must do the work.
  // This file was in no script and no workflow, so nothing failed when the refactor landed.
  assert.match(dockerfile, /sh \/strip-package-managers\.sh/);
  assert.match(dockerfile, /source=docker\/strip-package-managers\.sh/);
  const strip = fs.readFileSync('docker/strip-package-managers.sh', 'utf8');
  assert.match(strip, /rm -rf[\s\S]*\/usr\/local\/lib\/node_modules\/npm/);
  assert.match(strip, /rm -rf[\s\S]*\/usr\/local\/lib\/node_modules\/corepack/);
});
