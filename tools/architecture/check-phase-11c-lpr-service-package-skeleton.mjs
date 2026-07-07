#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11c-lpr-service-package-skeleton.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11c-lpr-service-package-skeleton.md';

const PACKAGE_PATH = 'services/lpr/package.json';
const MAIN_PATH = 'services/lpr/src/main.ts';
const MODULE_PATH = 'services/lpr/src/lpr.module.ts';
const HEALTH_PATH = 'services/lpr/src/health/lpr-health.controller.ts';
const CONTRACTS_PATH = 'services/lpr/src/contracts/lpr-command-contracts.ts';
const HEALTH_SPEC_PATH = 'services/lpr/src/health/lpr-health.controller.spec.ts';
const CONTRACTS_SPEC_PATH = 'services/lpr/src/contracts/lpr-command-contracts.spec.ts';

const REQUIRED_COMPATIBILITY_COMMANDS = [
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
  'Phase 11C',
  'Objective',
  'Skeleton Created',
  'Legacy Analytics Compatibility',
  'Runtime Boundary',
  'No Route, Deploy, DB, Redis, Or Production Change',
  'JetStream And CQRS',
  'Validation',
  'Residual Risks',
  'lprServiceSkeletonCreated=true',
  'runtimeTrafficSwitched=false',
  'apiGatewayChanged=false',
  'dbMigrationPerformed=false',
  'legacyAnalyticsCompatibilityPreserved=true',
  'jetstreamDecision=deferred',
  'cqrsDecision=deferred',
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

const ALLOWED_CHANGED_PREFIXES = [
  'services/lpr/',
  'artifacts/architecture/phase-11c-lpr-service-package-skeleton.json',
  'docs/architecture/phase-11c-lpr-service-package-skeleton.md',
  'tools/architecture/check-phase-11c-lpr-service-package-skeleton.mjs',
  'tools/architecture/check-phase-11c-lpr-service-package-skeleton.test.mjs',
];

const FORBIDDEN_CHANGED_PREFIXES = [
  'services/api-gateway/',
  'deploy/',
  'rendered/',
  'docker-compose',
  'vm-setup/',
  'tools/deploy/',
  'tools/k8s/',
  'migrations/',
  'db/',
  'infra/',
  'terraform/',
  '.env',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11C file: ${filePath}`);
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

function changedFiles() {
  if (process.env.PHASE_11C_ENFORCE_OWNED_GIT !== '1') return [];
  const files = new Set();
  for (const args of [
    ['diff', '--name-only', 'origin/codex/gke-connector-machine-ingress...HEAD'],
    ['diff', '--name-only', 'HEAD'],
    ['diff', '--name-only', '--cached'],
    ['ls-files', '--others', '--exclude-standard'],
  ]) {
    const result = spawnSync('git', args, { encoding: 'utf8' });
    if (result.status !== 0) {
      continue;
    }
    for (const line of result.stdout.split(/\r?\n/)) {
      const normalized = line.trim().replaceAll('\\', '/');
      if (normalized) files.add(normalized);
    }
  }
  return [...files].sort();
}

function isAllowedChangedFile(filePath) {
  return ALLOWED_CHANGED_PREFIXES.some((prefix) => filePath.startsWith(prefix));
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);
const packageSource = readRequiredFile(PACKAGE_PATH);
const mainSource = readRequiredFile(MAIN_PATH);
const moduleSource = readRequiredFile(MODULE_PATH);
const healthSource = readRequiredFile(HEALTH_PATH);
const contractsSource = readRequiredFile(CONTRACTS_PATH);
const healthSpecSource = readRequiredFile(HEALTH_SPEC_PATH);
const contractsSpecSource = readRequiredFile(CONTRACTS_SPEC_PATH);

if (result) {
  requireExactValue(result, 'phase', '11C');
  requireExactValue(result, 'objective', 'lpr-service-package-skeleton');
  requireExactValue(result, 'owner', 'lpr-service');
  requireExactValue(result, 'lprServiceSkeletonCreated', true);
  requireExactValue(result, 'runtimeTrafficSwitched', false);
  requireExactValue(result, 'apiGatewayChanged', false);
  requireExactValue(result, 'dbMigrationPerformed', false);
  requireExactValue(result, 'redisStreamChanged', false);
  requireExactValue(result, 'legacyAnalyticsCompatibilityPreserved', true);
  requireExactValue(result, 'jetstreamDecision', 'deferred');
  requireExactValue(result, 'cqrsDecision', 'deferred');
  requireExactValue(result, 'productionReady', false);
  requireExactValue(result, 'packageFile', PACKAGE_PATH);
  requireExactValue(result, 'mainFile', MAIN_PATH);
  requireExactValue(result, 'moduleFile', MODULE_PATH);
  requireExactValue(result, 'healthControllerFile', HEALTH_PATH);
  requireExactValue(result, 'commandContractFile', CONTRACTS_PATH);
  requireArrayIncludes(
    result,
    'legacyAnalyticsCompatibilityCommands',
    REQUIRED_COMPATIBILITY_COMMANDS,
  );
  requireArrayIncludes(result, 'sourceOnlyTests', [HEALTH_SPEC_PATH, CONTRACTS_SPEC_PATH]);
  requireArrayIncludes(result, 'guardrails', [
    'No API Gateway route, adapter, client, module, or controller source was changed.',
    'No deployment manifest, Helm values, Kubernetes profile, Docker Compose profile, or production config was changed.',
    'No DB migration, schema authority, collection, seed, or data backfill was introduced.',
    'No Redis stream, consumer, publisher, ACL, or topic behavior was changed.',
    'No runtime traffic is switched to the LPR package skeleton.',
    'Legacy analytics.* command compatibility is preserved.',
    'JetStream and CQRS decisions remain deferred.',
  ]);
}

if (!packageSource.includes('"name": "@veyviz/lpr"')) {
  errors.push(`${PACKAGE_PATH} must declare @veyviz/lpr.`);
}
if (!mainSource.includes('bootstrapLprServiceSkeleton')) {
  errors.push(`${MAIN_PATH} must expose bootstrapLprServiceSkeleton.`);
}
if (!moduleSource.includes('controllers: [LprHealthController]')) {
  errors.push(`${MODULE_PATH} must register LprHealthController.`);
}
if (!healthSource.includes("serviceId: 'lpr'")) {
  errors.push(`${HEALTH_PATH} must return serviceId: 'lpr'.`);
}
if (healthSource.includes('@MessagePattern')) {
  errors.push(`${HEALTH_PATH} must not register runtime message handlers in Phase 11C.`);
}
if (contractsSource.includes('@MessagePattern')) {
  errors.push(`${CONTRACTS_PATH} must not register runtime message handlers in Phase 11C.`);
}
if (!contractsSource.includes('LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS')) {
  errors.push(`${CONTRACTS_PATH} must declare legacy analytics compatibility commands.`);
}
if (!contractsSource.includes('LPR_SERVICE_NATIVE_COMMANDS')) {
  errors.push(`${CONTRACTS_PATH} must declare future native LPR commands.`);
}
if (!healthSpecSource.includes("provider: 'runtime-traffic-not-switched'")) {
  errors.push(`${HEALTH_SPEC_PATH} must test source-only runtime boundary.`);
}
if (!contractsSpecSource.includes('legacyAnalyticsCompatibilityPreserved')) {
  errors.push(`${CONTRACTS_SPEC_PATH} must test compatibility decisions.`);
}

for (const command of REQUIRED_COMPATIBILITY_COMMANDS) {
  if (!contractsSource.includes(command)) {
    errors.push(`${CONTRACTS_PATH} must include ${command}.`);
  }
}

for (const filePath of changedFiles()) {
  if (!isAllowedChangedFile(filePath)) {
    errors.push(`Unexpected changed file outside Phase 11C ownership: ${filePath}`);
  }
  if (FORBIDDEN_CHANGED_PREFIXES.some((prefix) => filePath.startsWith(prefix))) {
    errors.push(`Forbidden Phase 11C changed surface: ${filePath}`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11C LPR service package skeleton failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11C LPR service package skeleton passed.');
