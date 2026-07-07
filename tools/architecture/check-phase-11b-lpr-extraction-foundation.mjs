#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11b-lpr-extraction-foundation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11b-lpr-extraction-foundation.md';

const LPR_CONTROLLER = 'services/analytics/src/domains/lpr/lpr.controller.ts';
const LPR_COMMANDS_FILE = 'services/analytics/src/domains/lpr/lpr.commands.ts';
const ANALYTICS_CONTROLLER = 'services/analytics/src/domains/analytics/analytics.controller.ts';
const LPR_MODULE = 'services/analytics/src/modules/lpr.module.ts';
const ANALYTICS_MODULE = 'services/analytics/src/modules/analytics.module.ts';

const REQUIRED_LPR_COMMANDS = [
  'analytics.lnpr_events',
  'analytics.lnpr_stats',
  'analytics.lpr_visit_sessions',
  'analytics.lpr_visit_session',
  'analytics.lpr_visit_summary',
  'analytics.lpr_vehicle_policies.list',
  'analytics.lpr_vehicle_policies.upsert',
  'analytics.lpr_vehicle_policies.delete',
  'analytics.lpr_purposes.list',
  'analytics.lpr_purposes.replace',
  'analytics.lpr_visit_sessions.visitor_log',
  'analytics.lpr_visit_sessions.authority_flag',
  'analytics.lpr_recognitions.ingest',
  'analytics.lpr_visit_sessions.rebuild',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11B',
  'Objective',
  'LPR-Owned Internal Boundary',
  'Legacy Analytics Compatibility',
  'No Route, DB, Or Redis Change',
  'Future LPR Service Extraction Criteria',
  'JetStream/CQRS decision remains deferred',
  'Guardrails',
  'Validation',
  'Residual Risks',
  'liveMutationPerformed=false',
  'publicApiBehaviorChanged=false',
  'routeChangesPerformed=false',
  'dbChangePerformed=false',
  'redisStreamMutationPerformed=false',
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
    errors.push(`Missing required Phase 11B file: ${filePath}`);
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
const lprControllerSource = readRequiredFile(LPR_CONTROLLER);
const lprCommandsSource = readRequiredFile(LPR_COMMANDS_FILE);
const analyticsControllerSource = readRequiredFile(ANALYTICS_CONTROLLER);
const lprModuleSource = readRequiredFile(LPR_MODULE);
const analyticsModuleSource = readRequiredFile(ANALYTICS_MODULE);

if (result) {
  requireExactValue(result, 'phase', '11B');
  requireExactValue(result, 'objective', 'lpr-extraction-foundation');
  requireExactValue(result, 'owner', 'lpr-service');
  requireExactValue(result, 'liveMutationPerformed', false);
  requireExactValue(result, 'publicApiBehaviorChanged', false);
  requireExactValue(result, 'routeChangesPerformed', false);
  requireExactValue(result, 'dbChangePerformed', false);
  requireExactValue(result, 'schemaChangePerformed', false);
  requireExactValue(result, 'collectionChangePerformed', false);
  requireExactValue(result, 'redisStreamMutationPerformed', false);
  requireExactValue(result, 'jetStreamCqrsDecision', 'deferred');
  requireExactValue(result, 'productionReady', false);
  requireExactValue(result, 'moduleFile', LPR_MODULE);
  requireExactValue(result, 'controllerFile', LPR_CONTROLLER);
  requireExactValue(result, 'commandContractFile', LPR_COMMANDS_FILE);
  requireArrayIncludes(result, 'lprOwnedCommands', REQUIRED_LPR_COMMANDS);
  requireArrayIncludes(result, 'legacyAnalyticsCompatibilityCommands', REQUIRED_LPR_COMMANDS);
  requireArrayIncludes(result, 'guardrails', [
    'No API Gateway source was changed.',
    'No DB migration, schema, collection, seed, or data authority change was made.',
    'No Redis stream, consumer, or publisher behavior was changed.',
    'No public route or internal command name was renamed.',
    'JetStream and CQRS remain deferred.',
  ]);
}

if (!lprModuleSource.includes('controllers: [LprController]')) {
  errors.push(`${LPR_MODULE} must register LprController.`);
}
if (!analyticsModuleSource.includes('LprModule')) {
  errors.push(`${ANALYTICS_MODULE} must import LprModule.`);
}
if (analyticsModuleSource.includes('AnalyticsDomainController')) {
  errors.push(`${ANALYTICS_MODULE} must not register the legacy mixed analytics controller.`);
}
if (!lprControllerSource.includes('LPR_COMMANDS')) {
  errors.push(`${LPR_CONTROLLER} must consume the LPR command contract.`);
}
if (!lprControllerSource.includes('LPR_COMPATIBILITY_COMMANDS')) {
  errors.push(`${LPR_CONTROLLER} must expose LPR compatibility commands.`);
}

for (const command of REQUIRED_LPR_COMMANDS) {
  if (!lprCommandsSource.includes(command)) {
    errors.push(`${LPR_COMMANDS_FILE} must include ${command}.`);
  }
}

if (!analyticsControllerSource.includes('AnalyticsDomainController')) {
  errors.push(`${ANALYTICS_CONTROLLER} should remain legacy source-only compatibility context.`);
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11B LPR extraction foundation failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11B LPR extraction foundation passed.');
