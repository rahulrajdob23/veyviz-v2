#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const DEFAULT_TFVARS = 'deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json';
const DEFAULT_BACKEND = 'deploy/terraform/envs/prod/backend-veyviz-qa.hcl';
const DEFAULT_OUTPUT = 'artifacts/architecture/phase-12n-terraform-import-inventory.json';
const DEFAULT_TERRAFORM_DIR = 'deploy/terraform/envs/prod';
const FORBIDDEN = [
  /BEGIN PRIVATE KEY/i,
  /password=/i,
  /token=/i,
  /Bearer /i,
  /Cookie:/i,
  /secret_data/i,
];
const REQUIRED_FOUNDATION_SERVICES = [
  'artifactregistry.googleapis.com',
  'certificatemanager.googleapis.com',
  'cloudbuild.googleapis.com',
  'compute.googleapis.com',
  'container.googleapis.com',
  'logging.googleapis.com',
  'monitoring.googleapis.com',
  'redis.googleapis.com',
  'secretmanager.googleapis.com',
  'servicenetworking.googleapis.com',
  'sqladmin.googleapis.com',
];

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const key = process.argv[index];
  if (!key.startsWith('--')) continue;
  const next = process.argv[index + 1];
  if (!next || next.startsWith('--')) {
    args.set(key, true);
  } else {
    args.set(key, next);
    index += 1;
  }
}

const tfvarsPath = args.get('--tfvars') ?? DEFAULT_TFVARS;
const backendPath = args.get('--backend') ?? DEFAULT_BACKEND;
const outputPath = args.get('--output') ?? DEFAULT_OUTPUT;
const terraformDir = args.get('--terraform-dir') ?? DEFAULT_TERRAFORM_DIR;
const discoveryPath = args.get('--discovery-file');
const live = args.has('--live');
const discoveryErrors = [];

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function readBackend(filePath) {
  if (!existsSync(filePath)) {
    return { bucket: 'veyviz-tfstate-veyviz-qa', prefix: 'preonboarding/premium-cell' };
  }
  const source = readFileSync(filePath, 'utf8');
  return {
    bucket: source.match(/bucket\s*=\s*"([^"]+)"/)?.[1] ?? 'veyviz-tfstate-veyviz-qa',
    prefix: source.match(/prefix\s*=\s*"([^"]+)"/)?.[1] ?? 'preonboarding/premium-cell',
  };
}

function sha1Prefix(value) {
  return createHash('sha1').update(value).digest('hex').slice(0, 6);
}

function serviceAccountEmail(tfvars, workload) {
  const prefix = `${tfvars.name_prefix}-${workload}`.replaceAll('_', '-').slice(0, 23);
  return `${prefix}-${sha1Prefix(workload)}@${tfvars.gcp_project_id}.iam.gserviceaccount.com`;
}

function nodeServiceAccountEmail(tfvars) {
  return `${`${tfvars.cluster_name}-node`.slice(0, 30)}@${tfvars.gcp_project_id}.iam.gserviceaccount.com`;
}

function q(value) {
  return JSON.stringify(value);
}

function terraformImportCommand(address, importId) {
  return `terraform import ${q(address)} ${q(importId)}`;
}

function computeNetworkId(project, name) {
  return `projects/${project}/global/networks/${name}`;
}

function computeSubnetworkId(project, region, name) {
  return `projects/${project}/regions/${region}/subnetworks/${name}`;
}

function computeRouterId(project, region, name) {
  return `projects/${project}/regions/${region}/routers/${name}`;
}

function computeRouterNatId(project, region, router, name) {
  return `${project}/${region}/${router}/${name}`;
}

function computeGlobalAddressId(project, name) {
  return `projects/${project}/global/addresses/${name}`;
}

function storageBucketId(name) {
  // google_storage_bucket imports by bucket name; there is no project-scoped ID.
  return name;
}

function sqlInstanceId(project, name) {
  return `projects/${project}/instances/${name}`;
}

function sqlUserId(project, instance, user) {
  return `projects/${project}/instances/${instance}/users/${user}`;
}

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function runGcloud(args) {
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `$ErrorActionPreference='Stop'; & gcloud ${args.map(psQuote).join(' ')}`,
          ],
          { encoding: 'utf8' },
        )
      : spawnSync('gcloud', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    discoveryErrors.push({
      command: `gcloud ${args.join(' ')}`,
      status: result.status,
      error:
        result.error?.message ??
        result.stderr.trim().split(/\r?\n/).slice(-1)[0] ??
        'gcloud failed',
    });
    return [];
  }
  const output = result.stdout.trim();
  if (!output) return [];
  try {
    return JSON.parse(output);
  } catch {
    return [];
  }
}

function names(items, selector) {
  return items.map(selector).filter(Boolean);
}

function buildLiveDiscovery(tfvars) {
  const project = tfvars.gcp_project_id;
  const region = tfvars.region;
  const cluster = tfvars.cluster_name;
  const serviceAccounts = runGcloud([
    'iam',
    'service-accounts',
    'list',
    '--project',
    project,
    '--format=json(email)',
  ]);
  const secrets = runGcloud(['secrets', 'list', '--project', project, '--format=json(name)']);
  const buckets = runGcloud([
    'storage',
    'buckets',
    'list',
    '--project',
    project,
    '--format=json(name)',
  ]);
  const repos = runGcloud([
    'artifacts',
    'repositories',
    'list',
    '--project',
    project,
    '--location',
    tfvars.artifact_registry_location,
    '--format=json(format,name)',
  ]);
  const sql = runGcloud(['sql', 'instances', 'list', '--project', project, '--format=json(name)']);
  const sqlInstanceNames = names(sql, (item) => item.name);
  const redis = runGcloud([
    'redis',
    'instances',
    'list',
    '--project',
    project,
    '--region',
    region,
    '--format=json(name)',
  ]);
  const clusters = runGcloud([
    'container',
    'clusters',
    'list',
    '--project',
    project,
    '--region',
    region,
    '--format=json(name)',
  ]);
  const nodePools = runGcloud([
    'container',
    'node-pools',
    'list',
    '--project',
    project,
    '--region',
    region,
    '--cluster',
    cluster,
    '--format=json(name)',
  ]);

  const routerNats = [];
  for (const router of [`${cluster}-nat-router`]) {
    for (const nat of runGcloud([
      'compute',
      'routers',
      'nats',
      'list',
      '--router',
      router,
      '--region',
      region,
      '--project',
      project,
      '--format=json(name)',
    ])) {
      if (nat.name) routerNats.push(nat.name);
    }
  }
  const sqlDatabases = [];
  const sqlUsers = [];
  for (const instance of sqlInstanceNames) {
    for (const database of runGcloud([
      'sql',
      'databases',
      'list',
      '--instance',
      instance,
      '--project',
      project,
      '--format=json(name)',
    ])) {
      if (database.name) sqlDatabases.push(`${instance}/${database.name}`);
    }
    for (const user of runGcloud([
      'sql',
      'users',
      'list',
      '--instance',
      instance,
      '--project',
      project,
      '--format=json(name)',
    ])) {
      if (user.name) sqlUsers.push(`${instance}/${user.name}`);
    }
  }

  return {
    enabledServices: names(
      runGcloud([
        'services',
        'list',
        '--enabled',
        '--project',
        project,
        '--format=json(config.name)',
      ]),
      (item) => item.config?.name,
    ),
    networks: names(
      runGcloud(['compute', 'networks', 'list', '--project', project, '--format=json(name)']),
      (item) => item.name,
    ),
    subnetworks: names(
      runGcloud([
        'compute',
        'networks',
        'subnets',
        'list',
        '--project',
        project,
        '--regions',
        region,
        '--format=json(name)',
      ]),
      (item) => item.name,
    ),
    routers: names(
      runGcloud([
        'compute',
        'routers',
        'list',
        '--project',
        project,
        '--regions',
        region,
        '--format=json(name)',
      ]),
      (item) => item.name,
    ),
    routerNats,
    globalAddresses: names(
      runGcloud([
        'compute',
        'addresses',
        'list',
        '--global',
        '--project',
        project,
        '--format=json(name)',
      ]),
      (item) => item.name,
    ),
    serviceNetworkingConnections: [],
    artifactRepositories: names(repos, (item) => {
      const parts = item.name?.split('/locations/')?.[1]?.split('/repositories/');
      return parts?.length === 2 ? `${parts[0]}/${parts[1]}` : undefined;
    }),
    serviceAccounts: names(
      serviceAccounts,
      (item) => `projects/${project}/serviceAccounts/${item.email}`,
    ),
    projectIamMembers: [],
    serviceAccountIamMembers: [],
    secrets: names(secrets, (item) => item.name),
    secretIamMembers: [],
    buckets: names(buckets, (item) => item.name),
    regionalAddresses: names(
      runGcloud([
        'compute',
        'addresses',
        'list',
        '--project',
        project,
        '--regions',
        region,
        '--format=json(name)',
      ]),
      (item) => `${region}/${item.name}`,
    ),
    redisInstances: names(redis, (item) => `${region}/${item.name}`),
    sqlInstances: sqlInstanceNames,
    sqlDatabases,
    sqlUsers,
    clusters: names(clusters, (item) => `${region}/${item.name}`),
    nodePools: names(nodePools, (item) => `${region}/${cluster}/${item.name}`),
  };
}

function has(discovery, key, value) {
  return Array.isArray(discovery[key]) && discovery[key].includes(value);
}

function addCandidate(entries, blockers, discovery, key, address, importId, label) {
  if (has(discovery, key, importId)) {
    entries.push({ address, importId, command: terraformImportCommand(address, importId) });
  } else {
    blockers.push(
      `${label} was not discovered for ${address}; verify live metadata before import.`,
    );
  }
}

function addCandidateWithDiscoveryId(
  entries,
  blockers,
  discovery,
  key,
  discoveryId,
  address,
  importId,
  label,
) {
  if (has(discovery, key, discoveryId)) {
    entries.push({ address, importId, command: terraformImportCommand(address, importId) });
  } else {
    blockers.push(
      `${label} was not discovered for ${address}; verify live metadata before import.`,
    );
  }
}

function buildInventory(tfvars, backend, discovery, discoveryMeta) {
  const imports = [];
  const blockers = [];
  const project = tfvars.gcp_project_id;
  const region = tfvars.region;

  for (const service of REQUIRED_FOUNDATION_SERVICES) {
    if (!has(discovery, 'enabledServices', service)) {
      blockers.push(
        `Required project service ${service} was not discovered for module.foundation[0].google_project_service.required[${q(service)}]; verify API enablement before import.`,
      );
      continue;
    }
    const address = `module.foundation[0].google_project_service.required[${q(service)}]`;
    imports.push({
      address,
      importId: `${project}/${service}`,
      command: terraformImportCommand(address, `${project}/${service}`),
    });
  }

  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'networks',
    tfvars.network_name,
    'module.foundation[0].google_compute_network.this[0]',
    computeNetworkId(project, tfvars.network_name),
    'VPC network',
  );
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'subnetworks',
    tfvars.subnet_name,
    'module.foundation[0].google_compute_subnetwork.gke[0]',
    computeSubnetworkId(project, region, tfvars.subnet_name),
    'GKE subnetwork',
  );
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'routers',
    `${tfvars.cluster_name}-nat-router`,
    'module.foundation[0].google_compute_router.nat[0]',
    computeRouterId(project, region, `${tfvars.cluster_name}-nat-router`),
    'Cloud NAT router',
  );
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'routerNats',
    `${tfvars.cluster_name}-nat`,
    'module.foundation[0].google_compute_router_nat.nat[0]',
    computeRouterNatId(
      project,
      region,
      `${tfvars.cluster_name}-nat-router`,
      `${tfvars.cluster_name}-nat`,
    ),
    'Cloud NAT config',
  );
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'globalAddresses',
    `${tfvars.cluster_name}-private-services`,
    'module.foundation[0].google_compute_global_address.private_service_access[0]',
    computeGlobalAddressId(project, `${tfvars.cluster_name}-private-services`),
    'Private Service Access address',
  );
  addCandidate(
    imports,
    blockers,
    discovery,
    'serviceNetworkingConnections',
    'module.foundation[0].google_service_networking_connection.private_service_access[0]',
    `projects/${project}/global/networks/${tfvars.network_name}:servicenetworking.googleapis.com`,
    'Private Service Access connection',
  );
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'artifactRepositories',
    `${tfvars.artifact_registry_location}/${tfvars.artifact_registry_repository}`,
    'module.foundation[0].google_artifact_registry_repository.images[0]',
    `projects/${project}/locations/${tfvars.artifact_registry_location}/repositories/${tfvars.artifact_registry_repository}`,
    'Artifact Registry repository',
  );

  const nodeEmail = nodeServiceAccountEmail(tfvars);
  addCandidate(
    imports,
    blockers,
    discovery,
    'serviceAccounts',
    'module.foundation[0].google_service_account.node[0]',
    `projects/${project}/serviceAccounts/${nodeEmail}`,
    'GKE node service account',
  );
  for (const role of [
    'roles/artifactregistry.reader',
    'roles/logging.logWriter',
    'roles/monitoring.metricWriter',
    'roles/monitoring.viewer',
  ]) {
    const address = `module.foundation[0].google_project_iam_member.node[${q(role)}]`;
    const importId = `${project} ${role} serviceAccount:${nodeEmail}`;
    addCandidate(
      imports,
      blockers,
      discovery,
      'projectIamMembers',
      address,
      importId,
      'GKE node project IAM member',
    );
  }
  addCandidateWithDiscoveryId(
    imports,
    blockers,
    discovery,
    'clusters',
    `${region}/${tfvars.cluster_name}`,
    'module.foundation[0].google_container_cluster.this[0]',
    `projects/${project}/locations/${region}/clusters/${tfvars.cluster_name}`,
    'GKE cluster',
  );
  for (const pool of Object.keys(tfvars.node_pools ?? {})) {
    addCandidateWithDiscoveryId(
      imports,
      blockers,
      discovery,
      'nodePools',
      `${region}/${tfvars.cluster_name}/${pool}`,
      `module.foundation[0].google_container_node_pool.pool[${q(pool)}]`,
      `projects/${project}/locations/${region}/clusters/${tfvars.cluster_name}/nodePools/${pool}`,
      'GKE node pool',
    );
  }

  for (const workload of tfvars.workload_service_accounts ?? []) {
    const email = serviceAccountEmail(tfvars, workload);
    addCandidate(
      imports,
      blockers,
      discovery,
      'serviceAccounts',
      `module.tenant_cell.google_service_account.workload[${q(workload)}]`,
      `projects/${project}/serviceAccounts/${email}`,
      'Workload service account',
    );
    const namespace =
      tfvars.workload_identity_namespaces?.[workload] ?? tfvars.kubernetes_namespace;
    addCandidate(
      imports,
      blockers,
      discovery,
      'serviceAccountIamMembers',
      `module.tenant_cell.google_service_account_iam_member.workload_identity[${q(workload)}]`,
      `projects/${project}/serviceAccounts/${email} roles/iam.workloadIdentityUser serviceAccount:${project}.svc.id.goog[${namespace}/${workload}]`,
      'Workload Identity IAM member',
    );
  }

  for (const secret of tfvars.secret_names ?? []) {
    addCandidate(
      imports,
      blockers,
      discovery,
      'secrets',
      `module.tenant_cell.google_secret_manager_secret.tenant[${q(secret)}]`,
      `projects/${project}/secrets/${secret}`,
      'Secret Manager secret metadata',
    );
  }
  for (const [secret, workloads] of Object.entries(tfvars.secret_access_bindings ?? {})) {
    for (const workload of workloads) {
      if (!(tfvars.workload_service_accounts ?? []).includes(workload)) continue;
      const email = serviceAccountEmail(tfvars, workload);
      addCandidate(
        imports,
        blockers,
        discovery,
        'secretIamMembers',
        `module.tenant_cell.google_secret_manager_secret_iam_member.secret_accessor[${q(`${secret}:${workload}`)}]`,
        `projects/${project}/secrets/${secret} roles/secretmanager.secretAccessor serviceAccount:${email}`,
        'Secret accessor IAM member',
      );
    }
  }

  for (const workload of tfvars.cloud_sql_client_service_accounts ?? []) {
    if (!(tfvars.workload_service_accounts ?? []).includes(workload)) continue;
    const email = serviceAccountEmail(tfvars, workload);
    addCandidate(
      imports,
      blockers,
      discovery,
      'projectIamMembers',
      `module.tenant_cell.google_project_iam_member.cloud_sql_client[${q(workload)}]`,
      `${project} roles/cloudsql.client serviceAccount:${email}`,
      'Cloud SQL client IAM member',
    );
  }

  for (const bucket of tfvars.bucket_names ?? []) {
    addCandidate(
      imports,
      blockers,
      discovery,
      'buckets',
      `module.tenant_cell.google_storage_bucket.tenant[${q(bucket)}]`,
      storageBucketId(bucket),
      'Tenant bucket',
    );
  }
  if (tfvars.create_turn_static_ip) {
    addCandidateWithDiscoveryId(
      imports,
      blockers,
      discovery,
      'regionalAddresses',
      `${region}/${tfvars.turn_static_ip_name}`,
      'module.tenant_cell.google_compute_address.turn[0]',
      `projects/${project}/regions/${region}/addresses/${tfvars.turn_static_ip_name}`,
      'TURN regional static IP',
    );
  }

  if (tfvars.redis_mode === 'tenant-dedicated') {
    if (tfvars.redis_instance_topology === 'split') {
      addCandidateWithDiscoveryId(
        imports,
        blockers,
        discovery,
        'redisInstances',
        `${region}/${tfvars.name_prefix}-${tfvars.tenant_id}-redis-auth`,
        'module.tenant_cell.google_redis_instance.auth[0]',
        `projects/${project}/locations/${region}/instances/${tfvars.name_prefix}-${tfvars.tenant_id}-redis-auth`,
        'Auth Redis instance',
      );
    }
    addCandidateWithDiscoveryId(
      imports,
      blockers,
      discovery,
      'redisInstances',
      `${region}/${tfvars.name_prefix}-${tfvars.tenant_id}-redis-main`,
      'module.tenant_cell.google_redis_instance.main[0]',
      `projects/${project}/locations/${region}/instances/${tfvars.name_prefix}-${tfvars.tenant_id}-redis-main`,
      'Main Redis instance',
    );
  }

  const keycloakInstance = `${tfvars.name_prefix}-${tfvars.tenant_id}-keycloak-pg`;
  const forensicsInstance = `${tfvars.name_prefix}-${tfvars.tenant_id}-forensics-pg`;
  if (tfvars.postgres_mode === 'tenant-dedicated') {
    addCandidateWithDiscoveryId(
      imports,
      blockers,
      discovery,
      'sqlInstances',
      keycloakInstance,
      'module.tenant_cell.google_sql_database_instance.keycloak[0]',
      sqlInstanceId(project, keycloakInstance),
      'Keycloak Cloud SQL instance',
    );
    if (tfvars.cloud_sql_instance_topology === 'split') {
      addCandidateWithDiscoveryId(
        imports,
        blockers,
        discovery,
        'sqlInstances',
        forensicsInstance,
        'module.tenant_cell.google_sql_database_instance.forensics[0]',
        sqlInstanceId(project, forensicsInstance),
        'Forensics Cloud SQL instance',
      );
    }
    const sqlTargets = [
      [
        'keycloak',
        keycloakInstance,
        tfvars.keycloak_database_name ?? 'keycloak',
        tfvars.keycloak_database_user ?? 'keycloak',
      ],
      [
        'forensics',
        tfvars.cloud_sql_instance_topology === 'split' ? forensicsInstance : keycloakInstance,
        tfvars.forensics_database_name ?? 'forensics',
        tfvars.forensics_database_user ?? 'forensics_app',
      ],
      [
        'device_identity',
        keycloakInstance,
        tfvars.device_identity_database_name ?? 'veyviz_device_identity',
        tfvars.device_identity_database_user ?? 'veyviz_device_identity_app',
      ],
      [
        'policy_audit',
        keycloakInstance,
        tfvars.policy_audit_database_name ?? 'veyviz_policy_audit',
        tfvars.policy_audit_database_user ?? 'veyviz_policy_audit_app',
      ],
    ];
    for (const [key, instance, database, user] of sqlTargets) {
      addCandidateWithDiscoveryId(
        imports,
        blockers,
        discovery,
        'sqlDatabases',
        `${instance}/${database}`,
        `module.tenant_cell.google_sql_database.${key}[0]`,
        `projects/${project}/instances/${instance}/databases/${database}`,
        `${key} Cloud SQL database`,
      );
      addCandidateWithDiscoveryId(
        imports,
        blockers,
        discovery,
        'sqlUsers',
        `${instance}/${user}`,
        `module.tenant_cell.google_sql_user.${key}[0]`,
        sqlUserId(project, instance, user),
        `${key} Cloud SQL user`,
      );
    }
  }

  blockers.push(
    'random_password resources cannot be safely adopted from live metadata; import only after deciding whether to preserve existing secret versions with operator-provided sensitive values or rotate through Terraform.',
  );
  blockers.push(
    'tls_private_key, tls_self_signed_cert, tls_cert_request, and tls_locally_signed_cert resources cannot be reconstructed from read-only live metadata without private key material; do not print or store keys.',
  );
  blockers.push(
    'google_secret_manager_secret_version resources require sensitive payload material in configuration/state and are intentionally excluded from generated import commands to avoid secret disclosure.',
  );
  blockers.push(
    'module.global_edge resources are not emitted by this first-pass generator; derive/import Certificate Manager, TrustConfig, ServerTlsPolicy, backend services, URL maps, proxies, forwarding rules, firewall, DNS, and IAP IAM only after confirming the live edge names match deploy/terraform/modules/global-edge/main.tf.',
  );
  blockers.push(
    'Run terraform plan after imports and require a non-destructive plan before any apply; this generator never runs terraform apply.',
  );

  return {
    phase: '12N',
    generatedAt: new Date().toISOString(),
    projectId: project,
    backend,
    terraformDir,
    tfvarsPath,
    discovery: discoveryMeta,
    safeToApply: false,
    secretValuesPrinted: false,
    privateKeysPrinted: false,
    imports: imports.sort((a, b) => a.address.localeCompare(b.address)),
    blockers,
    nextCommand: `node tools/architecture/generate-phase-12n-terraform-import-inventory.mjs --tfvars ${tfvarsPath} --live --output ${outputPath}`,
  };
}

function assertNoForbidden(output) {
  const serialized = JSON.stringify(output);
  for (const pattern of FORBIDDEN) {
    if (pattern.test(serialized))
      throw new Error(`Generated output contains forbidden sensitive fragment: ${pattern}`);
  }
}

if (!discoveryPath && !live) {
  console.error(
    'Provide --discovery-file for fixture input or --live for read-only gcloud discovery.',
  );
  process.exit(2);
}

const tfvars = readJson(tfvarsPath);
const backend = readBackend(backendPath);
const discovery = discoveryPath ? readJson(discoveryPath) : buildLiveDiscovery(tfvars);
const inventory = buildInventory(tfvars, backend, discovery, {
  source: discoveryPath ? 'fixture' : 'gcloud-live-readonly',
  errors: discoveryPath ? [] : discoveryErrors,
});
assertNoForbidden(inventory);

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(inventory, null, 2)}\n`);
console.log(`Wrote safe Phase 12N Terraform import inventory to ${outputPath}`);
console.log(`Import candidates: ${inventory.imports.length}`);
console.log(`Blockers: ${inventory.blockers.length}`);
