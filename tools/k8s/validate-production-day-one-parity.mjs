#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const EXPECTED_REGION = 'asia-south1';
const EXPECTED_TENANT = 'veyviz-prod-premium-cell';
const EXPECTED_DNS_TARGETS = {
  hub: '34.98.80.50',
  idpAdmin: '34.98.80.50',
  ingest: '35.201.126.219',
};

export async function validateProductionDayOneParity(options = {}) {
  const root = options.repoRoot ?? repoRoot;
  const issues = [];
  const summary = {
    dnsTargets: { ...EXPECTED_DNS_TARGETS },
    region: undefined,
    tenantProfile: EXPECTED_TENANT,
  };

  const edge = await readFirstDoc(root, 'deploy/gcp/production-edge-contract.yaml');
  summary.region = edge?.spec?.region;
  assertEqual(
    issues,
    'deploy/gcp/production-edge-contract.yaml',
    'region',
    edge?.spec?.region,
    EXPECTED_REGION,
    'production edge contract must be pinned to asia-south1',
  );
  assertEqual(
    issues,
    'ProductionGlobalEdgeContract/browserAdminEdge',
    'browser-admin-ip',
    edge?.spec?.browserAdminEdge?.address,
    EXPECTED_DNS_TARGETS.hub,
    'hub/idp-admin must use the shared browser/admin global IP',
  );
  assertEqual(
    issues,
    'ProductionGlobalEdgeContract/machineIngestEdge',
    'machine-ingest-ip',
    edge?.spec?.machineIngestEdge?.address,
    EXPECTED_DNS_TARGETS.ingest,
    'ingest must use the dedicated global machine-ingest IP',
  );
  assertEqual(
    issues,
    'ProductionGlobalEdgeContract/machineIngestEdge.tls',
    'mtls-reject-invalid',
    edge?.spec?.machineIngestEdge?.tls?.serverTlsPolicyClientValidation,
    'REJECT_INVALID',
    'machine ingest ALB must reject missing/invalid client certs',
  );
  assertRoute(issues, edge, '/ingest-api', 'api-gateway-core');
  assertRoute(issues, edge, '/ingest-bootstrap', 'api-gateway-core');
  assertRoute(issues, edge, '/connector-api', 'api-gateway-core');
  assertRoute(issues, edge, '/connector-bootstrap', 'api-gateway-core');

  const ops = await readFirstDoc(root, 'deploy/gcp/production-operations-contract.yaml');
  assertEqual(
    issues,
    'ProductionOperationsContract/veyviz-prod-asia-operations',
    'ops-region',
    ops?.spec?.region,
    EXPECTED_REGION,
    'production operations contract must be pinned to asia-south1',
  );
  for (const [field, expected] of [
    ['logging', 'cloud-logging'],
    ['monitoring', 'cloud-monitoring'],
    ['metrics', 'managed-service-for-prometheus'],
  ]) {
    assertEqual(
      issues,
      'ProductionOperationsContract/observability',
      `observability-${field}`,
      ops?.spec?.observability?.[field],
      expected,
      `observability ${field} must replace VM-local helpers`,
    );
  }
  for (const policy of [
    'pod-crashloop',
    '5xx-spikes',
    'certificate-expiry',
    'redis-memory',
    'cloud-sql-saturation',
    'failed-machine-auth',
    'media-path-health',
  ]) {
    if (!arrayOfStrings(ops?.spec?.observability?.alertPolicies).includes(policy)) {
      issues.push(issue('ProductionOperationsContract/observability.alertPolicies', 'missing-alert-policy', `alert policy ${policy} is required`));
    }
  }
  assertEqual(
    issues,
    'ProductionOperationsContract/disasterRecovery.redis',
    'redis-not-durable',
    ops?.spec?.disasterRecovery?.redis?.authority,
    'transient-cache-session-stream-only',
    'Redis recreation must not be a durable business-data restore path',
  );
  assertEqual(
    issues,
    'ProductionOperationsContract/disasterRecovery.velero',
    'velero-not-db-backup',
    ops?.spec?.disasterRecovery?.velero?.databaseAuthority,
    'native-datastore-backups-not-velero',
    'Velero must not be the database backup authority',
  );

  const envProfile = await readFirstDoc(root, 'deploy/k8s/profiles/env/prod.yaml');
  assertEqual(
    issues,
    'EnvironmentProfile/prod',
    'env-region',
    envProfile?.spec?.gcp?.region,
    EXPECTED_REGION,
    'prod environment profile must be in asia-south1',
  );
  assertEqual(
    issues,
    'EnvironmentProfile/prod',
    'domain-suffix',
    envProfile?.spec?.ingress?.domainSuffix,
    'veyviz.com',
    'production ingress domain suffix must be veyviz.com',
  );

  const tenant = await readFirstDoc(root, 'deploy/k8s/profiles/tenants/veyviz-prod-premium-cell.yaml');
  assertEqual(
    issues,
    'TenantDeploymentProfile/veyviz-prod-premium-cell',
    'tenant-profile-name',
    tenant?.metadata?.name,
    EXPECTED_TENANT,
    'production tenant profile must be veyviz-prod-premium-cell',
  );
  assertEqual(
    issues,
    'TenantDeploymentProfile/veyviz-prod-premium-cell',
    'tenant-region',
    tenant?.spec?.environmentProfile?.region,
    EXPECTED_REGION,
    'production tenant region must be asia-south1',
  );
  assertEqual(
    issues,
    'TenantDeploymentProfile/veyviz-prod-premium-cell',
    'tenant-isolation-tier',
    tenant?.spec?.isolation?.tier,
    'premium-cell',
    'production tenant must use premium-cell isolation',
  );
  assertEqual(
    issues,
    'TenantDeploymentProfile/veyviz-prod-premium-cell',
    'tenant-namespace',
    tenant?.spec?.isolation?.namespace,
    'veyviz-prod',
    'production premium-cell tenant must render into the Helm production namespace',
  );
  for (const moduleName of [
    'dashboard',
    'live',
    'devices',
    'inventory',
    'service-clients',
    'alerts',
    'recordings',
    'analytics',
    'lnpr',
    'watchlist',
    'forensics',
    'reports',
    'iam',
    'session-security',
    'operations-ledger',
    'integrations',
    'settings',
  ]) {
    if (!arrayOfStrings(tenant?.spec?.visibleModules).includes(moduleName)) {
      issues.push(issue('TenantDeploymentProfile/veyviz-prod-premium-cell', 'missing-visible-module', `visible module ${moduleName} is missing from production tenant profile`));
    }
  }
  if (capabilityState(tenant, 'external-ingest') === 'enabled') {
    issues.push(issue('TenantDeploymentProfile/veyviz-prod-premium-cell', 'external-ingest-scaffold-enabled', 'production tenant must not enable scaffold external-ingest service pack; API Gateway owns machine ingest'));
  }
  for (const servicePack of Array.isArray(tenant?.spec?.servicePacks) ? tenant.spec.servicePacks : []) {
    if (servicePack?.placement !== 'tenant-dedicated') {
      issues.push(issue('TenantDeploymentProfile/veyviz-prod-premium-cell', 'service-pack-not-dedicated', `service pack ${servicePack?.id ?? '<unknown>'} must be tenant-dedicated for premium-cell`));
    }
  }

  const prodOverlayText = (
    await readText(root, 'deploy/k8s/overlays/env/prod/kustomization.yaml')
  ).replace(/\r\n?/gu, '\n');
  for (const name of ['ingest-api', 'ingest-bootstrap']) {
    if (!prodOverlayText.includes(`kind: Deployment\n      metadata:\n        name: ${name}`)) {
      issues.push(issue('Kustomization/env-prod', 'missing-scaffold-ingest-delete-patch', `prod overlay must delete Deployment/${name}`));
    }
  }

  const topologyConfig = await readFirstDoc(root, 'deploy/k8s/base/platform-core/topology-service/configmap.yaml');
  assertEqual(
    issues,
    'ConfigMap/topology-service-config',
    'runtime-backend',
    topologyConfig?.data?.RUNTIME_CONFIG_REFRESH_BACKEND,
    'owner',
    'topology-service must request refreshes through the Runtime Config owner API',
  );
  if (topologyConfig?.data?.RUNTIME_CONFIG_K8S_REQUEST_CONFIGMAP ||
      topologyConfig?.data?.RUNTIME_CONFIG_K8S_STATUS_CONFIGMAP) {
    issues.push(issue(
      'ConfigMap/topology-service-config',
      'stale-k8s-runtime-backend',
      'owner-backed topology-service must not advertise direct Runtime Config ConfigMap ownership',
    ));
  }
  const topologyDeployment = await readFirstDoc(root, 'deploy/k8s/base/platform-core/topology-service/deployment.yaml');
  assertEqual(
    issues,
    'Deployment/topology-service',
    'service-account-token',
    topologyDeployment?.spec?.template?.spec?.automountServiceAccountToken,
    false,
    'owner-backed topology-service must not automount a Kubernetes API token',
  );
  const topologyKustomization = await readText(
    root,
    'deploy/k8s/base/platform-core/topology-service/kustomization.yaml',
  );
  if (topologyKustomization.includes('runtime-config-rbac.yaml')) {
    issues.push(issue(
      'Kustomization/topology-service',
      'stale-runtime-config-rbac',
      'owner-backed topology-service must not deploy direct Runtime Config ConfigMap RBAC',
    ));
  }

  const webConfig = await readFirstDoc(root, 'deploy/k8s/base/platform-core/web/configmap.yaml');
  const webDeployment = await readFirstDoc(root, 'deploy/k8s/base/platform-core/web/deployment.yaml');
  assertEqual(
    issues,
    'ConfigMap/web-config',
    'auth-redis-role',
    webConfig?.data?.AUTH_REDIS_ROLE,
    'current-auth-session-ttl-state',
    'web must distinguish auth Redis from transient/main Redis',
  );
  if (!containerEnv(webDeployment, 'web').AUTH_REDIS_URL_FILE) {
    issues.push(issue('Deployment/web', 'missing-auth-redis-file-env', 'web must read AUTH_REDIS_URL from the Secret Manager file mount'));
  }

  const dispatcher = await readFirstDoc(root, 'deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml');
  const replicas = dispatcher?.spec?.replicas;
  if (!(typeof replicas === 'number' && replicas >= 1)) {
    issues.push(issue('Deployment/integration-dispatcher', 'dispatcher-disabled', 'integration-dispatcher must run day one with at least one replica'));
  }

  const forensicsConfig = await readFirstDoc(root, 'deploy/k8s/base/forensics/forensics-service/configmap.yaml');
  assertEqual(
    issues,
    'ConfigMap/forensics-service-config',
    'service-migrations-disabled',
    forensicsConfig?.data?.FORENSICS_RUN_MIGRATIONS,
    'false',
    'forensics-service must not run migrations during normal startup',
  );
  const forensicsJob = await readFirstDoc(root, 'deploy/k8s/base/forensics/forensics-migrate-job.yaml');
  assertEqual(
    issues,
    'Job/forensics-migrate',
    'migration-job-kind',
    forensicsJob?.kind,
    'Job',
    'forensics migrations must be a controlled Job or pipeline step',
  );
  assertEqual(
    issues,
    'Job/forensics-migrate',
    'migration-job-enabled',
    containerEnv(forensicsJob, 'forensics-migrate').FORENSICS_RUN_MIGRATIONS,
    'true',
    'migration Job must be the only Kubernetes path that enables schema migrations',
  );

  const reportsConfig = await readFirstDoc(root, 'deploy/k8s/base/reports/reports-service/configmap.yaml');
  assertEqual(
    issues,
    'ConfigMap/reports-service-config',
    'clamav-host',
    reportsConfig?.data?.CLAMAV_HOST,
    'clamav',
    'reports upload scanning must target the in-cluster ClamAV service',
  );
  assertEqual(
    issues,
    'ConfigMap/reports-service-config',
    'clamav-required',
    reportsConfig?.data?.CLAMAV_REQUIRED,
    'true',
    'reports upload scanning must fail closed',
  );
  const clamavDocs = await readDocs(root, 'deploy/k8s/base/reports/clamav.yaml');
  if (!clamavDocs.some((doc) => doc?.kind === 'Deployment' && doc?.metadata?.name === 'clamav')) {
    issues.push(issue('reports/clamav.yaml', 'missing-clamav-deployment', 'ClamAV Deployment is missing'));
  }
  if (!clamavDocs.some((doc) => doc?.kind === 'Service' && doc?.metadata?.name === 'clamav')) {
    issues.push(issue('reports/clamav.yaml', 'missing-clamav-service', 'ClamAV Service is missing'));
  }

  const watchlistConfig = await readFirstDoc(root, 'deploy/k8s/base/watchlist/watchlist-service/configmap.yaml');
  assertEqual(
    issues,
    'ConfigMap/watchlist-service-config',
    'watchlist-durable-authority',
    watchlistConfig?.data?.WATCHLIST_DURABLE_AUTHORITY,
    'mongodb',
    'watchlist people/matches/subscribers/sync config must use MongoDB as durable authority',
  );
  assertEqual(
    issues,
    'ConfigMap/watchlist-service-config',
    'watchlist-redis-authority',
    watchlistConfig?.data?.REDIS_DURABLE_AUTHORITY,
    'false',
    'watchlist Redis must stay cache/stream only',
  );
  assertEqual(
    issues,
    'ConfigMap/watchlist-service-config',
    'watchlist-clamav-required',
    watchlistConfig?.data?.CLAMAV_REQUIRED,
    'true',
    'watchlist upload scanning must fail closed',
  );

  return {
    valid: issues.length === 0,
    issues,
    summary,
  };
}

function assertRoute(issues, edge, pathPrefix, backendServiceRef) {
  const routes = Array.isArray(edge?.spec?.machineIngestEdge?.routes)
    ? edge.spec.machineIngestEdge.routes
    : [];
  if (!routes.some((route) => route.pathPrefix === pathPrefix && route.backendServiceRef === backendServiceRef && route.stripPrefix)) {
    issues.push(issue('ProductionGlobalEdgeContract/machineIngestEdge.routes', 'missing-machine-route', `${pathPrefix} must strip prefix and route to ${backendServiceRef}`));
  }
}

async function readDocs(root, relativePath) {
  const text = await readText(root, relativePath);
  return yaml.loadAll(text).filter(Boolean);
}

async function readFirstDoc(root, relativePath) {
  return (await readDocs(root, relativePath))[0];
}

async function readText(root, relativePath) {
  return fs.readFile(path.join(root, relativePath), 'utf8');
}

function capabilityState(tenant, capabilityId) {
  const capabilities = Array.isArray(tenant?.spec?.capabilityPacks)
    ? tenant.spec.capabilityPacks
    : [];
  return capabilities.find((capability) => capability?.id === capabilityId)?.state;
}

function containerEnv(workload, containerName) {
  const containers = workload?.kind === 'Job'
    ? workload?.spec?.template?.spec?.containers
    : workload?.spec?.template?.spec?.containers;
  const container = Array.isArray(containers)
    ? containers.find((candidate) => candidate?.name === containerName)
    : undefined;
  const env = {};
  for (const entry of Array.isArray(container?.env) ? container.env : []) {
    if (typeof entry?.name === 'string') {
      env[entry.name] = entry.value ?? entry.valueFrom ?? true;
    }
  }
  return env;
}

function assertEqual(issues, location, code, actual, expected, message) {
  if (actual !== expected) {
    issues.push(issue(location, code, `${message}; expected ${expected}, found ${actualLabel(actual)}`));
  }
}

function arrayOfStrings(value) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

function actualLabel(value) {
  return value === undefined ? '<missing>' : JSON.stringify(value);
}

function issue(location, code, message) {
  return { location, code, message };
}

function printHumanResult(result) {
  if (result.valid) {
    console.log('PASS production day-one parity validation');
    console.log(`region: ${result.summary.region}`);
    console.log(`tenant: ${result.summary.tenantProfile}`);
    console.log(`dns: hub/idp-admin ${result.summary.dnsTargets.hub}; ingest ${result.summary.dnsTargets.ingest}`);
    return;
  }
  console.error('FAIL production day-one parity validation');
  for (const validationIssue of result.issues) {
    console.error(`- ${validationIssue.code} ${validationIssue.location}: ${validationIssue.message}`);
  }
}

async function main() {
  const result = await validateProductionDayOneParity();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanResult(result);
  }
  if (!result.valid) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
