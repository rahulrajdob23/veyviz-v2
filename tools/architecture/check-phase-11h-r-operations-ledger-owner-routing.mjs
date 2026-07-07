#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-r-operations-ledger-owner-routing.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-r-operations-ledger-owner-routing.md';

const API_GATEWAY_SERVICE =
  'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts';
const API_GATEWAY_SERVICE_SPEC =
  'services/api-gateway/src/api/operations-ledger/operations-ledger.service.spec.ts';
const OWNER_SERVICE = 'services/operations-ledger/src/operations-ledger.service.ts';
const OWNER_CONTROLLER = 'services/operations-ledger/src/operations-ledger-command.controller.ts';
const ANALYTICS_COMPATIBILITY =
  'services/analytics/src/domains/operations-ledger/operations-ledger.controller.ts';

const REQUIRED_VALUES = {
  phase: '11H-R',
  objective: 'operations-ledger-owner-service-routing-with-analytics-compatibility',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  apiGatewayOperationsLedgerTargetsOwnerService: true,
  apiGatewayOwnerServiceDefaultHost: 'operations-ledger-service',
  apiGatewayOwnerServiceDefaultPort: 7001,
  apiGatewayAnalyticsFallbackPreserved: true,
  operationsLedgerOwnerServiceCompatibilityForwarding: true,
  operationsLedgerFullCommandSurfaceForwarded: true,
  writeBehaviorPreservedThroughCompatibility: true,
  operationsLedgerTrafficSwitchedInSource: true,
  operationsLedgerTrafficSwitchedLive: false,
  operationsLedgerPrivateDbRuntimeOwnership: false,
  operationsLedgerDataMigrationPerformed: false,
  operationsLedgerOutboxImplemented: false,
  analyticsCompatibilityPreserved: true,
  legacyAnalyticsLedgerCodeDeleted: false,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_BLOCKERS = [
  'operations-ledger live image/deployment rollout must deploy the owner-service routing source change before runtime traffic is proven',
  'operations-ledger private DB runtime ownership is still pending; current owner-service command handling forwards to analytics compatibility',
  'operations-ledger data migration from analytics-owned storage to veyviz_operations_ledger is not performed',
  'operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending',
];

const REQUIRED_VALIDATIONS = [
  'pnpm --filter @veyviz/api-gateway exec jest src/api/operations-ledger/operations-ledger.service.spec.ts --runInBand',
  'pnpm --filter @veyviz/operations-ledger run test',
  'pnpm --filter @veyviz/api-gateway run build',
  'pnpm --filter @veyviz/operations-ledger run build',
  'node --test tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.test.mjs',
  'node tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.mjs',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const FORBIDDEN_FRAGMENTS = [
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

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 11H-R file: ${path}`);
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

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(path, source) {
  for (const fragment of FORBIDDEN_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${path} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const apiGatewaySource = readRequired(API_GATEWAY_SERVICE);
const apiGatewaySpecSource = readRequired(API_GATEWAY_SERVICE_SPEC);
const ownerServiceSource = readRequired(OWNER_SERVICE);
const ownerControllerSource = readRequired(OWNER_CONTROLLER);
const analyticsCompatibilitySource = readRequired(ANALYTICS_COMPATIBILITY);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

for (const fragment of [
  'OPERATIONS_LEDGER_SERVICE_HOST',
  'OPERATIONS_LEDGER_HOST',
  'ANALYTICS_SERVICE_HOST',
  'operations-ledger-service',
  'defaultPort: 7001',
]) {
  if (!apiGatewaySource.includes(fragment)) {
    errors.push(`${API_GATEWAY_SERVICE} must include ${fragment}.`);
  }
}

if (!apiGatewaySpecSource.includes('targets the operations-ledger owner service')) {
  errors.push(`${API_GATEWAY_SERVICE_SPEC} must cover owner-service targeting.`);
}

for (const fragment of [
  'ANALYTICS_SERVICE_HOST',
  'ClientProxyFactory.create',
  'firstValueFrom',
  'analyticsCompatibilityClient.send',
]) {
  if (!ownerServiceSource.includes(fragment)) {
    errors.push(`${OWNER_SERVICE} must include ${fragment}.`);
  }
}

if (ownerControllerSource.includes('rejectWrite(')) {
  errors.push(
    `${OWNER_CONTROLLER} must not reject migrated write commands during compatibility forwarding.`,
  );
}

for (const command of [
  'operations.ledger.events.review',
  'operations.ledger.exceptions.decision',
  'operations.ledger.rule_instances.create',
  'operations.ledger.contexts.create',
  'operations.ledger.camera_capabilities.update',
  'operations.ledger.reports.create',
]) {
  if (!ownerControllerSource.includes(`delegate('${command}'`)) {
    errors.push(`${OWNER_CONTROLLER} must delegate ${command}.`);
  }
  if (!analyticsCompatibilitySource.includes(command)) {
    errors.push(`${ANALYTICS_COMPATIBILITY} must preserve ${command}.`);
  }
}

for (const fragment of [
  'Phase 11H-R Operations-Ledger Owner Routing',
  '`apiGatewayOperationsLedgerTargetsOwnerService=true`',
  '`operationsLedgerTrafficSwitchedLive=false`',
  '`operationsLedgerPrivateDbRuntimeOwnership=false`',
  '`productionReady=false`',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H-R operations-ledger owner routing check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H-R operations-ledger owner routing check passed.');
