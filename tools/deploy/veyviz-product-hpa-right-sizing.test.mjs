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

  const reportsHpa = hpas.get('reports-service-hpa');
  assert.ok(reportsHpa, 'expected reports-service-hpa');
  assert.equal(
    reportsHpa.spec.maxReplicas,
    1,
    'scheduled reports must remain singleton until distributed locking exists',
  );
});
