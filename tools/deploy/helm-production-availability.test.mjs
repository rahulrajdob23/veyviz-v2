import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import yaml from 'js-yaml';
import { HPA_MANAGED_DEPLOYMENTS } from './render-helm-runtime-bundle.mjs';

const CHART = 'deploy/helm/veyviz-hub';
const VALUES = `${CHART}/values.yaml`;
const PRODUCT_VALUES = `${CHART}/veyviz-product-premium-shared-cost.yaml`;
const CRITICAL_WORKLOADS = [
  'api-gateway-alerts',
  'api-gateway-core',
  'mobile-experience-service',
  'signaling',
  'topology-service',
  'web',
];
const RESOURCE_WORKLOADS = [
  ['Deployment', 'analytics-service', 'analytics-service', 'analyticsService'],
  ['Deployment', 'api-gateway-core', 'api-gateway-core', 'apiGatewayCore'],
  ['Deployment', 'clamav', 'clamav', 'clamav'],
  ['Deployment', 'keycloak', 'keycloak', 'keycloak'],
  ['Deployment', 'live-transcoder', 'live-transcoder', 'liveTranscoder'],
  ['Deployment', 'topology-service', 'topology-service', 'topologyService'],
  ['StatefulSet', 'vernemq', 'vernemq', 'vernemq'],
  ['Deployment', 'web', 'web', 'web'],
];

const productValues = yaml.load(fs.readFileSync(PRODUCT_VALUES, 'utf8'));

function render(profile) {
  const output = execFileSync(
    'helm',
    [
      'template',
      'veyviz-product',
      CHART,
      '-f',
      VALUES,
      '-f',
      PRODUCT_VALUES,
      '--set',
      'imagePolicy.requireDigestImages=false',
      '--set',
      `runtimeBundle.profile=${profile}`,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );

  const documents = [];
  yaml.loadAll(output, (document) => {
    if (document) documents.push(document);
  });
  return documents;
}

function findDocument(documents, kind, name) {
  const document = documents.find(
    (candidate) => candidate.kind === kind && candidate.metadata?.name === name,
  );
  assert.ok(document, `${kind}/${name} must render`);
  return document;
}


test('runtime bundle generator covers every configured HPA target', () => {
  const configuredTargets = Object.keys(productValues.autoscaling.hpa.workloads).sort();
  assert.deepEqual([...HPA_MANAGED_DEPLOYMENTS].sort(), configuredTargets);
});
for (const profile of ['default', 'cost-cell']) {
  test(profile + ' HPA targets leave replica ownership to the autoscaler', () => {
    const documents = render(profile);
    const hpas = documents.filter((document) => document.kind === 'HorizontalPodAutoscaler');
    assert.ok(hpas.length > 0, 'production render must include HPAs');

    for (const hpa of hpas) {
      const target = hpa.spec.scaleTargetRef;
      const workload = findDocument(documents, target.kind, target.name);
      assert.equal(
        Object.hasOwn(workload.spec, 'replicas'),
        false,
        target.kind + '/' + target.name + ' is HPA-managed and must not render spec.replicas',
      );
    }
  });
  test(`${profile} production render protects and spreads critical replicas`, () => {
    const documents = render(profile);
    const pdbNames = documents
      .filter(
        (document) =>
          document.kind === 'PodDisruptionBudget' &&
          document.metadata?.labels?.['availability.veyviz.com/profile'] === profile,
      )
      .map((document) => document.metadata.name)
      .sort();
    assert.deepEqual(pdbNames, CRITICAL_WORKLOADS.map((name) => `${name}-pdb`).sort());

    for (const name of CRITICAL_WORKLOADS) {
      const pdb = findDocument(documents, 'PodDisruptionBudget', `${name}-pdb`);
      assert.equal(pdb.spec.minAvailable, 1);
      assert.equal(pdb.spec.selector.matchLabels['app.kubernetes.io/name'], name);

      const deployment = findDocument(documents, 'Deployment', name);
      const podSpec = deployment.spec.template.spec;
      const spread = podSpec.topologySpreadConstraints.find(
        (constraint) => constraint.topologyKey === 'topology.kubernetes.io/zone',
      );
      assert.deepEqual(spread, {
        labelSelector: { matchLabels: { 'app.kubernetes.io/name': name } },
        maxSkew: 1,
        minDomains: 2,
        topologyKey: 'topology.kubernetes.io/zone',
        whenUnsatisfiable: 'DoNotSchedule',
      });

      const antiAffinity =
        podSpec.affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution[0];
      assert.equal(antiAffinity.weight, 100);
      assert.equal(antiAffinity.podAffinityTerm.topologyKey, 'topology.kubernetes.io/zone');
      assert.equal(
        antiAffinity.podAffinityTerm.labelSelector.matchLabels['app.kubernetes.io/name'],
        name,
      );
    }
  });

  test(`${profile} production render applies named workload resource overrides`, () => {
    const documents = render(profile);
    for (const [kind, deploymentName, containerName, valuesKey] of RESOURCE_WORKLOADS) {
      const deployment = findDocument(documents, kind, deploymentName);
      const container = deployment.spec.template.spec.containers.find(
        (candidate) => candidate.name === containerName,
      );
      assert.ok(container, `${deploymentName}/${containerName} must render`);
      assert.deepEqual(container.resources, productValues.workloadResources[valuesKey]);
    }
  });

  test(`${profile} disabled optional provider secret renders without duplicate keys`, () => {
    const documents = render(profile);
    const forensics = findDocument(documents, 'Deployment', 'forensics-service');
    const container = forensics.spec.template.spec.containers.find(
      (candidate) => candidate.name === 'forensics-service',
    );
    assert.ok(container);
    assert.equal(
      container.env.some((entry) => entry.name === 'FORENSICS_PROCESSOR_BEARER_TOKEN'),
      false,
    );
    const optionalJwtSet = container.env.find(
      (entry) => entry.name === 'FORENSICS_SERVICE_JWT_SECRETS',
    );
    assert.equal(optionalJwtSet.valueFrom.secretKeyRef.optional, true);
  });
}
