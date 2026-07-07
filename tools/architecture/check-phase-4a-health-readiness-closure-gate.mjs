#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-4a-health-readiness-closure-gate.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-4a-health-readiness-closure-gate.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '4A-Y',
  objective: 'close-health-readiness-architecture-track',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: false,
  phase4aClosed: true,
  healthReadinessTrackComplete: true,
  healthFoundationComplete: true,
  sharedHealthContractsComplete: true,
  reportsApiGatewayRuntimeHealthComplete: true,
  topologyAlertsRecordingsRuntimeHealthComplete: true,
  qaHealthImageRolloutComplete: true,
  qaApiGatewayReportsProbeUpdateComplete: true,
  qaTopologyAlertsRecordingsRolloutComplete: true,
  qaTopologyAlertsRecordingsProbeUpdateComplete: true,
  deepTenantSafeReadinessEvidenceComplete: true,
  apiGatewayHealthReady: true,
  reportsHealthReady: true,
  topologyHealthReady: true,
  alertsHealthReady: true,
  recordingsHealthReady: true,
  allApplicationServicesClusterIpOnly: true,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  productionPromotionApproved: false,
  productionConfigChanged: false,
  serviceSourceChangedByThisPhase: false,
  deploymentManifestChangedByThisPhase: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  externalAiDirectInternalTcpContractCreated: false,
  tenantDataQueriedByThisPhase: false,
  secretValuesPrinted: false,
  mongoUriPrinted: false,
  redisUrlPrinted: false,
  serviceClientMaterialPrinted: false,
  mtlsMaterialPrinted: false,
  natsOrServiceMeshAdded: false,
  cqrsOrSagaImplemented: false,
  observabilityImplemented: false,
  dbExpansionImplemented: false,
};

const REQUIRED_DEFERRALS = [
  'public QA ingress/DNS/TLS',
  'production promotion',
  'DB opt-in expansion beyond reports',
  'shared Mongo fallback removal',
  'NATS/JetStream implementation',
  'service mesh implementation',
  'CQRS/sagas/read models',
  'full observability/tracing rollout',
  'QA cleanup/teardown execution',
];

const REQUIRED_NEXT_CANDIDATES = [
  'QA operator handoff',
  'QA public ingress decision if Rahul explicitly approves',
  'QA cleanup/teardown decision if Rahul explicitly approves',
  'Phase 4B observability foundation if approved',
  'Phase 5 DB expansion only after separate approval',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 4A-Y',
  'Closure Decision',
  'What Is Complete',
  'Source And Evidence Chain',
  'Live QA Status',
  'Service Exposure Status',
  'Tenant Safety Closure',
  'External Contract Closure',
  'Secret And Log Safety Closure',
  'What Is Explicitly Deferred',
  'What Is Not Approved',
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
  'redis://',
  'rediss://',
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
    errors.push(`Missing required Phase 4A-Y file: ${filePath}`);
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

function requireArrayIncludes(result, key, requiredValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const required of requiredValues) {
    if (!actual.includes(required)) {
      errors.push(`${key} must include: ${required}`);
    }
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireArrayIncludes(result, 'explicitlyDeferred', REQUIRED_DEFERRALS);
requireArrayIncludes(result, 'nextRoadmapCandidates', REQUIRED_NEXT_CANDIDATES);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 4A-Y health readiness closure gate check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 4A-Y health readiness closure gate passed.');
