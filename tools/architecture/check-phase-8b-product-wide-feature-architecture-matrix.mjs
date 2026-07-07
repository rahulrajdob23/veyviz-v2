#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8b-product-wide-feature-architecture-matrix.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8b-product-wide-feature-architecture-matrix.md';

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

const REQUIRED_TOP_LEVEL_VALUES = {
  phase: '8B',
  objective: 'product-wide-feature-architecture-and-production-readiness-matrix',
  liveMutationPerformed: false,
  allRequiredFeaturesCovered: true,
  apiGatewayChokePointIncluded: true,
  alertsChokePointIncluded: true,
  recordingsRuntimeBlockerIncluded: true,
  productionReady: false,
};

const REQUIRED_FEATURE_FIELDS = [
  'feature',
  'frontendSurfaces',
  'apiGatewayRoutes',
  'owningServices',
  'internalCommands',
  'dbOwnership',
  'redisDependencies',
  'natsDependencies',
  'externalContracts',
  'tenantAuthorizationPath',
  'healthReadinessStatus',
  'qaRuntimeStatus',
  'e2eCoverage',
  'architectureRisk',
  'productionReadiness',
  'requiredRemediation',
];

const REQUIRED_DB_FIELDS = ['owner', 'sharedMongoUsed', 'serviceDbOptIn'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8B',
  'Product-Wide Feature Architecture Matrix',
  'Dashboard',
  'Alerts',
  'Recordings',
  'Analytics',
  'LPR',
  'Drawing Calibration',
  'Access Control',
  'Site Topology',
  'Settings',
  'Watchlist',
  'Forensics',
  'Reports',
  'Live Video',
  'External AI / Service-Client Ingest',
  'API Gateway Choke Point',
  'Alerts Choke Point',
  'Phase 8A Recordings Blocker',
  'Phase 8C restored',
  'Production Readiness Decision',
  'No Live Mutation',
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

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8B file: ${filePath}`);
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

function requireTopLevelValues(artifact) {
  if (!artifact) return;
  for (const [key, expected] of Object.entries(REQUIRED_TOP_LEVEL_VALUES)) {
    if (artifact[key] !== expected) {
      errors.push(`${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

function requireExactFeatures(artifact) {
  if (!artifact) return;
  if (!Array.isArray(artifact.features)) {
    errors.push('features must be an array.');
    return;
  }

  const featureNames = artifact.features.map((entry) => entry?.feature);
  if (JSON.stringify(featureNames) !== JSON.stringify(REQUIRED_FEATURES)) {
    errors.push(`features must be exactly ${REQUIRED_FEATURES.join(' | ')}.`);
  }
}

function requireFeatureFields(artifact) {
  if (!Array.isArray(artifact?.features)) return;

  for (const entry of artifact.features) {
    const name = entry?.feature ?? '<unknown>';
    for (const field of REQUIRED_FEATURE_FIELDS) {
      if (!Object.hasOwn(entry, field)) {
        errors.push(`${name} is missing required field: ${field}.`);
      }
    }

    for (const field of [
      'frontendSurfaces',
      'apiGatewayRoutes',
      'owningServices',
      'internalCommands',
      'redisDependencies',
      'natsDependencies',
      'externalContracts',
      'requiredRemediation',
    ]) {
      if (!Array.isArray(entry?.[field])) {
        errors.push(`${name}.${field} must be an array.`);
      }
    }

    if (!entry?.dbOwnership || typeof entry.dbOwnership !== 'object') {
      errors.push(`${name}.dbOwnership must be an object.`);
    } else {
      for (const field of REQUIRED_DB_FIELDS) {
        if (!Object.hasOwn(entry.dbOwnership, field)) {
          errors.push(`${name}.dbOwnership is missing required field: ${field}.`);
        }
      }
      if (typeof entry.dbOwnership.sharedMongoUsed !== 'boolean') {
        errors.push(`${name}.dbOwnership.sharedMongoUsed must be a boolean.`);
      }
      if (typeof entry.dbOwnership.serviceDbOptIn !== 'boolean') {
        errors.push(`${name}.dbOwnership.serviceDbOptIn must be a boolean.`);
      }
    }

    for (const field of [
      'tenantAuthorizationPath',
      'healthReadinessStatus',
      'qaRuntimeStatus',
      'e2eCoverage',
      'architectureRisk',
      'productionReadiness',
    ]) {
      if (typeof entry?.[field] !== 'string' || entry[field].trim() === '') {
        errors.push(`${name}.${field} must be a non-empty string.`);
      }
    }
  }
}

function requireSpecificBlockers(artifact) {
  const recordings = artifact?.features?.find((entry) => entry.feature === 'recordings');
  if (!recordings) return;
  const remediation = recordings.requiredRemediation?.join('\n') ?? '';
  if (artifact.recordingsRuntimeBlockerStatus !== undefined) {
    if (!/phase-8a-blocker-resolved-by-phase-8c/.test(artifact.recordingsRuntimeBlockerStatus)) {
      errors.push('recordingsRuntimeBlockerStatus must record Phase 8C resolution.');
    }
  } else {
    errors.push('recordingsRuntimeBlockerStatus must be present after Phase 8C integration.');
  }
  if (!/Phase 8C restored recordings-service/.test(recordings.qaRuntimeStatus)) {
    errors.push(
      'recordings.qaRuntimeStatus must include the Phase 8C recordings-service runtime resolution.',
    );
  }
  if (!/Phase 8C/.test(remediation)) {
    errors.push(
      'recordings.requiredRemediation must include the Phase 8C follow-up proof requirement.',
    );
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

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireTopLevelValues(artifact);
requireExactFeatures(artifact);
requireFeatureFields(artifact);
requireSpecificBlockers(artifact);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length) {
  console.error('Phase 8B product-wide feature architecture matrix check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8B product-wide feature architecture matrix check passed.');
