#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8m-backup-restore-dr-validation-packet.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8m-backup-restore-dr-validation-packet.md';

const REQUIRED_VALUES = {
  phase: '8M',
  objective: 'backup-restore-and-dr-validation-packet',
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  dbMutationPerformed: false,
  backupRestoreExecuted: false,
  drValidationExecuted: false,
  executionBlocker: 'approved disposable backup/restore target unavailable',
  executionRequiresSeparateApproval: true,
  disposableRestoreTargetAvailable: false,
  productionTargetExplicitlyForbidden: true,
  backupPlanDefined: true,
  restorePlanDefined: true,
  drPlanDefined: true,
  rollbackPlanDefined: true,
  serviceDbBoundariesDocumented: true,
  reportsDbRecoveryIncluded: true,
  recordingsDbRecoveryIncluded: true,
  sharedMongoRiskDocumented: true,
  recordingsLeastPrivilegeResidualRiskDocumented: true,
  qaMongoEmptyDirRiskDocumented: true,
  natsPilotRecoveryDecisionDocumented: true,
  secretRotationRequiredForRestore: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawBackupDataCommitted: false,
  tenantPayloadsCommitted: false,
  destructiveCommandsExecuted: false,
  dropDatabaseExecuted: false,
  deleteNamespaceExecuted: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_ARTIFACTS = [
  'backup command dry-run or plan',
  'restore target isolation proof',
  'restore health proof',
  'tenant-negative check after restore',
  'rollback proof',
  'DR runbook',
];

const REQUIRED_BLOCKED_UNTIL = [
  'approved disposable restore target',
  'approved backup source',
  'approved non-production credentials path',
  'approved rollback command',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8m-backup-restore-dr-validation-packet.test.mjs',
  'node tools/architecture/check-phase-8m-backup-restore-dr-validation-packet.mjs',
  'node --test tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.test.mjs',
  'node tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.mjs',
  'node --test tools/architecture/check-phase-8k-tenant-negative-auth-regression-packet.test.mjs',
  'node tools/architecture/check-phase-8k-tenant-negative-auth-regression-packet.mjs',
  'node --test tools/architecture/check-phase-8j-product-wide-non-mutating-e2e-readiness.test.mjs',
  'node tools/architecture/check-phase-8j-product-wide-non-mutating-e2e-readiness.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'pnpm run contracts:guardrails',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8M',
  'objective',
  'execution status',
  'backup plan',
  'restore plan',
  'DR plan',
  'rollback plan',
  'service DB boundaries',
  'reports DB recovery',
  'recordings DB recovery',
  'shared Mongo risk',
  'QA Mongo emptyDir risk',
  'recordings least-privilege residual risk',
  'NATS pilot recovery decision',
  'forbidden destructive commands',
  'blocked execution reason',
  'what was not changed',
  'required remediation to execute',
  'audit criteria',
  'No backup/restore success is claimed until a disposable restore target exists.',
  'No production backup or restore target is approved by Phase 8M.',
  'No drop/delete/destructive command is approved.',
  'Production readiness remains false.',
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
  'nats://',
  'NATS_URL=',
  'Bearer ',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8M file: ${filePath}`);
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

function requireExactValues(result) {
  if (!result) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (result[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireExecution(result) {
  if (!result) return;
  if (!['blocked', 'pass', 'partial', 'fail'].includes(result.executionStatus)) {
    errors.push('executionStatus must be blocked, pass, partial, or fail.');
  }
  if (result.executionStatus === 'blocked') {
    if (!result.executionBlocker) errors.push('executionBlocker is required when blocked.');
    if (result.executionBlocker !== 'approved disposable backup/restore target unavailable') {
      errors.push(
        'executionBlocker must record approved disposable backup/restore target unavailable.',
      );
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

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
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
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExecution(result);
requireExactArray(result, 'validationArtifactsPlanned', REQUIRED_VALIDATION_ARTIFACTS);
requireExactArray(result, 'blockedUntil', REQUIRED_BLOCKED_UNTIL);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error(
    ['Phase 8M backup restore DR validation packet check failed:', ...errors].join('\n- '),
  );
  process.exit(1);
}

console.log('Phase 8M backup restore DR validation packet check passed.');
