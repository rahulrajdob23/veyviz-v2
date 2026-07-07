#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8h-product-ui-e2e-coverage-matrix.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8h-product-ui-e2e-coverage-matrix.md';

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
];

const REQUIRED_ENTRY_FIELDS = [
  'feature',
  'frontendRoutes',
  'components',
  'backendApis',
  'requiredData',
  'tenantAuthRequirement',
  'currentE2eStatus',
  'blockedReason',
  'ownerRemediationPhase',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8H',
  'Objective',
  'Probe Evidence',
  'UI/E2E Coverage Matrix',
  'Backend Readiness Summary',
  'Existing E2E Coverage Findings',
  'Tenant And Auth Requirements',
  'What Was Not Changed',
  'Audit Criteria',
  'No live mutation was performed.',
  'No UI implementation source was changed.',
  'productionReady=false',
  ...REQUIRED_FEATURES,
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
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

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8H file: ${filePath}`);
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

function requireNonEmptyStringArray(entry, fieldName) {
  const value = entry?.[fieldName];
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${entry?.feature ?? 'unknown'} ${fieldName} must be a non-empty array.`);
    return;
  }
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      errors.push(`${entry.feature} ${fieldName} entries must be non-empty strings.`);
    }
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  if (artifact.phase !== '8H') errors.push('phase must be "8H".');
  if (artifact.liveMutationPerformed !== false) {
    errors.push('liveMutationPerformed must be false.');
  }
  if (artifact.allMajorTabsCovered !== true) {
    errors.push('allMajorTabsCovered must be true.');
  }
  if (artifact.productionReady !== false) {
    errors.push('productionReady must be false.');
  }

  if (!Array.isArray(artifact.uiFeatureCoverage)) {
    errors.push('uiFeatureCoverage must be an array.');
  } else {
    const actualFeatures = artifact.uiFeatureCoverage.map((entry) => entry?.feature);
    if (JSON.stringify(actualFeatures) !== JSON.stringify(REQUIRED_FEATURES)) {
      errors.push(`uiFeatureCoverage must contain each required feature exactly in order: ${REQUIRED_FEATURES.join(', ')}.`);
    }

    const seen = new Set();
    for (const entry of artifact.uiFeatureCoverage) {
      if (!entry || typeof entry !== 'object') {
        errors.push('Each uiFeatureCoverage entry must be an object.');
        continue;
      }

      for (const field of REQUIRED_ENTRY_FIELDS) {
        if (!(field in entry)) errors.push(`${entry.feature ?? 'unknown'} missing ${field}.`);
      }

      if (seen.has(entry.feature)) errors.push(`Duplicate required feature: ${entry.feature}.`);
      seen.add(entry.feature);
      if (!REQUIRED_FEATURES.includes(entry.feature)) {
        errors.push(`Unexpected required feature: ${entry.feature}.`);
      }

      requireNonEmptyStringArray(entry, 'frontendRoutes');
      requireNonEmptyStringArray(entry, 'components');
      requireNonEmptyStringArray(entry, 'backendApis');
      requireNonEmptyStringArray(entry, 'requiredData');

      if (
        typeof entry.tenantAuthRequirement !== 'string' ||
        entry.tenantAuthRequirement.trim() === ''
      ) {
        errors.push(`${entry.feature} tenantAuthRequirement must be a non-empty string.`);
      }

      if (!['none', 'partial', 'present'].includes(entry.currentE2eStatus)) {
        errors.push(`${entry.feature} currentE2eStatus must be none, partial, or present.`);
      }

      if (typeof entry.blockedReason !== 'string') {
        errors.push(`${entry.feature} blockedReason must be a string.`);
      }
      if (entry.currentE2eStatus !== 'present' && entry.blockedReason.trim() === '') {
        errors.push(`${entry.feature} blockedReason must describe the partial/none gap.`);
      }
      if (typeof entry.ownerRemediationPhase !== 'string') {
        errors.push(`${entry.feature} ownerRemediationPhase must be a string.`);
      }
      if (entry.currentE2eStatus !== 'present' && entry.ownerRemediationPhase.trim() === '') {
        errors.push(`${entry.feature} ownerRemediationPhase must name the remediation phase.`);
      }
    }

    for (const requiredFeature of REQUIRED_FEATURES) {
      if (!seen.has(requiredFeature)) errors.push(`Missing required feature: ${requiredFeature}.`);
    }
  }
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) {
    errors.push(`${REPORT_PATH} must include: ${fragment}`);
  }
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 8H product UI and E2E coverage matrix check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8H product UI and E2E coverage matrix check passed.');
