#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8m-x-preonboarding-backup-restore-dr-execution.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-8m-x-preonboarding-backup-restore-dr-execution.md';

const REQUIRED_VALUES = {
  phase: '8M-X',
  objective: 'preonboarding-backup-restore-dr-execution',
  clientDataPresent: false,
  preOnboardingProductionCandidate: true,
  liveMutationPerformed: true,
  backupExecuted: true,
  restoreExecuted: true,
  restoreTargetDisposable: true,
  restoreTargetType: 'disposable-db',
  restoreTargetDeletedOrRetainedWithReason: true,
  reportsDbRecoveryValidated: true,
  recordingsDbRecoveryValidated: true,
  recordingsLeastPrivilegeUserDurabilityValidated: true,
  qaMongoEmptyDirRiskResolvedOrExplicitlyAccepted: true,
  serviceHealthAfterRestoreValidated: true,
  rollbackOrRebuildProcedureValidated: true,
  secretValuesPrinted: false,
  secretValuesCommitted: false,
  rawBackupDataCommitted: false,
  tenantPayloadsCommitted: false,
  destructiveCommandsScopedToDisposableTargets: true,
  dropLiveDatabaseExecuted: false,
  deleteMainNamespaceExecuted: false,
  productionReady: false,
};

const REQUIRED_RESTORE_DBS = [
  'veyviz_reports_restore_smoke',
  'veyviz_recordings_restore_smoke',
];

const REQUIRED_SOURCE_DBS = ['veyviz_reports', 'veyviz_recordings_health'];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8m-x-preonboarding-backup-restore-dr-execution.test.mjs',
  'node tools/architecture/check-phase-8m-x-preonboarding-backup-restore-dr-execution.mjs',
  'node --test tools/architecture/check-phase-8m-backup-restore-dr-validation-packet.test.mjs',
  'node tools/architecture/check-phase-8m-backup-restore-dr-validation-packet.mjs',
  'node --test tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.test.mjs',
  'node tools/architecture/check-phase-8l-load-soak-baseline-execution-packet.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'pnpm run contracts:guardrails',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8M-X',
  'objective',
  'execution status',
  'scope and safety boundary',
  'cluster discovery',
  'backup execution',
  'restore execution',
  'restore validation',
  'recordings least-privilege user durability',
  'QA Mongo emptyDir risk',
  'service health after restore',
  'rollback and rebuild procedure',
  'destructive command scope',
  'what was not changed',
  'production readiness',
  'rollback note',
  'audit criteria',
  'Production readiness remains false.',
  'No live DB name was dropped.',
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
    errors.push(`Missing required Phase 8M-X file: ${filePath}`);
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

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) errors.push(`${key} missing ${expected}.`);
  }
}

function requireRestoreEvidence(result) {
  const evidence = result?.backupRestoreEvidence;
  if (!evidence) {
    errors.push('backupRestoreEvidence is required.');
    return;
  }
  requireArrayIncludes(evidence, 'sourceDatabases', REQUIRED_SOURCE_DBS);
  requireArrayIncludes(evidence, 'restoreDatabases', REQUIRED_RESTORE_DBS);
  if (evidence.restoreSmokeDbsDropped !== true) {
    errors.push('backupRestoreEvidence.restoreSmokeDbsDropped must be true.');
  }
  if (!Array.isArray(evidence.remainingRestoreSmokeDbs) || evidence.remainingRestoreSmokeDbs.length !== 0) {
    errors.push('backupRestoreEvidence.remainingRestoreSmokeDbs must be empty.');
  }
  for (const dbName of REQUIRED_RESTORE_DBS) {
    const collections = evidence.restoredCollectionCounts?.[dbName];
    if (!Array.isArray(collections) || collections.length === 0) {
      errors.push(`restoredCollectionCounts.${dbName} must contain collection count summaries.`);
      continue;
    }
    for (const item of collections) {
      if (typeof item.collection !== 'string' || typeof item.count !== 'number') {
        errors.push(`restoredCollectionCounts.${dbName} entries must include collection and count.`);
      }
    }
  }
  const summary = evidence.backupArchiveSummaryOnly;
  if (!summary || typeof summary.reportsArchiveBytes !== 'number' || typeof summary.recordingsArchiveBytes !== 'number') {
    errors.push('backupArchiveSummaryOnly must include numeric archive size summaries.');
  }
}

function requireRecordingsUserEvidence(result) {
  const evidence = result?.recordingsLeastPrivilegeUserEvidence;
  if (!evidence) {
    errors.push('recordingsLeastPrivilegeUserEvidence is required.');
    return;
  }
  const requiredTrue = [
    'nonCustomerQaUserRecreated',
    'recreatedFromExistingKubernetesSecretRefs',
    'temporaryValidationPodsDeleted',
  ];
  for (const key of requiredTrue) {
    if (evidence[key] !== true) errors.push(`recordingsLeastPrivilegeUserEvidence.${key} must be true.`);
  }
  if (evidence.recordingsAppUserReadOnlyAuth !== 'pass') {
    errors.push('recordingsLeastPrivilegeUserEvidence.recordingsAppUserReadOnlyAuth must be pass.');
  }
}

function requireHealthEvidence(result) {
  const health = result?.serviceHealthAfterRestore;
  if (!health) {
    errors.push('serviceHealthAfterRestore is required.');
    return;
  }
  for (const service of ['reports', 'recordings']) {
    if (health[service]?.liveStatus !== 'pass') errors.push(`${service}.liveStatus must be pass.`);
    if (health[service]?.readyStatus !== 'pass') errors.push(`${service}.readyStatus must be pass.`);
  }
  if (health.reports?.deepStatus !== 'pass') errors.push('reports.deepStatus must be pass.');
  if (!['pass', 'warn'].includes(health.recordings?.deepStatus)) {
    errors.push('recordings.deepStatus must be pass or warn.');
  }
  if (health.qaCoreNatsReports?.status !== 'ready') {
    errors.push('qaCoreNatsReports.status must be ready.');
  }
}

function requireForbiddenActionsAvoided(result) {
  const avoided = result?.forbiddenActionsAvoided;
  if (!avoided) {
    errors.push('forbiddenActionsAvoided is required.');
    return;
  }
  for (const [key, value] of Object.entries(avoided)) {
    if (value !== false) errors.push(`forbiddenActionsAvoided.${key} must be false.`);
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
requireRestoreEvidence(result);
requireRecordingsUserEvidence(result);
requireHealthEvidence(result);
requireForbiddenActionsAvoided(result);
requireArrayIncludes(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error(
    ['Phase 8M-X preonboarding backup restore DR execution check failed:', ...errors].join(
      '\n- ',
    ),
  );
  process.exit(1);
}

console.log('Phase 8M-X preonboarding backup restore DR execution check passed.');
