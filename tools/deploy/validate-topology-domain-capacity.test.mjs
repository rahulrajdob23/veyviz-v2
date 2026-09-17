import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

import {
  deriveSchedulableZoneTopologyDomains,
  deriveZoneTopologyDomains,
  validateRepositoryTopologyDomainCapacity,
  validateTopologyDomainCapacity,
} from './validate-topology-domain-capacity.mjs';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultsPath = resolve(repositoryRoot, 'deploy/helm/veyviz-hub/values.yaml');

async function loadProfile(profile) {
  const [tfvarsSource, valuesSource, defaultsSource] = await Promise.all([
    readFile(
      resolve(repositoryRoot, `deploy/config/tenants/${profile}.premium-shared-cost.tfvars.json`),
      'utf8',
    ),
    readFile(
      resolve(repositoryRoot, `deploy/helm/veyviz-hub/${profile}-premium-shared-cost.yaml`),
      'utf8',
    ),
    readFile(defaultsPath, 'utf8'),
  ]);
  return {
    tfvars: JSON.parse(tfvarsSource),
    values: yaml.load(valuesSource),
    valuesSource,
    defaults: yaml.load(defaultsSource),
  };
}

/** The chart's critical-workload block, in the shape the committed profiles use. */
const criticalWorkloads = (overrides = {}) => ({
  enabled: true,
  minAvailable: 1,
  minDomains: 1,
  topologyKey: 'topology.kubernetes.io/zone',
  workloads: { web: {}, 'api-gateway-core': {} },
  ...overrides,
});

/** The real spot surge taint, copied from deploy/config/tenants/veyviz-staging.*. */
const SURGE_TAINT = { effect: 'NO_SCHEDULE', key: 'veyviz.com/rollout-surge', value: 'true' };

const twoPoolCluster = (surge) => ({
  region: 'asia-south1',
  cluster_location: 'asia-south1-b',
  node_pools: {
    app: { node_locations: ['asia-south1-b'], taints: [] },
    surge: { node_locations: ['asia-south1-b', 'asia-south1-c'], ...surge },
  },
});

test('committed premium-shared-cost profiles derive demand and capacity from paired artifacts', async () => {
  const results = await validateRepositoryTopologyDomainCapacity();
  assert.deepEqual(
    results.map(({ label }) => label),
    [
      'vevyiz-tenants-premium-shared-cost',
      'veyviz-product-premium-shared-cost',
      'veyviz-staging-premium-shared-cost',
    ],
  );
  assert.deepEqual(
    results.find(({ label }) => label === 'veyviz-product-premium-shared-cost'),
    {
      label: 'veyviz-product-premium-shared-cost',
      enabled: true,
      demandedDomains: 2,
      availableDomains: ['asia-south1-a', 'asia-south1-b'],
      workloads: [
        'api-gateway-alerts',
        'api-gateway-core',
        'mobile-experience-service',
        'signaling',
        'topology-service',
        'web',
      ],
    },
  );
  assert.deepEqual(
    results.find(({ label }) => label === 'veyviz-staging-premium-shared-cost'),
    {
      label: 'veyviz-staging-premium-shared-cost',
      enabled: true,
      demandedDomains: 1,
      availableDomains: ['asia-south1-b'],
      workloads: [
        'api-gateway-alerts',
        'api-gateway-core',
        'mobile-experience-service',
        'signaling',
        'topology-service',
        'web',
      ],
    },
  );
  assert.equal(
    results.find(({ label }) => label === 'vevyiz-tenants-premium-shared-cost').enabled,
    false,
  );
});

test('mutation: staging minDomains 1 to 2 makes the gate go red', async () => {
  const fixture = await loadProfile('veyviz-staging');
  const mutatedSource = fixture.valuesSource.replace(/^ {4}minDomains: 1$/mu, '    minDomains: 2');
  assert.notEqual(mutatedSource, fixture.valuesSource, 'mutation must change the rendered values');
  assert.throws(
    () =>
      validateTopologyDomainCapacity({
        tfvars: fixture.tfvars,
        defaults: fixture.defaults,
        values: yaml.load(mutatedSource),
        label: 'veyviz-staging',
      }),
    /veyviz-staging: chart demands 2 zone topology domains but cluster provides 1 \(asia-south1-b\)/u,
  );
});

test('the committed staging surge pool is excluded from critical-workload capacity', async () => {
  const { tfvars, values } = await loadProfile('veyviz-staging');
  // Both committed pools sit in one zone today, so the exclusion cannot be seen in
  // the zone count. Assert the pool itself is judged ineligible: spread it across a
  // second zone and the schedulable count must still not follow it.
  const spread = structuredClone(tfvars);
  spread.node_pools['rollout-e2'].node_locations = ['asia-south1-b', 'asia-south1-c'];
  assert.deepEqual(deriveZoneTopologyDomains(spread), ['asia-south1-b', 'asia-south1-c']);
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(spread, values.availability.criticalWorkloads),
    ['asia-south1-b'],
  );
});

test('zone capacity deduplicates cluster_location and every untainted pool node_locations', () => {
  const tfvars = twoPoolCluster({ taints: [] });
  assert.deepEqual(deriveZoneTopologyDomains(tfvars), ['asia-south1-b', 'asia-south1-c']);
  assert.deepEqual(deriveSchedulableZoneTopologyDomains(tfvars, criticalWorkloads()), [
    'asia-south1-b',
    'asia-south1-c',
  ]);
});

test('a pool tainted NO_SCHEDULE is not capacity for workloads that do not tolerate it', () => {
  const tfvars = twoPoolCluster({ taints: [SURGE_TAINT] });
  // The fleet-wide view still sees the zone: the load balancer needs a NEG wherever
  // nodes exist, tainted or not. Only the scheduling view drops it.
  assert.deepEqual(deriveZoneTopologyDomains(tfvars), ['asia-south1-b', 'asia-south1-c']);
  assert.deepEqual(deriveSchedulableZoneTopologyDomains(tfvars, criticalWorkloads()), [
    'asia-south1-b',
  ]);
});

test('NO_EXECUTE excludes a pool and PREFER_NO_SCHEDULE does not', () => {
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      twoPoolCluster({ taints: [{ ...SURGE_TAINT, effect: 'NO_EXECUTE' }] }),
      criticalWorkloads(),
    ),
    ['asia-south1-b'],
  );
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      twoPoolCluster({ taints: [{ ...SURGE_TAINT, effect: 'PREFER_NO_SCHEDULE' }] }),
      criticalWorkloads(),
    ),
    ['asia-south1-b', 'asia-south1-c'],
  );
});

test('a toleration declared by every critical workload puts the tainted zone back', () => {
  const tfvars = twoPoolCluster({ taints: [SURGE_TAINT] });
  const tolerations = [
    { key: 'veyviz.com/rollout-surge', operator: 'Equal', value: 'true', effect: 'NoSchedule' },
  ];
  // Shared across the block, and per workload, are both read.
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(tfvars, criticalWorkloads({ tolerations })),
    ['asia-south1-b', 'asia-south1-c'],
  );
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        workloads: { web: { tolerations }, 'api-gateway-core': { tolerations } },
      }),
    ),
    ['asia-south1-b', 'asia-south1-c'],
  );
  // One workload tolerating it is not enough: the spread constraint is per workload.
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({ workloads: { web: { tolerations }, 'api-gateway-core': {} } }),
    ),
    ['asia-south1-b'],
  );
  // A workload the chart no longer schedules cannot veto the zone.
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        workloads: { web: { tolerations }, 'api-gateway-core': { enabled: false } },
      }),
    ),
    ['asia-south1-b', 'asia-south1-c'],
  );
});

test('operator Exists tolerates by key, and a wildcard toleration tolerates everything', () => {
  const tfvars = twoPoolCluster({ taints: [SURGE_TAINT] });
  const both = ['asia-south1-b', 'asia-south1-c'];
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        tolerations: [{ key: 'veyviz.com/rollout-surge', operator: 'Exists' }],
      }),
    ),
    both,
  );
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        tolerations: [{ operator: 'Exists' }],
      }),
    ),
    both,
  );
  // Right key, wrong value, and right key with the wrong effect, both miss.
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        tolerations: [{ key: 'veyviz.com/rollout-surge', value: 'false' }],
      }),
    ),
    ['asia-south1-b'],
  );
  assert.deepEqual(
    deriveSchedulableZoneTopologyDomains(
      tfvars,
      criticalWorkloads({
        tolerations: [{ key: 'veyviz.com/rollout-surge', value: 'true', effect: 'NoExecute' }],
      }),
    ),
    ['asia-south1-b'],
  );
});

test('unreadable taints and tolerations fail closed instead of handing back capacity', () => {
  assert.throws(
    () =>
      deriveSchedulableZoneTopologyDomains(
        twoPoolCluster({ taints: { effect: 'NO_SCHEDULE' } }),
        criticalWorkloads(),
        'bad-taints',
      ),
    /bad-taints: node pool surge taints must be an array/u,
  );
  assert.throws(
    () =>
      deriveSchedulableZoneTopologyDomains(
        twoPoolCluster({ taints: [{ effect: 'NO_SCHEDULE' }] }),
        criticalWorkloads(),
        'keyless',
      ),
    /keyless: node pool surge has an unreadable taint/u,
  );
  assert.throws(
    () =>
      deriveSchedulableZoneTopologyDomains(
        twoPoolCluster({ taints: [{ ...SURGE_TAINT, effect: 'MAYBE_NOT' }] }),
        criticalWorkloads(),
        'odd-effect',
      ),
    /odd-effect: node pool surge taint veyviz.com\/rollout-surge has unrecognised effect/u,
  );
  assert.throws(
    () =>
      deriveSchedulableZoneTopologyDomains(
        twoPoolCluster({ taints: [SURGE_TAINT] }),
        criticalWorkloads({ tolerations: [{ key: 'veyviz.com/rollout-surge', operator: 'In' }] }),
        'odd-operator',
      ),
    /odd-operator: unrecognised toleration operator "In"/u,
  );
});

test('a cluster whose every pool is tainted has no capacity at all, not one domain', () => {
  assert.throws(
    () =>
      deriveSchedulableZoneTopologyDomains(
        {
          region: 'asia-south1',
          cluster_location: 'asia-south1-b',
          node_pools: {
            surge: { node_locations: ['asia-south1-b'], taints: [SURGE_TAINT] },
          },
        },
        criticalWorkloads(),
        'all-tainted',
      ),
    /all-tainted: every node pool \(surge\) is tainted against the chart's critical workloads/u,
  );
});

test('regional cluster_location is validated but only concrete pool zones count as domains', () => {
  assert.deepEqual(
    deriveZoneTopologyDomains({
      region: 'asia-south1',
      cluster_location: 'asia-south1',
      node_pools: { app: { node_locations: ['asia-south1-a', 'asia-south1-b'] } },
    }),
    ['asia-south1-a', 'asia-south1-b'],
  );
});

test('missing and empty node_locations fail closed', async () => {
  const { tfvars } = await loadProfile('veyviz-staging');
  const poolName = Object.keys(tfvars.node_pools)[0];
  const missing = structuredClone(tfvars);
  delete missing.node_pools[poolName].node_locations;
  assert.throws(
    () => deriveZoneTopologyDomains(missing, 'missing'),
    new RegExp(`missing: node pool ${poolName} node_locations must be a non-empty array`, 'u'),
  );
  const empty = structuredClone(tfvars);
  empty.node_pools[poolName].node_locations = [];
  assert.throws(
    () => deriveZoneTopologyDomains(empty, 'empty'),
    new RegExp(`empty: node pool ${poolName} node_locations must be a non-empty array`, 'u'),
  );
});

test('unknown topologyKey fails closed instead of guessing capacity', async () => {
  const fixture = await loadProfile('veyviz-staging');
  fixture.values.availability.criticalWorkloads.topologyKey = 'kubernetes.io/hostname';
  assert.throws(
    () =>
      validateTopologyDomainCapacity({
        tfvars: fixture.tfvars,
        defaults: fixture.defaults,
        values: fixture.values,
        label: 'unknown-key',
      }),
    /unknown-key: unrecognised topologyKey .*kubernetes.io\/hostname/u,
  );
});

async function temporaryGateRoot(run) {
  const root = await mkdtemp(resolve(tmpdir(), 'veyviz-topology-domain-gate-'));
  try {
    await mkdir(resolve(root, 'deploy/config/tenants'), { recursive: true });
    await mkdir(resolve(root, 'deploy/helm/veyviz-hub'), { recursive: true });
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeDefaults(root) {
  await writeFile(
    resolve(root, 'deploy/helm/veyviz-hub/values.yaml'),
    await readFile(defaultsPath, 'utf8'),
    'utf8',
  );
}

/** Writes one `<project>.<profile>` pair into a scratch repository root. */
async function writePair(root, project, profile, { tfvars, valuesSource }) {
  if (tfvars !== null) {
    await writeFile(
      resolve(root, `deploy/config/tenants/${project}.${profile}.tfvars.json`),
      typeof tfvars === 'string' ? tfvars : JSON.stringify(tfvars, null, 2),
      'utf8',
    );
  }
  if (valuesSource !== null) {
    await writeFile(
      resolve(root, `deploy/helm/veyviz-hub/${project}-${profile}.yaml`),
      valuesSource,
      'utf8',
    );
  }
}

test('a profile that is not named premium-shared-cost is discovered and checked', async () => {
  const { tfvars, valuesSource } = await loadProfile('veyviz-staging');
  await temporaryGateRoot(async (root) => {
    // A single-zone HA profile: same cluster shape, minDomains raised to 2. The old
    // suffix filter never looked at a file named like this.
    await writePair(root, 'veyviz-staging', 'ha', {
      tfvars,
      valuesSource: valuesSource.replace(/^ {4}minDomains: 1$/mu, '    minDomains: 2'),
    });
    await writeDefaults(root);
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /veyviz-staging-ha: chart demands 2 zone topology domains but cluster provides 1/u,
    );

    // And it passes once the demand matches, so the discovery is not just failing.
    await writePair(root, 'veyviz-staging', 'ha', { tfvars, valuesSource });
    const results = await validateRepositoryTopologyDomainCapacity({ root });
    assert.deepEqual(
      results.map(({ label, demandedDomains, availableDomains }) => ({
        label,
        demandedDomains,
        availableDomains,
      })),
      [{ label: 'veyviz-staging-ha', demandedDomains: 1, availableDomains: ['asia-south1-b'] }],
    );
  });
});

test('a Helm profile without its paired tfvars file fails closed', async () => {
  await temporaryGateRoot(async (root) => {
    await writeDefaults(root);
    const { valuesSource } = await loadProfile('veyviz-staging');
    await writeFile(
      resolve(root, 'deploy/helm/veyviz-hub/orphan-premium-shared-cost.yaml'),
      valuesSource,
      'utf8',
    );
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /orphan-premium-shared-cost: .* is a chart deployment profile but no tfvars file .* pairs with it/u,
    );
  });
});

test('a cluster tfvars without its paired Helm values file fails closed', async () => {
  const { tfvars, valuesSource } = await loadProfile('veyviz-staging');
  await temporaryGateRoot(async (root) => {
    await writeDefaults(root);
    await writePair(root, 'veyviz-staging', 'premium-shared-cost', { tfvars, valuesSource });
    // Half a rendered HA profile: the cluster landed, the chart values did not.
    await writePair(root, 'veyviz-staging', 'ha', { tfvars, valuesSource: null });
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /veyviz-staging-ha: .* provisions a cluster for veyviz-staging, .* but no Helm values file .* pairs with it/u,
    );
  });
});

test('a cell composed from values overlays instead of a profile file is not a broken pair', async () => {
  const { tfvars, valuesSource } = await loadProfile('veyviz-staging');
  await temporaryGateRoot(async (root) => {
    await writeDefaults(root);
    await writePair(root, 'veyviz-staging', 'premium-shared-cost', { tfvars, valuesSource });
    // veyviz-qa's shape: a real cluster for a project the chart has no profile for.
    await writePair(root, 'veyviz-qa', 'premium-cell', {
      tfvars: { ...tfvars, gcp_project_id: 'veyviz-qa' },
      valuesSource: null,
    });
    const results = await validateRepositoryTopologyDomainCapacity({ root });
    assert.deepEqual(
      results.map(({ label }) => label),
      ['veyviz-staging-premium-shared-cost'],
    );
  });
});

test('two files that resolve to the same profile name fail closed', async () => {
  const { tfvars, valuesSource } = await loadProfile('veyviz-staging');
  await temporaryGateRoot(async (root) => {
    await writeDefaults(root);
    await writePair(root, 'veyviz-staging', 'ha', { tfvars, valuesSource });
    await writeFile(
      resolve(root, 'deploy/helm/veyviz-hub/veyviz.staging.ha.yaml'),
      valuesSource,
      'utf8',
    );
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /resolve to the same profile veyviz-staging-ha; the pairing would be ambiguous/u,
    );
  });
});

test('missing chart defaults fail closed before profiles can be skipped', async () => {
  await temporaryGateRoot(async (root) => {
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /deploy\/helm\/veyviz-hub\/values\.yaml: missing or unreadable/u,
    );
  });
});

test('empty and unparseable artifacts fail closed', async () => {
  await temporaryGateRoot(async (root) => {
    await writeDefaults(root);
    const tfvarsPath = resolve(
      root,
      'deploy/config/tenants/broken.premium-shared-cost.tfvars.json',
    );
    const valuesPath = resolve(root, 'deploy/helm/veyviz-hub/broken-premium-shared-cost.yaml');
    await writeFile(tfvarsPath, '', 'utf8');
    await writeFile(valuesPath, 'availability: {}\n', 'utf8');
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /broken-premium-shared-cost tfvars: input is missing or empty/u,
    );

    await writeFile(tfvarsPath, '{', 'utf8');
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /broken-premium-shared-cost tfvars: unreadable JSON/u,
    );

    const { tfvars } = await loadProfile('veyviz-staging');
    await writeFile(tfvarsPath, JSON.stringify(tfvars), 'utf8');
    await writeFile(valuesPath, 'availability: [', 'utf8');
    await assert.rejects(
      validateRepositoryTopologyDomainCapacity({ root }),
      /broken-premium-shared-cost Helm values: unreadable YAML/u,
    );
  });
});
