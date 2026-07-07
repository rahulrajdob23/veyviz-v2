#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8z-product-architecture-rework-final-status.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8z-product-architecture-rework-final-status.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '8Z',
  objective: 'final-product-architecture-rework-status-and-go-no-go',
  liveMutationPerformed: false,
  phase8BProductMatrixReviewed: true,
  phase8CRecordingsRuntimeFixReviewed: true,
  phase8DGatewayChokeInventoryReviewed: true,
  phase8EAlertsValidationReviewed: true,
  phase8FAnalyticsLprLedgerSplitReviewed: true,
  phase8GTopologyDeviceRuntimeLegalSplitReviewed: true,
  phase8HUiE2eCoverageReviewed: true,
  phase8ISecurityLoadBackupDrPacketReviewed: true,
  productArchitectureReworkFullyComplete: false,
  productionReady: false,
  goNoGoDecision: 'no-go',
  goNoGoApproved: false,
  qaRuntimeReadyAfter8C: true,
  recordingsRuntimeBlockerFixed: true,
  recordingsResidualRisk:
    'least-privilege recordings DB user is non-durable while QA Mongo uses emptyDir',
  apiGatewayChokePointRemoved: false,
  apiGatewayChokePointStatus: 'critical',
  alertsArchitectureFullyValidated: false,
  analyticsLprLedgerSplitImplemented: false,
  topologyDeviceRuntimeLegalSplitImplemented: false,
  productWideE2eCoverageComplete: false,
  securityLoadBackupDrExecuted: false,
  natsPilotRetained: true,
  natsExpansionApproved: false,
  jetstreamApproved: false,
  cqrsSagaApproved: false,
  productionPromotionApproved: false,
  publicIngressApproved: false,
  tenantSemanticsChanged: false,
  externalContractsChanged: false,
  productionConfigChanged: false,
  deploymentManifestChanged: false,
  serviceSourceChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  dbMutationPerformed: false,
  iamChanged: false,
  publicIngressCreated: false,
};

const REQUIRED_FEATURES = [
  'dashboard',
  'alerts',
  'recordings',
  'analytics',
  'lpr',
  'drawing-calibration',
  'access-control',
  'site-topology',
  'settings',
  'watchlist',
  'forensics',
  'reports',
  'live-video',
  'external-ai-service-client-ingest',
];

const REQUIRED_BLOCKERS = [
  'API Gateway remains critical choke point',
  'alerts end-to-end production proof missing',
  'analytics/LPR/operations-ledger split not implemented',
  'topology/device-identity/runtime-config/legal/policy-audit split not implemented',
  'database isolation complete only for reports and recordings',
  'product-wide E2E coverage incomplete',
  'security/load/backup/DR execution missing',
];

const REQUIRED_NEXT_PHASES = [
  '8J execute product-wide non-mutating E2E readiness suite',
  '8K execute tenant-negative and auth/permission regression suite',
  '8L execute load and soak baseline',
  '8M execute backup/restore and DR validation',
  '8N API Gateway thinning execution phase',
  '8P alerts end-to-end remediation and validation',
  '8Q analytics/LPR/ledger split execution',
  '8R topology/device/runtime/legal split execution',
  '8S final production promotion gate',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'phase',
  'objective',
  'executive verdict',
  'what is complete',
  'what is not complete',
  'feature readiness table',
  'API Gateway choke status',
  'alerts status',
  'analytics/LPR/ledger status',
  'topology/device/runtime/legal status',
  'recordings residual risk',
  'NATS/JetStream/CQRS status',
  'security/load/backup/DR status',
  'production go/no-go',
  'required next phases',
  'what was not changed',
  'rollback note',
  'audit criteria',
  'The product is not production-ready yet.',
  'The full product architecture rework is not complete yet.',
  'Reports work is not representative of full product readiness.',
  'Production promotion is not approved.',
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
  'Bearer ',
];

const PROTECTED_PATHS = [
  'services',
  'apps',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
];

const PROTECTED_MARKERS = [
  'phase-8z-live-mutation-approved',
  'phase-8z-kubernetes-mutated',
  'phase-8z-docker-build-pushed',
  'phase-8z-production-config-changed',
  'phase-8z-db-mutated',
  'phase-8z-secret-mutated',
  'phase-8z-iam-mutated',
  'phase-8z-public-ingress-created',
  'phase-8z-nats-expanded',
  'phase-8z-jetstream-approved',
  'phase-8z-cqrs-saga-approved',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8Z file: ${filePath}`);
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
    if (result[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireFeatureReadiness(result) {
  const entries = result?.featureReadiness;
  if (!Array.isArray(entries)) {
    errors.push('featureReadiness must be an array.');
    return;
  }
  const features = entries.map((entry) => entry?.feature);
  if (JSON.stringify(features) !== JSON.stringify(REQUIRED_FEATURES)) {
    errors.push(
      `featureReadiness must include required features in order: ${REQUIRED_FEATURES.join(', ')}`,
    );
  }
  for (const entry of entries) {
    if (!['ready', 'partial', 'blocked', 'not-ready'].includes(entry?.status)) {
      errors.push(`featureReadiness.${entry?.feature ?? 'unknown'}.status is invalid.`);
    }
    if (typeof entry?.reason !== 'string' || entry.reason.trim().length < 20) {
      errors.push(`featureReadiness.${entry?.feature ?? 'unknown'}.reason must explain status.`);
    }
  }
}

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) errors.push(`${key} must include: ${expected}`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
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
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireFeatureReadiness(result);
requireArrayIncludes(result, 'remainingArchitectureBlockers', REQUIRED_BLOCKERS);
requireArrayIncludes(result, 'nextRequiredPhases', REQUIRED_NEXT_PHASES);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 8Z product architecture final status check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8Z product architecture final status check passed.');
