import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';

const requiredImages = [
  'api-gateway',
  'topology-service',
  'runtime-config-controller',
  'iam-service',
  'redis-publisher-lifecycle-service',
  'analytics-service',
  'lpr-service',
  'signaling',
  'alerts-service',
  'reports-service',
  'device-identity-service',
  'web',
  'forensics-service',
  'operations-ledger-service',
  'watchlist-service',
  'recordings-service',
  'redis-publisher-bridge',
];

test('TPC Cloud Build publishes every changed architecture owner image', () => {
  const config = yaml.load(fs.readFileSync('cloudbuild.tpc-final.yaml', 'utf8'));
  const stepIds = new Set(config.steps.map((step) => step.id));
  const images = new Set(
    config.images.map((image) => image.replace('${_REGISTRY}/', '').split(':')[0]),
  );

  for (const image of requiredImages) {
    assert.ok(stepIds.has(image), `missing Cloud Build step for ${image}`);
    assert.ok(images.has(image), `missing published image for ${image}`);
  }
});
