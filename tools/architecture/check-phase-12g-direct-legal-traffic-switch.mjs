#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12g-direct-legal-traffic-switch.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12g-direct-legal-traffic-switch.md';

const REQUIRED_VALUES = {
  statusClass: 'runtime-proof-migration-rollback-blocked',
  liveProofPassed: true,
  terraformBacked: false,
  helmBacked: false,
  manualDriftRemaining: true,
  durableBackportRequired: true,
  liveMutationType: 'diagnostic-convergence-step',
  phase: '12G',
  liveMutationPerformed: true,
  legalTrafficSwitched: true,
  legalServiceTargetUsed: true,
  legalPrivateDbUsed: true,
  topologyCompatibilityPreserved: true,
  topologyLegalCodeDeleted: false,
  legalSchemaMigrationPerformed: true,
  defaultLegalDocumentsSeeded: true,
  legalDataMigrationPerformed: false,
  legalDataMigrationStatus: 'not-proven-no-customer-data-assumed',
  legalRollbackRehearsed: false,
  legalDataRecoveryRehearsed: false,
  legalRollbackOwner: 'Stream B legal data owner',
  policyAuditBehaviorPreserved: true,
  tenantAuthPreserved: true,
  legalRouteSmokeStatus: 'pass',
  legalHealthLive: 'pass',
  legalHealthReady: 'pass',
  legalHealthDeep: 'pass',
  topologyRolloutReady: true,
  apiGatewayDeploymentPatched: true,
  apiGatewayRolloutReady: true,
  legalDeploymentPatched: true,
  legalRolloutReady: true,
  legalServiceType: 'ClusterIP',
  legalTcpPortExposed: true,
  internalServiceTokenMountedFromExistingSecret: true,
  secretValuesPrinted: false,
  secretValuesCommitted: false,
  rawTenantPayloadsCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-12g-direct-legal-traffic-switch.test.mjs',
  'node tools/architecture/check-phase-12g-direct-legal-traffic-switch.mjs',
  'pnpm --filter @veyviz/legal run build',
  'pnpm --filter @veyviz/legal run test -- --runInBand',
  'pnpm --filter @veyviz/topology run build',
  'pnpm --filter @veyviz/api-gateway run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12G Direct Legal Traffic Switch',
  'runtime-proof-migration-rollback-blocked',
  'Terraform backed',
  'Helm backed',
  'Durable backport required',
  'Legal traffic switched',
  'Legal service target used',
  'Legal private DB used',
  'Topology compatibility preserved',
  'Legal schema migration performed',
  'Default legal documents seeded',
  'Legal customer-data migration performed',
  'Legal rollback rehearsed',
  'Public legal route smoke',
  'Legal health deep',
  'productionReady=false',
  'No auth bypass was added.',
  'No tenant shortcut was added.',
  'No secret values were printed or committed.',
  'Rollback',
];

const REQUIRED_DEEP_REASON_CODES = [
  'legal-runtime-package-loaded',
  'legal-runtime-package-integrated',
  'legal-private-db-config-present',
  'topology-legal-command-names-preserved',
  'policy-audit-dependency-preserved',
  'legal-traffic-switched-to-legal-service',
];

const REQUIRED_SOURCE_FRAGMENTS = [
  [
    'services/legal/src/migration-rollback-proof.ts',
    'pre-onboarding-non-destructive',
    'schemaMigrationPerformed: true',
    'defaultLegalDocumentsSeeded: true',
    'customerDataMigrationPerformed: false',
    'customerDataPresentAssumed: false',
    'rollbackRehearsalPerformed: false',
    'dataRecoveryRehearsalPerformed: false',
    'destructiveCommandsAllowed: false',
    'requiresExplicitOperatorApproval: true',
    'productionReady: false',
    'post-migration parity through legal-service APIs',
  ],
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
    errors.push(`Missing required Phase 12G file: ${filePath}`);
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
  const legalRoute = artifact?.liveEvidence?.publicLegalCurrentRoute;
  if (legalRoute?.statusCode !== 200) {
    errors.push('liveEvidence.publicLegalCurrentRoute.statusCode must be 200.');
  }
  const health = artifact?.liveEvidence?.legalHealth;
  for (const [key, expected] of [
    ['live', 'pass'],
    ['ready', 'pass'],
    ['deep', 'pass'],
  ]) {
    if (health?.[key] !== expected)
      errors.push(`liveEvidence.legalHealth.${key} must be ${expected}.`);
  }
  for (const code of REQUIRED_DEEP_REASON_CODES) {
    if (!health?.deepReasonCodes?.includes(code)) {
      errors.push(`liveEvidence.legalHealth.deepReasonCodes must include ${code}.`);
    }
  }
}

function requireMigrationSummary(artifact) {
  const migration = artifact?.migrationSummary;
  if (migration?.schemaMigrationPerformed !== true) {
    errors.push('migrationSummary.schemaMigrationPerformed must be true.');
  }
  if (migration?.defaultLegalDocumentsSeeded !== true) {
    errors.push('migrationSummary.defaultLegalDocumentsSeeded must be true.');
  }
  if (artifact?.legalSchemaMigrationPerformed !== migration?.schemaMigrationPerformed) {
    errors.push(
      'legalSchemaMigrationPerformed must match migrationSummary.schemaMigrationPerformed.',
    );
  }
  if (artifact?.defaultLegalDocumentsSeeded !== migration?.defaultLegalDocumentsSeeded) {
    errors.push(
      'defaultLegalDocumentsSeeded must match migrationSummary.defaultLegalDocumentsSeeded.',
    );
  }
  if (migration?.customerLegalAcceptanceMigrationPerformed !== false) {
    errors.push('migrationSummary.customerLegalAcceptanceMigrationPerformed must be false.');
  }
  if (migration?.customerDataPresent !== false) {
    errors.push('migrationSummary.customerDataPresent must be false.');
  }
}

function requireRollback(artifact) {
  const commands = artifact?.rollbackCommands;
  if (!Array.isArray(commands) || commands.length === 0) {
    errors.push(
      'rollbackCommands must include legal, topology, and api-gateway rollback commands.',
    );
    return;
  }
  for (const expected of [
    'kubectl rollout undo deployment/legal-service -n veyviz-qa',
    'kubectl rollout undo deployment/topology-service -n veyviz-qa',
    'kubectl rollout undo deployment/api-gateway -n veyviz-qa',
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
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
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
for (const [filePath, ...fragments] of REQUIRED_SOURCE_FRAGMENTS) {
  requireFragments(filePath, readRequired(filePath), fragments);
}
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12G direct legal traffic switch check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12G direct legal traffic switch check passed.');
