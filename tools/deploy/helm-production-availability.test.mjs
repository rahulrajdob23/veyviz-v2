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

// An absolute HPA target at or above the container's own limit cannot fire: the
// pod is CPU-throttled below a cpu target it can never reach, and OOM-killed at
// exactly the memory number that was supposed to scale it out. Anything under
// this ceiling is a judgement call; at or over it is a workload that dies
// instead of growing. Ceiling is deliberately loose (90%) so this only catches
// the broken shape, not tuning.
const HPA_TARGET_LIMIT_CEILING = 0.9;
// These three carry the defect today and it is NOT fixed. They are not skipped:
// each still runs the same assertion below as a `todo` test, so it fails by name
// in the output on every run instead of disappearing into a `continue`.
// Measured on this tree: in the cost-cell profile - the one veyviz-product and
// veyviz-staging both deploy - all three sit exactly at their limit (signaling
// and mqtt-bridge 300m/384Mi, turn 500m/512Mi). In the default profile only turn
// still does; signaling and mqtt-bridge are already clear there, so their todo
// entries pass, and a name may only be deleted once it passes in BOTH profiles.
// The fix is raising the container limits in
// deploy/k8s/overlays/env/cost-cell/kustomization.yaml, which both environments
// render from, so it changes production and is an owner decision, not a drive-by.
const KNOWN_HPA_TARGETS_AT_LIMIT = new Set(['mqtt-bridge', 'signaling', 'turn']);

const toMilliCpu = (value) =>
  String(value).endsWith('m') ? Number(String(value).slice(0, -1)) : Number(value) * 1000;
const toMebibytes = (value) => {
  const text = String(value);
  if (text.endsWith('Gi')) return Number(text.slice(0, -2)) * 1024;
  if (text.endsWith('Mi')) return Number(text.slice(0, -2));
  if (text.endsWith('Ki')) return Number(text.slice(0, -2)) / 1024;
  throw new Error(`unsupported memory quantity: ${text}`);
};

function assertHpaTargetsUnderLimit(documents, hpa) {
  const target = hpa.spec.scaleTargetRef;
  const workload = findDocument(documents, target.kind, target.name);
  const containers = workload.spec.template.spec.containers;
  const container = containers.find((entry) => entry.name === target.name) ?? containers[0];
  let checked = 0;

  for (const metric of hpa.spec.metrics) {
    const resource = metric.resource;
    if (resource?.target?.type !== 'AverageValue') continue;
    const limit = container.resources?.limits?.[resource.name];
    assert.ok(limit, `${target.name}/${container.name} needs a ${resource.name} limit`);
    const convert = resource.name === 'cpu' ? toMilliCpu : toMebibytes;
    const targetValue = convert(resource.target.averageValue);
    const limitValue = convert(limit);
    assert.ok(
      targetValue <= limitValue * HPA_TARGET_LIMIT_CEILING,
      `${target.name} ${resource.name} HPA target ${resource.target.averageValue} is not below its limit ${limit}: the pod is throttled or OOM-killed at the number meant to scale it out`,
    );
    checked += 1;
  }
  return checked;
}

test('runtime bundle generator covers every configured HPA target', () => {
  const configuredTargets = Object.keys(productValues.autoscaling.hpa.workloads).sort();
  assert.deepEqual([...HPA_MANAGED_DEPLOYMENTS].sort(), configuredTargets);
});
for (const profile of ['default', 'cost-cell']) {
  test(`${profile} absolute HPA targets stay below the container limit`, () => {
    const documents = render(profile);
    const hpas = documents.filter((document) => document.kind === 'HorizontalPodAutoscaler');
    assert.ok(hpas.length > 0, 'production render must include HPAs');
    let checked = 0;

    for (const hpa of hpas) {
      if (KNOWN_HPA_TARGETS_AT_LIMIT.has(hpa.spec.scaleTargetRef.name)) continue;
      checked += assertHpaTargetsUnderLimit(documents, hpa);
    }
    assert.ok(checked > 0, 'no absolute HPA targets were checked');
  });

  for (const name of KNOWN_HPA_TARGETS_AT_LIMIT) {
    test(
      `${profile} ${name} HPA target is at its container limit`,
      { todo: 'unfixed: raising the limit is a production change, owner decision' },
      () => {
        const documents = render(profile);
        const hpa = documents.find(
          (document) =>
            document.kind === 'HorizontalPodAutoscaler' &&
            document.spec.scaleTargetRef.name === name,
        );
        assert.ok(hpa, `${name} must have an HPA, or drop it from KNOWN_HPA_TARGETS_AT_LIMIT`);
        assert.ok(assertHpaTargetsUnderLimit(documents, hpa) > 0);
      },
    );
  }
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
      // Every critical workload has an HPA floor of one replica, so minAvailable: 1
      // permits no voluntary eviction and stalls `kubectl drain` and GKE node
      // upgrades. Swapping any of these to maxUnavailable is a real availability
      // change to the product's front doors and an owner decision, not a drive-by:
      // this assertion stays absolute so a silent swap fails here.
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
