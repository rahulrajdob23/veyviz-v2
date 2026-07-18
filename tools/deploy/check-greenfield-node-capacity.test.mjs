import assert from 'node:assert/strict';
import test from 'node:test';

import { calculateCapacity } from './check-greenfield-node-capacity.mjs';

const controller = (name, cpu, memory, replicas = 1) => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name },
  spec: {
    replicas,
    template: {
      spec: {
        containers: [{ resources: { requests: { cpu, memory } } }],
      },
    },
  },
});

test('uses HPA minimum replicas for idle scheduling capacity', () => {
  const result = calculateCapacity([
    controller('gateway', '100m', '256Mi'),
    {
      apiVersion: 'autoscaling/v2',
      kind: 'HorizontalPodAutoscaler',
      metadata: { name: 'gateway-hpa' },
      spec: { minReplicas: 2, scaleTargetRef: { name: 'gateway' } },
    },
  ]);
  assert.equal(result.product.cpuM, 200);
  assert.equal(result.product.memoryMi, 512);
});

test('fails when product requests exceed the measured one-node budget', () => {
  const result = calculateCapacity([controller('oversized', '3', '1Gi')]);
  assert.equal(result.budget.cpuM, 2130);
  assert.equal(result.fits, false);
});

test('treats omitted container requests as zero', () => {
  const result = calculateCapacity([
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'best-effort-helper' },
      spec: {
        replicas: 1,
        template: { spec: { containers: [{ resources: {} }] } },
      },
    },
  ]);
  assert.deepEqual(result.product, { cpuM: 0, memoryMi: 0 });
  assert.equal(result.fits, true);
});
