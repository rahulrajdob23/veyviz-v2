#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-s-operations-ledger-source-owner-package.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-s-operations-ledger-source-owner-package.md';
const PACKAGE_PATH = 'services/operations-ledger/package.json';
const CONTRACT_PATH =
  'services/operations-ledger/src/contracts/operations-ledger-command-contracts.ts';
const CONTROLLER_PATH = 'services/operations-ledger/src/operations-ledger-command.controller.ts';
const HEALTH_PATH = 'services/operations-ledger/src/operations-ledger-health.controller.ts';
const MONGO_PATH = 'services/operations-ledger/src/config/operations-ledger-mongo.module.ts';
const MAIN_PATH = 'services/operations-ledger/src/main.ts';
const ANALYTICS_COMPATIBILITY_PATH =
  'services/analytics/src/domains/operations-ledger/operations-ledger.controller.ts';

const REQUIRED_VALUES = {
  phase: '11H-S',
  objective: 'operations-ledger-source-owner-package-foundation',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  operationsLedgerServicePackageCreated: true,
  operationsLedgerOwnerService: '@veyviz/operations-ledger',
  operationsLedgerPrivateDbTargetDeclared: true,
  operationsLedgerPrivateDbTarget: 'veyviz_operations_ledger',
  operationsLedgerCommandSurfaceDeclared: true,
  operationsLedgerCommandCount: 19,
  operationsLedgerHealthImplemented: true,
  operationsLedgerTcpBootstrapImplemented: true,
  operationsLedgerHttpHealthBootstrapImplemented: true,
  operationsLedgerTrafficSwitched: false,
  operationsLedgerDataMigrationPerformed: false,
  analyticsCompatibilityPreserved: true,
  legacyAnalyticsLedgerCodeDeleted: false,
  writeCommandsRejectedUntilTrafficSwitch: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_COMMANDS = [
  'operations.ledger.events',
  'operations.ledger.events.review',
  'operations.ledger.exceptions.get',
  'operations.ledger.exceptions.decision',
  'operations.ledger.areas',
  'operations.ledger.rules',
  'operations.ledger.rule_templates',
  'operations.ledger.rule_instances.create',
  'operations.ledger.rule_instances.update',
  'operations.ledger.contexts',
  'operations.ledger.contexts.create',
  'operations.ledger.contexts.update',
  'operations.ledger.camera_capabilities',
  'operations.ledger.evidence_health',
  'operations.ledger.camera_capabilities.update',
  'operations.ledger.area_camera_mappings',
  'operations.ledger.report_data',
  'operations.ledger.reports.create',
  'operations.ledger.reports.get',
];

const REQUIRED_BLOCKERS = [
  'operations-ledger API Gateway/internal RPC traffic is still served through analytics compatibility',
  'operations-ledger private DB runtime ownership and data migration proof are not complete',
  'operations-ledger live image/deployment reconciliation must use the new source package before extraction is complete',
  'operations-ledger rollback/data recovery evidence is pending',
];

const REQUIRED_VALIDATIONS = [
  'pnpm install --no-frozen-lockfile',
  'pnpm --filter @veyviz/operations-ledger run build',
  'pnpm --filter @veyviz/operations-ledger run test',
  'node --test tools/architecture/check-phase-11h-s-operations-ledger-source-owner-package.test.mjs',
  'node tools/architecture/check-phase-11h-s-operations-ledger-source-owner-package.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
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
  '.eyJ',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11H-S file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const packageSource = readRequired(PACKAGE_PATH);
const contractSource = readRequired(CONTRACT_PATH);
const controllerSource = readRequired(CONTROLLER_PATH);
const healthSource = readRequired(HEALTH_PATH);
const mongoSource = readRequired(MONGO_PATH);
const mainSource = readRequired(MAIN_PATH);
const analyticsCompatibilitySource = readRequired(ANALYTICS_COMPATIBILITY_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

if (!packageSource.includes('"name": "@veyviz/operations-ledger"')) {
  errors.push(`${PACKAGE_PATH} must define @veyviz/operations-ledger.`);
}
for (const command of REQUIRED_COMMANDS) {
  if (!contractSource.includes(command)) errors.push(`${CONTRACT_PATH} must include ${command}.`);
  if (!controllerSource.includes(command))
    errors.push(`${CONTROLLER_PATH} must handle ${command}.`);
  if (!analyticsCompatibilitySource.includes(command)) {
    errors.push(`${ANALYTICS_COMPATIBILITY_PATH} must preserve ${command}.`);
  }
}
if (!mongoSource.includes('veyviz_operations_ledger')) {
  errors.push(`${MONGO_PATH} must declare veyviz_operations_ledger.`);
}
if (
  !mongoSource.includes('OPERATIONS_LEDGER_MONGO_URI_FILE') ||
  !mongoSource.includes('OPERATIONS_LEDGER_DB_URL_FILE')
) {
  errors.push(`${MONGO_PATH} must prefer file-based operations-ledger DB secrets.`);
}
if (!healthSource.includes("serviceId: 'operations-ledger'")) {
  errors.push(`${HEALTH_PATH} must return operations-ledger serviceId.`);
}
if (!healthSource.includes('traffic-switch-and-data-migration-not-proven')) {
  errors.push(`${HEALTH_PATH} must keep traffic/data migration unproven.`);
}
if (!mainSource.includes('Transport.TCP') || !mainSource.includes('app.listen')) {
  errors.push(`${MAIN_PATH} must bootstrap TCP and HTTP health surfaces.`);
}
for (const fragment of [
  'Phase 11H-S Operations-Ledger Source Owner Package',
  '`operationsLedgerServicePackageCreated=true`',
  '`operationsLedgerTrafficSwitched=false`',
  '`operationsLedgerDataMigrationPerformed=false`',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-S operations-ledger source owner package check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-S operations-ledger source owner package check passed.');
