#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11g-direct-lpr-traffic-switch.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11g-direct-lpr-traffic-switch.md';

const CANONICAL_GATEWAY_COMMANDS = [
  'analytics.lnpr_events',
  'analytics.lnpr_stats',
  'analytics.lpr_visit_sessions',
  'analytics.lpr_visit_session',
  'analytics.lpr_visit_summary',
  'analytics.lpr_vehicle_policies.list',
  'analytics.lpr_purposes.list',
  'analytics.lpr_recognitions.ingest',
  'analytics.lpr_visit_sessions.rebuild',
];

const FORBIDDEN_GATEWAY_COMMANDS = [
  'lpr.lnpr_events',
  'lpr.lnpr_stats',
  'lpr.visit_sessions',
  'lpr.visit_session',
  'lpr.visit_summary',
  'lpr.vehicle_policies.list',
  'lpr.purposes.list',
];

const NATIVE_PRIVATE_COMMANDS = [
  'lpr.lnpr_events',
  'lpr.lnpr_stats',
  'lpr.visit_sessions',
  'lpr.visit_session',
  'lpr.visit_summary',
  'lpr.vehicle_policies.list',
  'lpr.purposes.list',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11G Direct LPR Traffic Switch',
  'Status: Parked',
  'No API Gateway traffic switch is approved for product readiness.',
  'Public API Gateway LPR reads remain on `analytics.*` compatibility commands.',
  'Native `lpr.*` handlers remain private, non-authoritative package contracts.',
  'lprTrafficSwitched: `false`',
  'apiGatewayRoutesUpdated: `false`',
  'lprServiceTargetUsed: `false`',
  'lprPrivateDbUsed: `false`',
  'legacyAnalyticsCompatibilityPreserved: `true`',
  'productionReady: `false`',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://',
  'rediss://',
  'Bearer ',
];

const SOURCE_FILES = {
  gatewayAnalytics: 'services/api-gateway/src/api/analytics/analytics.service.ts',
  lprReadController: 'services/lpr/src/domains/lpr-read.controller.ts',
  lprRuntimeReadiness: 'services/lpr/src/runtime/lpr-runtime-package-readiness.ts',
  lprCommandContracts: 'services/lpr/src/contracts/lpr-command-contracts.ts',
  analyticsLegacyController: 'services/analytics/src/domains/lpr/lpr.controller.ts',
};

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11G file: ${filePath}`);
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

function requireValue(actual, expected, label) {
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) errors.push(`${key} must include ${expected}.`);
  }
}

function requireEmptyArray(result, key) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (actual.length !== 0) {
    errors.push(`${key} must be empty.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function rejectFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) errors.push(`${filePath} must not include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireArtifact(result) {
  requireValue(result?.phase, '11G', 'phase');
  requireValue(result?.status, 'parked', 'status');
  requireValue(result?.lprTrafficSwitched, false, 'lprTrafficSwitched');
  requireValue(result?.apiGatewayRoutesUpdated, false, 'apiGatewayRoutesUpdated');
  requireValue(result?.lprServiceTargetUsed, false, 'lprServiceTargetUsed');
  requireValue(result?.lprPrivateDbUsed, false, 'lprPrivateDbUsed');
  requireValue(
    result?.legacyAnalyticsCompatibilityPreserved,
    true,
    'legacyAnalyticsCompatibilityPreserved',
  );
  requireValue(result?.analyticsLprCodeDeleted, false, 'analyticsLprCodeDeleted');
  requireValue(result?.analyticsLprCollectionsDeleted, false, 'analyticsLprCollectionsDeleted');
  requireValue(result?.tenantAuthPreserved, true, 'tenantAuthPreserved');
  requireValue(result?.nativeLprHandlersPrivateOnly, true, 'nativeLprHandlersPrivateOnly');
  requireValue(result?.productionReady, false, 'productionReady');
  requireArrayIncludes(result, 'canonicalGatewayCommands', CANONICAL_GATEWAY_COMMANDS);
  requireArrayIncludes(result, 'forbiddenGatewayCommands', FORBIDDEN_GATEWAY_COMMANDS);
  requireArrayIncludes(result, 'nativePrivateCommands', NATIVE_PRIVATE_COMMANDS);
  requireEmptyArray(result, 'blockers');
}

function requireNoSwitchSourceEvidence() {
  const gateway = readRequiredFile(SOURCE_FILES.gatewayAnalytics);
  const lprController = readRequiredFile(SOURCE_FILES.lprReadController);
  const lprRuntimeReadiness = readRequiredFile(SOURCE_FILES.lprRuntimeReadiness);
  const lprCommandContracts = readRequiredFile(SOURCE_FILES.lprCommandContracts);
  const legacyController = readRequiredFile(SOURCE_FILES.analyticsLegacyController);

  requireFragments(
    SOURCE_FILES.gatewayAnalytics,
    gateway,
    CANONICAL_GATEWAY_COMMANDS.map((command) => `{ cmd: '${command}' }`),
  );
  rejectFragments(SOURCE_FILES.gatewayAnalytics, gateway, [
    'private readonly lprClient',
    "hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST']",
    "portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT']",
    "defaultHost: 'lpr-service'",
    ...FORBIDDEN_GATEWAY_COMMANDS.map((command) => `{ cmd: '${command}' }`),
  ]);

  requireFragments(
    SOURCE_FILES.lprReadController,
    lprController,
    NATIVE_PRIVATE_COMMANDS.map((command) => `@MessagePattern({ cmd: '${command}' })`),
  );
  requireFragments(SOURCE_FILES.lprReadController, lprController, ['requireInternalServiceToken']);
  requireFragments(
    SOURCE_FILES.analyticsLegacyController,
    legacyController,
    CANONICAL_GATEWAY_COMMANDS,
  );
  requireFragments(SOURCE_FILES.lprRuntimeReadiness, lprRuntimeReadiness, [
    'runtimeTrafficSwitched: false',
    'legacyAnalyticsCompatibilityPreserved: true',
    'dbMigrationPerformed: false',
  ]);
  requireFragments(SOURCE_FILES.lprCommandContracts, lprCommandContracts, [
    'runtimeTrafficSwitched: false',
    'dbMigrationPerformed: false',
  ]);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) requireArtifact(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);
requireNoSwitchSourceEvidence();

if (errors.length) {
  console.error('Phase 11G parked direct LPR traffic switch check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11G parked direct LPR traffic switch check passed.');
