import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

import yaml from 'js-yaml';

const chart = 'deploy/helm/veyviz-hub';
const values = `${chart}/veyviz-product-premium-shared-cost.yaml`;

function render() {
  return execFileSync(
    'helm',
    ['template', 'veyviz-product', chart, '--namespace', 'veyviz-product', '--values', values],
    { encoding: 'utf8' },
  );
}

test('greenfield cost-cell HPA uses absolute targets and bounded idle replicas', () => {
  const documents = yaml.loadAll(render()).filter(Boolean);
  const hpas = new Map(
    documents
      .filter((document) => document.kind === 'HorizontalPodAutoscaler')
      .map((document) => [document.metadata.name, document]),
  );

  for (const name of ['alerts-service-hpa', 'recordings-service-hpa', 'watchlist-service-hpa']) {
    const hpa = hpas.get(name);
    assert.ok(hpa, `expected ${name}`);
    assert.equal(hpa.spec.maxReplicas, 2);
    assert.equal(hpa.spec.behavior.scaleDown.stabilizationWindowSeconds, 120);
    assert.equal(hpa.spec.metrics[1].resource.target.type, 'AverageValue');
    assert.equal(hpa.spec.metrics[1].resource.target.averageValue, '256Mi');
  }

  assert.equal(hpas.get('alerts-service-hpa').spec.metrics[0].resource.target.averageValue, '150m');
  assert.equal(
    hpas.get('recordings-service-hpa').spec.metrics[0].resource.target.averageValue,
    '200m',
  );

  assert.equal(
    hpas.has('reports-service-hpa'),
    false,
    'scheduled reports must remain singleton until distributed locking exists, so it declares no HPA',
  );
});

test('web and iam-service scale on CPU alone so idle memory cannot pin a second replica', () => {
  const documents = yaml.loadAll(render()).filter(Boolean);
  const hpas = new Map(
    documents
      .filter((document) => document.kind === 'HorizontalPodAutoscaler')
      .map((document) => [document.metadata.name, document]),
  );

  for (const name of ['web-hpa', 'iam-service-hpa']) {
    const hpa = hpas.get(name);
    assert.ok(hpa, `expected ${name}`);
    assert.deepEqual(
      hpa.spec.metrics.map((metric) => metric.resource.name),
      ['cpu'],
      `${name} must declare no memory metric: the 256Mi absolute target sits below normal Node.js idle memory, so it holds replicas up permanently instead of tracking load`,
    );
  }
});
