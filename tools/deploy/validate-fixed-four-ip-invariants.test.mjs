import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  CLUSTER_SAFETY_RULE_IDS,
  EXTERNAL_IPV4_ROLES,
  GKE_CONTROL_PLANE_PUBLIC_ROLE,
  RULES,
  VALIDATION_RULE_IDS,
  parseCliArguments,
  readTerraformPlan,
  validateFixedFourIpPlan,
} from './validate-fixed-four-ip-invariants.mjs';

const mutationRuleId = process.env.FIXED_FOUR_IP_TEST_MUTATION ?? null;

async function loadMutatedValidator(ruleId) {
  const source = await readFile(
    new URL('./validate-fixed-four-ip-invariants.mjs', import.meta.url),
    'utf8',
  );
  const needle = 'const disabledRuleIds = new Set();';
  assert.equal(source.includes(needle), true, 'mutation seam moved without updating the test');
  const mutatedSource = source.replace(needle, `const disabledRuleIds = new Set(['${ruleId}']);`);
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(mutatedSource).toString('base64')}#${ruleId}`;
  return (await import(moduleUrl)).validateFixedFourIpPlan;
}

let validatorUnderTest = validateFixedFourIpPlan;
if (mutationRuleId !== null) validatorUnderTest = await loadMutatedValidator(mutationRuleId);

function resource(type, name, address, values) {
  return {
    address,
    mode: 'managed',
    type,
    name,
    provider_name: 'registry.terraform.io/hashicorp/test',
    schema_version: 0,
    values,
  };
}

function validPlan() {
  const browser = resource(
    'google_compute_global_address',
    'browser_admin',
    'google_compute_global_address.browser_admin[0]',
    {
      address_type: 'EXTERNAL',
      ip_version: 'IPV4',
      name: 'veyviz-staging-browser-admin-ip',
      address: '192.0.2.10',
      self_link: 'https://compute.googleapis.com/global/addresses/veyviz-staging-browser-admin-ip',
    },
  );
  const ingest = resource(
    'google_compute_global_address',
    'ingest',
    'module.global_edge[0].google_compute_global_address.ingest[0]',
    {
      address_type: 'EXTERNAL',
      ip_version: 'IPV4',
      name: 'veyviz-staging-ingest-ip',
      address: '192.0.2.11',
      self_link: 'https://compute.googleapis.com/global/addresses/veyviz-staging-ingest-ip',
    },
  );
  const shared = resource(
    'google_compute_address',
    'shared_media',
    'module.foundation[0].google_compute_address.shared_media[0]',
    {
      address_type: 'EXTERNAL',
      name: 'veyviz-staging-shared-media-ip',
      address: '192.0.2.12',
      self_link:
        'https://compute.googleapis.com/regions/asia-south1/addresses/veyviz-staging-shared-media-ip',
    },
  );
  const cloudNatAddress = resource(
    'google_compute_address',
    'cloud_nat',
    'module.foundation[0].google_compute_address.cloud_nat[0]',
    {
      address_type: 'EXTERNAL',
      name: 'veyviz-staging-nat-ip',
      address: '192.0.2.13',
      self_link:
        'https://compute.googleapis.com/regions/asia-south1/addresses/veyviz-staging-nat-ip',
    },
  );
  const cluster = resource(
    'google_container_cluster',
    'this',
    'module.foundation[0].google_container_cluster.this[0]',
    {
      name: 'veyviz-staging-gke-asia-south1',
      endpoint: '192.0.2.14',
      master_authorized_networks_config: [],
      private_cluster_config: [
        {
          enable_private_nodes: true,
          enable_private_endpoint: false,
          master_ipv4_cidr_block: '172.16.0.0/28',
        },
      ],
    },
  );
  const appPool = resource(
    'google_container_node_pool',
    'pool',
    "module.foundation[0].google_container_node_pool.pool['app-e2']",
    { name: 'app-e2', network_config: [{ enable_private_nodes: true }] },
  );
  const rolloutPool = resource(
    'google_container_node_pool',
    'pool',
    "module.foundation[0].google_container_node_pool.pool['rollout-e2']",
    { name: 'rollout-e2', network_config: [{ enable_private_nodes: true }] },
  );
  const nat = resource(
    'google_compute_router_nat',
    'nat',
    'module.foundation[0].google_compute_router_nat.nat[0]',
    {
      name: 'veyviz-staging-gke-asia-south1-nat',
      nat_ip_allocate_option: 'MANUAL_ONLY',
      nat_ips: [cloudNatAddress.values.self_link],
    },
  );
  const unrelated = resource(
    'google_project_service',
    'required',
    "module.foundation[0].google_project_service.required['compute.googleapis.com']",
    { service: 'compute.googleapis.com' },
  );
  const plannedResources = [
    browser,
    ingest,
    shared,
    cloudNatAddress,
    cluster,
    appPool,
    rolloutPool,
    nat,
    unrelated,
  ];
  return {
    format_version: '1.2',
    terraform_version: '1.13.1',
    complete: true,
    errored: false,
    planned_values: {
      root_module: {
        resources: [browser],
        child_modules: [
          {
            address: 'module.foundation[0]',
            resources: [shared, cloudNatAddress, cluster, appPool, rolloutPool, nat, unrelated],
          },
          { address: 'module.global_edge[0]', resources: [ingest] },
        ],
      },
    },
    resource_changes: plannedResources.map((planned) => ({
      ...structuredClone(planned),
      change: {
        actions: ['no-op'],
        before: structuredClone(planned.values),
        after: structuredClone(planned.values),
        after_unknown: {},
      },
    })),
    configuration: {
      root_module: {
        resources: [],
        module_calls: {
          foundation: {
            source: '../../modules/gke-foundation',
            module: {
              resources: [
                {
                  address: 'google_compute_router_nat.nat',
                  mode: 'managed',
                  type: 'google_compute_router_nat',
                  name: 'nat',
                  expressions: {
                    nat_ips: {
                      references: [
                        'google_compute_address.cloud_nat',
                        'google_compute_address.cloud_nat.self_link',
                      ],
                    },
                  },
                },
              ],
            },
          },
        },
      },
    },
  };
}

function plannedResources(plan) {
  const result = [];
  function visit(module) {
    if (Array.isArray(module?.resources)) result.push(...module.resources);
    for (const child of module?.child_modules ?? []) visit(child);
  }
  visit(plan.planned_values?.root_module);
  return result;
}

function findPlanned(plan, address) {
  return plannedResources(plan).find((candidate) => candidate.address === address);
}

function findChange(plan, address) {
  return plan.resource_changes.find((candidate) => candidate.address === address);
}

function addResource(plan, added) {
  plan.planned_values.root_module.resources.push(added);
  plan.resource_changes.push({
    ...structuredClone(added),
    change: {
      actions: ['create'],
      before: null,
      after: structuredClone(added.values),
      after_unknown: {},
    },
  });
}

function removePlanned(plan, address) {
  function visit(module) {
    if (Array.isArray(module?.resources)) {
      module.resources = module.resources.filter((resource) => resource.address !== address);
    }
    for (const child of module?.child_modules ?? []) visit(child);
  }
  visit(plan.planned_values.root_module);
}

function removeEverywhere(plan, predicate) {
  for (const candidate of [...plannedResources(plan)]) {
    if (predicate(candidate)) removePlanned(plan, candidate.address);
  }
  plan.resource_changes = plan.resource_changes.filter((candidate) => !predicate(candidate));
}

function mutateBoth(plan, address, mutate) {
  const planned = findPlanned(plan, address);
  const change = findChange(plan, address);
  mutate(planned.values);
  mutate(change.change.after);
}

function validate(plan) {
  return validatorUnderTest(plan);
}

function expectRule(plan, ruleId) {
  const result = validate(plan);
  assert.equal(result.valid, false, `${ruleId} fixture must fail`);
  assert.ok(
    result.issues.some((issue) => issue.startsWith(`[${ruleId}]`)),
    `${ruleId} issue missing from:\n${result.issues.join('\n')}`,
  );
}

const addresses = Object.freeze({
  browser: 'google_compute_global_address.browser_admin[0]',
  ingest: 'module.global_edge[0].google_compute_global_address.ingest[0]',
  shared: 'module.foundation[0].google_compute_address.shared_media[0]',
  cloudNat: 'module.foundation[0].google_compute_address.cloud_nat[0]',
  cluster: 'module.foundation[0].google_container_cluster.this[0]',
  appPool: "module.foundation[0].google_container_node_pool.pool['app-e2']",
  rolloutPool: "module.foundation[0].google_container_node_pool.pool['rollout-e2']",
  nat: 'module.foundation[0].google_compute_router_nat.nat[0]',
});

function branchCases() {
  return [
    { ruleId: RULES.PLAN_OBJECT, make: () => null },
    {
      ruleId: RULES.TOP_LEVEL_KEYS,
      make: () => ({ ...validPlan(), surpriseInventory: {} }),
    },
    {
      ruleId: RULES.FORMAT_VERSION,
      make: () => ({ ...validPlan(), format_version: '2.0' }),
    },
    {
      ruleId: RULES.TERRAFORM_VERSION,
      make: () => ({ ...validPlan(), terraform_version: 'unknown' }),
    },
    {
      ruleId: RULES.PLAN_STATUS,
      make: () => ({ ...validPlan(), complete: false }),
    },
    {
      ruleId: RULES.PLANNED_VALUES,
      make: () => {
        const plan = validPlan();
        delete plan.planned_values;
        return plan;
      },
    },
    {
      ruleId: RULES.RESOURCE_CHANGES,
      make: () => {
        const plan = validPlan();
        delete plan.resource_changes;
        return plan;
      },
    },
    {
      ruleId: RULES.CONFIGURATION,
      make: () => {
        const plan = validPlan();
        delete plan.configuration;
        return plan;
      },
    },
    {
      ruleId: RULES.PLANNED_ROOT_MODULE,
      make: () => {
        const plan = validPlan();
        delete plan.planned_values.root_module;
        return plan;
      },
    },
    {
      ruleId: RULES.CONFIGURATION_ROOT_MODULE,
      make: () => {
        const plan = validPlan();
        delete plan.configuration.root_module;
        return plan;
      },
    },
    {
      ruleId: RULES.PLANNED_RESOURCES_NONEMPTY,
      make: () => {
        const plan = validPlan();
        plan.planned_values.root_module = { resources: [], child_modules: [] };
        return plan;
      },
    },
    {
      ruleId: RULES.RESOURCE_CHANGES_NONEMPTY,
      make: () => ({ ...validPlan(), resource_changes: [] }),
    },
    {
      ruleId: RULES.RELEVANT_RESOURCES_NONEMPTY,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.type !== 'google_project_service');
        return plan;
      },
    },
    {
      ruleId: RULES.RESOURCE_COMPLETENESS,
      make: () => {
        const plan = validPlan();
        removePlanned(plan, addresses.rolloutPool);
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_COUNT,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.address === addresses.shared);
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_ROLES,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.address === addresses.shared);
        addResource(
          plan,
          resource(
            'google_compute_address',
            'mystery',
            'module.other.google_compute_address.mystery[0]',
            {
              address_type: 'EXTERNAL',
              name: 'mystery-ip',
              address: '192.0.2.20',
            },
          ),
        );
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_SCOPE,
      make: () => {
        const plan = validPlan();
        const browser = findPlanned(plan, addresses.browser);
        const change = findChange(plan, addresses.browser);
        browser.type = 'google_compute_address';
        change.type = 'google_compute_address';
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_EXISTS,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.shared, (values) => {
          values.exists = false;
        });
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_NAME,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.shared, (values) => {
          values.name = '';
        });
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_IP,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.shared, (values) => {
          delete values.address;
        });
        return plan;
      },
    },
    {
      ruleId: RULES.ADDRESS_UNIQUE,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.shared, (values) => {
          values.address = '192.0.2.13';
        });
        return plan;
      },
    },
    {
      ruleId: RULES.CLUSTER_COUNT,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.address === addresses.cluster);
        return plan;
      },
    },
    {
      ruleId: RULES.CLUSTER_PRIVATE_NODES,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.cluster, (values) => {
          values.private_cluster_config[0].enable_private_nodes = false;
        });
        return plan;
      },
    },
    {
      ruleId: RULES.CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.cluster, (values) => {
          delete values.endpoint;
        });
        return plan;
      },
    },
    {
      ruleId: RULES.CLUSTER_REPLACEMENT,
      make: () => {
        const plan = validPlan();
        findChange(plan, addresses.cluster).change.actions = ['delete', 'create'];
        return plan;
      },
    },
    {
      ruleId: RULES.NODE_POOL_COUNT,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.type === 'google_container_node_pool');
        return plan;
      },
    },
    {
      ruleId: RULES.NODE_POOL_NAMES,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.appPool, (values) => {
          values.name = 'arbitrary-pool';
        });
        return plan;
      },
    },
    {
      ruleId: RULES.NODE_POOL_PRIVATE_NODES,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.appPool, (values) => {
          values.network_config[0].enable_private_nodes = false;
        });
        return plan;
      },
    },
    {
      ruleId: RULES.NAT_COUNT,
      make: () => {
        const plan = validPlan();
        removeEverywhere(plan, (candidate) => candidate.address === addresses.nat);
        return plan;
      },
    },
    {
      ruleId: RULES.NAT_MANUAL_ONLY,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.nat, (values) => {
          values.nat_ip_allocate_option = 'AUTO_ONLY';
        });
        return plan;
      },
    },
    {
      ruleId: RULES.NAT_IP_COUNT,
      make: () => {
        const plan = validPlan();
        mutateBoth(plan, addresses.nat, (values) => {
          values.nat_ips = [];
        });
        return plan;
      },
    },
    {
      ruleId: RULES.NAT_IP_CONSUMER,
      make: () => {
        const plan = validPlan();
        const wrong = findPlanned(plan, addresses.shared).values.self_link;
        mutateBoth(plan, addresses.nat, (values) => {
          values.nat_ips = [wrong];
        });
        return plan;
      },
    },
    {
      ruleId: RULES.PUBLIC_LOAD_BALANCER,
      make: () => {
        const plan = validPlan();
        addResource(
          plan,
          resource('kubernetes_service_v1', 'unaccounted', 'kubernetes_service_v1.unaccounted', {
            metadata: [{ name: 'unaccounted', annotations: {} }],
            spec: [{ type: 'LoadBalancer' }],
          }),
        );
        return plan;
      },
    },
  ];
}

test('accepts a complete rendered Terraform plan and reports in-place cluster action', () => {
  const result = validate(validPlan());
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.deepEqual(result.summary.externalIpv4Roles, EXTERNAL_IPV4_ROLES);
  assert.equal(result.summary.externalIpv4Count, 4);
  assert.deepEqual(result.summary.publicIpv4Roles, [
    ...EXTERNAL_IPV4_ROLES,
    GKE_CONTROL_PLANE_PUBLIC_ROLE,
  ]);
  assert.equal(result.summary.publicIpv4Count, 5);
  assert.equal(result.summary.controlPlaneEndpoint, '192.0.2.14');
  assert.equal(result.summary.controlPlaneEndpointAccess, 'external-unrestricted');
  assert.equal(result.summary.controlPlaneAuthorizedNetworkCount, 0);
  assert.equal(result.summary.nodePoolCount, 2);
  assert.deepEqual(result.summary.clusterActions, ['no-op']);
  assert.equal(result.summary.clusterReplacement, false);
});

test('accepts plan-computed new addresses and a NAT reference derived from configuration', () => {
  const plan = validPlan();
  for (const address of [addresses.shared, addresses.cloudNat]) {
    const planned = findPlanned(plan, address);
    const change = findChange(plan, address);
    delete planned.values.address;
    delete change.change.after.address;
    change.change.actions = ['create'];
    change.change.after_unknown.address = true;
  }
  const nat = findPlanned(plan, addresses.nat);
  const natChange = findChange(plan, addresses.nat);
  delete nat.values.nat_ips;
  delete natChange.change.after.nat_ips;
  natChange.change.actions = ['create'];
  natChange.change.after_unknown.nat_ips = [true];

  const result = validate(plan);
  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('counts a plan-computed fresh GKE endpoint as public IP role five', () => {
  const plan = validPlan();
  mutateBoth(plan, addresses.cluster, (values) => {
    delete values.endpoint;
  });
  const clusterChange = findChange(plan, addresses.cluster);
  clusterChange.change.actions = ['create'];
  clusterChange.change.after_unknown.endpoint = true;

  const result = validate(plan);
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.summary.publicIpv4Count, 5);
  assert.equal(result.summary.controlPlaneEndpoint, 'planned-computed');
  assert.equal(result.summary.controlPlaneEndpointAccess, 'external-unrestricted');
});

// Changed assertion, 2026-08-09. This test used to assert valid === true on a plan that
// deletes and recreates the GKE cluster, so the gate exited 0 on the single most
// destructive plan Terraform can emit. Reporting a replacement in the summary is not a
// gate; refusing it is. The opt-in mirror below is the only way through.
test('refuses a cluster replacement rendered in resource_changes', () => {
  const plan = validPlan();
  findChange(plan, addresses.cluster).change.actions = ['delete', 'create'];
  const result = validate(plan);
  assert.equal(result.valid, false, 'a cluster replacement must fail the gate');
  assert.ok(
    result.issues.some((issue) => issue.startsWith(`[${RULES.CLUSTER_REPLACEMENT}]`)),
    `CLUSTER_REPLACEMENT issue missing from:\n${result.issues.join('\n')}`,
  );
  assert.equal(result.summary.clusterReplacement, true);
  assert.equal(result.summary.clusterReplacementAllowed, false);
});

// CRITICAL, cross-engine review 2026-08-09. The detector used to look up only the
// SURVIVING cluster's exact address, so a rebuild that moves the cluster to another
// module, index or for_each key showed a lone ["create"] there and passed. The delete of
// the old cluster is a separate resource_changes entry at a different address, and
// completeness discards delete-only entries, so nothing else caught it either.
test('refuses a cluster rebuild whose delete and create sit at different addresses', () => {
  const plan = validPlan();
  const retired = {
    address: 'module.legacy_foundation[0].google_container_cluster.this[0]',
    mode: 'managed',
    type: 'google_container_cluster',
    name: 'this',
    change: {
      actions: ['delete'],
      before: { name: 'veyviz-staging-gke-asia-south1' },
      after: null,
      after_unknown: {},
    },
  };
  plan.resource_changes.push(retired);
  findChange(plan, addresses.cluster).change.actions = ['create'];
  const result = validate(plan);
  assert.equal(result.valid, false, 'a cross-address cluster rebuild must fail the gate');
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.startsWith(`[${RULES.CLUSTER_REPLACEMENT}]`) &&
        issue.includes('module.legacy_foundation[0].google_container_cluster.this[0]'),
    ),
    `CLUSTER_REPLACEMENT must name the destroyed cluster:\n${result.issues.join('\n')}`,
  );
  assert.equal(result.summary.clusterReplacement, true);
});

test('refuses a delete-only cluster change with no replacement in the same plan', () => {
  const plan = validPlan();
  findChange(plan, addresses.cluster).change.actions = ['delete'];
  const result = validate(plan);
  assert.equal(result.valid, false, 'destroying the cluster outright must fail the gate');
  assert.ok(
    result.issues.some((issue) => issue.startsWith(`[${RULES.CLUSTER_REPLACEMENT}]`)),
    `CLUSTER_REPLACEMENT issue missing from:\n${result.issues.join('\n')}`,
  );
});

test('accepts a cluster replacement only under the explicit opt-in flag', () => {
  const plan = validPlan();
  findChange(plan, addresses.cluster).change.actions = ['delete', 'create'];
  const result = validatorUnderTest(plan, { allowClusterReplacement: true });
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.summary.clusterReplacement, true);
  assert.equal(result.summary.clusterReplacementAllowed, true);
});

test('the cluster-replacement opt-in is off unless argv asks for it', () => {
  assert.deepEqual(parseCliArguments(['foundation.tfplan']), {
    planPath: 'foundation.tfplan',
    cwd: undefined,
    allowClusterReplacement: false,
    clusterSafetyOnly: false,
  });
  assert.deepEqual(parseCliArguments(['--allow-cluster-replacement', 'foundation.tfplan']), {
    planPath: 'foundation.tfplan',
    cwd: undefined,
    allowClusterReplacement: true,
    clusterSafetyOnly: false,
  });
  assert.deepEqual(parseCliArguments(['--chdir', 'deploy/terraform/envs/prod', 'edge.tfplan']), {
    planPath: 'edge.tfplan',
    cwd: 'deploy/terraform/envs/prod',
    allowClusterReplacement: false,
    clusterSafetyOnly: false,
  });
  assert.deepEqual(parseCliArguments(['--cluster-safety-only', 'foundation.tfplan']), {
    planPath: 'foundation.tfplan',
    cwd: undefined,
    allowClusterReplacement: false,
    clusterSafetyOnly: true,
  });
  // A near miss must not read as the opt-in.
  assert.throws(
    () => parseCliArguments(['--allow-cluster-replacements', 'edge.tfplan']),
    /unknown option/u,
  );
  assert.throws(() => parseCliArguments(['--chdir']), /--chdir requires a directory/u);
  assert.throws(
    () => parseCliArguments(['--chdir', '--allow-cluster-replacement', 'edge.tfplan']),
    /--chdir requires a directory/u,
  );
  assert.throws(() => parseCliArguments([]), /saved Terraform plan path is required/u);
  assert.throws(() => parseCliArguments(['a.tfplan', 'b.tfplan']), /exactly one saved plan path/u);
});

test('ignores read-only address data sources while counting managed consumers', () => {
  const plan = validPlan();
  const selected = resource(
    'google_compute_global_address',
    'browser_admin',
    "module.global_edge[0].data.google_compute_global_address.browser_admin['selected']",
    {
      address_type: 'EXTERNAL',
      name: 'veyviz-staging-browser-admin-ip',
      address: '192.0.2.10',
    },
  );
  selected.mode = 'data';
  plan.planned_values.root_module.resources.push(selected);
  const result = validate(plan);
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.summary.externalIpv4Count, 4);
});

for (const { ruleId, make } of branchCases()) {
  test(`validation branch ${ruleId} rejects its isolated mutation`, () => {
    expectRule(make(), ruleId);
  });
}

test('reviewer violation 1: fifth regional address outside the old consumer array fails', () => {
  const plan = validPlan();
  addResource(
    plan,
    resource('google_compute_address', 'debug', 'module.debug.google_compute_address.debug[0]', {
      address_type: 'EXTERNAL',
      name: 'debug-ip',
      address: '192.0.2.21',
    }),
  );
  expectRule(plan, RULES.ADDRESS_COUNT);
});

test('reviewer violation 2: unaccounted public LoadBalancer Service fails', () => {
  const plan = validPlan();
  addResource(
    plan,
    resource('kubernetes_service_v1', 'public', 'kubernetes_service_v1.public', {
      metadata: [{ name: 'public', annotations: {} }],
      spec: [{ type: 'LoadBalancer' }],
    }),
  );
  expectRule(plan, RULES.PUBLIC_LOAD_BALANCER);
});

test('reviewer violation 3: three node pools fail', () => {
  const plan = validPlan();
  addResource(
    plan,
    resource(
      'google_container_node_pool',
      'pool',
      "module.foundation[0].google_container_node_pool.pool['third']",
      { name: 'third' },
    ),
  );
  expectRule(plan, RULES.NODE_POOL_COUNT);
});

test('reviewer violation 4: four node pools fail', () => {
  const plan = validPlan();
  for (const name of ['third', 'fourth']) {
    addResource(
      plan,
      resource(
        'google_container_node_pool',
        'pool',
        `module.foundation[0].google_container_node_pool.pool['${name}']`,
        { name },
      ),
    );
  }
  expectRule(plan, RULES.NODE_POOL_COUNT);
});

test('reviewer violation 5: app-e2 replaced by arbitrary pool name fails', () => {
  const plan = validPlan();
  mutateBoth(plan, addresses.appPool, (values) => {
    values.name = 'anything-goes';
  });
  expectRule(plan, RULES.NODE_POOL_NAMES);
});

test('reviewer violation 6: incomplete node-pool capture fails completeness', () => {
  const plan = validPlan();
  removePlanned(plan, addresses.rolloutPool);
  expectRule(plan, RULES.RESOURCE_COMPLETENESS);
});

test('reviewer violation 7: incomplete node capture fails completeness', () => {
  const plan = validPlan();
  removePlanned(plan, addresses.cluster);
  expectRule(plan, RULES.RESOURCE_COMPLETENESS);
});

test('reviewer violation 8: named shared-media resource exists=false fails', () => {
  const plan = validPlan();
  mutateBoth(plan, addresses.shared, (values) => {
    values.exists = false;
  });
  expectRule(plan, RULES.ADDRESS_EXISTS);
});

test('reviewer violation 9: NAT address differs from named consumer fails', () => {
  const plan = validPlan();
  const wrong = findPlanned(plan, addresses.shared).values.self_link;
  mutateBoth(plan, addresses.nat, (values) => {
    values.nat_ips = [wrong];
  });
  expectRule(plan, RULES.NAT_IP_CONSUMER);
});

test('reviewer violation 10: unexpected fifthProductIp top-level object fails', () => {
  const plan = validPlan();
  plan.fifthProductIp = { exists: true };
  expectRule(plan, RULES.TOP_LEVEL_KEYS);
});

test('existing rejection: missing address fails', () => {
  const plan = validPlan();
  mutateBoth(plan, addresses.shared, (values) => {
    delete values.address;
  });
  expectRule(plan, RULES.ADDRESS_IP);
});

test('existing rejection: duplicate address fails', () => {
  const plan = validPlan();
  mutateBoth(plan, addresses.shared, (values) => {
    values.address = '192.0.2.13';
  });
  expectRule(plan, RULES.ADDRESS_UNIQUE);
});

test('existing rejection: fifth consumer inside a declared list is still a fifth plan resource', () => {
  const plan = validPlan();
  addResource(
    plan,
    resource('google_compute_global_address', 'fifth', 'google_compute_global_address.fifth[0]', {
      address_type: 'EXTERNAL',
      ip_version: 'IPV4',
      name: 'fifth-ip',
      address: '192.0.2.22',
    }),
  );
  expectRule(plan, RULES.ADDRESS_COUNT);
});

test('existing rejection: missing nodePools fails', () => {
  const plan = validPlan();
  removeEverywhere(plan, (candidate) => candidate.type === 'google_container_node_pool');
  expectRule(plan, RULES.NODE_POOL_COUNT);
});

test('unknown NAT address must still reference cloud_nat in rendered configuration', () => {
  const plan = validPlan();
  const nat = findPlanned(plan, addresses.nat);
  const natChange = findChange(plan, addresses.nat);
  delete nat.values.nat_ips;
  delete natChange.change.after.nat_ips;
  natChange.change.actions = ['create'];
  natChange.change.after_unknown.nat_ips = [true];
  plan.configuration.root_module.module_calls.foundation.module.resources[0].expressions.nat_ips.references =
    ['google_compute_address.shared_media.self_link'];
  expectRule(plan, RULES.NAT_IP_CONSUMER);
});

// CRITICAL, cross-engine review 2026-08-09. The Foundation stage plans
// create_global_edge=false and so builds three of the four addresses by construction. The
// runner used to skip the gate entirely for that stage - and Foundation is the plan that
// would replace the cluster. Scope is now derived from the plan's OWN variables block, so
// the stage is covered without any caller getting to declare its own expectations.
function foundationPlan() {
  const plan = validPlan();
  removeEverywhere(plan, (candidate) => candidate.address === addresses.ingest);
  plan.variables = {
    create_global_edge: { value: false },
    create_browser_admin_global_ip: { value: true },
    create_gke_foundation: { value: true },
  };
  return plan;
}

test('a Foundation plan with three of four addresses passes on its own variables block', () => {
  const result = validate(foundationPlan());
  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.summary.externalIpv4Count, 3);
  assert.deepEqual(result.summary.expectedExternalIpv4Roles, [
    'browser-admin-global',
    'shared-media-regional',
    'cloud-nat-regional',
  ]);
});

test('a Foundation plan still fails on a cluster replacement', () => {
  const plan = foundationPlan();
  findChange(plan, addresses.cluster).change.actions = ['delete', 'create'];
  expectRule(plan, RULES.CLUSTER_REPLACEMENT);
});

test('a Foundation plan still fails when a fifth external address appears', () => {
  const plan = foundationPlan();
  addResource(
    plan,
    resource('google_compute_address', 'debug', 'module.debug.google_compute_address.debug[0]', {
      address_type: 'EXTERNAL',
      name: 'debug-ip',
      address: '192.0.2.31',
    }),
  );
  expectRule(plan, RULES.ADDRESS_COUNT);
});

test('a Foundation plan still fails when its own address is dropped', () => {
  const plan = foundationPlan();
  removeEverywhere(plan, (candidate) => candidate.address === addresses.shared);
  expectRule(plan, RULES.ADDRESS_COUNT);
});

// The narrowing must come from the plan and nowhere else. Anything short of an explicit
// false - no variables block, a missing key, a non-boolean - keeps every role expected,
// so a truncated or hand-edited plan cannot declare itself partial to dodge a rule.
test('partial scope fails closed on anything that is not an explicit false', () => {
  for (const variables of [
    undefined,
    {},
    { create_global_edge: {} },
    { create_global_edge: { value: null } },
    { create_global_edge: { value: 0 } },
    { create_global_edge: { value: 'False' } },
    { create_global_edge: { value: '0' } },
    { create_global_edge: { value: 'no' } },
    { create_global_edge: { value: 'true' } },
    'not-an-object',
  ]) {
    const plan = validPlan();
    removeEverywhere(plan, (candidate) => candidate.address === addresses.ingest);
    if (variables !== undefined) plan.variables = variables;
    const result = validate(plan);
    assert.equal(
      result.issues.some((issue) => issue.startsWith(`[${RULES.ADDRESS_COUNT}]`)),
      true,
      `a missing ingest address must still fail with variables ${JSON.stringify(variables)}`,
    );
    assert.deepEqual(result.summary.expectedExternalIpv4Roles, EXTERNAL_IPV4_ROLES);
  }
});

// enable_private_endpoint is an optional bool whose provider default is false, so writing
// `enable_private_endpoint = false` plans as NULL -- the zero value is indistinguishable
// from unset. Measured on the same real plan: gke-foundation/main.tf:509 sets false and
// after.private_cluster_config[0].enable_private_endpoint is null. The rule exists to
// notice the control plane STOPPING being public, since that is what changes the address
// inventory and the administration path, so only an explicit true is a finding.
test('a control plane planned as null is the public endpoint the inventory already counts', () => {
  const plan = validPlan();
  const cluster = findPlanned(plan, addresses.cluster);
  cluster.values.private_cluster_config[0].enable_private_endpoint = null;
  delete cluster.values.endpoint;
  const change = findChange(plan, addresses.cluster);
  change.change.actions = ['create'];
  change.change.after_unknown = { endpoint: true };

  const result = validate(plan);

  assert.equal(
    result.issues.some((issue) =>
      issue.startsWith(`[${RULES.CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT}]`),
    ),
    false,
  );
  assert.equal(result.summary.publicIpv4Roles.includes(GKE_CONTROL_PLANE_PUBLIC_ROLE), true);
  assert.equal(result.summary.controlPlaneEndpoint, 'planned-computed');
});

test('a control plane explicitly made private is a finding, because the inventory moves', () => {
  const plan = validPlan();
  findPlanned(plan, addresses.cluster).values.private_cluster_config[0].enable_private_endpoint =
    true;

  const result = validate(plan);

  assert.equal(
    result.issues.some((issue) =>
      issue.startsWith(`[${RULES.CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT}]`),
    ),
    true,
  );
});

// ASSERTION CHANGED, DECLARED RATHER THAN QUIETLY FLIPPED. The list above used to carry
// { value: 'false' } as a spelling that must NOT narrow. That encoded an assumption about
// Terraform's plan JSON which is factually wrong for the one path the deploy runner uses:
// `terraform plan -var create_global_edge=false` records the STRING "false", because a CLI
// -var is untyped text and conversion happens after the plan file is written. Measured on
// release-plans/20260809T121352Z/foundation.tfplan, the first real plan ever taken of this
// profile: variables.create_global_edge = { "value": "false" }.
//
// The consequence of the old assertion was not theoretical. The gate demanded the
// strict-ingest global address from the Foundation stage, which provably does not build it,
// so it failed with ADDRESS_COUNT/ADDRESS_ROLES/ADDRESS_SCOPE on a correct plan -- the
// cry-wolf outcome the rule's own comment says it exists to prevent. Every other non-boolean
// spelling still fails closed, proven above.
test('the string a terraform CLI -var actually writes narrows the expected inventory', () => {
  const plan = validPlan();
  removeEverywhere(plan, (candidate) => candidate.address === addresses.ingest);
  plan.variables = { ...plan.variables, create_global_edge: { value: 'false' } };
  const result = validate(plan);

  assert.deepEqual(result.summary.expectedExternalIpv4Roles, [
    'browser-admin-global',
    'shared-media-regional',
    'cloud-nat-regional',
  ]);
  assert.equal(
    result.issues.some((issue) => issue.startsWith(`[${RULES.ADDRESS_COUNT}]`)),
    false,
    'a Foundation plan that does not build the edge must not be asked for the edge address',
  );
});

// Production shares this module and does not use the fixed-four-IP profile at all, so its
// plans used to run no gate whatsoever. Cluster destruction is not profile-specific.
test('cluster-safety scope drops the inventory rules but never the destruction refusal', () => {
  const bare = validPlan();
  removeEverywhere(bare, (candidate) =>
    [
      'google_compute_address',
      'google_compute_global_address',
      'google_compute_router_nat',
    ].includes(candidate.type),
  );
  mutateBoth(bare, addresses.appPool, (values) => {
    values.network_config[0].enable_private_nodes = false;
  });
  assert.equal(validate(bare).valid, false, 'the full rule set must reject this plan');

  const scoped = validatorUnderTest(bare, { clusterSafetyOnly: true });
  assert.equal(scoped.valid, true, scoped.issues.join('\n'));
  assert.equal(scoped.summary.clusterSafetyOnly, true);

  findChange(bare, addresses.cluster).change.actions = ['delete', 'create'];
  const destructive = validatorUnderTest(bare, { clusterSafetyOnly: true });
  assert.equal(destructive.valid, false, 'cluster destruction must fail in every scope');
  assert.deepEqual(
    destructive.issues.map((issue) => issue.slice(1, issue.indexOf(']'))),
    [RULES.CLUSTER_REPLACEMENT],
  );
});

test('cluster-safety keeps plan-integrity rules so a malformed plan cannot pass', () => {
  const malformed = { ...validPlan(), format_version: '2.0', surpriseInventory: {} };
  const result = validatorUnderTest(malformed, { clusterSafetyOnly: true });
  assert.equal(result.valid, false);
  for (const ruleId of [RULES.FORMAT_VERSION, RULES.TOP_LEVEL_KEYS]) {
    assert.ok(
      result.issues.some((issue) => issue.startsWith(`[${ruleId}]`)),
      `${ruleId} must survive the cluster-safety scope:\n${result.issues.join('\n')}`,
    );
  }
});

test('every cluster-safety rule id is a real rule id', () => {
  for (const ruleId of CLUSTER_SAFETY_RULE_IDS) {
    assert.ok(VALIDATION_RULE_IDS.includes(ruleId), `${ruleId} is not an exported rule`);
  }
  assert.ok(CLUSTER_SAFETY_RULE_IDS.includes(RULES.CLUSTER_REPLACEMENT));
});

function fakeTerraform({ stdout = '', stderr = '', code = 0, error = null }) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      if (error) child.emit('error', error);
      if (stdout) child.stdout.write(stdout);
      if (stderr) child.stderr.write(stderr);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', code);
    });
    return child;
  };
}

test('saved-plan reader rejects terraform show failures, empty output, and invalid JSON', async () => {
  await assert.rejects(
    readTerraformPlan('missing.tfplan', {
      spawnImplementation: fakeTerraform({ stderr: 'unreadable plan', code: 1 }),
    }),
    /terraform show failed with exit 1: unreadable plan/u,
  );
  await assert.rejects(
    readTerraformPlan('empty.tfplan', { spawnImplementation: fakeTerraform({}) }),
    /returned empty JSON/u,
  );
  await assert.rejects(
    readTerraformPlan('bad.tfplan', { spawnImplementation: fakeTerraform({ stdout: '{' }) }),
    /returned invalid JSON/u,
  );
});

test('saved-plan reader returns terraform show JSON rather than caller inventory', async () => {
  const plan = validPlan();
  assert.deepEqual(
    await readTerraformPlan('edge.tfplan', {
      spawnImplementation: fakeTerraform({ stdout: JSON.stringify(plan) }),
    }),
    plan,
  );
});

test('package deploy gate invokes the saved-plan validator', async () => {
  const packageDocument = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(
    packageDocument.scripts['deploy:fixed-four-ip:validate'],
    'node tools/deploy/validate-fixed-four-ip-invariants.mjs',
  );
});

// A package.json script only proves a string exists. The deployment runner is the only
// thing that ever writes a saved plan, so that is where the gate has to be, and it has to
// run before the approval digest is emitted or ApplyApprovedPlan can still apply the plan.
test('the deployment runner runs the validator before it emits an approval digest', async () => {
  const runner = await readFile('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1', 'utf8');
  assert.match(runner, /function Get-FixedFourIpPlanGateScope/u);
  assert.match(runner, /\$fixedFourIpNetworkProfile = 'fixed-four-ip-private-cost-cell'/u);
  assert.match(
    runner,
    /\[string\]\$networkProfileProperty\.Value -ne \$fixedFourIpNetworkProfile/u,
    'the inventory scope must be conditioned on the fixed-four-IP network profile',
  );

  // Changed assertion, 2026-08-09. This used to require the gate to return $false for a
  // plan with no network_profile, which skipped production entirely, and $false for
  // create_global_edge=false, which skipped Foundation - the one plan that would replace
  // the cluster. Only BootstrapState may now skip the validator outright.
  const scopeBody = runner.slice(
    runner.indexOf('function Get-FixedFourIpPlanGateScope'),
    runner.indexOf('function Get-FixedFourIpValidatorArguments'),
  );
  assert.notEqual(scopeBody.length, 0);
  assert.equal(
    (scopeBody.match(/return 'none'/gu) ?? []).length,
    1,
    'only one path may skip the validator',
  );
  assert.match(
    scopeBody,
    /if \(\$BootstrapState\) \{ return 'none' \}/u,
    'the only skip must be the bootstrap state plan, which holds no cluster',
  );
  assert.equal(
    scopeBody.includes('CreateGlobalEdge'),
    false,
    'the Foundation plan must not be skipped for planning create_global_edge=false',
  );
  assert.equal(
    (scopeBody.match(/return 'cluster-safety'/gu) ?? []).length,
    3,
    'a missing tfvars file, a missing profile key and a non-matching profile must all still run cluster safety',
  );

  const invocation =
    "Invoke-NativeCommand -Stage $Stage -FilePath 'node' -Arguments (\n" +
    '        Get-FixedFourIpValidatorArguments -Scope $gateScope -SavedPlanPath $savedPlanPath\n' +
    '      )';
  const invocationIndex = runner.indexOf(invocation);
  assert.notEqual(invocationIndex, -1, 'the runner must invoke the validator on the saved plan');
  assert.match(
    runner,
    /if \(\$gateScope -ne 'none'\) \{/u,
    'the runner must run the validator for every scope other than none',
  );
  assert.match(
    runner,
    /if \(\$Scope -eq 'cluster-safety'\) \{ \$validatorArguments \+= '--cluster-safety-only' \}/u,
    'only the cluster-safety scope may narrow the rule set',
  );

  // Two plan gates write a digest; the Terraform one is the later of the two.
  const digestIndex = runner.lastIndexOf('$planDigest = Get-Sha256Digest -Path $savedPlanPath');
  assert.notEqual(digestIndex, -1);
  assert.ok(
    invocationIndex < digestIndex,
    'the validator must run before the approval digest is emitted',
  );

  // Invoke-NativeCommand throws on a nonzero exit, so a failing validator fails the stage.
  assert.match(
    runner,
    /throw "\$Stage failed while running \$FilePath \(exit \$LASTEXITCODE\)\."/u,
  );
  // The runner must never hand the destructive opt-in to the validator.
  assert.equal(runner.includes('--allow-cluster-replacement'), false);
  // .ps1 files in this repo are ASCII-only.
  // eslint-disable-next-line no-control-regex
  assert.equal(/[^\x00-\x7F]/u.test(runner), false, 'the runner must stay ASCII-only');
});

// The whole point of ddc46229 was to make the private-node flip real. Narrowing the
// lifecycle ignore back down for production safety must not quietly restore the no-op.
test('the cluster lifecycle ignores only the ForceNew control-plane CIDR', async () => {
  const foundation = await readFile('deploy/terraform/modules/gke-foundation/main.tf', 'utf8');
  const clusterStart = foundation.indexOf('resource "google_container_cluster" "this" {');
  assert.notEqual(clusterStart, -1);
  const clusterEnd = foundation.indexOf('\nresource "', clusterStart + 1);
  const cluster = foundation.slice(clusterStart, clusterEnd === -1 ? undefined : clusterEnd);
  const lifecycle = /ignore_changes = \[\r?\n(?<entries>[\s\S]*?)\r?\n\s*\]/u.exec(cluster);
  assert.ok(lifecycle, 'the cluster lifecycle ignore_changes block must exist');
  const entries = lifecycle.groups.entries
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  assert.equal(
    entries.includes('private_cluster_config'),
    false,
    'ignoring private_cluster_config wholesale makes the private-node flip a silent no-op',
  );
  assert.equal(entries.includes('private_cluster_config[0].master_ipv4_cidr_block'), true);
  assert.equal(entries.includes('all'), false);
  // enable_private_nodes stays managed, so the flip still plans.
  assert.equal(
    entries.some((entry) => entry.includes('enable_private_nodes')),
    false,
  );
  assert.match(foundation, /for_each = var\.enable_private_nodes \? \[1\] : \[\]/u);
});

// CRITICAL, cross-engine review 2026-08-09. Cluster-level enable_private_nodes is only
// the default for NEW node pools on GKE Standard. Without this block the flip is a no-op
// on every existing node: public IPv4 kept, Cloud NAT created and billed alongside it.
test('every managed node pool declares private nodes for itself', async () => {
  const foundation = await readFile('deploy/terraform/modules/gke-foundation/main.tf', 'utf8');
  const poolStart = foundation.indexOf('resource "google_container_node_pool" "pool" {');
  assert.notEqual(poolStart, -1);
  const poolEnd = foundation.indexOf('\nresource "', poolStart + 1);
  const pool = foundation.slice(poolStart, poolEnd === -1 ? undefined : poolEnd);
  assert.match(
    pool,
    /network_config \{\r?\n\s*enable_private_nodes = var\.enable_private_nodes\r?\n\s*\}/u,
    'the node pool must track var.enable_private_nodes, not the cluster default',
  );
  const lifecycle = /ignore_changes = \[\r?\n(?<entries>[\s\S]*?)\r?\n\s*\]/u.exec(pool);
  assert.ok(lifecycle, 'the node pool lifecycle ignore_changes block must exist');
  assert.equal(
    lifecycle.groups.entries.includes('network_config'),
    false,
    'ignoring network_config would restore the silent no-op this fixes',
  );
});

test(
  'mutation proof: disabling every validation rule makes the full suite red',
  { skip: mutationRuleId !== null },
  async (context) => {
    const cases = branchCases();
    assert.deepEqual(
      cases.map(({ ruleId }) => ruleId),
      VALIDATION_RULE_IDS,
      'every validation rule must own one isolated branch fixture',
    );
    const caught = [];
    for (const { ruleId, make } of cases) {
      const mutatedValidator = await loadMutatedValidator(ruleId);
      const mutant = mutatedValidator(make());
      assert.equal(
        mutant.issues.some((issue) => issue.startsWith(`[${ruleId}]`)),
        false,
        `${ruleId} mutation did not disable its validation branch`,
      );
      assert.throws(
        () => {
          assert.ok(
            mutant.issues.some((issue) => issue.startsWith(`[${ruleId}]`)),
            `${ruleId} issue missing from mutated validation result`,
          );
        },
        {
          name: 'AssertionError',
        },
      );
      caught.push(ruleId);
    }
    assert.deepEqual(caught, VALIDATION_RULE_IDS);
    context.diagnostic(
      `caught ${caught.length}/${VALIDATION_RULE_IDS.length} rule mutations: ${caught.join(', ')}`,
    );
  },
);
