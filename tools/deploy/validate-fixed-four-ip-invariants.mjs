#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const NETWORK_PROFILE = 'fixed-four-ip-private-cost-cell';
export const EXTERNAL_IPV4_ROLES = Object.freeze([
  'browser-admin-global',
  'strict-ingest-global',
  'shared-media-regional',
  'cloud-nat-regional',
]);
export const GKE_CONTROL_PLANE_PUBLIC_ROLE = 'gke-control-plane-managed';

export const RULES = Object.freeze({
  PLAN_OBJECT: 'PLAN_OBJECT',
  TOP_LEVEL_KEYS: 'TOP_LEVEL_KEYS',
  FORMAT_VERSION: 'FORMAT_VERSION',
  TERRAFORM_VERSION: 'TERRAFORM_VERSION',
  PLAN_STATUS: 'PLAN_STATUS',
  PLANNED_VALUES: 'PLANNED_VALUES',
  RESOURCE_CHANGES: 'RESOURCE_CHANGES',
  CONFIGURATION: 'CONFIGURATION',
  PLANNED_ROOT_MODULE: 'PLANNED_ROOT_MODULE',
  CONFIGURATION_ROOT_MODULE: 'CONFIGURATION_ROOT_MODULE',
  PLANNED_RESOURCES_NONEMPTY: 'PLANNED_RESOURCES_NONEMPTY',
  RESOURCE_CHANGES_NONEMPTY: 'RESOURCE_CHANGES_NONEMPTY',
  RELEVANT_RESOURCES_NONEMPTY: 'RELEVANT_RESOURCES_NONEMPTY',
  RESOURCE_COMPLETENESS: 'RESOURCE_COMPLETENESS',
  ADDRESS_COUNT: 'ADDRESS_COUNT',
  ADDRESS_ROLES: 'ADDRESS_ROLES',
  ADDRESS_SCOPE: 'ADDRESS_SCOPE',
  ADDRESS_EXISTS: 'ADDRESS_EXISTS',
  ADDRESS_NAME: 'ADDRESS_NAME',
  ADDRESS_IP: 'ADDRESS_IP',
  ADDRESS_UNIQUE: 'ADDRESS_UNIQUE',
  CLUSTER_COUNT: 'CLUSTER_COUNT',
  CLUSTER_PRIVATE_NODES: 'CLUSTER_PRIVATE_NODES',
  CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT: 'CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT',
  CLUSTER_REPLACEMENT: 'CLUSTER_REPLACEMENT',
  NODE_POOL_COUNT: 'NODE_POOL_COUNT',
  NODE_POOL_NAMES: 'NODE_POOL_NAMES',
  NODE_POOL_PRIVATE_NODES: 'NODE_POOL_PRIVATE_NODES',
  NAT_COUNT: 'NAT_COUNT',
  NAT_MANUAL_ONLY: 'NAT_MANUAL_ONLY',
  NAT_IP_COUNT: 'NAT_IP_COUNT',
  NAT_IP_CONSUMER: 'NAT_IP_CONSUMER',
  PUBLIC_LOAD_BALANCER: 'PUBLIC_LOAD_BALANCER',
});

export const VALIDATION_RULE_IDS = Object.freeze(Object.values(RULES));

// The fixed-four-IP inventory rules only make sense on a plan whose tfvars select that
// profile. Cluster deletion is a different question entirely: no phase, in any
// environment, may apply a plan that destroys the GKE cluster unsupervised. These are the
// rules that therefore run everywhere, production included - plan integrity, so a
// malformed plan cannot slip past, plus the cluster-destruction refusal itself.
export const CLUSTER_SAFETY_RULE_IDS = Object.freeze([
  RULES.PLAN_OBJECT,
  RULES.TOP_LEVEL_KEYS,
  RULES.FORMAT_VERSION,
  RULES.TERRAFORM_VERSION,
  RULES.PLAN_STATUS,
  RULES.PLANNED_VALUES,
  RULES.RESOURCE_CHANGES,
  RULES.CONFIGURATION,
  RULES.PLANNED_ROOT_MODULE,
  RULES.CONFIGURATION_ROOT_MODULE,
  RULES.PLANNED_RESOURCES_NONEMPTY,
  RULES.RESOURCE_CHANGES_NONEMPTY,
  RULES.CLUSTER_REPLACEMENT,
]);

const GLOBAL_IPV4_ROLES = new Set(['browser-admin-global', 'strict-ingest-global']);

// Which root variable decides whether the thing that owns each address is built at all.
// A stage that plans create_global_edge=false (Foundation) really does construct three of
// the four addresses, so demanding four there would make the gate cry wolf on a correct
// plan - and a gate that cries wolf gets switched off. The scope is read from the plan's
// OWN variables block, never from a caller argument: caller-declared scope is the
// fail-open shape ddc46229 existed to remove.
const ROLE_SCOPE_VARIABLE = Object.freeze({
  'browser-admin-global': 'create_browser_admin_global_ip',
  'strict-ingest-global': 'create_global_edge',
  'shared-media-regional': 'create_gke_foundation',
  'cloud-nat-regional': 'create_gke_foundation',
});

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'applyable',
  'action_invocations',
  'checks',
  'complete',
  'configuration',
  'deferred_changes',
  'errored',
  'format_version',
  'output_changes',
  'planned_values',
  'prior_state',
  'relevant_attributes',
  'resource_drift',
  'resource_changes',
  'timestamp',
  'terraform_version',
  'variables',
]);
const TARGET_RESOURCE_TYPES = new Set([
  'google_compute_address',
  'google_compute_global_address',
  'google_compute_router_nat',
  'google_container_cluster',
  'google_container_node_pool',
  'kubernetes_manifest',
  'kubernetes_service',
  'kubernetes_service_v1',
]);
const EXPECTED_POOL_NAMES = new Set(['app-e2', 'rollout-e2']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function addIssue(issues, disabledRuleIds, ruleId, message) {
  if (!disabledRuleIds.has(ruleId)) issues.push(`[${ruleId}] ${message}`);
}

function collectPlannedResources(module, resources = []) {
  if (!isRecord(module)) return resources;
  if (Array.isArray(module.resources)) resources.push(...module.resources);
  if (Array.isArray(module.child_modules)) {
    for (const child of module.child_modules) collectPlannedResources(child, resources);
  }
  return resources;
}

function collectConfigurationResources(module, resources = []) {
  if (!isRecord(module)) return resources;
  if (Array.isArray(module.resources)) resources.push(...module.resources);
  if (isRecord(module.module_calls)) {
    for (const call of Object.values(module.module_calls)) {
      collectConfigurationResources(call?.module, resources);
    }
  }
  return resources;
}

function isIpv4(value) {
  if (typeof value !== 'string') return false;
  const octets = value.split('.');
  return (
    octets.length === 4 &&
    octets.every(
      (octet) =>
        /^[0-9]{1,3}$/u.test(octet) &&
        String(Number(octet)) === octet &&
        Number(octet) >= 0 &&
        Number(octet) <= 255,
    )
  );
}

function resourceValues(resource) {
  return isRecord(resource?.values) ? resource.values : {};
}

function changeAfter(change) {
  return isRecord(change?.change?.after) ? change.change.after : {};
}

function changeAfterUnknown(change) {
  return isRecord(change?.change?.after_unknown) ? change.change.after_unknown : {};
}

function changeActions(change) {
  return Array.isArray(change?.change?.actions) ? change.change.actions : [];
}

function isDeleteOnly(change) {
  const actions = changeActions(change);
  return actions.length === 1 && actions[0] === 'delete';
}

function isUnknown(value) {
  if (value === true) return true;
  if (Array.isArray(value)) return value.some(isUnknown);
  if (isRecord(value)) return Object.values(value).some(isUnknown);
  return false;
}

function addressRole(resource) {
  const address = resource?.address ?? '';
  if (resource?.type === 'google_compute_global_address') {
    if (/(?:^|\.)google_compute_global_address\.browser_admin(?:\[[^\]]+\])?$/u.test(address)) {
      return 'browser-admin-global';
    }
    if (/(?:^|\.)google_compute_global_address\.ingest(?:\[[^\]]+\])?$/u.test(address)) {
      return 'strict-ingest-global';
    }
  }
  if (resource?.type === 'google_compute_address') {
    if (/(?:^|\.)google_compute_address\.shared_media(?:\[[^\]]+\])?$/u.test(address)) {
      return 'shared-media-regional';
    }
    if (/(?:^|\.)google_compute_address\.cloud_nat(?:\[[^\]]+\])?$/u.test(address)) {
      return 'cloud-nat-regional';
    }
  }
  return null;
}

function isExternalAddressResource(resource) {
  if (resource?.mode === 'data') return false;
  if (!['google_compute_address', 'google_compute_global_address'].includes(resource?.type)) {
    return false;
  }
  return resourceValues(resource).address_type !== 'INTERNAL';
}

function plannedService(resource) {
  const values = resourceValues(resource);
  if (['kubernetes_service', 'kubernetes_service_v1'].includes(resource?.type)) {
    const spec = Array.isArray(values.spec) ? values.spec[0] : values.spec;
    const metadata = Array.isArray(values.metadata) ? values.metadata[0] : values.metadata;
    return { spec: isRecord(spec) ? spec : {}, metadata: isRecord(metadata) ? metadata : {} };
  }
  if (resource?.type === 'kubernetes_manifest' && values.manifest?.kind === 'Service') {
    return {
      spec: isRecord(values.manifest.spec) ? values.manifest.spec : {},
      metadata: isRecord(values.manifest.metadata) ? values.manifest.metadata : {},
    };
  }
  return null;
}

function serviceIsAccounted(service, regionalConsumers) {
  const annotations = isRecord(service.metadata.annotations) ? service.metadata.annotations : {};
  const loadBalancerClass = service.spec.load_balancer_class ?? service.spec.loadBalancerClass;
  if (loadBalancerClass === 'tailscale') return true;
  const internalType =
    annotations['cloud.google.com/load-balancer-type'] ??
    annotations['networking.gke.io/load-balancer-type'];
  if (typeof internalType === 'string' && internalType.toLowerCase() === 'internal') return true;
  const pinned =
    annotations['networking.gke.io/load-balancer-ip-addresses'] ??
    service.spec.load_balancer_ip ??
    service.spec.loadBalancerIP;
  const acceptedPins = new Set(
    regionalConsumers.flatMap((consumer) => {
      const values = resourceValues(consumer);
      return [values.name, values.address].filter((value) => typeof value === 'string');
    }),
  );
  return (
    typeof pinned === 'string' &&
    pinned
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .every((value) => acceptedPins.has(value))
  );
}

// Only an explicit `false` in the plan's own variables block narrows the expected
// inventory. A missing variables section, a missing key, or anything that is not a
// boolean keeps every role expected, so a truncated or hand-edited plan fails closed
// rather than declaring itself partial.
function planVariableValue(document, name) {
  const variables = isRecord(document.variables) ? document.variables : {};
  const entry = variables[name];
  return isRecord(entry) ? entry.value : undefined;
}

// Terraform records a value supplied as `-var name=false` on the command line as the
// STRING "false" in the plan's variables block, not as a boolean - the CLI form is
// untyped text and type conversion happens after the plan file is written. The deploy
// orchestrator passes create_global_edge exactly that way, so a boolean-only check never
// narrowed on any real Foundation plan and the gate demanded the strict-ingest address
// from a stage that provably does not build it. Measured on
// release-plans/20260809T121352Z/foundation.tfplan, not reasoned about.
// Still exactly two accepted spellings: the boolean and its literal string. Anything
// else - "0", "False", null, a missing key - keeps every role expected and fails closed.
function planVariableIsFalse(document, name) {
  const value = planVariableValue(document, name);
  return value === false || value === 'false';
}

function expectedExternalRoles(document) {
  return EXTERNAL_IPV4_ROLES.filter(
    (role) => !planVariableIsFalse(document, ROLE_SCOPE_VARIABLE[role]),
  );
}

function configuredNatReferences(configurationResources) {
  const natDefinitions = configurationResources.filter(
    (resource) => resource?.type === 'google_compute_router_nat',
  );
  if (natDefinitions.length !== 1) return [];
  const references = natDefinitions[0]?.expressions?.nat_ips?.references;
  return Array.isArray(references) ? references : [];
}

export function validateFixedFourIpPlan(plan, options = {}) {
  const allowClusterReplacement = options.allowClusterReplacement === true;
  const clusterSafetyOnly = options.clusterSafetyOnly === true;
  const disabledRuleIds = new Set();
  if (clusterSafetyOnly) {
    const kept = new Set(CLUSTER_SAFETY_RULE_IDS);
    for (const ruleId of VALIDATION_RULE_IDS) {
      if (!kept.has(ruleId)) disabledRuleIds.add(ruleId);
    }
  }
  const issues = [];
  const document = isRecord(plan) ? plan : {};
  if (!isRecord(plan)) {
    addIssue(issues, disabledRuleIds, RULES.PLAN_OBJECT, 'Terraform plan JSON must be an object');
  }

  const unknownKeys = Object.keys(document).filter((key) => !ALLOWED_TOP_LEVEL_KEYS.has(key));
  if (unknownKeys.length > 0) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.TOP_LEVEL_KEYS,
      `unknown Terraform plan top-level keys: ${unknownKeys.sort().join(', ')}`,
    );
  }
  if (
    typeof document.format_version !== 'string' ||
    !/^1\.[0-9]+$/u.test(document.format_version)
  ) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.FORMAT_VERSION,
      'format_version must be a supported 1.x Terraform JSON schema',
    );
  }
  if (
    typeof document.terraform_version !== 'string' ||
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/u.test(document.terraform_version)
  ) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.TERRAFORM_VERSION,
      'terraform_version must be a concrete semantic version',
    );
  }
  if (document.errored === true || document.complete === false) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.PLAN_STATUS,
      'Terraform plan must be complete and not errored',
    );
  }

  const plannedValues = isRecord(document.planned_values) ? document.planned_values : {};
  const resourceChanges = Array.isArray(document.resource_changes) ? document.resource_changes : [];
  const configuration = isRecord(document.configuration) ? document.configuration : {};
  if (!isRecord(document.planned_values)) {
    addIssue(issues, disabledRuleIds, RULES.PLANNED_VALUES, 'planned_values section is required');
  }
  if (!Array.isArray(document.resource_changes)) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.RESOURCE_CHANGES,
      'resource_changes section is required',
    );
  }
  if (!isRecord(document.configuration)) {
    addIssue(issues, disabledRuleIds, RULES.CONFIGURATION, 'configuration section is required');
  }
  if (!isRecord(plannedValues.root_module)) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.PLANNED_ROOT_MODULE,
      'planned_values.root_module is required',
    );
  }
  if (!isRecord(configuration.root_module)) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.CONFIGURATION_ROOT_MODULE,
      'configuration.root_module is required',
    );
  }

  const plannedResources = collectPlannedResources(plannedValues.root_module);
  const configurationResources = collectConfigurationResources(configuration.root_module);
  if (plannedResources.length === 0) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.PLANNED_RESOURCES_NONEMPTY,
      'planned_values contains zero resources',
    );
  }
  if (resourceChanges.length === 0) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.RESOURCE_CHANGES_NONEMPTY,
      'resource_changes contains zero resources',
    );
  }

  const plannedRelevant = plannedResources.filter(
    (resource) => resource?.mode !== 'data' && TARGET_RESOURCE_TYPES.has(resource?.type),
  );
  const changedRelevant = resourceChanges.filter(
    (resource) => resource?.mode !== 'data' && TARGET_RESOURCE_TYPES.has(resource?.type),
  );
  if (plannedRelevant.length === 0 || changedRelevant.length === 0) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.RELEVANT_RESOURCES_NONEMPTY,
      'fixed-four-IP plan resources were not found',
    );
  }
  const plannedRelevantAddresses = new Set(plannedRelevant.map((resource) => resource?.address));
  const finalChangeAddresses = new Set(
    changedRelevant
      .filter((resource) => !isDeleteOnly(resource))
      .map((resource) => resource?.address),
  );
  const missingPlanned = [...finalChangeAddresses].filter(
    (address) => typeof address !== 'string' || !plannedRelevantAddresses.has(address),
  );
  const missingChanges = [...plannedRelevantAddresses].filter(
    (address) => typeof address !== 'string' || !finalChangeAddresses.has(address),
  );
  if (missingPlanned.length > 0 || missingChanges.length > 0) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.RESOURCE_COMPLETENESS,
      `planned_values/resource_changes mismatch; missing planned: ${missingPlanned.join(', ') || 'none'}; missing changes: ${missingChanges.join(', ') || 'none'}`,
    );
  }

  const changeByAddress = new Map(resourceChanges.map((change) => [change?.address, change]));
  const expectedRoles = expectedExternalRoles(document);
  const externalAddresses = plannedResources.filter(isExternalAddressResource);
  if (externalAddresses.length !== expectedRoles.length) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.ADDRESS_COUNT,
      `plan must contain exactly ${expectedRoles.length} external IPv4 address resources (${expectedRoles.join(', ')}); found ${externalAddresses.length}`,
    );
  }
  const roles = externalAddresses.map(addressRole);
  if (
    roles.some((role) => role === null) ||
    new Set(roles).size !== expectedRoles.length ||
    expectedRoles.some((role) => !roles.includes(role))
  ) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.ADDRESS_ROLES,
      `external IPv4 roles must be exactly ${expectedRoles.join(', ')}`,
    );
  }
  const expectedGlobalCount = expectedRoles.filter((role) => GLOBAL_IPV4_ROLES.has(role)).length;
  const expectedRegionalCount = expectedRoles.length - expectedGlobalCount;
  const globalCount = externalAddresses.filter(
    (resource) => resource.type === 'google_compute_global_address',
  ).length;
  const regionalCount = externalAddresses.filter(
    (resource) => resource.type === 'google_compute_address',
  ).length;
  if (
    globalCount !== expectedGlobalCount ||
    regionalCount !== expectedRegionalCount ||
    // address_type defaults to EXTERNAL, so the zero value plans as null on a CREATE - measured on
    // the rebuild plan, where veyviz-staging-browser-admin-ip reports null while the two regional
    // addresses report "EXTERNAL". Demanding the literal string made this impossible to satisfy on
    // exactly the plan that builds the environment. Matches isExternalAddressResource above:
    // anything not explicitly INTERNAL is external.
    externalAddresses.some((resource) => {
      const addressType = resourceValues(resource).address_type;
      return addressType != null && addressType !== 'EXTERNAL';
    })
  ) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.ADDRESS_SCOPE,
      `external IPv4 scope must be ${expectedGlobalCount} global and ${expectedRegionalCount} regional; found ${globalCount} global and ${regionalCount} regional`,
    );
  }

  const names = new Set();
  const knownAddresses = new Set();
  for (const resource of externalAddresses) {
    const values = resourceValues(resource);
    const role = addressRole(resource) ?? resource?.address ?? 'unknown address';
    if (values.exists === false) {
      addIssue(issues, disabledRuleIds, RULES.ADDRESS_EXISTS, `${role} is marked exists=false`);
    }
    if (typeof values.name !== 'string' || values.name.length === 0 || names.has(values.name)) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.ADDRESS_NAME,
        `${role} must have a unique resource name`,
      );
    } else {
      names.add(values.name);
    }
    if (isIpv4(values.address)) {
      if (knownAddresses.has(values.address)) {
        addIssue(
          issues,
          disabledRuleIds,
          RULES.ADDRESS_UNIQUE,
          `external IPv4 address is reused: ${values.address}`,
        );
      }
      knownAddresses.add(values.address);
    } else {
      const change = changeByAddress.get(resource?.address);
      const addressWillBeComputed =
        isUnknown(changeAfterUnknown(change).address) &&
        changeActions(change).some((action) => action === 'create' || action === 'update');
      if (!addressWillBeComputed) {
        addIssue(
          issues,
          disabledRuleIds,
          RULES.ADDRESS_IP,
          `${role} has neither a concrete IPv4 address nor a plan-computed address`,
        );
      }
    }
  }

  let controlPlanePublic = false;
  let controlPlaneEndpoint = null;
  let controlPlaneAuthorizedNetworkCount = 0;
  const clusters = plannedResources.filter(
    (resource) => resource?.mode !== 'data' && resource?.type === 'google_container_cluster',
  );
  if (clusters.length !== 1) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.CLUSTER_COUNT,
      `plan must contain exactly one GKE cluster; found ${clusters.length}`,
    );
  }
  if (clusters.length === 1) {
    const cluster = clusters[0];
    const values = resourceValues(cluster);
    const privateConfig = values.private_cluster_config;
    const config = Array.isArray(privateConfig) ? privateConfig[0] : privateConfig;
    if (!isRecord(config) || config.enable_private_nodes !== true) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.CLUSTER_PRIVATE_NODES,
        'planned GKE cluster must set private_cluster_config.enable_private_nodes=true',
      );
    }
    // Fixed four counts reserved product/NAT addresses, not the whole public
    // surface. The managed external GKE endpoint is role five until a private/DNS
    // administration path exists.
    const clusterChange = changeByAddress.get(cluster.address);
    const endpointWillBeComputed =
      isUnknown(changeAfterUnknown(clusterChange).endpoint) &&
      changeActions(clusterChange).some((action) => action === 'create' || action === 'update');
    const endpointIsConcrete = isIpv4(values.endpoint);
    const authorizedConfig = Array.isArray(values.master_authorized_networks_config)
      ? values.master_authorized_networks_config[0]
      : values.master_authorized_networks_config;
    controlPlaneAuthorizedNetworkCount = Array.isArray(authorizedConfig?.cidr_blocks)
      ? authorizedConfig.cidr_blocks.length
      : 0;
    // enable_private_endpoint is an optional bool whose provider default is false, so a
    // configuration that writes `enable_private_endpoint = false` plans as NULL - the zero
    // value is indistinguishable from unset. Measured on the real staging replacement plan:
    // config sets false at gke-foundation/main.tf:509, after.private_cluster_config reports
    // null, and the live cluster's before block reports false. Demanding a literal false
    // therefore made this rule impossible to satisfy. What the rule is actually for is
    // noticing when the control plane STOPS being public, because that is the change that
    // alters the address inventory and the administration path - so only an explicit true
    // is a finding.
    const privateEndpointRequested = isRecord(config) && config.enable_private_endpoint === true;
    if (
      !isRecord(config) ||
      privateEndpointRequested ||
      (!endpointIsConcrete && !endpointWillBeComputed)
    ) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.CLUSTER_CONTROL_PLANE_PUBLIC_ENDPOINT,
        'fixed-four-IP runtime requires enable_private_endpoint=false and a concrete or plan-computed external GKE endpoint; that managed endpoint is public IP role five until a private/DNS administration path exists',
      );
    } else {
      controlPlanePublic = true;
      controlPlaneEndpoint = endpointIsConcrete ? values.endpoint : 'planned-computed';
    }
  }

  const nodePools = plannedResources.filter(
    (resource) => resource?.mode !== 'data' && resource?.type === 'google_container_node_pool',
  );
  if (nodePools.length < 1 || nodePools.length > 2) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.NODE_POOL_COUNT,
      `plan must contain one baseline and at most one surge node pool; found ${nodePools.length}`,
    );
  }
  const poolNames = nodePools.map((resource) => resourceValues(resource).name);
  if (
    !poolNames.includes('app-e2') ||
    new Set(poolNames).size !== poolNames.length ||
    poolNames.some((name) => !EXPECTED_POOL_NAMES.has(name))
  ) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.NODE_POOL_NAMES,
      'node pools must be app-e2 plus only optional rollout-e2',
    );
  }

  // Cluster-level enable_private_nodes is only the DEFAULT FOR NEW node pools on GKE
  // Standard. It does not flip a pool that already exists, so a plan that satisfies
  // CLUSTER_PRIVATE_NODES alone can still leave every running node holding a public IPv4
  // while Cloud NAT is created and billed - both costs, neither outcome, and the exposure
  // boundary the fixed-four-IP profile claims never actually closes. Each pool has to
  // declare it for itself.
  for (const pool of nodePools) {
    const values = resourceValues(pool);
    const networkConfig = Array.isArray(values.network_config)
      ? values.network_config[0]
      : values.network_config;
    if (!isRecord(networkConfig) || networkConfig.enable_private_nodes !== true) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.NODE_POOL_PRIVATE_NODES,
        `node pool ${values.name ?? pool?.address ?? '<unknown>'} must set network_config.enable_private_nodes=true; the cluster-level setting only defaults NEW pools and leaves an existing pool public`,
      );
    }
  }

  const nats = plannedResources.filter(
    (resource) => resource?.mode !== 'data' && resource?.type === 'google_compute_router_nat',
  );
  if (nats.length !== 1) {
    addIssue(
      issues,
      disabledRuleIds,
      RULES.NAT_COUNT,
      `plan must contain exactly one Cloud NAT; found ${nats.length}`,
    );
  }
  if (nats.length === 1) {
    const nat = nats[0];
    const values = resourceValues(nat);
    const natChange = changeByAddress.get(nat.address);
    if (values.nat_ip_allocate_option !== 'MANUAL_ONLY') {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.NAT_MANUAL_ONLY,
        'Cloud NAT nat_ip_allocate_option must be MANUAL_ONLY',
      );
    }
    const natIpsKnown = Array.isArray(values.nat_ips);
    const natIpsUnknown = isUnknown(changeAfterUnknown(natChange).nat_ips);
    if ((!natIpsKnown || values.nat_ips.length !== 1) && !natIpsUnknown) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.NAT_IP_COUNT,
        'Cloud NAT must plan exactly one reserved nat_ip',
      );
    }
    const natConsumer = externalAddresses.find(
      (resource) => addressRole(resource) === 'cloud-nat-regional',
    );
    const consumerValues = resourceValues(natConsumer);
    if (natIpsKnown && values.nat_ips.length === 1) {
      const expected = new Set(
        [consumerValues.self_link, consumerValues.id].filter((value) => typeof value === 'string'),
      );
      const ipMatchesName =
        typeof consumerValues.name === 'string' &&
        values.nat_ips[0].endsWith(`/addresses/${consumerValues.name}`);
      if (!expected.has(values.nat_ips[0]) && !ipMatchesName) {
        addIssue(
          issues,
          disabledRuleIds,
          RULES.NAT_IP_CONSUMER,
          'Cloud NAT nat_ips must reference the cloud-nat-regional resource',
        );
      }
    } else if (natIpsUnknown) {
      const references = configuredNatReferences(configurationResources);
      const addressReferences = references.filter((reference) =>
        reference.includes('google_compute_address.'),
      );
      if (
        addressReferences.length === 0 ||
        addressReferences.some(
          (reference) =>
            !/google_compute_address\.cloud_nat(?:\[[^\]]+\])?(?:\.self_link)?$/u.test(reference),
        )
      ) {
        addIssue(
          issues,
          disabledRuleIds,
          RULES.NAT_IP_CONSUMER,
          'unknown Cloud NAT nat_ips must be derived only from google_compute_address.cloud_nat',
        );
      }
    }
  }

  const regionalConsumers = externalAddresses.filter(
    (resource) => resource.type === 'google_compute_address',
  );
  for (const resource of plannedResources) {
    const service = plannedService(resource);
    const serviceType = service?.spec?.type;
    if (
      service &&
      serviceType === 'LoadBalancer' &&
      !serviceIsAccounted(service, regionalConsumers)
    ) {
      addIssue(
        issues,
        disabledRuleIds,
        RULES.PUBLIC_LOAD_BALANCER,
        `public LoadBalancer Service ${resource.address ?? '<unknown>'} is not internal, tailscale, or pinned to a reserved regional address`,
      );
    }
  }

  // Every cluster the plan touches, not just the one that survives into planned_values.
  // A rebuild that moves the cluster to a different module, index or for_each key deletes
  // the old address and creates a new one, so looking up only the surviving cluster's
  // address finds a lone ["create"] and waves the destroy through. Terraform-JSON never
  // promises the two ends of a replacement share an address; the actions do the telling.
  const clusterChanges = resourceChanges.filter(
    (change) => change?.mode !== 'data' && change?.type === 'google_container_cluster',
  );
  const clusterActions = clusterChanges.flatMap(changeActions);
  const destroyedClusters = clusterChanges.filter((change) =>
    changeActions(change).includes('delete'),
  );
  const clusterReplacement = destroyedClusters.length > 0;
  if (clusterReplacement && !allowClusterReplacement) {
    const detail = destroyedClusters
      .map((change) => `${change?.address ?? '<unknown>'} (${changeActions(change).join(', ')})`)
      .join('; ');
    addIssue(
      issues,
      disabledRuleIds,
      RULES.CLUSTER_REPLACEMENT,
      `plan destroys a GKE cluster: ${detail}. Destroying a cluster takes out every node, every workload and every address bound to it, whether or not a replacement is created in the same plan. Pass --allow-cluster-replacement only when a deliberate rebuild has been approved`,
    );
  }
  return {
    valid: issues.length === 0,
    issues,
    summary: {
      networkProfile: NETWORK_PROFILE,
      externalIpv4Roles: EXTERNAL_IPV4_ROLES,
      expectedExternalIpv4Roles: expectedRoles,
      externalIpv4Count: externalAddresses.length,
      publicIpv4Roles: [
        ...expectedRoles,
        ...(controlPlanePublic ? [GKE_CONTROL_PLANE_PUBLIC_ROLE] : []),
      ],
      publicIpv4Count: externalAddresses.length + (controlPlanePublic ? 1 : 0),
      controlPlaneEndpoint,
      controlPlaneEndpointAccess:
        controlPlanePublic && controlPlaneAuthorizedNetworkCount > 0
          ? 'external-authorized-networks'
          : controlPlanePublic
            ? 'external-unrestricted'
            : 'unmeasured',
      controlPlaneAuthorizedNetworkCount,
      nodePoolCount: nodePools.length,
      clusterActions,
      clusterReplacement,
      clusterReplacementAllowed: allowClusterReplacement,
      clusterSafetyOnly,
    },
  };
}

export async function readTerraformPlan(planPath, options = {}) {
  if (typeof planPath !== 'string' || planPath.length === 0) {
    throw new Error('saved Terraform plan path is required');
  }
  const terraformCommand = options.terraformCommand ?? 'terraform';
  const spawnImplementation = options.spawnImplementation ?? spawn;
  return await new Promise((resolve, reject) => {
    const child = spawnImplementation(terraformCommand, ['show', '-json', planPath], {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const fail = (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
    child.on('error', (error) => fail(new Error(`terraform show failed: ${error.message}`)));
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 64 * 1024 * 1024) {
        child.kill();
        fail(new Error('terraform show JSON exceeds 64 MiB'));
      }
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(
          new Error(
            `terraform show failed with exit ${code}: ${stderr.trim() || 'no error output'}`,
          ),
        );
        return;
      }
      if (stdout.trim().length === 0) {
        reject(new Error('terraform show returned empty JSON'));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`terraform show returned invalid JSON: ${error.message}`));
      }
    });
  });
}

export const USAGE =
  'usage: node tools/deploy/validate-fixed-four-ip-invariants.mjs [--chdir <terraform-dir>] [--cluster-safety-only] [--allow-cluster-replacement] <saved.tfplan>';

// Opt-in only, and only from argv. A cluster rebuild has to be typed on the command
// line of the run that performs it; an environment variable would let one stale export
// wave through every later plan.
export function parseCliArguments(argv) {
  const parsed = {
    planPath: null,
    cwd: undefined,
    allowClusterReplacement: false,
    clusterSafetyOnly: false,
  };
  const pending = [...argv];
  while (pending.length > 0) {
    const argument = pending.shift();
    if (argument === '--allow-cluster-replacement') {
      parsed.allowClusterReplacement = true;
      continue;
    }
    if (argument === '--cluster-safety-only') {
      parsed.clusterSafetyOnly = true;
      continue;
    }
    if (argument === '--chdir') {
      const value = pending.shift();
      if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
        throw new Error('--chdir requires a directory');
      }
      parsed.cwd = value;
      continue;
    }
    if (argument.startsWith('-')) throw new Error(`unknown option ${argument}`);
    if (parsed.planPath !== null) throw new Error('exactly one saved plan path is accepted');
    parsed.planPath = argument;
  }
  if (parsed.planPath === null) throw new Error('a saved Terraform plan path is required');
  return parsed;
}

async function main() {
  let cli;
  try {
    cli = parseCliArguments(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  try {
    const plan = await readTerraformPlan(cli.planPath, { cwd: cli.cwd });
    const result = validateFixedFourIpPlan(plan, {
      allowClusterReplacement: cli.allowClusterReplacement,
      clusterSafetyOnly: cli.clusterSafetyOnly,
    });
    if (!result.valid) {
      for (const issue of result.issues) console.error(`ERROR: ${issue}`);
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ ok: true, ...result.summary }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
