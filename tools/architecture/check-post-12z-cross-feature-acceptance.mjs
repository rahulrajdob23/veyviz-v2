#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const CROSS_ARTIFACT = 'artifacts/architecture/post-12z-cross-feature-acceptance.json';
const CROSS_REPORT = 'docs/architecture/post-12z-cross-feature-acceptance.md';
const ONBOARDING_ARTIFACT = 'artifacts/architecture/post-12z-client-onboarding-rehearsal.json';
const ONBOARDING_REPORT = 'docs/architecture/post-12z-client-onboarding-rehearsal.md';
const PHASE_12Z_ARTIFACT = 'artifacts/architecture/phase-12z-final-architecture-gate.json';

const REQUIRED_FLOWS = [
  'alerts-to-recordings-media',
  'analytics-to-dashboard',
  'lpr-to-analytics-dashboard-operations-ledger',
  'topology-to-cameras-zones-sites',
  'device-identity-to-runtime-config',
  'legal-audit-to-admin-governance',
];

const REQUIRED_ONBOARDING_STEPS = [
  'synthetic-client-tenant',
  'admin-readonly-users',
  'rbac-scope',
  'legal-acceptance',
  'sample-site-camera-topology',
  'service-client-certificate',
  'product-surface-validation',
  'tenant-isolation-negative',
  'cleanup-or-mark-synthetic',
];

const REQUIRED_CROSS_VALUES = {
  phase: 'post-12Z',
  statusClass: 'post-12z-cross-feature-acceptance',
  overallStatus: 'pass',
  baseGate: 'phase-12z-final-architecture-gate',
  baseGatePassed: true,
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  syntheticDataOnly: true,
  customerDataUsed: false,
  rawPayloadsCommitted: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  cookiesPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
};

const REQUIRED_ONBOARDING_VALUES = {
  phase: 'post-12Z',
  statusClass: 'post-12z-client-onboarding-rehearsal',
  overallStatus: 'pass',
  baseGate: 'phase-12z-final-architecture-gate',
  baseGatePassed: true,
  rehearsalMode: 'synthetic-no-live-mutation',
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  syntheticDataOnly: true,
  customerDataUsed: false,
  rawPayloadsCommitted: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  cookiesPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
};

const FORBIDDEN = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  '.eyJ',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'nats://',
  'secretPayload',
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

function requireArrayIds(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  const ids = actual.map((entry) => entry?.id);
  if (JSON.stringify(ids) !== JSON.stringify(expected)) {
    errors.push(`${label} ids must be exactly ${expected.join(' | ')}.`);
  }
  for (const [index, entry] of actual.entries()) {
    if (entry?.status !== 'pass') errors.push(`${label}[${index}].status must be pass.`);
    if (!Array.isArray(entry?.evidenceRefs) || entry.evidenceRefs.length === 0) {
      errors.push(`${label}[${index}].evidenceRefs must be a non-empty array.`);
    }
  }
}

function requireEmptyArray(actual, label) {
  if (!Array.isArray(actual) || actual.length !== 0) {
    errors.push(`${label} must be an empty array.`);
  }
}

function requireFragments(path, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${path} must include: ${fragment}`);
  }
}

function scanForbidden(path, source) {
  for (const fragment of FORBIDDEN) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const crossSource = readRequired(CROSS_ARTIFACT);
const crossReport = readRequired(CROSS_REPORT);
const onboardingSource = readRequired(ONBOARDING_ARTIFACT);
const onboardingReport = readRequired(ONBOARDING_REPORT);
const crossArtifact = readJson(CROSS_ARTIFACT);
const onboardingArtifact = readJson(ONBOARDING_ARTIFACT);
const phase12z = readJson(PHASE_12Z_ARTIFACT);

if (phase12z) {
  requireEqual(phase12z.productionReady, true, 'phase-12z productionReady');
  requireEqual(phase12z.productArchitectureReworkFullyComplete, true, 'phase-12z rework complete');
  requireEqual(phase12z.productionPromotionApproved, true, 'phase-12z promotion approved');
}

if (crossArtifact) {
  for (const [key, expected] of Object.entries(REQUIRED_CROSS_VALUES)) {
    requireEqual(crossArtifact[key], expected, `cross.${key}`);
  }
  requireArrayIds(crossArtifact.flows, REQUIRED_FLOWS, 'cross.flows');
  requireEmptyArray(crossArtifact.blockers, 'cross.blockers');
  if (!Array.isArray(crossArtifact.validationCommands) || crossArtifact.validationCommands.length < 5) {
    errors.push('cross.validationCommands must list the source validation commands.');
  }
}

if (onboardingArtifact) {
  for (const [key, expected] of Object.entries(REQUIRED_ONBOARDING_VALUES)) {
    requireEqual(onboardingArtifact[key], expected, `onboarding.${key}`);
  }
  requireEqual(onboardingArtifact.syntheticTenant?.slug, 'post12z-synthetic-client', 'syntheticTenant.slug');
  requireArrayIds(onboardingArtifact.rehearsalSteps, REQUIRED_ONBOARDING_STEPS, 'onboarding.rehearsalSteps');
  requireEqual(onboardingArtifact.cleanup?.disposition, 'no-live-mutation-required', 'cleanup.disposition');
  requireEmptyArray(onboardingArtifact.blockers, 'onboarding.blockers');
}

requireFragments(CROSS_REPORT, crossReport, [
  'Status: `pass`',
  'alerts -> recordings/media',
  'analytics -> dashboard',
  'LPR -> analytics/dashboard/operations-ledger',
  'topology -> cameras/zones/sites',
  'device identity -> runtime config',
  'legal/audit -> admin governance',
  'No live mutation was performed in this acceptance pass.',
]);

requireFragments(ONBOARDING_REPORT, onboardingReport, [
  'Status: `pass`',
  '`post12z-synthetic-client`',
  'admin and read-only users',
  'RBAC',
  'legal acceptance',
  'sample site, camera, zone, and topology',
  'service-client certificate',
  'dashboard, alerts, recordings, analytics, LPR, reports, and isolation',
  'Cleanup disposition: `no-live-mutation-required`',
]);

for (const [path, source] of [
  [CROSS_ARTIFACT, crossSource],
  [CROSS_REPORT, crossReport],
  [ONBOARDING_ARTIFACT, onboardingSource],
  [ONBOARDING_REPORT, onboardingReport],
]) {
  scanForbidden(path, source);
}

if (errors.length) {
  console.error('post-12Z cross-feature acceptance check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('post-12Z cross-feature acceptance check passed.');
