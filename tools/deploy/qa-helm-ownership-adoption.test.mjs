#!/usr/bin/env node
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseRenderedServiceAccounts,
  parseRenderedResources,
  summarizeAdoptionPlan,
} from './qa-helm-ownership-adoption.mjs';

const release = 'veyviz-qa';
const namespace = 'veyviz-qa';

function serviceAccount(name, annotations = {}, labels = {}) {
  return {
    kind: 'ServiceAccount',
    metadata: {
      name,
      annotations,
      labels,
    },
  };
}

function configMap(name, annotations = {}, labels = {}) {
  return {
    kind: 'ConfigMap',
    metadata: {
      name,
      annotations,
      labels,
    },
  };
}

test('parses rendered service account GSA annotations', () => {
  const rendered = parseRenderedServiceAccounts(`
apiVersion: v1
kind: ServiceAccount
metadata:
  name: alerts-service
  annotations:
    iam.gke.io/gcp-service-account: veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: keycloak
`);

  assert.equal(
    rendered.get('alerts-service').gsa,
    'veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com',
  );
  assert.equal(rendered.get('keycloak').gsa, '');
});

test('adopts only unowned service accounts with matching rendered identity', () => {
  const renderedAccounts = new Map([
    [
      'alerts-service',
      {
        name: 'alerts-service',
        gsa: 'veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com',
      },
    ],
    [
      'recordings-service',
      {
        name: 'recordings-service',
        gsa: 'veyviz-recordings-servi-7995b8@veyviz-qa.iam.gserviceaccount.com',
      },
    ],
    [
      'reports-service',
      {
        name: 'reports-service',
        gsa: 'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
      },
    ],
  ]);

  const plan = summarizeAdoptionPlan({
    release,
    namespace,
    renderedAccounts,
    renderedResources: new Map([
      [
        'ServiceAccount/alerts-service',
        {
          kind: 'ServiceAccount',
          name: 'alerts-service',
          gsa: 'veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com',
        },
      ],
      [
        'ServiceAccount/recordings-service',
        {
          kind: 'ServiceAccount',
          name: 'recordings-service',
          gsa: 'veyviz-recordings-servi-7995b8@veyviz-qa.iam.gserviceaccount.com',
        },
      ],
      [
        'ServiceAccount/reports-service',
        {
          kind: 'ServiceAccount',
          name: 'reports-service',
          gsa: 'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
        },
      ],
    ]),
    liveItems: [
      serviceAccount('alerts-service', {
        'iam.gke.io/gcp-service-account':
          'veyviz-qa-alerts-service@veyviz-qa.iam.gserviceaccount.com',
      }),
      serviceAccount(
        'reports-service',
        {
          'iam.gke.io/gcp-service-account':
            'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
          'meta.helm.sh/release-name': release,
          'meta.helm.sh/release-namespace': namespace,
        },
        {
          'app.kubernetes.io/managed-by': 'Helm',
        },
      ),
      serviceAccount('recordings-service'),
      serviceAccount('unrendered-service'),
    ],
  });

  assert.deepEqual(plan.adoptable, [{ kind: 'ServiceAccount', name: 'alerts-service' }]);
  assert.deepEqual(plan.alreadyOwned, ['ServiceAccount/reports-service']);
  assert.deepEqual(plan.absentInRender, ['ServiceAccount/unrendered-service']);
  assert.deepEqual(plan.renderedAbsentLive, []);
  assert.deepEqual(plan.mismatches, [
    {
      kind: 'ServiceAccount',
      name: 'recordings-service',
      liveGsa: '',
      renderedGsa: 'veyviz-recordings-servi-7995b8@veyviz-qa.iam.gserviceaccount.com',
    },
  ]);
});

test('adopts rendered non-secret resources by kind/name', () => {
  const renderedResources = parseRenderedResources(`
apiVersion: v1
kind: ConfigMap
metadata:
  name: device-identity-config
---
apiVersion: v1
kind: Secret
metadata:
  name: never-adopt-secret
`);

  const plan = summarizeAdoptionPlan({
    release,
    namespace,
    renderedAccounts: new Map(),
    renderedResources,
    liveItems: [
      configMap('device-identity-config'),
      configMap('unrendered-config'),
      {
        kind: 'Secret',
        metadata: {
          name: 'never-adopt-secret',
        },
      },
    ],
  });

  assert.deepEqual(plan.adoptable, [{ kind: 'ConfigMap', name: 'device-identity-config' }]);
  assert.deepEqual(plan.absentInRender, [
    'ConfigMap/unrendered-config',
    'Secret/never-adopt-secret',
  ]);
  assert.deepEqual(plan.renderedAbsentLive, []);
});

test('reports rendered resources that are absent live before apply', () => {
  const renderedResources = parseRenderedResources(`
apiVersion: v1
kind: Service
metadata:
  name: api-gateway-core
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-gateway-core
`);

  const plan = summarizeAdoptionPlan({
    release,
    namespace,
    renderedAccounts: new Map(),
    renderedResources,
    liveItems: [],
  });

  assert.deepEqual(plan.renderedAbsentLive, [
    'Service/api-gateway-core',
    'Deployment/api-gateway-core',
  ]);
});
