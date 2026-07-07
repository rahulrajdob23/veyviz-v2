#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8f-analytics-lpr-ledger-split-reality-check.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8f-analytics-lpr-ledger-split-reality-check.md';

const REQUIRED_TARGET_SERVICES = [
  'analytics-core-service',
  'lpr-service',
  'operations-ledger-service',
];

const REQUIRED_DOMAIN_ITEMS = {
  analyticsCore: {
    routes: [
      'GET /api/analytics/perimeters',
      'GET /api/analytics/history',
      'GET /api/analytics/kpis',
      'GET /api/analytics/trends',
      'DELETE /api/analytics/perimeters/:id',
      'POST /api/analytics/reset/:cameraId',
    ],
    commands: [
      'analytics.perimeters',
      'analytics.history',
      'analytics.kpis',
      'analytics.trends',
      'analytics.delete_perimeter',
      'analytics.reset_camera',
      'analytics.ai_rule_measurements.ingest',
    ],
    models: ['PerimeterEntity -> perimeters', 'PerimeterEventEntity -> perimeter_events'],
    redisStreams: ['analytics:perimeter via PERIMETER_STREAM_KEY', 'analytics:footfall via FOOTFALL_STREAM_KEY'],
  },
  lpr: {
    routes: [
      'GET /api/analytics/lnpr-events',
      'GET /api/analytics/lpr-visit-sessions',
      'POST /api/lpr/recognitions',
      'GET /api/lpr/vehicle-policies',
      'PUT /api/lpr/purposes',
      'POST /api/lpr/visit-sessions/rebuild',
    ],
    commands: [
      'analytics.lnpr_events',
      'analytics.lpr_visit_sessions',
      'analytics.lpr_recognitions.ingest',
      'analytics.lpr_visit_sessions.rebuild',
      'analytics.lpr_purposes.replace',
    ],
    models: [
      'LnprEventEntity -> lnpr_events',
      'LprVisitSessionEntity -> lpr_visit_sessions',
      'LprVehiclePolicyEntity -> lpr_vehicle_policies',
      'LprPurposeEntity -> lpr_purpose_catalog',
    ],
    redisStreams: ['analytics:lnpr via LNPR_STREAM_KEY'],
  },
  operationsLedger: {
    routes: [
      'GET /api/operations-ledger/events',
      'POST /api/operations-ledger/events/:id/review',
      'GET /api/operations-ledger/rule-instances',
      'POST /api/operations-ledger/reports',
      'GET /api/operations-ledger/evidence-health',
    ],
    commands: [
      'operations.ledger.events',
      'operations.ledger.events.review',
      'operations.ledger.rule_instances.create',
      'operations.ledger.evidence_health',
      'operations.ledger.reports.create',
    ],
    models: [
      'OperationsLedgerEventEntity -> operations_ledger_events',
      'OperationsIngestionCheckpointEntity -> operations_ingestion_checkpoints',
      'OperationsDeadLetterEntity -> operations_dead_letters',
      'OperationsReportEntity -> operations_reports',
    ],
  },
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8F',
  'Objective',
  'Evidence Scope',
  'Current Analytics Core Surface',
  'Current LPR And LNPR Surface',
  'Current Operations Ledger Surface',
  'Ownership Violations',
  'Target Split',
  'Split Priority',
  'One-Day Possible Fixes',
  'Post-One-Day Extraction Phases',
  'Risks',
  'Blockers',
  'What Was Not Changed',
  'Audit Criteria',
  'analytics-core-service',
  'lpr-service',
  'operations-ledger-service',
  'productionReady=false',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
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
    errors.push(`Missing required Phase 8F file: ${filePath}`);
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

function requireExactValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArrayIncludes(result, path, requiredValues) {
  const actual = path.split('.').reduce((value, key) => value?.[key], result);
  if (!Array.isArray(actual)) {
    errors.push(`${path} must be an array.`);
    return;
  }
  for (const required of requiredValues) {
    if (!actual.includes(required)) {
      errors.push(`${path} must include ${JSON.stringify(required)}.`);
    }
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireMinArrayLength(result, key, minLength) {
  const actual = key.split('.').reduce((value, part) => value?.[part], result);
  if (!Array.isArray(actual) || actual.length < minLength) {
    errors.push(`${key} must contain at least ${minLength} entries.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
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
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result, 'phase', '8F');
  requireExactValue(result, 'objective', 'analytics-lpr-operations-ledger-split-reality-check');
  requireExactValue(result, 'liveMutationPerformed', false);
  requireExactValue(result, 'sourceMutationPerformed', false);
  requireExactValue(result, 'productionReady', false);
  requireExactArray(result, 'targetServices', REQUIRED_TARGET_SERVICES);
  requireMinArrayLength(result, 'ownershipViolations', 5);
  requireMinArrayLength(result, 'splitPriority', 3);
  requireMinArrayLength(result, 'oneDayPossibleFixes', 4);
  requireMinArrayLength(result, 'postOneDayExtractionPhases', 4);
  requireMinArrayLength(result, 'risks', 5);
  requireMinArrayLength(result, 'blockers', 3);

  for (const [domain, required] of Object.entries(REQUIRED_DOMAIN_ITEMS)) {
    for (const [key, values] of Object.entries(required)) {
      requireArrayIncludes(result, `domains.${domain}.${key}`, values);
    }
    requireMinArrayLength(result, `domains.${domain}.gatewayPaths`, 1);
    requireMinArrayLength(result, `domains.${domain}.dashboardUsage`, 1);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 8F analytics LPR ledger split reality check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8F analytics LPR ledger split reality check passed.');
