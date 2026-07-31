#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(toolDirectory, '..', '..');
const sources = {
  tfvars: resolve(
    repositoryRoot,
    'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
  ),
  helm: resolve(repositoryRoot, 'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml'),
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
    throw new Error(`${name} must match ${expected}`);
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
export const DAY_ONE_MACHINE_TYPES = ['e2-standard-2', 'e2-highmem-2'];

export function dayOneClusterShape(zone) {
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

function flag(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const validationPath = flag('--validate-profile');
  if (validationPath) {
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
