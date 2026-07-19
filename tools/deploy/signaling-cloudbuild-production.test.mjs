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
});
