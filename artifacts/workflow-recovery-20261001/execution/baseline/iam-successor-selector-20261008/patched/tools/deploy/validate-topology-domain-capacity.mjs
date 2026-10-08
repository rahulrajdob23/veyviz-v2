#!/usr/bin/env node

import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(toolDirectory, '..', '..');
const TFVARS_DIRECTORY = 'deploy/config/tenants';
const HELM_DIRECTORY = 'deploy/helm/veyviz-hub';
const TFVARS_EXTENSION = '.tfvars.json';
const HELM_EXTENSION = '.yaml';
// The chart's own defaults document, which Helm merges under every profile. It is
// read as `defaults` below, so it is never a profile in its own right.
const CHART_DEFAULTS_FILE = 'values.yaml';
const ZONE_TOPOLOGY_KEY = 'topology.kubernetes.io/zone';
const REGION_PATTERN = /^[a-z]+-[a-z0-9]+[0-9]$/u;
const ZONE_PATTERN = /^[a-z]+-[a-z0-9]+[0-9]-[a-z]$/u;
// A taint with either of these effects keeps an untolerating pod off the node, so a
// zone reachable only through such a pool is not capacity for the workload.
// PREFER_NO_SCHEDULE is a preference, not a barrier, so it never removes a zone.
const BLOCKING_TAINT_EFFECTS = new Set(['NO_SCHEDULE', 'NO_EXECUTE']);
const TAINT_EFFECTS = new Set([...BLOCKING_TAINT_EFFECTS, 'PREFER_NO_SCHEDULE']);

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

// GKE and Terraform spell taint effects NO_SCHEDULE; Kubernetes tolerations spell the
// same effect NoSchedule. Compared in one spelling so neither artifact has to change
// to match the other.
const normalizeTaintEffect = (value) =>
  String(value)
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toUpperCase();

function parse(source, label, parser, kind) {
  if (typeof source !== 'string' || source.length === 0) {
    throw new Error(`${label}: input is missing or empty`);
  }
  try {
    const value = parser(source);
    if (!isObject(value)) throw new Error('root must be an object');
    return value;
  } catch (error) {
    throw new Error(
      `${label}: unreadable ${kind} (${error instanceof Error ? error.message : error})`,
    );
  }
}

/**
 * The NO_SCHEDULE / NO_EXECUTE taints declared on one node pool, normalised. Shape
 * errors fail closed rather than being read as "no taints", because an unreadable
 * taint is exactly the case where guessing hands back capacity that does not exist.
 */
function blockingTaints(pool, poolName, label) {
  const taints = pool.taints ?? [];
  if (!Array.isArray(taints)) {
    throw new Error(`${label}: node pool ${poolName} taints must be an array`);
  }
  const blocking = [];
  for (const taint of taints) {
    if (!isObject(taint) || typeof taint.key !== 'string' || taint.key.length === 0) {
      throw new Error(
        `${label}: node pool ${poolName} has an unreadable taint ${JSON.stringify(taint)}`,
      );
    }
    const effect = normalizeTaintEffect(taint.effect);
    if (!TAINT_EFFECTS.has(effect)) {
      throw new Error(
        `${label}: node pool ${poolName} taint ${taint.key} has unrecognised effect ${JSON.stringify(taint.effect)}`,
      );
    }
    if (BLOCKING_TAINT_EFFECTS.has(effect)) {
      blocking.push({ key: taint.key, value: taint.value ?? '', effect });
    }
  }
  return blocking;
}

/** Kubernetes toleration matching, over one already-normalised taint. */
function tolerationMatches(toleration, taint, label) {
  if (!isObject(toleration)) {
    throw new Error(`${label}: toleration must be an object, got ${JSON.stringify(toleration)}`);
  }
  const { key, value, operator = 'Equal', effect } = toleration;
  if (effect != null && effect !== '' && normalizeTaintEffect(effect) !== taint.effect)
    return false;
  if (operator === 'Exists') return key == null || key === '' || key === taint.key;
  if (operator !== 'Equal') {
    throw new Error(`${label}: unrecognised toleration operator ${JSON.stringify(operator)}`);
  }
  return key === taint.key && (value ?? '') === taint.value;
}

function tolerationArray(source, label, owner) {
  if (source == null) return [];
  if (!Array.isArray(source)) throw new Error(`${label}: ${owner} tolerations must be an array`);
  return source;
}

/**
 * One toleration list per critical workload the chart still schedules. A zone only
 * counts as a topology domain when *every* one of them can land there, because the
 * spread constraint is evaluated per workload.
 */
function criticalTolerationSets(critical, label) {
  if (critical != null && !isObject(critical)) {
    throw new Error(`${label}: availability.criticalWorkloads must be an object`);
  }
  const shared = tolerationArray(critical?.tolerations, label, 'availability.criticalWorkloads');
  const workloads = isObject(critical?.workloads) ? critical.workloads : {};
  const sets = [];
  for (const [name, workload] of Object.entries(workloads)) {
    if (workload != null && !isObject(workload)) {
      throw new Error(`${label}: critical workload ${name} must be an object`);
    }
    // Mirrors the chart: `ne (toString $workload.enabled) "false"`.
    if (String(workload?.enabled) === 'false') continue;
    sets.push([
      ...shared,
      ...tolerationArray(workload?.tolerations, label, `critical workload ${name}`),
    ]);
  }
  // No workload named means nothing is known to tolerate anything, so judge every
  // blocking taint as blocking rather than assuming the pool is usable.
  return sets.length > 0 ? sets : [shared];
}

/**
 * Walks the cluster location and every node pool, validating all of them, and
 * collects the zones of the pools `isEligible` accepts. Skipped pools are still
 * validated: a malformed pool must fail the gate whether or not it counts.
 */
function walkZoneTopologyDomains(tfvars, label, isEligible) {
  if (!isObject(tfvars)) throw new Error(`${label}: tfvars root must be an object`);
  if (typeof tfvars.region !== 'string' || !REGION_PATTERN.test(tfvars.region)) {
    throw new Error(`${label}: region must be a recognised GCP region`);
  }
  if (!isObject(tfvars.node_pools) || Object.keys(tfvars.node_pools).length === 0) {
    throw new Error(`${label}: node_pools must be a non-empty object`);
  }

  const domains = new Set();
  if (Object.hasOwn(tfvars, 'cluster_location')) {
    const location = tfvars.cluster_location;
    if (typeof location !== 'string' || location.length === 0) {
      throw new Error(`${label}: cluster_location must be a non-empty GCP region or zone`);
    }
    if (ZONE_PATTERN.test(location)) {
      if (!location.startsWith(`${tfvars.region}-`)) {
        throw new Error(
          `${label}: cluster_location ${location} is outside region ${tfvars.region}`,
        );
      }
      domains.add(location);
    } else if (!REGION_PATTERN.test(location) || location !== tfvars.region) {
      throw new Error(
        `${label}: cluster_location ${location} is not a recognised GCP region or zone`,
      );
    }
  }

  const eligible = [];
  const excluded = [];
  for (const [poolName, pool] of Object.entries(tfvars.node_pools)) {
    if (!isObject(pool)) throw new Error(`${label}: node pool ${poolName} must be an object`);
    if (!Array.isArray(pool.node_locations) || pool.node_locations.length === 0) {
      throw new Error(`${label}: node pool ${poolName} node_locations must be a non-empty array`);
    }
    for (const location of pool.node_locations) {
      if (typeof location !== 'string' || !ZONE_PATTERN.test(location)) {
        throw new Error(
          `${label}: node pool ${poolName} has unrecognised zone ${JSON.stringify(location)}`,
        );
      }
      if (!location.startsWith(`${tfvars.region}-`)) {
        throw new Error(
          `${label}: node pool ${poolName} zone ${location} is outside region ${tfvars.region}`,
        );
      }
    }
    if (isEligible(pool, poolName)) {
      eligible.push(poolName);
      for (const location of pool.node_locations) domains.add(location);
    } else {
      excluded.push(poolName);
    }
  }

  if (domains.size === 0) throw new Error(`${label}: no zone topology domains were derived`);
  return { domains: [...domains].sort(), eligible, excluded };
}

/**
 * Every zone the cluster can place a node in. This is the fleet-wide view the load
 * balancer needs (a NEG exists in every zone that has nodes), NOT the view a
 * scheduling constraint needs -- see deriveSchedulableZoneTopologyDomains.
 */
export function deriveZoneTopologyDomains(tfvars, label = 'tfvars') {
  return walkZoneTopologyDomains(tfvars, label, () => true).domains;
}

/**
 * The zones the chart's critical workloads can actually be scheduled into: pools
 * carrying a NO_SCHEDULE / NO_EXECUTE taint that those workloads do not tolerate
 * are not capacity for them, so the zones they add are not topology domains.
 *
 * Both halves are read out of the artifacts under test -- the taints from the
 * tfvars, the tolerations from the chart values -- so neither is a list somebody
 * has to remember to update.
 */
export function deriveSchedulableZoneTopologyDomains(tfvars, critical, label = 'tfvars') {
  const tolerationSets = criticalTolerationSets(critical, label);
  const { domains, eligible, excluded } = walkZoneTopologyDomains(tfvars, label, (pool, poolName) =>
    blockingTaints(pool, poolName, label).every((taint) =>
      tolerationSets.every((tolerations) =>
        tolerations.some((toleration) => tolerationMatches(toleration, taint, label)),
      ),
    ),
  );
  if (eligible.length === 0) {
    throw new Error(
      `${label}: every node pool (${excluded.join(', ')}) is tainted against the chart's critical workloads, so none of them can be scheduled at all`,
    );
  }
  return domains;
}

export function validateTopologyDomainCapacity({ tfvars, defaults, values, label }) {
  const nodeDomains = deriveZoneTopologyDomains(tfvars, `${label} tfvars`);
  const defaultAvailability = defaults?.availability;
  const profileAvailability = values?.availability;
  if (!isObject(defaultAvailability?.criticalWorkloads)) {
    throw new Error(`${label}: chart defaults availability.criticalWorkloads must be an object`);
  }
  if (profileAvailability != null && !isObject(profileAvailability)) {
    throw new Error(`${label}: profile availability must be an object`);
  }
  if (
    profileAvailability?.criticalWorkloads != null &&
    !isObject(profileAvailability.criticalWorkloads)
  ) {
    throw new Error(`${label}: profile availability.criticalWorkloads must be an object`);
  }

  const critical = {
    ...defaultAvailability.criticalWorkloads,
    ...(profileAvailability?.criticalWorkloads ?? {}),
  };
  if (typeof critical.enabled !== 'boolean') {
    throw new Error(`${label}: availability.criticalWorkloads.enabled must be boolean`);
  }
  if (!critical.enabled) {
    return { label, enabled: false, availableDomains: nodeDomains };
  }
  if (critical.topologyKey !== ZONE_TOPOLOGY_KEY) {
    throw new Error(
      `${label}: unrecognised topologyKey ${JSON.stringify(critical.topologyKey)}; only ${ZONE_TOPOLOGY_KEY} can be derived from GKE tfvars`,
    );
  }
  if (!Number.isInteger(critical.minDomains) || critical.minDomains < 1) {
    throw new Error(
      `${label}: availability.criticalWorkloads.minDomains must be a positive integer`,
    );
  }
  if (!isObject(critical.workloads) || Object.keys(critical.workloads).length === 0) {
    throw new Error(`${label}: enabled criticalWorkloads must name at least one workload`);
  }

  const domains = deriveSchedulableZoneTopologyDomains(tfvars, critical, `${label} tfvars`);
  if (critical.minDomains !== domains.length) {
    throw new Error(
      `${label}: chart demands ${critical.minDomains} zone topology domains but cluster provides ${domains.length} (${domains.join(', ')}); minDomains must equal the tfvars-derived zone count`,
    );
  }
  return {
    label,
    enabled: true,
    demandedDomains: critical.minDomains,
    availableDomains: domains,
    workloads: Object.keys(critical.workloads).sort(),
  };
}

async function readRequired(path, label) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(
      `${label}: missing or unreadable (${error instanceof Error ? error.message : error})`,
    );
  }
}

async function listRequired(path, label) {
  try {
    return await readdir(path);
  } catch (error) {
    throw new Error(
      `${label}: missing or unreadable (${error instanceof Error ? error.message : error})`,
    );
  }
}

/**
 * `<project>.<profile>.tfvars.json` and `<project>-<profile>.yaml` name the same
 * profile, and neither the project nor the profile is a single word, so the
 * separator position cannot be recovered by splitting. Folding '.' onto '-' gives
 * both names one key without having to guess where the boundary is.
 */
const profileKey = (stem) => stem.replaceAll('.', '-');

function indexByProfileKey(entries, extension, directory) {
  const index = new Map();
  for (const name of entries) {
    if (!name.endsWith(extension)) continue;
    const key = profileKey(name.slice(0, -extension.length));
    const existing = index.get(key);
    if (existing) {
      throw new Error(
        `${directory}: ${existing} and ${name} resolve to the same profile ${key}; the pairing would be ambiguous`,
      );
    }
    index.set(key, name);
  }
  return index;
}

/**
 * Deployment profiles, discovered from the shape of the artifacts rather than from
 * a hardcoded profile name, so a second profile (an HA profile, a cost-cell
 * profile) is checked the day it lands instead of being silently skipped.
 *
 * - A tfvars and a values file that name the same profile are always a pair, and
 *   both are checked.
 * - A values file that carries a `global` block is a complete chart profile. With
 *   no paired tfvars there is no cluster to check it against, so it fails closed.
 * - A tfvars that provisions node pools for a project the chart already has a
 *   profile for is half of a pair whose other half never landed, so it fails
 *   closed too. A cell composed from `values-*.yaml` overlays instead of a
 *   rendered profile file (veyviz-qa) names a project no profile claims, and is
 *   correctly not a pair.
 */
async function discoverDeploymentProfiles(root) {
  const tfvarsDirectory = resolve(root, TFVARS_DIRECTORY);
  const helmDirectory = resolve(root, HELM_DIRECTORY);
  const [tfvarsEntries, helmEntries] = await Promise.all([
    listRequired(tfvarsDirectory, TFVARS_DIRECTORY),
    listRequired(helmDirectory, HELM_DIRECTORY),
  ]);
  const tfvarsFiles = indexByProfileKey(tfvarsEntries, TFVARS_EXTENSION, TFVARS_DIRECTORY);
  const helmFiles = indexByProfileKey(
    helmEntries.filter((name) => name !== CHART_DEFAULTS_FILE),
    HELM_EXTENSION,
    HELM_DIRECTORY,
  );

  const readTfvars = async (key) =>
    parse(
      await readRequired(resolve(tfvarsDirectory, tfvarsFiles.get(key)), `${key} tfvars`),
      `${key} tfvars`,
      JSON.parse,
      'JSON',
    );
  const readValues = async (key) =>
    parse(
      await readRequired(resolve(helmDirectory, helmFiles.get(key)), `${key} Helm values`),
      `${key} Helm values`,
      yaml.load,
      'YAML',
    );

  const profiles = [];
  const profileProjects = new Set();
  for (const key of [...helmFiles.keys()].filter((name) => tfvarsFiles.has(name)).sort()) {
    const [tfvars, values] = await Promise.all([readTfvars(key), readValues(key)]);
    profiles.push({ label: key, tfvars, values });
    if (typeof values.global?.gcpProjectId === 'string') {
      profileProjects.add(values.global.gcpProjectId);
    }
  }

  for (const key of [...helmFiles.keys()].filter((name) => !tfvarsFiles.has(name)).sort()) {
    const values = await readValues(key);
    if (isObject(values.global)) {
      throw new Error(
        `${key}: ${HELM_DIRECTORY}/${helmFiles.get(key)} is a chart deployment profile but no tfvars file in ${TFVARS_DIRECTORY} pairs with it`,
      );
    }
  }

  for (const key of [...tfvarsFiles.keys()].filter((name) => !helmFiles.has(name)).sort()) {
    const tfvars = await readTfvars(key);
    if (isObject(tfvars.node_pools) && profileProjects.has(tfvars.gcp_project_id)) {
      throw new Error(
        `${key}: ${TFVARS_DIRECTORY}/${tfvarsFiles.get(key)} provisions a cluster for ${tfvars.gcp_project_id}, which the chart already has a profile for, but no Helm values file in ${HELM_DIRECTORY} pairs with it`,
      );
    }
  }

  return profiles;
}

export async function validateRepositoryTopologyDomainCapacity({ root = repositoryRoot } = {}) {
  const defaultsLabel = `${HELM_DIRECTORY}/${CHART_DEFAULTS_FILE}`;
  const defaultsSource = await readRequired(
    resolve(root, HELM_DIRECTORY, CHART_DEFAULTS_FILE),
    defaultsLabel,
  );
  const defaults = parse(defaultsSource, defaultsLabel, yaml.load, 'YAML');
  const profiles = await discoverDeploymentProfiles(root);
  if (profiles.length === 0) throw new Error('no deployment profiles found');

  return profiles.map(({ label, tfvars, values }) =>
    validateTopologyDomainCapacity({ tfvars, defaults, values, label }),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const results = await validateRepositoryTopologyDomainCapacity();
    console.log(JSON.stringify({ ok: true, profiles: results }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
