#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11h-operations-ledger-direct-extraction.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11h-operations-ledger-direct-extraction.md';

const REQUIRED_VALUES = {
  phase: '11H',
  liveMutationPerformed: true,
  operationsLedgerServiceCreated: true,
  operationsLedgerPrivateDbCreated: true,
  operationsLedgerDbUserCreated: true,
  operationsLedgerDeploymentReady: true,
  operationsLedgerTrafficSwitched: true,
  analyticsCompatibilityPreserved: true,
  ledgerDataMigrationPerformed: true,
  tenantAuthPreserved: true,
  ledgerRouteSmokeStatus: 'pass',
  legacyAnalyticsLedgerCodeDeleted: false,
  productionReady: false,
  operationsLedgerServiceType: 'ClusterIP',
  operationsLedgerTcpPortExposed: true,
  apiGatewayDeploymentPatched: true,
  apiGatewayRolloutReady: true,
  operationsLedgerRolloutReady: true,
  operationsLedgerPrivateDbName: 'veyviz_operations_ledger',
  operationsLedgerDbUserName: 'veyviz_operations_ledger_app',
  kubernetesSecretCreated: true,
  gcpSecretManagerVersionsEnabled: true,
  internalServiceTokenMountedFromExistingSecret: true,
  secretValuesPrinted: false,
  secretValuesCommitted: false,
  rawTenantPayloadsCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-11h-operations-ledger-direct-extraction.test.mjs',
  'node tools/architecture/check-phase-11h-operations-ledger-direct-extraction.mjs',
  'pnpm --filter @veyviz/operations-ledger run build',
  'pnpm --filter @veyviz/operations-ledger run test -- --runInBand',
  'pnpm --filter @veyviz/analytics run build',
  'pnpm --filter @veyviz/api-gateway run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11H Operations Ledger Direct Extraction',
  'Operations Ledger service created',
  'Operations Ledger private DB created',
  'Operations Ledger DB user created',
  'Operations Ledger traffic switched',
  'Analytics compatibility preserved',
  'Ledger route smoke status',
  'productionReady=false',
  'No auth bypass was added.',
  'No tenant shortcut was added.',
  'No secret values were printed or committed.',
  'Rollback',
];

const REQUIRED_DEEP_REASON_CODES = [
  'operations-ledger-runtime-loaded',
  'operations-ledger-private-db-config-present',
  'operations-ledger-traffic-switched-to-owner-service',
  'analytics-compatibility-command-names-preserved',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://:',
  'rediss://:',
  'password=',
  'token=',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'private_key',
  'client_secret',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11H file: ${filePath}`);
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

function requireExactValues(artifact) {
  if (!artifact) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireLiveEvidence(artifact) {
  const health = artifact?.liveEvidence?.operationsLedgerHealth;
  for (const [key, expected] of [
    ['live', 'pass'],
    ['ready', 'pass'],
    ['deep', 'pass'],
  ]) {
    if (health?.[key] !== expected) {
      errors.push(`liveEvidence.operationsLedgerHealth.${key} must be ${expected}.`);
    }
  }
  for (const code of REQUIRED_DEEP_REASON_CODES) {
    if (!health?.deepReasonCodes?.includes(code)) {
      errors.push(`liveEvidence.operationsLedgerHealth.deepReasonCodes must include ${code}.`);
    }
  }

  const commandSmoke = artifact?.liveEvidence?.internalCommandSmoke;
  if (commandSmoke?.status !== 'pass') {
    errors.push('liveEvidence.internalCommandSmoke.status must be pass.');
  }
  if (commandSmoke?.command !== 'operations.ledger.evidence_health') {
    errors.push(
      'liveEvidence.internalCommandSmoke.command must be operations.ledger.evidence_health.',
    );
  }

  const publicSmoke = artifact?.liveEvidence?.publicAuthBoundarySmoke;
  if (publicSmoke?.statusCode !== 401) {
    errors.push('liveEvidence.publicAuthBoundarySmoke.statusCode must be 401.');
  }
  if (publicSmoke?.contentType !== 'application/problem+json') {
    errors.push(
      'liveEvidence.publicAuthBoundarySmoke.contentType must be application/problem+json.',
    );
  }
}

function requireMigrationSummary(artifact) {
  const migration = artifact?.migrationSummary;
  if (migration?.privateDbCreated !== true) {
    errors.push('migrationSummary.privateDbCreated must be true.');
  }
  if (migration?.leastPrivilegeUserCreated !== true) {
    errors.push('migrationSummary.leastPrivilegeUserCreated must be true.');
  }
  if (migration?.kubernetesSecretCreated !== true) {
    errors.push('migrationSummary.kubernetesSecretCreated must be true.');
  }
  if (migration?.serviceBootstrapConfigApplied !== true) {
    errors.push('migrationSummary.serviceBootstrapConfigApplied must be true.');
  }
  if (migration?.customerDataPresent !== false) {
    errors.push('migrationSummary.customerDataPresent must be false.');
  }
  if (migration?.customerLedgerPayloadMigrationPerformed !== false) {
    errors.push('migrationSummary.customerLedgerPayloadMigrationPerformed must be false.');
  }
}

function requireRollback(artifact) {
  const commands = artifact?.rollbackCommands;
  if (!Array.isArray(commands) || commands.length === 0) {
    errors.push(
      'rollbackCommands must include api-gateway and operations-ledger rollback commands.',
    );
    return;
  }
  for (const expected of [
    'kubectl rollout undo deployment/api-gateway -n veyviz-qa',
    'kubectl rollout undo deployment/operations-ledger-service -n veyviz-qa',
    'kubectl delete deployment/operations-ledger-service service/operations-ledger-service -n veyviz-qa --ignore-not-found',
  ]) {
    if (!commands.includes(expected)) errors.push(`rollbackCommands must include: ${expected}`);
  }
}

function requireValidationCommands(artifact) {
  const commands = artifact?.validationCommands;
  if (!Array.isArray(commands)) {
    errors.push('validationCommands must be an array.');
    return;
  }
  for (const expected of REQUIRED_VALIDATION_COMMANDS) {
    if (!commands.includes(expected)) errors.push(`validationCommands must include: ${expected}`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireExactValues(artifact);
requireLiveEvidence(artifact);
requireMigrationSummary(artifact);
requireRollback(artifact);
requireValidationCommands(artifact);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11H operations-ledger direct extraction check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11H operations-ledger direct extraction check passed.');
