#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12r-legal-data-recovery-rehearsal.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12r-legal-data-recovery-rehearsal.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof',
  liveProofPassed: true,
  terraformBacked: true,
  helmBacked: true,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-convergence-step',
  phase: '12R-Legal-Recovery',
  objective: 'legal-data-recovery-rehearsal',
  domain: 'hub.veyviz.com',
  liveMutationPerformed: true,
  dbMutationPerformed: true,
  legalDataRecoveryRehearsed: true,
  legalRecoveryMode: 'live-synthetic-data-recovery-proof',
  legalRecoveryPrivateDb: 'veyviz_legal',
  legalRecoveryTable: 'legal_acceptances',
  legalRecoverySyntheticTenantId: 'phase-12r-legal-recovery-proof',
  legalRecoverySyntheticPrincipalId: 'phase-12r-synthetic-principal',
  legalRecoveryPayloadStoredAsDigestOnly: true,
  legalRecoveryPayloadDigest: 'ce1276d9e11e92c353cbe87f65aa616b77a4c69e3cdb1d2b49297a192067bfcd',
  legalRecoveryBaselineSyntheticRows: 0,
  legalRecoverySyntheticInserted: true,
  legalRecoverySnapshotCaptured: true,
  legalRecoveryDeleteVerified: true,
  legalRecoveryRestored: true,
  legalRecoveryRestoredRows: 1,
  legalRecoveryRestoredDigestVerified: true,
  legalRecoveryCleanupPerformed: true,
  legalPostRecoverySyntheticRows: 0,
  legalPostRecoveryStatus: 'pass-zero-row-cleanup',
  legalRollbackRehearsed: false,
  legalTrafficSwitchRuntimeProofCarriedForward: true,
  topologyCompatibilityPreserved: true,
  tenantAuthPreserved: true,
  helmAppliedStateReconciled: false,
  terraformAppliedStateReconciled: false,
  secretValuesPrinted: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  privateKeysCommitted: false,
  rawTenantPayloadsRead: false,
  rawTenantPayloadsCommitted: false,
  dbConnectionStringPrinted: false,
  productionReady: false,
};

const REQUIRED_BLOCKERS = [
  'legal deployment rollback rehearsal remains pending',
  'legal Terraform/Helm applied-state reconciliation remains pending because live recovery proof used direct runtime commands',
];
const REQUIRED_VALIDATIONS = [
  'node --test tools/architecture/check-phase-12r-legal-data-recovery-rehearsal.test.mjs',
  'node tools/architecture/check-phase-12r-legal-data-recovery-rehearsal.mjs',
  'node tools/architecture/check-phase-12r-legal-opsledger-migration-rollback-proof.mjs',
  'node tools/architecture/check-phase-12g-direct-legal-traffic-switch.mjs',
  'pnpm --filter @veyviz/legal run build',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];
const REPORT_FRAGMENTS = [
  'Phase 12R Legal Data Recovery Rehearsal',
  '`statusClass=runtime-proof`',
  '`legalDataRecoveryRehearsed=true`',
  '`legalRecoveryPayloadStoredAsDigestOnly=true`',
  '`legalRecoveryRestoredDigestVerified=true`',
  '`legalPostRecoverySyntheticRows=0`',
  '`legalPostRecoveryStatus=pass-zero-row-cleanup`',
  '`productionReady=false`',
  'No raw tenant payload was read or committed.',
];
const FORBIDDEN_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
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
  'console.log',
];

const errors = [];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required Phase 12R legal recovery file: ${path}`);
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
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(artifact.remainingBlockers, REQUIRED_BLOCKERS, 'remainingBlockers');
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
}

for (const fragment of REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12R legal data recovery rehearsal check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12R legal data recovery rehearsal check passed.');
