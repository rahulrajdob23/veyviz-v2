#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-runtime-smoke-deployment-result.json';
const REPORT_PATH = 'docs/architecture/qa-runtime-smoke-deployment-result.md';

const REQUIRED_VALUES = {
  phase: '3K-V-STD',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  activeAccountObserved: 'quadbridgeltd@gmail.com',
  activeProjectObserved: 'veyviz-qa',
  runtimeMode: 'internal-clusterip-smoke',
  temporaryQaMongoCreatedOrVerified: true,
  reportsDbOptInEnabled: true,
  ingressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  latestTagUsed: false,
  reportsRolloutReady: true,
  apiGatewayRolloutReady: true,
  mongoRolloutReady: true,
  apiGatewayHealthStatus: 200,
  protectedReportsApiSmokeSkipped: true,
  workloadIdentityStillMapped: true,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_SECRETS = ['qa-runtime-internal-token', 'qa-reports-mongo-auth'];
const REQUIRED_STATEFULSETS = ['qa-reports-mongo'];
const REQUIRED_DEPLOYMENTS = ['reports-service', 'api-gateway'];
const REQUIRED_SERVICES = ['qa-reports-mongo', 'reports-service', 'api-gateway'];
const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-V-STD',
  'qa-runtime-internal-token',
  'qa-reports-mongo-auth',
  'qa-reports-mongo',
  'reports-service',
  'api-gateway',
  'Reports DB opt-in is enabled',
  'API Gateway health status: 200',
  'No Ingress was created',
  'No LoadBalancer Service was created',
  'No NodePort Service was created',
  'No production config changed',
  'No service source changed',
  'No external contract changed',
  'Tenant authorization remains unchanged',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
];

const SECRET_LOOKING_REGEX_PROBE_FRAGMENTS = ['mongodb\\+srv://'];
// Regex probe source marker: mongodb\+srv://

const PRODUCTION_REFERENCE_SCAN_PATHS = [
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

const FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS = [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stats = statSync(path);
  if (stats.isFile()) return [path];

  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md|Dockerfile)$/.test(entry.name)) {
      files.push(childPath);
    } else if (entry.name === 'Dockerfile') {
      files.push(childPath);
    }
  }
  return files;
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required QA runtime smoke file: ${filePath}`);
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

function requireArrayIncludes(result, key, values) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const value of values) {
    if (!actual.includes(value)) {
      errors.push(`${key} must include ${value}.`);
    }
  }
}

function requireServiceTypes(result) {
  for (const serviceName of REQUIRED_SERVICES) {
    if (result?.serviceTypes?.[serviceName] !== 'ClusterIP') {
      errors.push(`${serviceName} Service must be ClusterIP.`);
    }
  }
}

function requireImages(result) {
  const reportsImage = String(result?.reportsImage ?? '');
  const apiGatewayImage = String(result?.apiGatewayImage ?? '');
  if (!reportsImage.includes('@sha256:')) {
    errors.push('reportsImage must use an immutable digest.');
  }
  if (!apiGatewayImage.includes('@sha256:')) {
    errors.push('apiGatewayImage must use an immutable digest.');
  }
  if (reportsImage.includes(':latest') || apiGatewayImage.includes(':latest')) {
    errors.push('runtime images must not use latest.');
  }
}

function scanSecretLookingFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden secret-looking fragment: ${fragment}`);
    }
  }
}

function scanProductionReferences() {
  for (const guardedPath of PRODUCTION_REFERENCE_SCAN_PATHS) {
    for (const filePath of listFiles(guardedPath)) {
      const posixPath = toPosixPath(filePath);
      const source = readFileSync(filePath, 'utf8');
      for (const fragment of FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS) {
        if (source.includes(fragment)) {
          errors.push(`${fragment} must not appear in production/root path: ${posixPath}`);
        }
      }
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'kubernetesSecretsCreatedOrVerified', REQUIRED_SECRETS);
requireArrayIncludes(result, 'statefulSetsCreatedOrVerified', REQUIRED_STATEFULSETS);
requireArrayIncludes(result, 'deploymentsCreatedOrVerified', REQUIRED_DEPLOYMENTS);
requireArrayIncludes(result, 'servicesCreatedOrVerified', REQUIRED_SERVICES);
requireServiceTypes(result);
requireImages(result);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanSecretLookingFragments(ARTIFACT_PATH, artifactSource);
scanSecretLookingFragments(REPORT_PATH, reportSource);
scanProductionReferences();

if (errors.length) {
  console.error('QA runtime smoke deployment check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA runtime smoke deployment check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- project: ${result.projectId}`);
console.log(`- cluster: ${result.cluster}`);
console.log(`- namespace: ${result.namespace}`);
console.log(`- runtime mode: ${result.runtimeMode}`);
console.log(`- API Gateway health status: ${result.apiGatewayHealthStatus}`);
console.log('- service exposure: ClusterIP only');
console.log('- production path scan passed: yes');
