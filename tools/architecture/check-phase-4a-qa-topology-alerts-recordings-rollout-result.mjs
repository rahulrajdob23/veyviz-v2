#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-4a-qa-topology-alerts-recordings-rollout-result.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-4a-qa-topology-alerts-recordings-rollout-result.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4A-E-C',
  objective: 'qa-topology-alerts-recordings-health-image-rollout-evidence',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-topology-alerts-recordings-health-rollout-only',
  imagesPinnedByDigest: true,
  latestTagUsed: false,
  serviceAccountsWorkloadIdentityAnnotated: false,
  temporaryQaMongoUsedForHealthOnly: true,
  secretKeyPreflightCorrectionApplied: true,
  secretKeyNamesInspectedOnly: true,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretAliasesCreated: false,
  secretUpdated: false,
  secretManagerAccessed: false,
  runtimeTokenSecret: 'qa-runtime-internal-token',
  runtimeTokenSecretKeyUsed: 'INTERNAL_SERVICE_TOKEN',
  runtimeTokenMountedPath: '/run/secrets/veyviz/internal-service-token',
  mongoUriSecret: 'qa-reports-mongo-auth',
  mongoUriSecretKeyUsed: 'MONGO_URI',
  mongoUriMountedPath: '/run/secrets/veyviz/reports-mongo-uri',
  mongoRootPasswordKeyUsed: false,
  mongoRootUsernameKeyUsed: false,
  topologyInitialRolloutFailed: true,
  topologyInitialFailureReason: 'missing-topology-redis-dependency',
  alertsRecordingsKeptRunningDuringTopologyRemediation: true,
  topologyRedisRemediationApplied: true,
  topologyRedisImage: 'redis:7-alpine',
  topologyRedisScope: 'qa-internal-health-smoke-only',
  topologyRedisServiceType: 'ClusterIP',
  topologyRedisExternalExposure: false,
  topologyRedisSecretCreated: false,
  topologyRedisAuthSecretUsed: false,
  topologyRedisStoresTenantData: false,
  topologyRedisProductionUse: false,
  topologyRedisUrlEnvSet: true,
  topologyRedisUrlEnvName: 'REDIS_URL',
  topologyRedisUrlEnvValueRecorded: false,
  topologyFinalRolloutReady: true,
  rollbackPerformed: true,
  rollbackPerformedScope: 'initial-failed-topology-service-only',
  apiGatewayTouched: false,
  reportsTouched: false,
  tenantDataQueried: false,
  kubernetesProbeChanged: false,
  kubernetesProbesPresent: false,
  ingressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  serviceExposureChanged: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_LOGICAL_SERVICES = ['topology', 'alerts', 'recordings'];
const REQUIRED_DEPLOYED_SERVICES = ['topology-service', 'alerts-service', 'recordings-service'];
const REQUIRED_IMAGE_SERVICES = ['topology', 'alerts', 'recordings'];
const REQUIRED_REDIS_RESOURCES = [
  'deployment/topology-health-redis',
  'service/topology-health-redis',
];
const REQUIRED_TOPOLOGY_CLEANUP = ['deployment/topology-service', 'service/topology-service'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-E-C',
  'qa-topology-alerts-recordings-health-image-rollout-evidence',
  'qa-topology-alerts-recordings-health-rollout-only',
  'Pinned digest references',
  'Logical services rolled out: `topology`, `alerts`, `recordings`.',
  'Kubernetes Deployment resources: `topology-service`, `alerts-service`, `recordings-service`.',
  'Kubernetes Service resources: `topology-service`, `alerts-service`, `recordings-service`.',
  'deployment/topology-service',
  'deployment/alerts-service',
  'deployment/recordings-service',
  'Kubernetes probe changed: false',
  'Existing QA secret key names differed from the initially assumed file names.',
  'No Secret alias was created.',
  'No Secret was updated.',
  'No Secret Manager action occurred.',
  'Only key names were inspected',
  'no decoded secret value was printed',
  'INTERNAL_SERVICE_TOKEN',
  '/run/secrets/veyviz/internal-service-token',
  'MONGO_URI',
  '/run/secrets/veyviz/reports-mongo-uri',
  'MONGO_INITDB_ROOT_PASSWORD',
  'MONGO_INITDB_ROOT_USERNAME',
  'Topology initially failed because the Redis dependency was missing.',
  'The failed initial topology Deployment and Service were deleted',
  'Alerts and recordings were kept running.',
  'QA-only `topology-health-redis` Deployment and ClusterIP Service',
  'The topology Redis is not production Redis.',
  'The topology Redis stores no tenant data.',
  'No Redis secret was created or used.',
  '`REDIS_URL` was set only on `topology-service`.',
  'The `REDIS_URL` value is not recorded',
  'Topology final rollout passed after Redis remediation.',
  'health.live',
  'health.ready',
  'health.deep',
  'Tenant Safety',
  'External Contract Safety',
  'Rollback Note',
  'Audit Criteria',
];
const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
];
const REDIS_VALUE_FRAGMENTS = [
  'redis://topology-health-redis',
  'topology-health-redis.veyviz-qa.svc.cluster.local',
  ':6379/0',
];
const PROTECTED_PRODUCTION_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];
const PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 4A-E-C file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValues(result) {
  if (!result) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (result[key] !== expected) {
      errors.push(`${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expectedValues].sort();
  if (JSON.stringify(actualSorted) !== JSON.stringify(expectedSorted)) {
    errors.push(`${key} must contain exactly: ${expectedValues.join(', ')}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    const childStat = statSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

function requireDigestReferences(result) {
  const refs = [];
  for (const service of REQUIRED_IMAGE_SERVICES) {
    refs.push(result?.imageReferences?.[service]?.pinnedReference);
    refs.push(result?.imageReferences?.[service]?.digest);
  }
  for (const ref of refs) {
    if (typeof ref !== 'string' || !ref.includes('sha256:')) {
      errors.push('image digest references must include sha256 digests.');
    }
  }
  for (const [service, image] of Object.entries(result?.imageReferences ?? {})) {
    if (typeof image.tag !== 'string' || !image.tag.includes(':qa-health-')) {
      errors.push(`${service} image tag must use the qa-health source tag.`);
    }
    if (typeof image.pinnedReference !== 'string' || image.pinnedReference.includes(':latest')) {
      errors.push(`${service} pinned reference must not use latest.`);
    }
  }
}

function requireServiceTypes(result) {
  for (const service of [...REQUIRED_DEPLOYED_SERVICES, 'topology-health-redis']) {
    if (result?.serviceTypes?.[service] !== 'ClusterIP') {
      errors.push(`serviceTypes.${service} must be ClusterIP.`);
    }
  }
}

function requireRollouts(result) {
  for (const service of [...REQUIRED_DEPLOYED_SERVICES, 'topology-health-redis']) {
    if (result?.rolloutReady?.[service] !== true) {
      errors.push(`rolloutReady.${service} must be true.`);
    }
  }
}

function requireHealth(result, key) {
  const health = result?.[key];
  if (!health) {
    errors.push(`${key} must be present.`);
    return;
  }
  if (health.liveStatus !== 'pass') errors.push(`${key}.liveStatus must be pass.`);
  if (health.readyStatus !== 'pass') errors.push(`${key}.readyStatus must be pass.`);
  if (!['pass', 'warn'].includes(health.deepStatus)) {
    errors.push(`${key}.deepStatus must be pass or warn.`);
  }
  if (health.tenantSafetyFalseFieldsPresent !== true) {
    errors.push(`${key}.tenantSafetyFalseFieldsPresent must be true.`);
  }
  if (health.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push(`${key}.externalContractSafetyFalseFieldsPresent must be true.`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'servicesRolledOut', REQUIRED_LOGICAL_SERVICES);
requireExactArray(result, 'deploymentsCreatedOrUpdated', REQUIRED_DEPLOYED_SERVICES);
requireExactArray(result, 'servicesCreatedOrUpdated', REQUIRED_DEPLOYED_SERVICES);
if (Object.hasOwn(result ?? {}, 'deploymentResourcesCreated')) {
  requireExactArray(result, 'deploymentResourcesCreated', REQUIRED_DEPLOYED_SERVICES);
}
if (Object.hasOwn(result ?? {}, 'serviceResourcesCreated')) {
  requireExactArray(result, 'serviceResourcesCreated', REQUIRED_DEPLOYED_SERVICES);
}
requireExactArray(result, 'imagesBuiltAndPushed', REQUIRED_IMAGE_SERVICES);
requireExactArray(result, 'serviceAccountsCreatedOrVerified', REQUIRED_DEPLOYED_SERVICES);
requireExactArray(result, 'topologyInitialFailedResourcesDeleted', REQUIRED_TOPOLOGY_CLEANUP);
requireExactArray(result, 'rolledBackOrDeletedResources', REQUIRED_TOPOLOGY_CLEANUP);
requireExactArray(result, 'topologyRedisResourcesCreated', REQUIRED_REDIS_RESOURCES);
requireDigestReferences(result);
requireServiceTypes(result);
requireRollouts(result);
requireHealth(result, 'topologyHealthAfterRedisRemediation');
requireHealth(result, 'topologyTcpHealth');
requireHealth(result, 'alertsTcpHealth');
requireHealth(result, 'recordingsTcpHealth');
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, REDIS_VALUE_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, REDIS_VALUE_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-E-C QA topology alerts recordings rollout check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-E-C QA topology alerts recordings rollout evidence passed.');
