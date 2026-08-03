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

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(toolDirectory, '..', '..');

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

// Day-one cluster shape for a new account (Track C, C4a). Deliberately NOT the
// approved veyviz-product source shape, which is a regional two-pool e2-standard-4
// cluster with private nodes: that costs a Cloud NAT gateway (~$251/month measured)
// plus a permanently warm second pool. A new account starts as one zonal
// e2-standard-2 pool autoscaling 1->3 with public nodes and no NAT; the 1->3 range
// IS the rollout surge, which is what the separate rollout-e2 pool used to provide.
const DAY_ONE_MACHINE_TYPES = ['e2-standard-2', 'e2-highmem-2'];

function dayOneClusterShape(zone) {
  return {
    cluster_location: zone,
    enable_private_nodes: false,
    create_cloud_nat: false,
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
    },
  };
}

// Pins the end state so a hand-assembled target profile cannot reintroduce the
// expensive shape. The artifact hashes already stop an unrendered edit; this stops
// a self-consistent one.
function assertDayOneClusterShape(tfvars, descriptor) {
  if (tfvars.cluster_location !== descriptor.zone) {
    throw new Error('zone disagrees across target artifacts');
  }
  if (tfvars.enable_private_nodes !== false || tfvars.create_cloud_nat !== false) {
    throw new Error('day-one cluster must use public nodes with no Cloud NAT');
  }
  const pools = Object.entries(tfvars.node_pools ?? {});
  if (pools.length !== 1) {
    throw new Error('day-one cluster must declare exactly one node pool');
  }
  const [poolName, pool] = pools[0];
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
    ...dayOneClusterShape(config.zone),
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
  assertDayOneClusterShape(tfvars, descriptor);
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
  'zone',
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
  'smtpUser',
  'smtpFromAddress',
  'infrastructureAlertEmail',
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
 * switches stay 'false' until the environment input names its own smtpUser and
 * smtpFromAddress. Empty identity plus 'false' is fail-closed; empty identity
 * plus 'true' would be a channel that throws on every alert.
 */
const EMAIL_IDENTITY_KEYS = ['smtpUser', 'smtpFromAddress'];

// The two shape switches below exist because staging and production deliberately
// differ. Both default to the inherited production shape, so an environment that
// does not mention them renders exactly as before.
const SURGE_POOL_NAME = 'rollout-e2';
const SURGE_POOL_TAINT = {
  effect: 'NO_SCHEDULE',
  key: 'veyviz.com/rollout-surge',
  value: 'true',
};

export function normalizeEnvironmentInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('environment input must be a JSON object');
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
  const zone = input.zone ?? `${input.region}-a`;
  requireMatch('zone', zone, new RegExp(`^${input.region}-[a-z]$`, 'u'), 'a zone in the region');
  const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u;
  requireMatch('hubDomain', input.hubDomain, dns, 'a lowercase DNS name');
  requireMatch('ingestDomain', input.ingestDomain, dns, 'a lowercase DNS name');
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
  ]) {
    if (input[key] != null && typeof input[key] !== 'boolean') {
      throw new Error(`${key} must be a boolean`);
    }
  }
  for (const key of [...EMAIL_IDENTITY_KEYS, 'infrastructureAlertEmail']) {
    if (input[key] != null) {
      requireMatch(key, input[key], /^[^\s@']+@[^\s@']+\.[^\s@']+$/u, 'an email address');
    }
  }
  // Half an email identity is worse than none: a sender with no SMTP login, or a
  // login with no From address, switches the channel on and then throws on every
  // delivery. Refuse the half-configured case outright.
  if (
    EMAIL_IDENTITY_KEYS.some((key) => input[key] != null) !==
    EMAIL_IDENTITY_KEYS.every((key) => input[key] != null)
  ) {
    throw new Error(`${EMAIL_IDENTITY_KEYS.join(' and ')} must be supplied together or not at all`);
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
    hubDomain: input.hubDomain,
    ingestDomain: input.ingestDomain,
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
    // Tri-state on purpose: null means "say nothing", which is the only value
    // that leaves an existing NAT untouched. false is a real instruction to
    // turn endpoint-independent mapping off.
    natEndpointIndependentMapping: input.natEndpointIndependentMapping ?? null,
    smtpUser: input.smtpUser ?? null,
    smtpFromAddress: input.smtpFromAddress ?? null,
    // Where "the MongoDB backups have stopped" lands. Infrastructure only; the
    // product's own alerts (intrusion, crowd, fire) are a different path
    // entirely and never come here.
    infrastructureAlertEmail: input.infrastructureAlertEmail ?? null,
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
  const [baseTfvarsText, baseHelmText] = await Promise.all([
    readFile(resolve(root, BASE.tfvarsPath), 'utf8'),
    readFile(resolve(root, BASE.helmPath), 'utf8'),
  ]);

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

  const tfvars = substitute(JSON.parse(baseTfvarsText), replacements);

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
  const nodeZones = [
    ...new Set(Object.values(tfvars.node_pools ?? {}).flatMap((pool) => pool.node_locations ?? [])),
  ].sort();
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
    edge_backend_neg_zones: nodeZones.length ? nodeZones : [config.zone],
    edge_idp_admin_iap_members: config.operatorIamMember ? [config.operatorIamMember] : [],
    ...(config.zonalCluster ? { cluster_location: config.zone } : {}),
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
    mqtt_server_additional_dns_names: [
      `${config.project}-machine-ingress.${config.tailnetDomain}`,
      ...(config.publicMachineIngress ? [config.ingestDomain] : []),
    ],
    release_signing_key_ring_name: `${config.project}-release-signing`,
    cloud_build_release_service_account_id: `${config.project}-release-build`,
    cloud_build_release_source_bucket_name: `${config.project}-cloudbuild-release-source`,
    // A copied environment keeps the production node pools, cluster topology,
    // Cloud SQL topology and in-cluster Redis. Two things it must not inherit:
    // it has to be destroyable when it is not in use, and it must not pay for a
    // Cloud NAT gateway (measured at ~$251/month on the live account). Public
    // nodes are the day-one shape this tool already renders for a new account;
    // the custom-mode VPC ships no allow-ingress rule, so node IPs stay
    // ingress-denied. Flip both to true here to put staging behind NAT again.
    cluster_deletion_protection: false,
    cloud_sql_deletion_protection: false,
    enable_private_nodes: false,
    create_cloud_nat: false,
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

  // The bootstrap Job is a post-upgrade hook and re-asserts every seeded
  // password with temporary:false on each run, so an operator who changes their
  // own password loses it on the next `helm upgrade`. A copied environment seeds
  // on create only. Production keeps the historical behaviour: this key is
  // inserted here rather than edited into the base values file.
  helm = replaceLines(
    helm,
    /^keycloakBootstrap:$/gmu,
    'keycloakBootstrap:\n  preserveExistingPasswords: true',
    'keycloakBootstrap.preserveExistingPasswords',
  );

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
      ['machineIngress:', '  mode: public-lb', '  rtsps:', '    enabled: true'].join('\n'),
      'machineIngress.mode',
    );
    helm = replaceLines(
      helm,
      /^ {4}rtspPublicBase: .*$/gmu,
      `    rtspPublicBase: rtsps://${config.ingestDomain}:8555`,
      'machineIngress.tailscale.rtspPublicBase',
    );
    helm = replaceLines(
      helm,
      /^ {4}mqttPublicUrl: .*$/gmu,
      `    mqttPublicUrl: mqtts://${config.ingestDomain}:8883`,
      'machineIngress.tailscale.mqttPublicUrl',
    );
  }

  // Outbound notification channels. See EMAIL_IDENTITY_KEYS for why WhatsApp is
  // switched on unconditionally and email is not.
  const emailEnabled = Boolean(config.smtpUser && config.smtpFromAddress);
  const notificationSwitches = {
    'alerts-aisensy-dry-run': "'false'",
    'alerts-notification-provider-mode': 'live',
    'alerts-email-enabled': `'${emailEnabled}'`,
    'report-email-enabled': `'${emailEnabled}'`,
    ...(emailEnabled
      ? { 'alerts-smtp-user': config.smtpUser, 'smtp-from-address': config.smtpFromAddress }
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
            '  # Email is ON and the sender identity below belongs to this environment. It',
            `  # still needs ${config.secretPrefix}-alerts-smtp-password and`,
            `  # ${config.secretPrefix}-reports-smtp-user / -reports-smtp-pass to send.`,
          ]
        : [
            '  # Email is OFF because this environment has no sender identity of its own.',
            '  # Add smtpUser and smtpFromAddress to this environment input under',
            '  # deploy/config/environments/ and re-render -- do not hand-edit this file.',
            '  # The production Brevo login must never be inherited by a copied environment.',
          ]),
      '  #',
      '  # Phone push stays off: it needs an Expo project plus an FCM/APNs identity, and',
      '  # neither exists for this environment yet.',
    ].join('\n'),
    'runtimePlaceholders outbound-notification comment',
  );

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
