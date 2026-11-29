#!/usr/bin/env node
/**
 * Renders the approved veyviz-product profile onto another GCP project.
 *
 * ONE generator, two output modes. They were two files (this one and
 * render-environment-profile.mjs) for exactly one day, which was long enough to
 * disagree about the Terraform state bucket name and the hostname convention.
 * The substitution engine, the input validation and the base-profile paths are
 * shared here on purpose.
 *
 *   --environments [--check] [--env <name>]
 *     Committed environments (veyviz-staging, ...). Reads the ~10-line input at
 *     deploy/config/environments/<name>.json and writes three repo-tracked files:
 *       deploy/terraform/envs/prod/backend-<project>.hcl
 *       deploy/config/tenants/<project>.<profile>.tfvars.json
 *       deploy/helm/veyviz-hub/<project>-<profile>.yaml
 *     --check turns a later hand edit into a gate failure instead of drift.
 *
 *   --config <json> --output <dir-outside-repo>   /   --validate-profile <path>
 *     Portable, hash-sealed handoff pack for a brand-new GCP account. Deliberately
 *     refuses to write inside the repository. This is the mode
 *     tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 validates, and the
 *     one the new-GCP-account runbook drives.
 */

import { createHash, createPublicKey } from 'node:crypto';
import { isIP } from 'node:net';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import {
  deriveSchedulableZoneTopologyDomains,
  deriveZoneTopologyDomains,
} from './validate-topology-domain-capacity.mjs';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(toolDirectory, '..', '..');

/**
 * The chart's own default for the one MongoDB volume. Every service's database lives on
 * it, `replicas: 1`, no secondary -- so this number is not an analytics setting, it is
 * how long the product keeps working.
 */
const CHART_VALUES_PATH = 'deploy/helm/veyviz-hub/values.yaml';

/**
 * Read `mongodb.storageSize` out of the chart defaults and return whole GiB.
 *
 * Parsed rather than restated so the Terraform disk and the Helm claim cannot disagree.
 * Refuses anything it cannot read exactly: a silent fallback here renders a disk smaller
 * than the claim bound to it, which is invisible until WiredTiger runs out of space and
 * aborts, taking every service's database down with it.
 */
function readChartMongodbStorageGib(chartValuesText) {
  const section = /^mongodb:$/mu.exec(chartValuesText);
  if (!section) throw new Error('deploy/helm/veyviz-hub/values.yaml has no mongodb: section');
  const rest = chartValuesText.slice(section.index);
  // Two spaces pins it to mongodb's own keys; a deeper key belongs to a nested block.
  const match = /^ {2}storageSize:\s*'?"?(\d+)Gi'?"?\s*$/mu.exec(rest);
  if (!match) {
    throw new Error('could not read mongodb.storageSize as a whole number of Gi from values.yaml');
  }
  return Number(match[1]);
}

/** Everything the approved base profile says about itself, so substitution is explicit. */
const BASE = {
  tfvarsPath: 'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
  helmPath: 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
  project: 'veyviz-product',
  environment: 'prod',
  region: 'asia-south1',
  repository: 'veyviz',
  hubDomain: 'hub.veyviz.com',
  ingestDomain: 'hubingest.veyviz.com',
  tailnetDomain: 'tail4507f4.ts.net',
  secretPrefix: 'veyviz-product-premium-cell',
};

const sources = {
  tfvars: resolve(repositoryRoot, BASE.tfvarsPath),
  helm: resolve(repositoryRoot, BASE.helmPath),
};
const allowedKeys = new Set([
  'projectId',
  'region',
  'zone',
  'networkProfile',
  'spotSurgePool',
  'baseDomain',
  'managedZone',
  'operatorIamMember',
  'tailnetDomain',
  'namespace',
  'cluster',
  'repository',
  'projectName',
  'billingAccountId',
  'organizationId',
  'folderId',
]);

function requireMatch(name, value, expression, expected) {
  if (typeof value !== 'string' || !expression.test(value)) {
    throw new Error(`${name} must match ${expected} (got ${JSON.stringify(value)})`);
  }
}

function boundedGcpName(prefix, suffix, maximumLength) {
  const candidate = `${prefix}${suffix}`;
  if (candidate.length <= maximumLength) return candidate;
  const digest = sha256(prefix).slice(0, 8);
  const prefixLength = maximumLength - suffix.length - digest.length - 1;
  const boundedPrefix = prefix.slice(0, prefixLength).replace(/-+$/u, '');
  const result = `${boundedPrefix}-${digest}${suffix}`;
  if (!/^[a-z][a-z0-9-]*[a-z0-9]$/u.test(result)) {
    throw new Error(`cannot derive a bounded GCP name from ${prefix}`);
  }
  return result;
}

function normalizeConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('target config must be a JSON object');
  }
  const unknown = Object.keys(input)
    .filter((key) => !allowedKeys.has(key))
    .sort();
  if (unknown.length)
    throw new Error(`target config contains unsupported fields: ${unknown.join(', ')}`);
  requireMatch('projectId', input.projectId, /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u, 'a GCP project id');
  requireMatch('region', input.region, /^[a-z]+-[a-z]+[0-9]$/u, 'a GCP region');
  const zone = input.zone ?? `${input.region}-a`;
  requireMatch(
    'zone',
    zone,
    new RegExp(`^${input.region}-[a-z]$`, 'u'),
    'a zone inside the target region',
  );
  const networkProfile = input.networkProfile ?? FIXED_FOUR_IP_NETWORK_PROFILE;
  if (networkProfile !== FIXED_FOUR_IP_NETWORK_PROFILE) {
    throw new Error(`networkProfile must be ${FIXED_FOUR_IP_NETWORK_PROFILE}`);
  }
  if (input.spotSurgePool != null && typeof input.spotSurgePool !== 'boolean') {
    throw new Error('spotSurgePool must be a boolean');
  }
  requireMatch(
    'baseDomain',
    input.baseDomain,
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u,
    'a lowercase DNS domain',
  );
  requireMatch(
    'managedZone',
    input.managedZone,
    /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/u,
    'a managed-zone name',
  );
  requireMatch(
    'operatorIamMember',
    input.operatorIamMember,
    /^(?:user|group|serviceAccount|domain):[^\s]+$/u,
    'an IAM member',
  );
  requireMatch(
    'tailnetDomain',
    input.tailnetDomain,
    /^tail[a-z0-9-]+\.ts\.net$/u,
    'a tailnet DNS domain',
  );
  const namespace = input.namespace ?? input.projectId;
  const cluster = input.cluster ?? boundedGcpName(input.projectId, `-gke-${input.region}`, 40);
  const repository = input.repository ?? 'veyviz';
  requireMatch(
    'namespace',
    namespace,
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u,
    'a Kubernetes namespace',
  );
  requireMatch('cluster', cluster, /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/u, 'a GKE cluster name');
  requireMatch(
    'repository',
    repository,
    /^[a-z][a-z0-9._-]{0,62}$/u,
    'an Artifact Registry repository',
  );
  const bootstrapValues = [
    input.projectName,
    input.billingAccountId,
    input.organizationId,
    input.folderId,
  ];
  const projectBootstrapRequested = bootstrapValues.some((value) => value != null);
  let projectBootstrap;
  if (projectBootstrapRequested) {
    requireMatch(
      'projectName',
      input.projectName,
      /^[^\u0000-\u001f\u007f]{4,30}$/u,
      'a 4-30 character project name',
    );
    requireMatch(
      'billingAccountId',
      input.billingAccountId,
      /^[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}-[0-9A-Fa-f]{6}$/u,
      'a billing account id',
    );
    const parents = [input.organizationId, input.folderId].filter((value) => value != null);
    if (parents.length !== 1) {
      throw new Error('set exactly one of organizationId or folderId for project bootstrap');
    }
    const parentField = input.organizationId != null ? 'organizationId' : 'folderId';
    requireMatch(parentField, input[parentField], /^[0-9]+$/u, 'digits only');
    projectBootstrap = {
      project_id: input.projectId,
      project_name: input.projectName,
      billing_account_id: input.billingAccountId.toUpperCase(),
      organization_id: input.organizationId ?? null,
      folder_id: input.folderId ?? null,
    };
  }
  if (input.projectId === 'veyviz-product') {
    throw new Error('target project must differ from the approved veyviz-product source profile');
  }
  return {
    projectId: input.projectId,
    region: input.region,
    zone,
    networkProfile,
    spotSurgePool: input.spotSurgePool ?? false,
    baseDomain: input.baseDomain,
    managedZone: input.managedZone,
    operatorIamMember: input.operatorIamMember,
    tailnetDomain: input.tailnetDomain,
    namespace,
    cluster,
    repository,
    projectBootstrap,
  };
}

const FIXED_FOUR_IP_NETWORK_PROFILE = 'fixed-four-ip-private-cost-cell';

// Fixed-four-IP cost counter-measurement from the billing export's ten complete
// days, 2026-07-29 through 2026-08-07, converted from INR at about 95.6/USD.
// The whole product runs at about $584/month, not the $200 target. Cloud NAT data
// processing is $110.77/month for 2,476 GiB ($0.0447/GiB). Regional and global
// forwarding-rule minimums are $21.82 and $18.19: both carry exactly 730.6 hours,
// so the $40.01/month bundled minimum is already paid and the shared-media rule
// stays inside that existing bundle. Processing the same 2,476 GiB through an
// external passthrough load balancer would add about $24.76/month. The reserved
// shared-media address is $7.20/month while idle, until Pack B binds it.
//
// The NAT billing SKU has no resource name and no labels. Whether this traffic is
// camera or TURN media is unproven; only VPC flow logs can attribute it. If every
// measured NAT byte moves to the shared-media load balancer, the four-IP change
// removes at most about $79/month net ($110.77 - $24.76 - $7.20). That would leave
// the measured product near $505/month, so this change does not reach $200 on its
// own. NAT byte alerts notify after volume rises; they do not cap traffic or spend.
// The seven-day whole-product measurement remains Pack I's promotion gate.
const DAY_ONE_MACHINE_TYPES = ['e2-standard-2', 'e2-highmem-2'];

function fixedFourIpClusterShape(zone, spotSurgePool = false) {
  return {
    cluster_location: zone,
    network_profile: FIXED_FOUR_IP_NETWORK_PROFILE,
    enable_private_nodes: true,
    create_cloud_nat: true,
    create_turn_static_ip: false,
    node_pools: {
      'app-e2': {
        disk_size_gb: 50,
        disk_type: 'pd-balanced',
        initial_node_count: 1,
        labels: {
          pool: 'app',
          'capacity-class': 'day-one-single-node',
          'storage-compatibility': 'pd-balanced-stateful',
        },
        location_policy: 'BALANCED',
        machine_type: 'e2-standard-2',
        max_surge: 1,
        max_unavailable: 0,
        node_locations: [zone],
        min_node_count: 1,
        max_node_count: 3,
        taints: [],
      },
      ...(spotSurgePool
        ? {
            'rollout-e2': {
              disk_size_gb: 50,
              disk_type: 'pd-balanced',
              initial_node_count: 0,
              labels: {
                pool: 'rollout',
                'capacity-class': 'private-spot-surge',
                'storage-compatibility': 'pd-balanced-stateful',
              },
              location_policy: 'BALANCED',
              machine_type: 'e2-standard-2',
              max_surge: 1,
              max_unavailable: 0,
              node_locations: [zone],
              min_node_count: 0,
              max_node_count: 1,
              spot: true,
              taints: [{ ...SURGE_POOL_TAINT }],
            },
          }
        : {}),
    },
  };
}

// Pins the end state so a hand-assembled target profile cannot reintroduce the
// expensive shape. The artifact hashes already stop an unrendered edit; this stops
// a self-consistent one.
function assertFixedFourIpClusterShape(tfvars, descriptor) {
  if (tfvars.cluster_location !== descriptor.zone) {
    throw new Error('zone disagrees across target artifacts');
  }
  if (
    tfvars.network_profile !== FIXED_FOUR_IP_NETWORK_PROFILE ||
    descriptor.networkProfile !== FIXED_FOUR_IP_NETWORK_PROFILE
  ) {
    throw new Error(`target must use networkProfile ${FIXED_FOUR_IP_NETWORK_PROFILE}`);
  }
  if (tfvars.enable_private_nodes !== true || tfvars.create_cloud_nat !== true) {
    throw new Error('fixed-four-IP cluster must use private nodes with Cloud NAT');
  }
  if (tfvars.create_turn_static_ip !== false) {
    throw new Error('fixed-four-IP cluster must replace the TURN-only IP with shared media IP');
  }
  const pools = Object.entries(tfvars.node_pools ?? {});
  if (pools.length < 1 || pools.length > 2) {
    throw new Error('fixed-four-IP cluster must declare one baseline and at most one surge pool');
  }
  const poolName = 'app-e2';
  const pool = tfvars.node_pools?.[poolName];
  if (!DAY_ONE_MACHINE_TYPES.includes(pool?.machine_type)) {
    throw new Error(`node pool ${poolName} must use one of ${DAY_ONE_MACHINE_TYPES.join(', ')}`);
  }
  if (
    !Array.isArray(pool.node_locations) ||
    pool.node_locations.length !== 1 ||
    pool.node_locations[0] !== descriptor.zone
  ) {
    throw new Error(`node pool ${poolName} must run only in ${descriptor.zone}`);
  }
  if (pool.total_min_node_count != null || pool.total_max_node_count != null) {
    throw new Error(`node pool ${poolName} must use per-location min/max node counts`);
  }
  if (pool.min_node_count !== 1 || pool.max_node_count !== 3) {
    throw new Error(`node pool ${poolName} must autoscale 1 to 3 to absorb rollout surge`);
  }
  const surge = tfvars.node_pools?.['rollout-e2'];
  if (surge) {
    if (
      surge.spot !== true ||
      surge.initial_node_count !== 0 ||
      surge.min_node_count !== 0 ||
      surge.max_node_count !== 1
    ) {
      throw new Error('rollout-e2 must be an optional Spot surge pool scaling from zero');
    }
    if (
      !Array.isArray(surge.node_locations) ||
      surge.node_locations.length !== 1 ||
      surge.node_locations[0] !== descriptor.zone
    ) {
      throw new Error(`node pool rollout-e2 must run only in ${descriptor.zone}`);
    }
  }
}

function substitute(value, replacements) {
  if (typeof value === 'string') {
    return replacements.reduce((result, [from, to]) => result.split(from).join(to), value);
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, replacements));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        substitute(key, replacements),
        substitute(item, replacements),
      ]),
    );
  }
  return value;
}

const stableJson = (value) => `${JSON.stringify(value, null, 2)}\n`;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function assertOutsideRepository(directory) {
  const pathFromRoot = relative(repositoryRoot, directory);
  if (pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot))) {
    throw new Error('output directory must be outside the Git repository');
  }
}

function assertPortable(contents, config) {
  const forbidden = [
    'veyviz-tfstate-veyviz-product',
    'asia-south1-docker.pkg.dev/veyviz-product/veyviz/',
    'tail4507f4.ts.net',
    'user:cloud.admin@veyviz.com',
  ];
  for (const [name, source] of Object.entries(contents)) {
    for (const residue of forbidden) {
      if (source.includes(residue))
        throw new Error(`${name} retains approved-source residue: ${residue}`);
    }
  }
  const combined = Object.values(contents).join('\n');
  for (const required of [
    config.projectId,
    config.region,
    config.baseDomain,
    config.operatorIamMember,
    config.tailnetDomain,
  ]) {
    if (!combined.includes(required)) throw new Error(`rendered target is missing ${required}`);
  }
}

export async function renderGreenfieldTargetProfile({ config: rawConfig, outputDirectory }) {
  if (typeof outputDirectory !== 'string' || !outputDirectory.trim()) {
    throw new Error('outputDirectory is required');
  }
  const config = normalizeConfig(rawConfig);
  const destination = resolve(outputDirectory);
  assertOutsideRepository(destination);
  const [tfvarsText, baseHelmText] = await Promise.all([
    readFile(sources.tfvars, 'utf8'),
    readFile(sources.helm, 'utf8'),
  ]);
  const registry = `${config.region}-docker.pkg.dev/${config.projectId}/${config.repository}`;
  const releaseServiceAccountId = boundedGcpName(config.projectId, '-release-build', 30);
  const releaseSourceBucket = `${config.projectId}-cloudbuild-release-source`;
  const releaseEvidenceBucket = `${config.projectId}-release-evidence`;
  const replacements = [
    ['asia-south1-docker.pkg.dev/veyviz-product/veyviz', registry],
    ['user:cloud.admin@veyviz.com', config.operatorIamMember],
    ['veyviz-product', config.projectId],
    ['asia-south1', config.region],
    ['hub.veyviz.com', `app.${config.baseDomain}`],
    ['hubingest.veyviz.com', `ingest.${config.baseDomain}`],
    ['tail4507f4.ts.net', config.tailnetDomain],
  ];
  const tfvars = substitute(JSON.parse(tfvarsText), replacements);
  Object.assign(tfvars, {
    gcp_project_id: config.projectId,
    region: config.region,
    artifact_registry_location: config.region,
    artifact_registry_repository: config.repository,
    cluster_name: config.cluster,
    kubernetes_namespace: config.namespace,
    edge_create_dns_managed_zone: true,
    edge_dns_managed_zone: config.managedZone,
    edge_dns_managed_zone_dns_name: `${config.baseDomain}.`,
    edge_idp_admin_iap_members: [config.operatorIamMember],
    cloud_build_release_service_account_id: releaseServiceAccountId,
    cloud_build_release_source_bucket_name: releaseSourceBucket,
    cloud_build_release_evidence_bucket_name: releaseEvidenceBucket,
    ...fixedFourIpClusterShape(config.zone, config.spotSurgePool),
  });
  const stateBucket = `${config.projectId}-veyviz-tfstate`;
  const backend = `bucket = "${stateBucket}"\nprefix = "${config.namespace}/premium-shared-cost"\n`;
  const tfvarsSource = stableJson(tfvars);
  const projectBootstrapSource = config.projectBootstrap
    ? stableJson(config.projectBootstrap)
    : null;
  let helm = replacements.reduce(
    (text, [from, to]) => text.split(from).join(to),
    baseHelmText.replace(/\r\n?/gu, '\n'),
  );
  helm = replaceLines(
    helm,
    /^ {4}minDomains: \d+$/gmu,
    `    minDomains: ${
      deriveSchedulableZoneTopologyDomains(
        tfvars,
        criticalWorkloadsOf(helm),
        'portable target tfvars',
      ).length
    }`,
    'availability.criticalWorkloads.minDomains',
  );
  helm = helm.replace(/^  namespace: [^\n]+$/gmu, `  namespace: ${config.namespace}`);
  if (!helm.endsWith('\n')) helm += '\n';
  yaml.load(helm);
  const rendered = { backend, tfvars: tfvarsSource, productValues: helm };
  assertPortable(rendered, config);

  const paths = {
    backendPath: 'backend.hcl',
    tfvarsPath: 'terraform.tfvars.json',
    productValuesPath: 'helm-values.yaml',
    ...(projectBootstrapSource
      ? { projectBootstrapTfvarsPath: 'project-bootstrap.tfvars.json' }
      : {}),
  };
  const descriptor = {
    schemaVersion: 1,
    project: config.projectId,
    region: config.region,
    zone: config.zone,
    networkProfile: config.networkProfile,
    cluster: config.cluster,
    namespace: config.namespace,
    release: config.namespace,
    registry,
    stateBucket,
    ...paths,
    secretPrefix: `${config.projectId}-premium-cell`,
    baseDomain: config.baseDomain,
    appDomain: `app.${config.baseDomain}`,
    ingestDomain: `ingest.${config.baseDomain}`,
    dnsManagedZone: config.managedZone,
    releaseServiceAccountId,
    releaseSourceBucket,
    releaseEvidenceBucket,
    tailnetDomain: config.tailnetDomain,
    operatorIamMember: config.operatorIamMember,
    artifacts: {
      backend: { path: paths.backendPath, sha256: sha256(backend) },
      tfvars: { path: paths.tfvarsPath, sha256: sha256(tfvarsSource) },
      productValues: { path: paths.productValuesPath, sha256: sha256(helm) },
      ...(projectBootstrapSource
        ? {
            projectBootstrap: {
              path: paths.projectBootstrapTfvarsPath,
              sha256: sha256(projectBootstrapSource),
            },
          }
        : {}),
    },
  };
  await mkdir(destination, { recursive: true });
  await Promise.all([
    writeFile(resolve(destination, paths.backendPath), backend, 'utf8'),
    writeFile(resolve(destination, paths.tfvarsPath), tfvarsSource, 'utf8'),
    writeFile(resolve(destination, paths.productValuesPath), helm, 'utf8'),
    ...(projectBootstrapSource
      ? [
          writeFile(
            resolve(destination, paths.projectBootstrapTfvarsPath),
            projectBootstrapSource,
            'utf8',
          ),
        ]
      : []),
    writeFile(resolve(destination, 'target-profile.json'), stableJson(descriptor), 'utf8'),
  ]);
  return descriptor;
}

export async function validateGreenfieldTargetProfile(profilePath) {
  const absoluteProfilePath = resolve(profilePath);
  const directory = dirname(absoluteProfilePath);
  const descriptor = JSON.parse(await readFile(absoluteProfilePath, 'utf8'));
  const requiredStrings = [
    'project',
    'region',
    'zone',
    'cluster',
    'namespace',
    'release',
    'registry',
    'stateBucket',
    'backendPath',
    'tfvarsPath',
    'productValuesPath',
    'secretPrefix',
    'baseDomain',
    'appDomain',
    'ingestDomain',
    'dnsManagedZone',
    'releaseServiceAccountId',
    'releaseSourceBucket',
    'releaseEvidenceBucket',
    'tailnetDomain',
    'operatorIamMember',
    'networkProfile',
  ];
  if (descriptor.schemaVersion !== 1) throw new Error('unsupported target profile schemaVersion');
  for (const field of requiredStrings) {
    if (typeof descriptor[field] !== 'string' || !descriptor[field]) {
      throw new Error(`target profile field ${field} is required`);
    }
  }
  const entries = [
    ['backend', descriptor.backendPath],
    ['tfvars', descriptor.tfvarsPath],
    ['productValues', descriptor.productValuesPath],
    ...(descriptor.projectBootstrapTfvarsPath
      ? [['projectBootstrap', descriptor.projectBootstrapTfvarsPath]]
      : []),
  ];
  const content = {};
  for (const [key, path] of entries) {
    if (isAbsolute(path) || relative(directory, resolve(directory, path)).startsWith('..')) {
      throw new Error(`${key} path must stay within the descriptor directory`);
    }
    content[key] = await readFile(resolve(directory, path), 'utf8');
    if (
      descriptor.artifacts?.[key]?.path !== path ||
      descriptor.artifacts?.[key]?.sha256 !== sha256(content[key])
    ) {
      throw new Error(`${key} artifact hash or path does not match target profile`);
    }
  }
  const tfvars = JSON.parse(content.tfvars);
  const helm = yaml.load(content.productValues);
  if (content.projectBootstrap) {
    const bootstrap = JSON.parse(content.projectBootstrap);
    const parentValues = [bootstrap.organization_id, bootstrap.folder_id].filter(
      (value) => value != null,
    );
    if (bootstrap.project_id !== descriptor.project) {
      throw new Error('project bootstrap project_id disagrees with target profile');
    }
    if (!/^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$/u.test(bootstrap.billing_account_id ?? '')) {
      throw new Error('project bootstrap billing_account_id is invalid');
    }
    if (parentValues.length !== 1 || !/^[0-9]+$/u.test(parentValues[0])) {
      throw new Error(
        'project bootstrap must contain exactly one numeric organization_id or folder_id',
      );
    }
  } else if (descriptor.artifacts?.projectBootstrap) {
    throw new Error('project bootstrap artifact requires projectBootstrapTfvarsPath');
  }
  const expected = {
    project: [tfvars.gcp_project_id, helm?.global?.gcpProjectId],
    region: [tfvars.region, helm?.global?.region],
    cluster: [tfvars.cluster_name],
    namespace: [tfvars.kubernetes_namespace, helm?.tenant?.namespace],
    registry: [helm?.global?.imageRegistry],
    secretPrefix: [helm?.runtimePlaceholders?.['secret-prefix']],
    appDomain: [helm?.tenant?.domains?.hub, helm?.runtimePlaceholders?.['hub-domain-overlay']],
    dnsManagedZone: [tfvars.edge_dns_managed_zone],
  };
  for (const [field, actualValues] of Object.entries(expected)) {
    for (const actual of actualValues) {
      if (actual !== descriptor[field])
        throw new Error(`${field} disagrees across target artifacts`);
    }
  }
  assertFixedFourIpClusterShape(tfvars, descriptor);
  const derivedRegistry = `${tfvars.artifact_registry_location}-docker.pkg.dev/${tfvars.gcp_project_id}/${tfvars.artifact_registry_repository}`;
  if (derivedRegistry !== descriptor.registry) {
    throw new Error('registry disagrees across target artifacts');
  }
  if (tfvars.secret_prefix !== descriptor.secretPrefix) {
    throw new Error('secretPrefix disagrees across target artifacts');
  }
  if (tfvars.cloud_build_release_service_account_id !== descriptor.releaseServiceAccountId) {
    throw new Error('releaseServiceAccountId disagrees across target artifacts');
  }
  if (tfvars.cloud_build_release_source_bucket_name !== descriptor.releaseSourceBucket) {
    throw new Error('releaseSourceBucket disagrees across target artifacts');
  }
  if (tfvars.cloud_build_release_evidence_bucket_name !== descriptor.releaseEvidenceBucket) {
    throw new Error('releaseEvidenceBucket disagrees across target artifacts');
  }
  if (!content.productValues.includes(`https://${descriptor.ingestDomain}`)) {
    throw new Error('ingestDomain disagrees across target artifacts');
  }
  if (descriptor.release !== descriptor.namespace) {
    throw new Error('release must match the portable namespace profile');
  }
  if (
    !Array.isArray(tfvars.edge_idp_admin_iap_members) ||
    tfvars.edge_idp_admin_iap_members.length !== 1 ||
    tfvars.edge_idp_admin_iap_members[0] !== descriptor.operatorIamMember
  ) {
    throw new Error('operatorIamMember disagrees across target artifacts');
  }
  if (
    !content.backend.includes(`bucket = "${descriptor.stateBucket}"`) ||
    !content.backend.includes(`prefix = "${descriptor.namespace}/premium-shared-cost"`)
  ) {
    throw new Error('Terraform backend disagrees with target profile');
  }
  const allContent = `${JSON.stringify(descriptor)}\n${Object.values(content).join('\n')}`;
  if (
    allContent.includes('veyviz-product') ||
    allContent.includes('asia-south1-docker.pkg.dev/veyviz-product/veyviz')
  ) {
    throw new Error('target profile retains old veyviz-product or Hub registry residue');
  }
  return { ok: true, project: descriptor.project, artifactCount: entries.length };
}

/* -------------------------------------------------------------------------- *
 * Committed environment mode
 * -------------------------------------------------------------------------- */

export const ENVIRONMENTS_DIRECTORY = 'deploy/config/environments';

/**
 * Production values that name a third-party account or a customer's own system:
 * the Brevo SMTP login, the Veyviz sender address, and the customer-owned
 * kgfaiservices.veyviz.com AI endpoints. A copied environment must never call
 * these, so they are emitted empty and the operator has to supply them
 * deliberately. Each already sits behind a feature switch that is 'false' in the
 * base, so empty is fail-closed rather than broken.
 */
const SCRUBBED_PLACEHOLDERS = [
  'alerts-smtp-user',
  'smtp-from-address',
  // Every entry below stays scrubbed unconditionally. The two SMTP identities
  // above are scrubbed first and then re-emitted from smtpUser/smtpFromAddress
  // when the environment input supplies its own -- see EMAIL_IDENTITY_KEYS.
  'forensics-processor-base-url',
  'forensics-approved-processor-base-urls',
  'integration-sync-allowed-webhook-base-urls',
  'topology-sync-allowed-webhook-base-urls',
  'watchlist-sync-allowed-webhook-base-urls',
];

const REQUIRED_FIELDS = [
  'environment',
  'gcpProjectId',
  'region',
  'hubDomain',
  'ingestDomain',
  'tailnetDomain',
];
const OPTIONAL_FIELDS = [
  // The connector's video and control doors, when they are not the same name as `ingestDomain`.
  // Optional so an environment serving all three from one name needs no change; supplying them is
  // what stops a customer's box being sent to the vendor hatch. See the note in the validator.
  'streamIngestDomain',
  'mqttIngestDomain',
  'zone',
  'networkProfile',
  'displayName',
  'isolationTier',
  'artifactRegistryRepository',
  'profile',
  'statePrefix',
  'operatorIamMember',
  'zonalCluster',
  'spotSurgePool',
  'natEndpointIndependentMapping',
  'publicMachineIngress',
  'turnTcpProxy',
  'cleanInstall',
  'enableReportsPrivateMediaSigning',
  'enableForensicsMachineInbox',
  'forensicsPrivateMediaUploadTenants',
  'measurementV2',
  'secretAccessBindings',
  'additionalSecretNames',
  'runtimeBindings',
  'whatsappProvider',
  'attachImage',
  'enableSecretManagerRotation',
  'smtpFromAddress',
  'infrastructureAlertEmail',
  'tenancyPlanCatalogue',
];

/**
 * Outbound notification channels for a copied environment.
 *
 * WhatsApp is switched from dry-run to live unconditionally. Dry-run is not a
 * safety setting, it is a lie: the AiSensy adapter records the job as a
 * `simulated` submission that no provider ever accepted, so the product reports
 * a successful send and delivers nothing. Turning it off cannot break a
 * deployment that was working, because the adapter already throws
 * `AiSensy API campaign key unavailable` before it looks at dry-run -- without
 * the key the send fails either way, and with the key it now actually sends.
 *
 * Email is different: it needs a sender identity that lives in Git, and a
 * copied environment must never inherit production's Brevo login. So both email
 * switches stay 'false' until the environment input names its own
 * smtpFromAddress. Empty identity plus 'false' is fail-closed; empty identity
 * plus 'true' would be a channel that throws on every alert.
 *
 * THE FROM ADDRESS IS NOT THE RELAY LOGIN, and this file used to conflate them.
 * `smtpFromAddress` is the mailbox a customer sees in the From: header, it is not
 * a credential, and it belongs in Git. The RELAY ACCOUNT LOGIN that Brevo
 * authenticates -- the AUTH LOGIN sent before the password -- is a different
 * string that is usually NOT an address at this company at all, and it must never
 * enter the tree. It is supplied per run from the operator's private config and
 * lands on `alerts-smtp-user` as a run-scoped Helm override, exactly like every
 * other relay credential.
 *
 * That conflation is why staging could not send mail: the rendered SMTP_USER for
 * both iam-service and alerts-service was the From address, which Brevo answers
 * with `535 5.7.8 Authentication failed`. reports-service escaped only because it
 * reads its login from a mounted Secret Manager value instead of from here.
 * `alerts-smtp-user` therefore renders EMPTY in every committed profile, and
 * assert-smtp-relay-auth.mjs refuses the rollout if the run does not fill it in.
 */
const EMAIL_IDENTITY_KEYS = ['smtpFromAddress'];

// The two shape switches below exist because staging and production deliberately
// differ. Both default to the inherited production shape, so an environment that
// does not mention them renders exactly as before.
const SURGE_POOL_NAME = 'rollout-e2';
const SURGE_POOL_TAINT = {
  effect: 'NO_SCHEDULE',
  key: 'veyviz.com/rollout-surge',
  value: 'true',
};

const PROFILE_SECRET_SUFFIXES = new Set([
  'alerts-mongo-uri', 'device-identity-internal-service-token', 'iam-internal-service-token',
  'ledger-alerts-fact-token', 'ledger-iam-task-role-reader-token',
  'live-video-device-ca-cert', 'live-video-internal-service-token',
  'live-video-mqtt-client-cert', 'live-video-mqtt-client-key', 'live-video-mqtt-password',
  'mobile-push-token-encryption-key', 'mobile-push-trial-policy',
  'redis-publisher-lifecycle-internal-service-token',
  'topology-service-client-ca-cert',
]);
const PROFILE_SECRET_ANCHORS = {
  'ledger-alerts-fact-token': 'alerts-aisensy-api-campaign-key',
  'ledger-iam-task-role-reader-token': 'alerts-aisensy-api-campaign-key',
  'mobile-push-token-encryption-key': 'mobile-notification-subscriber-token',
  'mobile-push-trial-policy': 'mobile-notification-subscriber-token',
};

function validateProfileShape(value, schema, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${name} must be an object`);
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.hasOwn(schema, key)) throw new Error(`${name}.${key} is unsupported`);
    if (typeof schema[key] === 'function') {
      if (!schema[key](entry)) throw new Error(`${name}.${key} is invalid`);
    } else validateProfileShape(entry, schema[key], `${name}.${key}`);
  }
}

function updateRuntimeProfileSection(source, name, bindings) {
  const lines = source.split('\n');
  const starts = lines.flatMap((line, index) => line.startsWith(`${name}:`) ? [index] : []);
  if (starts.length > 1) throw new Error(`runtimeBindings.${name} has multiple source sections`);
  let current = {}, block;
  if (starts.length) {
    const start = starts[0];
    if (lines[start] !== `${name}:`) throw new Error(`runtimeBindings.${name} requires a native object section`);
    let end = start + 1;
    while (end < lines.length && (lines[end] === '' || /^[ \t]/u.test(lines[end]))) end++;
    while (lines[end - 1] === '') end--;
    block = lines.slice(start, end).join('\n');
    current = yaml.load(block)[name];
  }
  const merge = (target, patch) => {
    if (!target || typeof target !== 'object' || Array.isArray(target))
      throw new Error(`runtimeBindings.${name} cannot replace a native scalar`);
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value))
        target[key] = merge(Object.hasOwn(target, key) ? target[key] : {}, value);
      else target[key] = value;
    }
    return target;
  };
  const rendered = yaml.dump({ [name]: merge(current, bindings) }, { lineWidth: -1, noRefs: true }).trimEnd();
  if (!block) return source.trimEnd() + '\n\n' + rendered + '\n';
  const escaped = block.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return replaceLines(source, new RegExp(`^${escaped}$`, 'gmu'), rendered, `runtimeBindings.${name}`);
}

export function normalizeEnvironmentInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('environment input must be a JSON object');
  }
  // Named, and BEFORE the generic unsupported-field scan below, which would otherwise
  // claim this first. An
  // operator who copies an older environment input will still have smtpUser in it,
  // and "unsupported field" would read as "rename it", not as "the value you have
  // there is the wrong string and it is why mail does not send".
  if ('smtpUser' in input) {
    throw new Error(
      'smtpUser is no longer an environment input. It was the SMTP relay ACCOUNT LOGIN in ' +
        'name and the From address in practice, and the rendered SMTP_USER could not ' +
        'authenticate. Keep smtpFromAddress here; the relay login is supplied per run from ' +
        "the operator's private config and must not be committed.",
    );
  }
  const known = new Set([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);
  const unknown = Object.keys(input)
    .filter((key) => !known.has(key))
    .sort();
  if (unknown.length) {
    throw new Error(`environment input has unsupported fields: ${unknown.join(', ')}`);
  }
  const missing = REQUIRED_FIELDS.filter(
    (key) => typeof input[key] !== 'string' || input[key].trim() === '',
  );
  if (missing.length) {
    throw new Error(`environment input is missing required fields: ${missing.join(', ')}`);
  }

  requireMatch('environment', input.environment, /^[a-z][a-z0-9-]{1,20}$/u, 'a lowercase env name');
  requireMatch(
    'gcpProjectId',
    input.gcpProjectId,
    /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u,
    'a GCP project id',
  );
  requireMatch('region', input.region, /^[a-z]+-[a-z]+[0-9]$/u, 'a GCP region');
  const networkProfile = input.networkProfile ?? FIXED_FOUR_IP_NETWORK_PROFILE;
  if (networkProfile !== FIXED_FOUR_IP_NETWORK_PROFILE) {
    throw new Error(`networkProfile must be ${FIXED_FOUR_IP_NETWORK_PROFILE}`);
  }
  const zone = input.zone ?? `${input.region}-a`;
  requireMatch('zone', zone, new RegExp(`^${input.region}-[a-z]$`, 'u'), 'a zone in the region');
  const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;
  requireMatch('hubDomain', input.hubDomain, dns, 'a lowercase DNS name');
  requireMatch('ingestDomain', input.ingestDomain, dns, 'a lowercase DNS name');
  // THE CONNECTOR'S TWO DOORS ARE THEIR OWN NAMES, NOT DERIVED FROM `ingestDomain`.
  //
  // Both used to be built from `ingestDomain`, so both pointed a customer's connector box at the
  // hatch reserved for the OUTSIDE AI company's detections -- a different machine on a different IP,
  // which answers the knock and presents no certificate at all. Measured on staging: the box
  // connects, asks for proof, gets nothing and hangs up. One field cannot name three doors that live
  // on two addresses, and deriving them from it looked tidy while being wrong for two of the three.
  //
  // Optional, and falling back to `ingestDomain` when absent, so an environment that genuinely
  // serves all three from one name keeps working unchanged.
  if (input.streamIngestDomain != null) {
    requireMatch('streamIngestDomain', input.streamIngestDomain, dns, 'a lowercase DNS name');
  }
  if (input.mqttIngestDomain != null) {
    requireMatch('mqttIngestDomain', input.mqttIngestDomain, dns, 'a lowercase DNS name');
  }
  requireMatch(
    'tailnetDomain',
    input.tailnetDomain,
    /^tail[a-z0-9-]+\.ts\.net$/u,
    'a tailnet DNS domain',
  );
  if (input.operatorIamMember != null) {
    requireMatch(
      'operatorIamMember',
      input.operatorIamMember,
      /^(?:user|group|serviceAccount|domain):\S+$/u,
      'an IAM member',
    );
  }
  for (const key of [
    'zonalCluster',
    'spotSurgePool',
    'natEndpointIndependentMapping',
    'publicMachineIngress',
    'turnTcpProxy',
    'cleanInstall',
  ]) {
    if (input[key] != null && typeof input[key] !== 'boolean') {
      throw new Error(`${key} must be a boolean`);
    }
  }
  if (input.whatsappProvider != null && !['aisensy', 'meta'].includes(input.whatsappProvider)) {
    throw new Error('whatsappProvider must be aisensy or meta');
  }
  for (const key of ['enableReportsPrivateMediaSigning', 'enableForensicsMachineInbox']) {
    if (Object.hasOwn(input, key) && typeof input[key] !== 'boolean') {
      throw new Error(`${key} must be a boolean`);
    }
  }
  const requireTenants = (name, tenants) => {
    if (
      !Array.isArray(tenants) ||
      tenants.some((tenant) => typeof tenant !== 'string' || !/^[a-z0-9][a-z0-9-]{0,179}$/u.test(tenant)) ||
      new Set(tenants).size !== tenants.length
    ) throw new Error(`${name} must contain unique canonical tenant IDs`);
  };
  const requireReaders = (name, readers) => {
    if (!Array.isArray(readers) || readers.length === 0 ||
      readers.some((reader) => typeof reader !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(reader)) ||
      new Set(readers).size !== readers.length)
      throw new Error(`${name} must contain unique canonical workload reader names`);
  };
  if (Object.hasOwn(input, 'forensicsPrivateMediaUploadTenants'))
    requireTenants('forensicsPrivateMediaUploadTenants', input.forensicsPrivateMediaUploadTenants);
  if (Object.hasOwn(input, 'measurementV2')) {
    const measurement = input.measurementV2;
    if (
      !measurement || typeof measurement !== 'object' || Array.isArray(measurement) ||
      Object.keys(measurement).sort().join(',') !== 'ingestEnabled,ruleEngineMode,tenantAllowlist' ||
      typeof measurement.ingestEnabled !== 'boolean' ||
      !['off', 'shadow', 'active'].includes(measurement.ruleEngineMode)
    ) throw new Error('measurementV2 requires ingestEnabled, ruleEngineMode and tenantAllowlist');
    requireTenants('measurementV2.tenantAllowlist', measurement.tenantAllowlist);
    if (measurement.ingestEnabled
      ? measurement.ruleEngineMode === 'off' || measurement.tenantAllowlist.length === 0
      : measurement.ruleEngineMode !== 'off' || measurement.tenantAllowlist.length !== 0)
      throw new Error('measurementV2 enable, mode and tenant allowlist disagree');
  }
  if (Object.hasOwn(input, 'secretAccessBindings')) {
    if (!input.secretAccessBindings || typeof input.secretAccessBindings !== 'object' || Array.isArray(input.secretAccessBindings))
      throw new Error('secretAccessBindings must be an object');
    for (const [suffix, readers] of Object.entries(input.secretAccessBindings)) {
      if (!PROFILE_SECRET_SUFFIXES.has(suffix)) throw new Error(`secretAccessBindings.${suffix} is unsupported`);
      requireReaders(`secretAccessBindings.${suffix}`, readers);
    }
  }
  if (Object.hasOwn(input, 'additionalSecretNames')) {
    if (!Array.isArray(input.additionalSecretNames)) throw new Error('additionalSecretNames must be an array');
    const names = new Set();
    for (const entry of input.additionalSecretNames) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        Object.keys(entry).sort().join(',') !== 'before,suffix' ||
        !Object.hasOwn(PROFILE_SECRET_ANCHORS, entry.suffix) ||
        entry.before !== PROFILE_SECRET_ANCHORS[entry.suffix] || names.has(entry.suffix))
        throw new Error('additionalSecretNames requires unique supported suffixes and native insertion anchors');
      names.add(entry.suffix);
    }
  }
  if (Object.hasOwn(input, 'runtimeBindings')) {
    const boolean = (value) => typeof value === 'boolean';
    const tenants = (value) => { requireTenants('runtimeBindings tenant list', value); return true; };
    const readers = (value) => { requireReaders('runtimeBindings workload list', value); return true; };
    const scopedJson = (value, schema) => {
      if (typeof value !== 'string') return false;
      let entries;
      try { entries = JSON.parse(value); } catch { return false; }
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return false;
      requireTenants('runtimeBindings JSON tenants', Object.keys(entries));
      for (const entry of Object.values(entries)) {
        if (typeof schema === 'function') { if (!schema(entry)) return false; }
        else {
          validateProfileShape(entry, schema, 'runtimeBindings tenant policy');
          if (Object.keys(entry).sort().join(',') !== Object.keys(schema).sort().join(',')) return false;
        }
      }
      return true;
    };
    const identifier = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,179}$/u.test(value);
    const publicKey = (value) => {
      if (typeof value !== 'string' || !/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n?$/u.test(value)) return false;
      try {
        const key = createPublicKey(value);
        return key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048;
      } catch { return false; }
    };
    validateProfileShape(input.runtimeBindings, {
      cloudProcessor: {
        enabled: boolean,
        readTicketEgressCidr: (value) => typeof value === 'string' && value.endsWith('/32') && isIP(value.slice(0, -3)) === 4,
      },
      forensicsIntegration: {
        callbackClientIdsByTenantJson: (value) => scopedJson(value, identifier),
        evidencePolicyBindingsJson: (value) => scopedJson(value, {
          bucket: (value) => value === `${input.gcpProjectId}-forensics`, policyId: identifier,
          retentionDays: (value) => Number.isSafeInteger(value) && value > 0, bindingRef: identifier,
        }),
      },
      mongodbIndexMigrations: { policyLocationIndexes: boolean, policyCoverageIndexes: boolean, sourceCutoverIndexes: boolean },
      redisPublisherLifecycleService: { alertMappingAuthorization: {
        origin: (value) => value === `https://${input.hubDomain}`, edgeIpv4: (value) => typeof value === 'string' && isIP(value) === 4,
      } },
      streamTicket: { publicKeyPem: publicKey },
      tenantCatalog: { additionalMenuConfigs: (value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        requireTenants('runtimeBindings menu tenants', Object.keys(value));
        for (const menu of Object.values(value)) validateProfileShape(menu, {
          topLevel: { forensics: boolean }, forensicsFeatures: { search: boolean },
        }, 'runtimeBindings tenant menu');
        return true;
      } },
      mobileApi: { allowedTenants: tenants, nativeCredentialLoginAllowedTenants: tenants },
      workloadIdentity: { deriveGoogleServiceAccounts: readers },
    }, 'runtimeBindings');
  }
  if (input.attachImage != null && typeof input.attachImage !== 'boolean') {
    throw new Error('attachImage must be a boolean');
  }
  if (
    input.enableSecretManagerRotation != null &&
    typeof input.enableSecretManagerRotation !== 'boolean'
  ) {
    throw new Error('enableSecretManagerRotation must be a boolean');
  }
  if (input.whatsappProvider === 'meta' && input.attachImage === false) {
    throw new Error('Meta WhatsApp requires image attachment for its approved header template');
  }
  if (input.turnTcpProxy === true && input.publicMachineIngress !== true) {
    throw new Error('turnTcpProxy=true requires publicMachineIngress=true');
  }
  for (const key of [...EMAIL_IDENTITY_KEYS, 'infrastructureAlertEmail']) {
    if (input[key] != null) {
      requireMatch(key, input[key], /^[^\s@']+@[^\s@']+\.[^\s@']+$/u, 'an email address');
    }
  }
  // The half-identity check that used to sit here compared some() against every() over
  // EMAIL_IDENTITY_KEYS. With smtpUser gone that list holds ONE key, so the two sides are
  // equal by construction and the rule could never fire again. Deleted rather than left
  // as a guard that reads as protection and provides none. The half that mattered -- a
  // From address with no relay login -- is now caught where it can actually be known, at
  // deploy time, by assert-smtp-relay-auth.mjs.
  if (input.tenancyPlanCatalogue != null && !Array.isArray(input.tenancyPlanCatalogue)) {
    throw new Error('tenancyPlanCatalogue must be an array when supplied');
  }
  if (input.gcpProjectId === BASE.project) {
    throw new Error(`refusing to regenerate the ${BASE.project} base profile`);
  }
  if (input.hubDomain === BASE.hubDomain || input.ingestDomain === BASE.ingestDomain) {
    throw new Error('hubDomain and ingestDomain must differ from the production hostnames');
  }

  const project = input.gcpProjectId;
  const isolationTier = input.isolationTier ?? 'premium-cell';
  const profile = input.profile ?? 'premium-shared-cost';
  return {
    environment: input.environment,
    project,
    region: input.region,
    zone,
    networkProfile,
    hubDomain: input.hubDomain,
    ingestDomain: input.ingestDomain,
    streamIngestDomain: input.streamIngestDomain ?? input.ingestDomain,
    mqttIngestDomain: input.mqttIngestDomain ?? input.ingestDomain,
    tailnetDomain: input.tailnetDomain,
    displayName: input.displayName ?? project,
    isolationTier,
    repository: input.artifactRegistryRepository ?? BASE.repository,
    profile,
    statePrefix: input.statePrefix ?? profile,
    operatorIamMember: input.operatorIamMember ?? null,
    zonalCluster: input.zonalCluster ?? false,
    spotSurgePool: input.spotSurgePool ?? false,
    // Camera/connector ingress on a public Google load balancer with mutual TLS
    // instead of the Tailscale tailnet. Default false, so production and every
    // already-rendered environment keep the tailnet shape.
    publicMachineIngress: input.publicMachineIngress ?? false,
    // Explicit opt-in because consolidating TURN TCP changes public Service
    // ownership. Only the staging environment enables this quota remedy.
    turnTcpProxy: input.turnTcpProxy ?? false,
    // A one-time staging rebuild clears retained controller-owned ConfigMaps
    // before the next install seeds the empty runtime state.
    cleanInstall: input.cleanInstall ?? false,
    enableReportsPrivateMediaSigning: input.enableReportsPrivateMediaSigning ?? false,
    enableForensicsMachineInbox: input.enableForensicsMachineInbox ?? false,
    forensicsPrivateMediaUploadTenants: input.forensicsPrivateMediaUploadTenants ?? [],
    measurementV2: input.measurementV2 == null ? null : {
      ingestEnabled: input.measurementV2.ingestEnabled,
      ruleEngineMode: input.measurementV2.ruleEngineMode,
      tenantAllowlist: input.measurementV2.tenantAllowlist,
    },
    secretAccessBindings: input.secretAccessBindings ?? {},
    additionalSecretNames: input.additionalSecretNames ?? [],
    runtimeBindings: input.runtimeBindings ?? {},
    whatsappProvider: input.whatsappProvider ?? null,
    attachImage: input.attachImage ?? null,
    enableSecretManagerRotation: input.enableSecretManagerRotation ?? null,
    // Tri-state on purpose: null means "say nothing", which is the only value
    // that leaves an existing NAT untouched. false is a real instruction to
    // turn endpoint-independent mapping off.
    natEndpointIndependentMapping: input.natEndpointIndependentMapping ?? null,
    smtpFromAddress: input.smtpFromAddress ?? null,
    // Where "the MongoDB backups have stopped" lands. Infrastructure only; the
    // product's own alerts (intrusion, crowd, fire) are a different path
    // entirely and never come here.
    infrastructureAlertEmail: input.infrastructureAlertEmail ?? null,
    tenancyPlanCatalogue: input.tenancyPlanCatalogue ?? null,
    // Derived names. Read off veyviz-product and veyviz-qa, which agree on all of these.
    tenantId: project,
    namespace: project,
    cluster: `${project}-gke-${input.region}`,
    network: `${project}-vpc`,
    subnet: `${project}-gke-subnet`,
    podsRange: `${project}-gke-pods`,
    servicesRange: `${project}-gke-services`,
    privateServiceAccess: `google-managed-services-${project}`,
    nodeServiceAccountId: `${project}-gke-node`,
    turnStaticIpName: `veyviz-${project}-turn-ip`,
    secretPrefix: `${project}-${isolationTier}`,
    stateBucket: `veyviz-tfstate-${project}`,
    registry: `${input.region}-docker.pkg.dev/${project}/${input.artifactRegistryRepository ?? BASE.repository}`,
    outputs: {
      backend: `deploy/terraform/envs/prod/backend-${project}.hcl`,
      tfvars: `deploy/config/tenants/${project}.${profile}.tfvars.json`,
      helm: `deploy/helm/veyviz-hub/${project}-${profile}.yaml`,
    },
  };
}

/**
 * The critical-workload block of the values file being written, read back out of
 * the rendered text so the tolerations minDomains is derived from are the ones the
 * environment actually ships rather than a copy held somewhere else.
 */
function criticalWorkloadsOf(helmText) {
  return yaml.load(helmText)?.availability?.criticalWorkloads;
}

/**
 * Anchored line edit that fails loudly if the base file changes shape, so a
 * silently-skipped substitution can never ship as a half-rendered environment.
 */
function replaceLines(text, pattern, replacement, label, expected = 1) {
  let count = 0;
  const next = text.replace(pattern, () => {
    count += 1;
    return replacement;
  });
  if (count !== expected) {
    throw new Error(
      `base Helm values changed shape: expected ${expected} "${label}" line(s), found ${count}`,
    );
  }
  return next;
}

async function formatWith(source, filepath) {
  // Loaded here, not at module scope: the portable/validate paths never format,
  // and the greenfield deploy script calls --validate-profile on every run.
  const prettier = (await import('prettier')).default;
  const config = (await prettier.resolveConfig(filepath)) ?? {};
  // The Tailwind plugin only sorts class strings; loading it for JSON/YAML is noise.
  delete config.plugins;
  return prettier.format(source, { ...config, filepath });
}

export async function renderEnvironmentProfile(input, { root = repositoryRoot } = {}) {
  const config = normalizeEnvironmentInput(input);
  const [baseTfvarsText, baseHelmText, chartValuesText] = await Promise.all([
    readFile(resolve(root, BASE.tfvarsPath), 'utf8'),
    readFile(resolve(root, BASE.helmPath), 'utf8'),
    readFile(resolve(root, CHART_VALUES_PATH), 'utf8'),
  ]);
  const mongodbDataDiskSizeGb = readChartMongodbStorageGib(chartValuesText);

  // Longest / most specific first: the registry line contains both the base region
  // and the base project, and the secret prefix contains the base project.
  const replacements = [
    [`${BASE.region}-docker.pkg.dev/${BASE.project}/${BASE.repository}`, config.registry],
    [BASE.secretPrefix, config.secretPrefix],
    [BASE.ingestDomain, config.ingestDomain],
    [BASE.hubDomain, config.hubDomain],
    [`veyviz_${BASE.environment}_`, `veyviz_${config.environment}_`],
    [
      `tag:veyviz-machine-ingress-${BASE.environment}`,
      `tag:veyviz-machine-ingress-${config.environment}`,
    ],
    [
      `tag:veyviz-redis-publisher-${BASE.environment}`,
      `tag:veyviz-redis-publisher-${config.environment}`,
    ],
    [`tag:veyviz-k8s-${BASE.environment}-proxy`, `tag:veyviz-k8s-${config.environment}-proxy`],
    [BASE.tailnetDomain, config.tailnetDomain],
    [BASE.project, config.project],
    [BASE.region, config.region],
  ];

  let tfvars = substitute(JSON.parse(baseTfvarsText), replacements);
  if (config.forensicsPrivateMediaUploadTenants.length) {
    const bucket = `${config.project}-forensics`;
    const roles = {
      'roles/storage.objectCreator': ['api-gateway-core'],
      'roles/storage.objectViewer': ['api-gateway-core'],
      'roles/storage.legacyBucketReader': ['api-gateway-core'],
    };
    if (Object.hasOwn(tfvars.bucket_iam_bindings, bucket) &&
      JSON.stringify(tfvars.bucket_iam_bindings[bucket]) !== JSON.stringify(roles))
      throw new Error('Forensics upload bucket has unexpected owner authority');
    tfvars.bucket_iam_bindings = { [bucket]: roles, ...tfvars.bucket_iam_bindings };
    // Preserve the existing upload policy: tenant prefixes expire after thirty days.
    const rules = config.forensicsPrivateMediaUploadTenants.map((tenant) => ({
      prefix: `tenants/${tenant}/forensics/uploads/`, days: 30,
    }));
    const existing = tfvars.bucket_object_expiration_rules ?? {};
    if (Object.hasOwn(existing, bucket) && JSON.stringify(existing[bucket]) !== JSON.stringify(rules))
      throw new Error('Forensics upload bucket has unexpected expiration rules');
    const expiration = { ...existing, [bucket]: rules };
    if (Object.hasOwn(tfvars, 'bucket_object_expiration_rules')) {
      tfvars.bucket_object_expiration_rules = expiration;
    } else {
      if (!Object.hasOwn(tfvars, 'external_bucket_iam_bindings'))
        throw new Error('Forensics upload requires the native bucket configuration');
      tfvars = Object.fromEntries(Object.entries(tfvars).flatMap(([key, value]) => [
        [key, value],
        ...(key === 'external_bucket_iam_bindings' ? [['bucket_object_expiration_rules', expiration]] : []),
      ]));
    }
  }
  // Explicit native-owner opt-ins preserve the inherited profile when omitted.
  if (config.enableReportsPrivateMediaSigning) {
    const accounts = tfvars.workload_private_media_signing_service_accounts;
    const recordingOwner = accounts.indexOf('recordings-service');
    if (recordingOwner < 0) throw new Error('Reports signing requires the native Recordings owner');
    if (!accounts.includes('reports-service'))
      accounts.splice(recordingOwner + 1, 0, 'reports-service');
  }
  if (config.enableForensicsMachineInbox) {
    const validationSecret = `${config.secretPrefix}-device-identity-forensics-validation-jwt-secret`;
    const identitySecret = `${config.secretPrefix}-device-identity-internal-service-token`;
    const identityIndex = tfvars.secret_names.indexOf(identitySecret);
    if (identityIndex < 0)
      throw new Error('Forensics inbox requires the native Device Identity owner');
    if (!tfvars.secret_names.includes(validationSecret))
      tfvars.secret_names.splice(identityIndex + 1, 0, validationSecret);
    const iamSecret = `${config.secretPrefix}-iam-internal-service-token`;
    const iamReaders = tfvars.secret_access_bindings[iamSecret];
    const iamIndex = iamReaders.indexOf('iam-service');
    if (iamIndex < 0) throw new Error('Forensics inbox requires the native IAM owner');
    if (!iamReaders.includes('forensics-dependency-facade'))
      iamReaders.splice(iamIndex + 1, 0, 'forensics-dependency-facade');
    const validationReaders = ['device-identity-service', 'forensics-service'];
    const anchor = `${config.secretPrefix}-forensics-db-password`;
    if (!Object.hasOwn(tfvars.secret_access_bindings, anchor))
      throw new Error('Forensics inbox requires the native Forensics owner');
    if (Object.hasOwn(tfvars.secret_access_bindings, validationSecret)) {
      if (
        JSON.stringify(tfvars.secret_access_bindings[validationSecret]) !==
        JSON.stringify(validationReaders)
      )
        throw new Error('Forensics validation secret has unexpected owner authority');
    } else {
      tfvars.secret_access_bindings = Object.fromEntries(
        Object.entries(tfvars.secret_access_bindings).flatMap(([key, value]) => [
          [key, value],
          ...(key === anchor ? [[validationSecret, validationReaders]] : []),
        ]),
      );
    }
  }

  for (const { suffix, before } of config.additionalSecretNames) {
    const name = `${config.secretPrefix}-${suffix}`;
    const anchor = `${config.secretPrefix}-${before}`;
    const index = tfvars.secret_names.indexOf(anchor);
    if (index < 0 || !Object.hasOwn(config.secretAccessBindings, suffix))
      throw new Error(`additionalSecretNames.${suffix} requires its native anchor and reader declaration`);
    if (!tfvars.secret_names.includes(name)) tfvars.secret_names.splice(index, 0, name);
  }
  const nativeReaders = new Set(tfvars.workload_service_accounts);
  for (const [suffix, readers] of Object.entries(config.secretAccessBindings)) {
    const name = `${config.secretPrefix}-${suffix}`;
    if (!tfvars.secret_names.includes(name) || readers.some((reader) => !nativeReaders.has(reader)))
      throw new Error(`secretAccessBindings.${suffix} requires native secret and workload identities`);
    if (Object.hasOwn(tfvars.secret_access_bindings, name)) {
      tfvars.secret_access_bindings[name] = [...readers];
    } else {
      const declaration = config.additionalSecretNames.find((entry) => entry.suffix === suffix);
      if (!declaration) throw new Error(`secretAccessBindings.${suffix} has no native insertion anchor`);
      const anchorSuffix = suffix.startsWith('ledger-') ? 'alerts-internal-service-token' : declaration.before;
      const anchor = `${config.secretPrefix}-${anchorSuffix}`;
      if (!Object.hasOwn(tfvars.secret_access_bindings, anchor)) throw new Error(`secretAccessBindings.${suffix} anchor is absent`);
      tfvars.secret_access_bindings = Object.fromEntries(Object.entries(tfvars.secret_access_bindings).flatMap(([key, value]) => [
        ...(key === anchor ? [[name, [...readers]]] : []), [key, value],
      ]));
    }
  }
  if (config.runtimeBindings.workloadIdentity?.deriveGoogleServiceAccounts?.some((reader) => !nativeReaders.has(reader)))
    throw new Error('runtimeBindings.workloadIdentity requires native workload identities');

  // Shape switches, applied to the inherited production pools before anything is
  // derived from them. A zonal cluster cannot host a pool pinned to another zone,
  // so collapsing node_locations is part of the same switch, not a separate one.
  if (config.zonalCluster) {
    for (const pool of Object.values(tfvars.node_pools ?? {})) {
      pool.node_locations = [config.zone];
    }
  }
  if (config.spotSurgePool) {
    const surge = (tfvars.node_pools ?? {})[SURGE_POOL_NAME];
    if (!surge) {
      throw new Error(
        `spotSurgePool is set but the base tfvars has no "${SURGE_POOL_NAME}" node pool`,
      );
    }
    // Spot capacity that scales to zero is billed only while a rollout is holding a
    // node. The taint is what keeps ordinary workloads off preemptible hardware.
    surge.spot = true;
    surge.initial_node_count = 0;
    surge.total_min_node_count = 0;
    surge.taints = [{ ...SURGE_POOL_TAINT }];
  }

  // The load balancer looks for GKE NEGs in the zones the app pool actually runs
  // in. Read them off the inherited pools rather than assuming a single zone --
  // the production shape spans two.
  const nodeZones = deriveZoneTopologyDomains(tfvars, `${config.project} tfvars`);
  Object.assign(tfvars, {
    environment: config.environment,
    gcp_project_id: config.project,
    region: config.region,
    artifact_registry_location: config.region,
    artifact_registry_repository: config.repository,
    cluster_name: config.cluster,
    kubernetes_namespace: config.namespace,
    tenant_id: config.tenantId,
    tenant_isolation_tier: config.isolationTier,
    network_name: config.network,
    subnet_name: config.subnet,
    pods_secondary_range_name: config.podsRange,
    services_secondary_range_name: config.servicesRange,
    private_service_access_name: config.privateServiceAccess,
    node_service_account_id: config.nodeServiceAccountId,
    turn_static_ip_name: config.turnStaticIpName,
    secret_prefix: config.secretPrefix,
    edge_browser_admin_domains: [config.hubDomain],
    edge_hub_domains: [config.hubDomain],
    // Without this the environment inherits the module default, which is the
    // ORIGINAL cell's ingest hostname. Staging built its strict-mTLS ingest
    // certificate and edge for `hubingest.veyviz.com` -- a name that is not its
    // own -- and the DNS record the operator would have been handed would have
    // been for the wrong host. ADR-2026-08-fixed-four-ip-direct-media.md:158
    // pins IP 2 to `ingest-staging.veyviz.com` for this environment.
    edge_ingest_domain: config.ingestDomain,
    edge_backend_neg_zones: nodeZones.length ? nodeZones : [config.zone],
    edge_idp_admin_iap_members: config.operatorIamMember ? [config.operatorIamMember] : [],
    ...(config.zonalCluster ? { cluster_location: config.zone } : {}),
    ...(config.enableSecretManagerRotation == null
      ? {}
      : { enable_secret_manager_rotation: config.enableSecretManagerRotation }),
    cloud_sql_zone: config.zone,
    redis_location_id: config.zone,
    // MongoDB is a single-replica StatefulSet on one persistent disk, so losing
    // that disk or its zone loses every service database. The nightly mongodump
    // is the logical half; this is the block-level half. 00:00 UTC keeps it clear
    // of the 20:17 UTC logical backup and is one of the six start times Compute
    // Engine accepts for a daily cycle.
    mongodb_snapshot_schedule_enabled: true,
    mongodb_snapshot_schedule_start_time: '00:00',
    mongodb_snapshot_retention_days: 14,
    mongodb_backup_mode: 'snapshot',
    // Terraform creates the data disk itself, named <cluster_name>-mongodb-data, so
    // the snapshot schedule attaches to it in the same apply. The alternative is to
    // let the GKE CSI driver mint an anonymous pvc-<uuid> disk, whose name does not
    // exist until after the first apply -- which leaves a schedule protecting
    // nothing until somebody looks the name up and re-applies.
    //
    // This is paired with mongodb.adoptDisk in the Helm values below and the two
    // must agree. Safe here because a rendered environment is always a first
    // install into an empty namespace. NEVER set either on an environment that
    // already holds data: the StatefulSet would bind to a different, EMPTY disk and
    // the product would come up with no alerts, cameras, sites, users, recordings
    // or legal records. veyviz-product is never rendered by this tool, and its
    // retrofit is a snapshot-and-restore migration with an outage, not a flag.
    mongodb_data_disk_enabled: true,
    // Derived from the chart's own mongodb.storageSize rather than restated, because
    // the variable's contract is "must be at least mongodb.storageSize in the Helm
    // values" and a restated number is a number that drifts. It drifted once: the
    // chart was raised to 150Gi for the 90-day retention window (RETENTION-001) while
    // this stayed at the module default of 50, which is a 150Gi claim on a 50GB disk.
    //
    // GROWING THIS IS NOT SELF-SUFFICIENT. A StatefulSet's volumeClaimTemplates are
    // immutable -- the API server refuses the field outright, and with
    // --rollback-on-failure that refusal reverts the whole release. Terraform grows
    // the disk; the running claim and the StatefulSet template are a separate,
    // deliberate operator step. See docs/operations/mongodb-volume-growth.md.
    mongodb_data_disk_size_gb: mongodbDataDiskSizeGb,
    // Retrofit list for pre-existing CSI disks. Empty here because the named disk
    // above is what this environment uses.
    mongodb_snapshot_disk_names: [],
    mongodb_snapshot_disk_zone: config.zone,
    // A backup alarm that notifies nobody is the defect it was written to fix,
    // so the recipient is rendered alongside the schedule rather than left to an
    // operator to remember. Omitted when the environment input says nothing,
    // which Terraform then warns about on every plan.
    ...(config.infrastructureAlertEmail == null
      ? {}
      : { monitoring_notification_email: config.infrastructureAlertEmail }),
    // Tailnet identity, per environment. The Terraform defaults for these three are
    // production's live hostname and tags, so an environment that does not override
    // all three registers itself on the tailnet AS production and collides with it.
    tailscale_operator_hostname: `${config.project}-tailscale-operator`,
    tailscale_operator_tags: [`tag:veyviz-k8s-${config.environment}-operator`],
    tailscale_proxy_tag: `tag:veyviz-k8s-${config.environment}-proxy`,
    // SAN list for the live-video MQTT server certificate. That one certificate
    // is what connectors validate on both machine-ingress ports: VerneMQ serves
    // it on 8883, and the HAProxy RTSPS listener serves it on 8555. So a
    // public-load-balancer environment has to carry the public ingest hostname
    // here as well, or every connector rejects the hub on hostname mismatch.
    //
    // Those two ports can answer on DIFFERENT public names, and on this cell
    // they do: the hub hands connectors streamIngestDomain:8555 and
    // mqttIngestDomain:8883 (see rtspPublicBase / mqttPublicUrl above), while
    // ingestDomain is the vendor HTTPS hatch on its own address. Deriving the
    // SAN list from ingestDomain alone is why a connector could reach the right
    // door and still be shown a certificate for another one -- a TLS hostname
    // mismatch, which reads as a broken connector rather than a naming defect.
    // Every name the hub can hand out has to be on the certificate. The Set
    // dedupes the case where an environment sets neither optional field and all
    // three collapse onto ingestDomain.
    mqtt_server_additional_dns_names: [
      `${config.project}-machine-ingress.${config.tailnetDomain}`,
      ...(config.publicMachineIngress
        ? [
            ...new Set([
              config.ingestDomain,
              config.streamIngestDomain ?? config.ingestDomain,
              config.mqttIngestDomain ?? config.ingestDomain,
            ]),
          ]
        : []),
    ],
    release_signing_key_ring_name: `${config.project}-release-signing`,
    cloud_build_release_service_account_id: `${config.project}-release-build`,
    cloud_build_release_source_bucket_name: `${config.project}-cloudbuild-release-source`,
    // A copied environment keeps the production-sized baseline pool but uses the
    // fixed-four-IP network profile. The old ~$251/month NAT measurement included
    // 4,116 GiB/month of camera media ($185.22 at $0.045/GiB). Media now enters on
    // the $0 forwarding-rule-bound regional address instead. Three forwarding-rule
    // IPs cost $0; the manual NAT IP is $3.60/month; the gateway is $1.008/month per
    // assigned VM; the two 10 GiB/day directional alerts bound no-alert processing
    // at $27/month. One baseline node is $31.61/month for this network slice, versus
    // the USD 200/month whole-product ceiling. Private nodes also remove the old
    // $3.60/month external address from every standard VM. Pack I still measures
    // the complete product for seven days before promotion.
    cluster_deletion_protection: false,
    cloud_sql_deletion_protection: false,
    network_profile: config.networkProfile,
    enable_private_nodes: true,
    create_cloud_nat: true,
    // The old TURN-only regional IP would be a fifth role. Pack B binds TURN and
    // machine media ingress to the shared media address exported by Foundation.
    create_turn_static_ip: false,
    // Only reaches a real resource in an environment that has also flipped
    // create_cloud_nat back to true above; with no NAT there is nothing to map.
    // Omitted entirely when the environment input says nothing, so an
    // already-rendered environment does not gain a key.
    ...(config.natEndpointIndependentMapping == null
      ? {}
      : { nat_endpoint_independent_mapping: config.natEndpointIndependentMapping }),
  });

  let helm = baseHelmText.replace(/\r\n?/gu, '\n');
  helm = replacements.reduce((text, [from, to]) => text.split(from).join(to), helm);
  // The tenant runtime ConfigMap reads both names from tenant.domains. The base
  // profile historically declared only the browser host, which made every
  // generated environment inherit the chart's unrelated ingest default even
  // though Terraform and DNS were correctly generated from ingestDomain.
  helm = replaceLines(
    helm,
    /^ {2}domains:\n {4}hub: .*(?:\n {4}ingest: .*)?$/gmu,
    ['  domains:', `    hub: ${config.hubDomain}`, `    ingest: ${config.ingestDomain}`].join('\n'),
    'tenant.domains',
  );
  if (config.cleanInstall) {
    helm = replaceLines(
      helm,
      /^runtimeBundle:\n  profile: cost-cell\n  sourceOverlay: deploy\/k8s\/overlays\/env\/cost-cell$/gmu,
      [
        'runtimeBundle:',
        '  profile: cost-cell',
        '  sourceOverlay: deploy/k8s/overlays/env/cost-cell',
        '',
        'cleanInstall:',
        '  enabled: true',
      ].join('\n'),
      'cleanInstall.enabled',
    );
  }
  if (config.measurementV2) {
    const anchor = config.cleanInstall ? 'cleanInstall:' : 'terraform:';
    helm = replaceLines(
      helm,
      new RegExp(`^${anchor}$`, 'gmu'),
      yaml.dump({ measurementV2: config.measurementV2 }, { lineWidth: -1 }) + '\n' + anchor,
      'measurementV2',
    );
  }
  // Not nodeZones: a pool tainted against the critical workloads (the spot surge
  // pool is) adds a zone the scheduler will never place them in, and a minDomains
  // counting it would be unsatisfiable forever.
  helm = replaceLines(
    helm,
    /^ {4}minDomains: \d+$/gmu,
    `    minDomains: ${
      deriveSchedulableZoneTopologyDomains(
        tfvars,
        criticalWorkloadsOf(helm),
        `${config.project} tfvars`,
      ).length
    }`,
    'availability.criticalWorkloads.minDomains',
  );
  helm = replaceLines(
    helm,
    /^ {2}environment: prod$/gmu,
    `  environment: ${config.environment}`,
    'global.environment',
  );
  helm = replaceLines(
    helm,
    /^ {2}env: prod$/gmu,
    `  env: ${config.environment}`,
    'runtimePlaceholders.env',
  );
  helm = replaceLines(
    helm,
    /^ {2}displayName: .+$/gmu,
    `  displayName: ${config.displayName}`,
    'tenant.displayName',
  );
  for (const key of SCRUBBED_PLACEHOLDERS) {
    helm = replaceLines(
      helm,
      new RegExp(`^ {2}${key}: .*$`, 'gmu'),
      `  ${key}: ''`,
      `runtimePlaceholders.${key}`,
    );
  }

  // The comment lines below are rendered here rather than written beside the values they
  // describe, because the source of this catalogue is
  // `deploy/config/environments/<env>.json` and JSON has no comment syntax -- and an extra
  // "note" key is not available either: unknown top-level keys are refused by
  // normalizeEnvironmentInput, and a key inside a plan would be stringified straight into the
  // rendered catalogue, where the tenancy service's strict schema refuses it.
  if (config.tenancyPlanCatalogue) {
    const catalogueJson = JSON.stringify(config.tenancyPlanCatalogue, null, 2);
    const catalogueBlock = [
      '  # Environment-owned plan catalogue. Keep machine-only capability packs out of human plans.',
      '  #',
      '  # commercialTerms.amountMinor is the pack-13 section 3 monthly FLOOR, not a fixed price:',
      '  # the subscription amount is computed from usage. It is a MONTHLY floor on every cadence --',
      '  # computeSubscriptionCharge floors one month and then multiplies by the term, so a yearly',
      '  # plan would carry 500 rupees here and bill 5,000, never 50,000. Both plans below are',
      '  # monthly; a yearly plan added here MUST also carry commercialTerms.amountBasis:',
      '  # monthly_floor, or planCatalogueSchema refuses the catalogue and tenancy refuses to boot.',
      '  # That literal is the schema saying out loud what this paragraph used to say alone.',
      '  # Nothing reads amountMinor yet. A billing lane that charges it verbatim would under-bill',
      '  # every customer above the floor; it needs a versioned rate card first, and neither plan',
      '  # below carries a usageBilling block, so no bill can be computed from this catalogue today.',
      '  #',
      '  # renewalFailurePolicy.degradedEntitlements grants platform-core and nothing else. Owner,',
      '  # 2026-08-12 (DECISIONS.md BILL-001): a lapsed customer keeps a PAY-ONLY sign-in, because',
      '  # locking them out removes the one path by which they pay us. That one pack opens exactly',
      '  # /login, /api/healthz and /billing -- no Live, Alerts, Recordings, Cameras, Sites,',
      '  # Number-plate, reports or dashboard, and no IAM or Settings.',
      '  # platform-core used to carry iam.permissions.read, which is a member of both IAM_NAV_ACCESS',
      '  # and SETTINGS_NAV_ACCESS in apps/web/lib/access-control.ts, so the pay-only grant was',
      '  # opening IAM and Settings; that key now lives on admin-iam, and platform-core carries',
      '  # billing.subscription.read instead. The /billing PAGE is BUILT --',
      '  # apps/web/app/[locale]/billing/page.tsx -- and states plainly that no self-serve payment',
      '  # path exists yet; that half is still owed. See contract request l0-1.',
      '  #',
      '  # renewalFailurePolicy.gracePeriodHours and .degradationWindowHours have no consumer:',
      '  # the resolver decides degradation from subscriptionIsActive alone. They record owner',
      '  # decision D11 and are documentation wearing a config field for now.',
      '  #',
      '  # /billing rides on platform-core rather than on a pay-to-restore pack of its own.',
      '  # planCatalogueEntrySchema refuses a degraded capability the plan does not already hold --',
      '  # lapsing must never GAIN a customer anything -- so a separate pack would have had to be',
      '  # added to both paying tiers, and the owner-approved per-tier screen table below would have',
      '  # had to be widened to admit a capability the owner never named. Carrying the route on the',
      '  # pack every plan already holds needs no new capability id at all.',
      '  #',
      '  # entitlements.capabilities is the TIER ATTRIBUTE list, NOT the customer feature list.',
      '  # Owner decision D15, 2026-08-19: modules are decoupled from tiers and a tier never gates',
      '  # a product feature. A tier now carries capacity and service level only, which is why',
      '  # starter carries an EMPTY list -- it is the floor tier and adds nothing on top of the base',
      '  # tools -- and business carries only scheduled reports and API access, the two rows D15',
      "  # layer 1 names among a tier's own attributes.",
      '  #',
      '  # WHERE THE FEATURES WENT: the D15b base tools (platform-core, dashboard, alerts,',
      '  # live-video, recordings, site-topology, admin-iam) are a constant in',
      '  # resolveEntitlementSnapshot and are held by every tenant on every plan -- drawing is an',
      '  # independent tool, not a purchase. Everything else (analytics, watchlist, lnpr, forensics)',
      "  # is a MODULE composed per customer on the tenant aggregate's moduleSet, not here. The",
      '  # per-tier screen table of 2026-08-12 is superseded and is an input to nothing.',
      '  #',
      '  # A plan may also carry usageBilling.modules -- the price line for each module it sells,',
      '  # versioned by rateCardVersion. Neither plan below does, so neither sells a module today;',
      '  # existing customers hold theirs through the recorded D15 migration, which needs no price.',
      '  tenancy-plan-catalogue: |-',
      ...catalogueJson.split('\n').map((line) => `    ${line}`),
    ].join('\n');
    helm = replaceLines(
      helm,
      /^ {2}version: latest$/gmu,
      `${catalogueBlock}\n  version: latest`,
      'runtimePlaceholders.tenancy-plan-catalogue',
    );
  }

  // Bind MongoDB to the Terraform-owned disk named in the tfvars above
  // (mongodb_data_disk_enabled). Both halves are rendered from one place so they
  // cannot drift: Terraform creating a named disk nothing binds to would leave the
  // snapshot schedule protecting an empty disk while the real data sat on an
  // anonymous one. The disk name and zone are derived, not read back from a
  // Terraform output, because the module derives them the same way
  // (<cluster_name>-mongodb-data in mongodb_snapshot_disk_zone).
  //
  // ORDER MATTERS: terraform apply first, so the disk exists, then helm. And see
  // the tfvars comment -- this is safe only on a first install into an empty
  // namespace.
  helm = replaceLines(
    helm,
    /^mongodb:$/gmu,
    [
      'mongodb:',
      '  adoptDisk:',
      '    enabled: true',
      `    diskName: ${config.cluster}-mongodb-data`,
      `    zone: ${config.zone}`,
      `    projectId: ${config.project}`,
    ].join('\n'),
    'mongodb.adoptDisk',
  );

  // The tenant-provisioning control plane is off in the production base (the
  // release verdict is NOT_READY) and on in every rendered environment, which is
  // where it is actually exercised. One switch, anchored on both lines so a
  // reshaped base fails loudly instead of silently rendering staging without it.
  helm = replaceLines(
    helm,
    /^tenancy:\n {2}enabled: false$/gmu,
    ['tenancy:', '  enabled: true'].join('\n'),
    'tenancy.enabled',
  );

  // preserveExistingPasswords used to be inserted here so only copied
  // environments seeded passwords on create. Pack 04 WI-6 (2026-08-05) enabled
  // it in the base veyviz-product profile itself, so it now flows through
  // unchanged — an upgrade must never reset an operator's own password anywhere.

  // Camera/connector ingress. The inherited shape is Tailscale: a private
  // tailnet address carrying plain RTSP on 8554 and mTLS MQTT on 8883, which is
  // safe only because the tailnet itself authenticates the transport.
  //
  // publicMachineIngress swaps that for a real Google passthrough load balancer
  // with a public IP. Nothing on a public address is protected by the network,
  // so both halves have to be mutually authenticated before the chart will
  // render it: MQTT already is (VerneMQ REQUIRE_CERTIFICATE=on), and RTSP
  // becomes RTSPS on 8555 with the gateway verifying the connector certificate
  // against the same device CA. Plain 8554 is never published.
  //
  // The publish URL handed to connectors moves with it. rtsps:// and the public
  // ingest hostname are the only things a connector sees change; the hostname is
  // in the server certificate's SAN list because the tfvars above put it there.
  if (config.publicMachineIngress) {
    helm = replaceLines(
      helm,
      /^machineIngress:$/gmu,
      [
        'machineIngress:',
        '  mode: public-lb',
        '  rtsps:',
        '    enabled: true',
        ...(config.turnTcpProxy ? ['  turnTcpProxy:', '    enabled: true'] : []),
      ].join('\n'),
      'machineIngress.mode',
    );
    helm = replaceLines(
      helm,
      /^ {4}rtspPublicBase: .*$/gmu,
      `    rtspPublicBase: rtsps://${config.streamIngestDomain ?? config.ingestDomain}:8555`,
      'machineIngress.tailscale.rtspPublicBase',
    );
    helm = replaceLines(
      helm,
      /^ {4}mqttPublicUrl: .*$/gmu,
      `    mqttPublicUrl: mqtts://${config.mqttIngestDomain ?? config.ingestDomain}:8883`,
      'machineIngress.tailscale.mqttPublicUrl',
    );
  }

  // Outbound notification channels. See EMAIL_IDENTITY_KEYS for why WhatsApp is
  // switched on unconditionally and email is not.
  const emailEnabled = Boolean(config.smtpFromAddress);
  const notificationSwitches = {
    'alerts-aisensy-dry-run': "'false'",
    'alerts-notification-provider-mode': 'live',
    'alerts-email-enabled': `'${emailEnabled}'`,
    'report-email-enabled': `'${emailEnabled}'`,
    ...(emailEnabled
      ? // Deliberately empty. `alerts-smtp-user` is the relay ACCOUNT LOGIN read by
        // both iam-service and alerts-service, and writing a real one here would
        // commit a credential. The deploy script fills it from the operator's
        // private config as a run-scoped --set-string, and assert-smtp-relay-auth.mjs
        // refuses the rollout if it is still empty by the time Helm is called.
        { 'alerts-smtp-user': "''", 'smtp-from-address': config.smtpFromAddress }
      : {}),
  };
  for (const [key, value] of Object.entries(notificationSwitches)) {
    helm = replaceLines(
      helm,
      new RegExp(`^ {2}${key}: .*$`, 'gmu'),
      `  ${key}: ${value}`,
      `runtimePlaceholders.${key}`,
    );
  }

  // The base file's paragraph about the outbound channels describes production,
  // where all four are off. Leaving it in a rendered environment would be a
  // committed comment that contradicts the lines directly underneath it.
  helm = replaceLines(
    helm,
    /^ {2}# EVERY WAY OF REACHING A CUSTOMER AWAY FROM THE APP IS SWITCHED OFF HERE\..*(?:\n {2}#.*)*$/gmu,
    [
      '  # WhatsApp is LIVE here, not dry-run: a dry-run send is recorded as a successful',
      '  # "simulated" submission that no provider ever accepted, so the product would report',
      '  # delivery and deliver nothing. It needs one Secret Manager version to work --',
      `  # ${config.secretPrefix}-alerts-aisensy-api-campaign-key -- and fails loudly without it.`,
      '  #',
      ...(emailEnabled
        ? [
            '  # Email is ON and the From address below belongs to this environment. The',
            '  # relay ACCOUNT LOGIN is deliberately absent: alerts-smtp-user renders empty',
            "  # and the deploy fills it from the operator's private config per run, because",
            '  # a login committed here is a credential in Git. It also needs',
            `  # ${config.secretPrefix}-alerts-smtp-password and`,
            `  # ${config.secretPrefix}-reports-smtp-user / -reports-smtp-pass to send.`,
          ]
        : [
            '  # Email is OFF because this environment has no sender identity of its own.',
            '  # Add smtpFromAddress to this environment input under',
            '  # deploy/config/environments/ and re-render -- do not hand-edit this file.',
            '  # The production Brevo login must never be inherited by a copied environment.',
          ]),
      '  #',
      '  # Phone push stays off: it needs an Expo project plus an FCM/APNs identity, and',
      '  # neither exists for this environment yet.',
    ].join('\n'),
    'runtimePlaceholders outbound-notification comment',
  );

  if (config.whatsappProvider === 'meta') {
    const legacyWhatsappComment = [
      '  # WhatsApp is LIVE here, not dry-run: a dry-run send is recorded as a successful',
      '  # "simulated" submission that no provider ever accepted, so the product would report',
      '  # delivery and deliver nothing. It needs one Secret Manager version to work --',
      '  # ' +
        config.secretPrefix +
        '-alerts-aisensy-api-campaign-key -- and fails loudly without it.',
    ].join('\n');
    const metaWhatsappComment = [
      '  # WhatsApp uses Meta Cloud API and the approved image-header template.',
      '  # Secret Manager supplies its token and phone-number ID to alerts-service;',
      '  # snapshot attachment stays on because this template requires an image.',
      '  # ' + config.secretPrefix + '-alerts-meta-whatsapp-token and',
      '  # ' + config.secretPrefix + '-alerts-meta-phone-number-id must have versions.',
    ].join('\n');
    if (!helm.includes(legacyWhatsappComment)) {
      throw new Error('could not replace the inherited WhatsApp provider comment');
    }
    helm = helm.replace(legacyWhatsappComment, metaWhatsappComment);
  }

  if (config.whatsappProvider != null) {
    const providerPlaceholder = helm.match(/^  alerts-whatsapp-provider: (?:aisensy|meta)$/mu);
    if (!providerPlaceholder) {
      throw new Error('could not update the WhatsApp provider placeholder');
    }
    helm = helm.replace(
      providerPlaceholder[0],
      `  alerts-whatsapp-provider: ${config.whatsappProvider}`,
    );
    const attachImage = config.attachImage ?? config.whatsappProvider === 'meta';
    helm +=
      '\n# Scoped to alerts-service; does not alter the shared runtimePlaceholders checksum.' +
      '\nalertsRuntime:' +
      '\n  whatsappProvider: ' +
      config.whatsappProvider +
      "\n  attachImage: '" +
      String(attachImage) +
      "'\n";
  }
  if (config.enableForensicsMachineInbox) {
    helm = replaceLines(
      helm,
      /^ {2}forensics-service-tls-enabled: 'false'$/gmu,
      "  forensics-service-tls-enabled: 'true'",
      'native Forensics TLS',
    );
    helm = replaceLines(
      helm,
      /^ {2}forensics-processor-base-url: ''$/gmu,
      "  forensics-ai-inbox-enabled: 'true'\n  forensics-processor-base-url: ''",
      'native Forensics machine inbox',
    );
  }
  for (const [name, bindings] of Object.entries(config.runtimeBindings))
    helm = updateRuntimeProfileSection(helm, name, bindings);
  if (!helm.endsWith('\n')) helm += '\n';
  yaml.load(helm); // parse proof: never write a file Helm cannot read

  const backend = `bucket = "${config.stateBucket}"\nprefix = "${config.statePrefix}"\n`;
  const files = {
    [config.outputs.backend]: backend,
    [config.outputs.tfvars]: await formatWith(
      JSON.stringify(tfvars, null, 2),
      resolve(root, config.outputs.tfvars),
    ),
    [config.outputs.helm]: await formatWith(helm, resolve(root, config.outputs.helm)),
  };

  const residue = Object.entries(files).filter(([, text]) => text.includes(BASE.project));
  if (residue.length) {
    throw new Error(`rendered ${residue[0][0]} still contains ${BASE.project}`);
  }
  return { config, files };
}

function firstDifference(expected, actual) {
  const a = expected.split('\n');
  const b = actual.split('\n');
  const lines = [];
  for (let index = 0; index < Math.max(a.length, b.length) && lines.length < 20; index += 1) {
    if (a[index] !== b[index]) {
      lines.push(`  line ${index + 1}:\n    expected: ${a[index] ?? '<eof>'}`);
      lines.push(`    on disk:  ${b[index] ?? '<eof>'}`);
    }
  }
  return lines.join('\n');
}

export async function listEnvironmentInputs(root = repositoryRoot) {
  const directory = resolve(root, ENVIRONMENTS_DIRECTORY);
  const entries = await readdir(directory).catch(() => []);
  return entries.filter((name) => name.endsWith('.json')).sort();
}

export async function processEnvironment(fileName, { root = repositoryRoot, check = false } = {}) {
  const inputPath = resolve(root, ENVIRONMENTS_DIRECTORY, fileName);
  const input = JSON.parse(await readFile(inputPath, 'utf8'));
  const { files } = await renderEnvironmentProfile(input, { root });
  const problems = [];
  for (const [relativePath, expected] of Object.entries(files)) {
    const absolute = resolve(root, relativePath);
    if (check) {
      const actual = await readFile(absolute, 'utf8').catch(() => null);
      if (actual === null) {
        problems.push(`${relativePath}: missing -- run pnpm run deploy:profile:render`);
      } else if (actual.replace(/\r\n?/gu, '\n') !== expected) {
        problems.push(
          `${relativePath}: differs from the generated profile\n${firstDifference(expected, actual.replace(/\r\n?/gu, '\n'))}`,
        );
      }
    } else {
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, expected, 'utf8');
    }
  }
  return { environment: basename(fileName, '.json'), files: Object.keys(files), problems };
}

async function runEnvironments() {
  const check = process.argv.includes('--check');
  const only = process.argv.includes('--env')
    ? process.argv[process.argv.indexOf('--env') + 1]
    : null;
  const inputs = only
    ? [only.endsWith('.json') ? only : `${only}.json`]
    : await listEnvironmentInputs();
  if (!inputs.length) {
    console.error(`no environment inputs found in ${ENVIRONMENTS_DIRECTORY}`);
    process.exit(2);
  }
  let failed = false;
  for (const fileName of inputs) {
    try {
      const result = await processEnvironment(fileName, { root: repositoryRoot, check });
      if (result.problems.length) {
        failed = true;
        console.error(`${result.environment}: DRIFT`);
        for (const problem of result.problems) console.error(`  ${problem}`);
      } else {
        console.log(`${result.environment}: ${check ? 'up to date' : 'rendered'}`);
        if (!check) for (const file of result.files) console.log(`  ${file}`);
      }
    } catch (error) {
      failed = true;
      console.error(`${fileName}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed) process.exit(1);
}

function flag(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const validationPath = flag('--validate-profile');
  if (process.argv.includes('--environments')) {
    await runEnvironments();
  } else if (validationPath) {
    try {
      console.log(JSON.stringify(await validateGreenfieldTargetProfile(validationPath)));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    process.exitCode ||= 0;
  } else {
    const configPath = flag('--config');
    const outputDirectory = flag('--output');
    if (!configPath || !outputDirectory) {
      console.error(
        'Usage: render-greenfield-target-profile.mjs --config <non-secret.json> --output <outside-repo-directory>',
      );
      process.exit(2);
    }
    try {
      const config = JSON.parse(await readFile(resolve(configPath), 'utf8'));
      const profile = await renderGreenfieldTargetProfile({ config, outputDirectory });
      console.log(JSON.stringify({ ok: true, output: resolve(outputDirectory), profile }));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
