#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11d-lpr-runtime-package-integration.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11d-lpr-runtime-package-integration.md';

const PACKAGE_PATH = 'services/lpr/package.json';
const MAIN_PATH = 'services/lpr/src/main.ts';
const MODULE_PATH = 'services/lpr/src/lpr.module.ts';
const HEALTH_PATH = 'services/lpr/src/health/lpr-health.controller.ts';
const RUNTIME_PATH = 'services/lpr/src/runtime/lpr-runtime-package-readiness.ts';
const RUNTIME_SPEC_PATH = 'services/lpr/src/runtime/lpr-runtime-package-readiness.spec.ts';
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
  'Phase 11D',
  'Objective',
  'Runtime Package Integration',
  'Legacy Analytics Compatibility',
  'No Traffic Switch, Deploy, DB, Redis, Or Production Change',
  'JetStream And CQRS',
  'Validation',
  'Residual Risks',
  'lprWorkspaceIntegrated=true',
  'lprBuildPasses=true',
  'lprTestsPass=true',
  'runtimeTrafficSwitched=false',
  'legacyAnalyticsCompatibilityPreserved=true',
  'dbMigrationPerformed=false',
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
  'artifacts/architecture/phase-11d-lpr-runtime-package-integration.json',
  'docs/architecture/phase-11d-lpr-runtime-package-integration.md',
  'tools/architecture/check-phase-11d-lpr-runtime-package-integration.mjs',
  'tools/architecture/check-phase-11d-lpr-runtime-package-integration.test.mjs',
  'package.json',
  'pnpm-lock.yaml',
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
    errors.push(`Missing required Phase 11D file: ${filePath}`);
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
  if (process.env.PHASE_11D_ENFORCE_OWNED_GIT !== '1') return [];
  const files = new Set();
  for (const gitArgs of [
    ['diff', '--name-only', 'origin/codex/gke-connector-machine-ingress...HEAD'],
    ['diff', '--name-only', 'HEAD'],
    ['diff', '--name-only', '--cached'],
    ['ls-files', '--others', '--exclude-standard'],
  ]) {
    const result = spawnSync('git', gitArgs, { encoding: 'utf8' });
    if (result.status !== 0) continue;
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
const runtimeSource = readRequiredFile(RUNTIME_PATH);
const runtimeSpecSource = readRequiredFile(RUNTIME_SPEC_PATH);
const contractsSource = readRequiredFile(CONTRACTS_PATH);
const healthSpecSource = readRequiredFile(HEALTH_SPEC_PATH);
const contractsSpecSource = readRequiredFile(CONTRACTS_SPEC_PATH);
const workspaceSource = readRequiredFile('pnpm-workspace.yaml');
const lockSource = readRequiredFile('pnpm-lock.yaml');

if (result) {
  requireExactValue(result, 'phase', '11D');
  requireExactValue(result, 'objective', 'lpr-runtime-package-integration');
  requireExactValue(result, 'owner', 'lpr-service');
  requireExactValue(result, 'lprWorkspaceIntegrated', true);
  requireExactValue(result, 'lprBuildPasses', true);
  requireExactValue(result, 'lprTestsPass', true);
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
  requireExactValue(result, 'runtimeReadinessFile', RUNTIME_PATH);
  requireExactValue(result, 'commandContractFile', CONTRACTS_PATH);
  requireArrayIncludes(
    result,
    'legacyAnalyticsCompatibilityCommands',
    REQUIRED_COMPATIBILITY_COMMANDS,
  );
  requireArrayIncludes(result, 'runtimePackageTests', [
    RUNTIME_SPEC_PATH,
    HEALTH_SPEC_PATH,
    CONTRACTS_SPEC_PATH,
  ]);
  requireArrayIncludes(result, 'runtimePackageIntegration', [
    'services/lpr is present in pnpm-workspace.yaml through the services/* workspace glob.',
    'services/lpr has an existing pnpm-lock.yaml importer entry for @veyviz/lpr.',
    'services/lpr/package.json exposes build and test scripts for the package.',
  ]);
  requireArrayIncludes(result, 'guardrails', [
    'No API Gateway route, adapter, client, module, or controller source was changed.',
    'No deployment manifest, Helm values, Kubernetes profile, Docker Compose profile, or production config was changed.',
    'No DB migration, schema authority, collection, seed, or data backfill was introduced.',
    'No Redis stream, consumer, publisher, ACL, or topic behavior was changed.',
    'No runtime traffic is switched to the LPR package.',
    'Legacy analytics.* command compatibility is preserved.',
    'JetStream and CQRS decisions remain deferred.',
  ]);
}

if (!workspaceSource.includes("'services/*'") && !workspaceSource.includes('"services/*"')) {
  errors.push('pnpm-workspace.yaml must include services/* workspace packages.');
}
if (!lockSource.includes('services/lpr:')) {
  errors.push('pnpm-lock.yaml must include the services/lpr importer entry.');
}
if (!packageSource.includes('"name": "@veyviz/lpr"')) {
  errors.push(`${PACKAGE_PATH} must declare @veyviz/lpr.`);
}
if (!packageSource.includes('"build": "nest build"')) {
  errors.push(`${PACKAGE_PATH} must expose a build script.`);
}
if (!packageSource.includes('"prebuild": "pnpm --filter @veyviz/contracts run build"')) {
  errors.push(`${PACKAGE_PATH} must build workspace contracts before build.`);
}
if (!packageSource.includes('"test": "jest"')) {
  errors.push(`${PACKAGE_PATH} must expose a test script.`);
}
if (!packageSource.includes('"pretest": "pnpm --filter @veyviz/contracts run build"')) {
  errors.push(`${PACKAGE_PATH} must build workspace contracts before test.`);
}
if (!mainSource.includes('bootstrapLprServiceSkeleton')) {
  errors.push(`${MAIN_PATH} must keep a bootstrap entry point.`);
}
if (!moduleSource.includes('controllers: [LprHealthController]')) {
  errors.push(`${MODULE_PATH} must register LprHealthController.`);
}
if (!healthSource.includes('runtimePackageReadinessCheck')) {
  errors.push(`${HEALTH_PATH} must consume runtimePackageReadinessCheck.`);
}
if (!runtimeSource.includes('LPR_RUNTIME_PACKAGE_INTEGRATION')) {
  errors.push(`${RUNTIME_PATH} must export LPR_RUNTIME_PACKAGE_INTEGRATION.`);
}
for (const fragment of [
  "phase: '11D'",
  'lprWorkspaceIntegrated: true',
  'lprBuildPasses: true',
  'lprTestsPass: true',
  'runtimeTrafficSwitched: false',
  'dbMigrationPerformed: false',
  "jetstreamDecision: 'deferred'",
  "cqrsDecision: 'deferred'",
  'productionReady: false',
]) {
  if (!runtimeSource.includes(fragment) && !contractsSource.includes(fragment)) {
    errors.push(`${RUNTIME_PATH} or ${CONTRACTS_PATH} must include ${fragment}.`);
  }
}
for (const file of [
  ['health controller', healthSource],
  ['runtime readiness', runtimeSource],
  ['contracts', contractsSource],
]) {
  if (file[1].includes('@MessagePattern')) {
    errors.push(`${file[0]} must not register runtime message handlers in Phase 11D.`);
  }
}
if (!runtimeSpecSource.includes('lprWorkspaceIntegrated')) {
  errors.push(`${RUNTIME_SPEC_PATH} must test workspace integration evidence.`);
}
if (!healthSpecSource.includes('lpr.runtime-package-integration')) {
  errors.push(`${HEALTH_SPEC_PATH} must test runtime package readiness wiring.`);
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
    errors.push(`Unexpected changed file outside Phase 11D ownership: ${filePath}`);
  }
  if (FORBIDDEN_CHANGED_PREFIXES.some((prefix) => filePath.startsWith(prefix))) {
    errors.push(`Forbidden Phase 11D changed surface: ${filePath}`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11D LPR runtime package integration failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11D LPR runtime package integration passed.');
