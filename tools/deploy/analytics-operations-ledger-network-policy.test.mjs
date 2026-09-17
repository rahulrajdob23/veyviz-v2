import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { load } from 'js-yaml';

const policyPath = 'deploy/k8s/base/analytics/network-policy.yaml';

test('analytics admits operations-ledger compatibility reads only on TCP 7001', () => {
  const policy = load(fs.readFileSync(policyPath, 'utf8'));

  assert.equal(policy.kind, 'NetworkPolicy');
  assert.equal(policy.metadata?.name, 'analytics-ingress-boundary');
  assert.deepEqual(policy.spec?.podSelector?.matchLabels, {
    'app.kubernetes.io/name': 'analytics-service',
    'app.kubernetes.io/component': 'analytics',
  });

  const ledgerRules = policy.spec?.ingress?.filter((rule) =>
    rule.from?.some(
      (source) =>
        source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'operations-ledger-service',
    ),
  );

  assert.equal(ledgerRules?.length, 1, 'expected one Operations Ledger ingress rule');
  assert.deepEqual(ledgerRules[0].ports, [{ protocol: 'TCP', port: 7001 }]);
});

test('analytics admits reports owner-fact reads only on TCP 7001', () => {
  const policy = load(fs.readFileSync(policyPath, 'utf8'));
  const reportRules = policy.spec?.ingress?.filter((rule) =>
    rule.from?.some(
      (source) => source.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'reports-service',
    ),
  );

  assert.equal(reportRules?.length, 1, 'expected one Reports ingress rule');
  assert.deepEqual(reportRules[0].ports, [{ protocol: 'TCP', port: 7001 }]);
});
