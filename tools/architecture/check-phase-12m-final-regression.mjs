#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT = 'artifacts/architecture/phase-12m-final-regression.json';
const REPORT = 'docs/architecture/phase-12m-final-regression.md';

const REQUIRED_VALUES = {
  phase: '12M',
  statusClass: 'production-gate-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: false,
  durableBackportRequired: false,
  blocker: '',
  tenantRegressionStatus: 'pass',
  adminRegressionStatus: 'pass',
  externalAiRegressionStatus: 'pass',
  outboxRegressionStatus: 'pass',
  observabilityRegressionStatus: 'pass',
  terraformHelmRegressionStatus: 'pass',
  runtimeOutboxReplayProofPassed: true,
  runtimeReadModelProjectionProofPassed: true,
  runtimeLogsMetricsTracesAlertsProofPassed: true,
  terraformHelmDriftProofPassed: true,
  externalAiSyntheticHarnessRuntimeProofPassed: true,
  externalAiHandshakeOnlyAcceptedForCompletion: false,
  publicWebLoginReachable: true,
  publicKeycloakReachable: true,
  publicIngestNoCertRejected: true,
  productionReady: false,
  productArchitectureReworkFullyComplete: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  cookiesPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
};

const REQUIRED_UPSTREAM = [
  [
    'artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json',
    { statusClass: 'production-gate-proof', liveProofPassed: true, blocker: '' },
  ],
  [
    'artifacts/architecture/phase-12r-legal-opsledger-migration-rollback-proof.json',
    { statusClass: 'production-gate-proof', liveProofPassed: true, blocker: '' },
  ],
  [
    'artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json',
    { statusClass: 'runtime-proof', liveProofPassed: true },
  ],
  [
    'artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json',
    {
      statusClass: 'runtime-proof',
      liveProofPassed: true,
      runtimeOutboxAdoptionComplete: true,
      runtimeReadModelProjectionComplete: true,
    },
  ],
  [
    'artifacts/architecture/phase-12l-runtime-observability-proof.json',
    { statusClass: 'runtime-proof' },
  ],
  [
    'artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json',
    {
      statusClass: 'production-gate-proof',
      liveProofPassed: true,
      finalDriftProofPassed: true,
      blocker: '',
    },
  ],
];

const REQUIRED_EVIDENCE = [
  'phase-12o-admin-superadmin-rbac-readiness',
  'phase-12r-legal-opsledger-migration-rollback-proof',
  'phase-12i-ai-service-client-mtls-validation',
  'phase-12k-workflow-readmodel-eventing-execution',
  'phase-12l-runtime-observability-proof',
  'phase-12n-terraform-helm-drift-reconciliation',
];

const FORBIDDEN = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  '.eyJ',
  'Status: `blocked`',
];
const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  const source = readRequired(path);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${path} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireEqual(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

const artifactSource = readRequired(ARTIFACT);
const reportSource = readRequired(REPORT);
const artifact = readJson(ARTIFACT);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    requireEqual(artifact[key], expected, key);
  }
  for (const evidence of REQUIRED_EVIDENCE) {
    if (!artifact.evidenceCarriedForward?.includes(evidence)) {
      errors.push(`evidenceCarriedForward must include ${evidence}.`);
    }
  }
  if ((artifact.remainingBlockers ?? []).length !== 0)
    errors.push('remainingBlockers must be empty.');
}

for (const [path, expected] of REQUIRED_UPSTREAM) {
  const upstream = readJson(path);
  if (!upstream) continue;
  for (const [key, value] of Object.entries(expected)) {
    requireEqual(upstream[key], value, `${path}.${key}`);
  }
}

for (const fragment of [
  'Status: `production-gate-proof`',
  '12M now passes',
  'mTLS handshake evidence alone is not sufficient',
  '`productionReady=false`',
  '`productArchitectureReworkFullyComplete=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT} must include ${fragment}`);
}

for (const [path, source] of [
  [ARTIFACT, artifactSource],
  [REPORT, reportSource],
]) {
  for (const fragment of FORBIDDEN) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

if (errors.length) {
  console.error('Phase 12M final regression check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12M final regression check passed.');
