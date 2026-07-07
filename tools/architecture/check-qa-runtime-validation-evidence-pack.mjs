#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ARTIFACT_PATH = 'artifacts/architecture/qa-runtime-validation-evidence-pack.json';
const REPORT_PATH = 'docs/architecture/qa-runtime-validation-evidence-pack.md';

const REQUIRED_VALUES = {
  phase: '3K-X-STD',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  activeAccountObserved: 'quadbridgeltd@gmail.com',
  activeProjectObserved: 'veyviz-qa',
  evidenceScope: 'qa-runtime-validation-and-ingress-decision',
  liveMutationPerformedByThisPhase: false,
  runtimeStackReady: true,
  mongoReady: true,
  reportsReady: true,
  apiGatewayReady: true,
  qaSmokeJwksReady: true,
  reportsProtectedSmokePassed: true,
  tenantNegativeTestPassed: true,
  missingTokenStatus: 401,
  missingPermissionStatus: 403,
  tenantHostMismatchStatus: 403,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  externalContractsChanged: false,
  tenantSemanticsChanged: false,
  natsOrServiceMeshAdded: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 3K-X-STD',
  'quadbridgeltd@gmail.com',
  'veyviz-qa',
  'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1',
  'Runtime Stack Readiness',
  'Authenticated Smoke Summary',
  'Tenant Negative Result',
  'Service Exposure Result',
  'Image Digest Result',
  'Secret And Credential Leakage Result',
  'Ingress Decision',
  'Production Boundary',
  'Tenant Boundary',
  'External Contract Boundary',
  'Remaining Blockers',
  'Rollback And Cleanup Note',
  'remain-internal-only-for-now',
  'Public ingress is not approved by this phase',
  'No Ingress exists',
  'No LoadBalancer Service exists',
  'No NodePort Service exists',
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
    errors.push(`Missing required 3K-X file: ${filePath}`);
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

function requireStatus(value, name) {
  if (value !== 200 && value !== 201) {
    errors.push(`${name} must be 200 or 201.`);
  }
}

function requireServiceExposure(result) {
  const exposure = result?.serviceExposure;
  if (!exposure) {
    errors.push('serviceExposure must be present.');
    return;
  }
  if (exposure.allServicesClusterIP !== true) {
    errors.push('allServicesClusterIP must be true.');
  }
  if (exposure.ingressCreated !== false) {
    errors.push('ingressCreated must be false.');
  }
  if (exposure.loadBalancerServiceCreated !== false) {
    errors.push('loadBalancerServiceCreated must be false.');
  }
  if (exposure.nodePortServiceCreated !== false) {
    errors.push('nodePortServiceCreated must be false.');
  }
  for (const [serviceName, serviceType] of Object.entries(exposure.serviceTypes ?? {})) {
    if (serviceType !== 'ClusterIP') {
      errors.push(`${serviceName} Service must be ClusterIP.`);
    }
  }
}

function requireImages(result) {
  const images = result?.images;
  if (!images) {
    errors.push('images must be present.');
    return;
  }
  if (images.reportsDigestRecorded !== true) {
    errors.push('reportsDigestRecorded must be true.');
  }
  if (images.apiGatewayDigestRecorded !== true) {
    errors.push('apiGatewayDigestRecorded must be true.');
  }
  if (images.latestTagUsed !== false) {
    errors.push('latestTagUsed must be false.');
  }
  for (const key of ['reportsImage', 'apiGatewayImage']) {
    const image = images[key];
    if (typeof image !== 'string' || !image.includes('@sha256:')) {
      errors.push(`${key} must be digest-pinned.`);
    }
    if (typeof image === 'string' && image.includes(':latest')) {
      errors.push(`${key} must not use latest.`);
    }
  }
}

function requireSecrets(result) {
  const secrets = result?.secrets;
  if (!secrets) {
    errors.push('secrets must be present.');
    return;
  }
  const requiredFalse = [
    'secretValuesPrinted',
    'secretValuesCommitted',
    'jwtValuesCommitted',
    'privateKeysCommitted',
    'mongoUriCommitted',
    'clusterCredentialFileCommitted',
  ];
  for (const key of requiredFalse) {
    if (secrets[key] !== false) {
      errors.push(`secrets.${key} must be false.`);
    }
  }
}

function requireIngressDecision(result) {
  const decision = result?.ingressDecision;
  if (!decision) {
    errors.push('ingressDecision must be present.');
    return;
  }
  if (decision.decision !== 'remain-internal-only-for-now') {
    errors.push('ingress decision must remain internal-only for now.');
  }
  if (decision.publicIngressApprovedByThisPhase !== false) {
    errors.push('publicIngressApprovedByThisPhase must be false.');
  }
  if (decision.futureControlledQaIngressRequiresSeparateApproval !== true) {
    errors.push('futureControlledQaIngressRequiresSeparateApproval must be true.');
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
    for (const filePath of listFiles(protectedPath)) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireStatus(result?.authenticatedReportsSummaryStatus, 'authenticatedReportsSummaryStatus');
requireStatus(result?.authenticatedReportsRecipientsStatus, 'authenticatedReportsRecipientsStatus');
requireServiceExposure(result);
requireImages(result);
requireSecrets(result);
requireIngressDecision(result);

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('QA runtime validation evidence pack check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('QA runtime validation evidence pack check PASSED');
console.log(`- phase: ${result.phase}`);
console.log(`- project: ${result.projectId}`);
console.log(`- cluster: ${result.cluster}`);
console.log(`- namespace: ${result.namespace}`);
console.log(`- active account: ${result.activeAccountObserved}`);
console.log(`- kubectl context: ${result.kubectlContext}`);
console.log('- runtime stack: ready');
console.log('- authenticated reports smoke: passed');
console.log('- tenant negative: passed');
console.log('- service exposure: ClusterIP only');
console.log('- ingress decision: remain internal-only for now');
