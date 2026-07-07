#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12h-policy-audit-service-extraction.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12h-policy-audit-service-extraction.md';

const REQUIRED_FILES = [
  'services/policy-audit/package.json',
  'services/policy-audit/src/main.ts',
  'services/policy-audit/src/policy-audit.module.ts',
  'services/policy-audit/src/policy-audit.controller.ts',
  'services/policy-audit/src/policy-audit-runtime.service.ts',
  'services/policy-audit/src/health/policy-audit-health.controller.ts',
  'services/policy-audit/src/contracts/policy-audit-command-contracts.ts',
  'services/topology/src/services/policy-audit.service.ts',
];

const REQUIRED_VALUES = {
  phase: '12H',
  objective: 'policy-audit-service-owner-boundary-private-db-and-runtime-switch',
  liveMutationPerformed: true,
  sourceMutationPerformed: true,
  policyAuditServiceCreated: true,
  policyAuditOwnerBoundaryCreated: true,
  policyAuditTcpHandlersImplemented: true,
  policyAuditPostgresPersistenceImplemented: true,
  topologyPolicyAuditSwitchAdapterImplemented: true,
  policyAuditTrafficSwitchReady: true,
  policyAuditPrivateDbTargetDefined: true,
  policyAuditPrivateDbName: 'veyviz_policy_audit',
  policyAuditDbUserName: 'veyviz_policy_audit_app',
  policyAuditNativeCommandsDocumented: true,
  topologyCompatibilityCommandsPreserved: true,
  hashChainAuditOwnershipDocumented: true,
  policyAuditPrivateDbCreated: true,
  policyAuditDbUserCreated: true,
  policyAuditDeploymentReady: true,
  policyAuditTrafficSwitched: true,
  topologyPolicyAuditCompatibilityPreserved: true,
  policyAuditDataMigrationPerformed: false,
  policyAuditHistoricalDataMigrationRequired: false,
  policyAuditSyntheticSmokePassed: true,
  policyAuditHealthLive: 'pass',
  policyAuditHealthReady: 'pass',
  policyAuditHealthDeep: 'pass',
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  secretValuesCommitted: false,
  rawTenantPayloadsCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  productionReady: false,
};

const REQUIRED_NATIVE_COMMANDS = [
  'policy-audit.record',
  'policy-audit.list',
  'policy-audit.list-by-action',
  'policy-audit.list-by-actions',
];

const REQUIRED_COMPATIBILITY_COMMANDS = ['iam.audit.record', 'iam.audit.list'];

const REQUIRED_REASON_CODES = [
  'policy-audit-runtime-package-loaded',
  'policy-audit-private-db-config-present',
  'policy-audit-traffic-switched-to-owner-service',
  'topology-iam-audit-command-names-preserved',
  'hash-chain-audit-fields-owned-by-policy-audit-contract',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-12h-policy-audit-service-extraction.test.mjs',
  'node tools/architecture/check-phase-12h-policy-audit-service-extraction.mjs',
  'pnpm --filter @veyviz/policy-audit run build',
  'pnpm --filter @veyviz/policy-audit run test -- --runInBand',
  'pnpm --filter @veyviz/topology run build',
  'pnpm --filter @veyviz/topology run test -- src/services/policy-audit.service.spec.ts --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12H Policy Audit Service Extraction',
  'Policy Audit service source package created.',
  'Policy Audit owner boundary created.',
  'Policy Audit TCP handlers implemented',
  'Policy Audit Postgres persistence scaffold implemented.',
  'Topology `PolicyAuditService` now has a switch adapter.',
  'Policy Audit private DB target defined as `veyviz_policy_audit`.',
  'Policy Audit private DB and least-privilege user were created.',
  'Policy Audit service is deployed as private ClusterIP.',
  'Topology policy-audit traffic is switched to `policy-audit-service`.',
  'Policy Audit health is pass/pass/pass.',
  'Topology IAM audit compatibility commands are preserved',
  'Synthetic topology audit write/list smoke passed.',
  'No auth bypass was added.',
  'No tenant shortcut was added.',
  'productionReady=false',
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
    errors.push(`Missing required Phase 12H file: ${filePath}`);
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

function requireArray(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${value}.`);
  }
}

function requireSourceEvidence(artifact) {
  const evidence = artifact?.sourceEvidence;
  if (!evidence || typeof evidence !== 'object') {
    errors.push('sourceEvidence must be present.');
    return;
  }
  requireArray(evidence.nativeCommands, REQUIRED_NATIVE_COMMANDS, 'sourceEvidence.nativeCommands');
  requireArray(
    evidence.compatibilityCommands,
    REQUIRED_COMPATIBILITY_COMMANDS,
    'sourceEvidence.compatibilityCommands',
  );
  requireArray(
    evidence.healthReasonCodes,
    REQUIRED_REASON_CODES,
    'sourceEvidence.healthReasonCodes',
  );
  if (evidence.privateDbTargetAlreadyInAuthorityCatalog !== true) {
    errors.push('sourceEvidence.privateDbTargetAlreadyInAuthorityCatalog must be true.');
  }
  if (evidence.switchFlag !== 'POLICY_AUDIT_TRAFFIC_SWITCHED=true') {
    errors.push('sourceEvidence.switchFlag must be POLICY_AUDIT_TRAFFIC_SWITCHED=true.');
  }
  if (evidence.ownerServiceHostEnv !== 'POLICY_AUDIT_SERVICE_HOST') {
    errors.push('sourceEvidence.ownerServiceHostEnv must be POLICY_AUDIT_SERVICE_HOST.');
  }
  if (evidence.ownerServicePortEnv !== 'POLICY_AUDIT_SERVICE_PORT') {
    errors.push('sourceEvidence.ownerServicePortEnv must be POLICY_AUDIT_SERVICE_PORT.');
  }
}

function requireValidationCommands(artifact) {
  requireArray(artifact?.validationCommands, REQUIRED_VALIDATION_COMMANDS, 'validationCommands');
}

function requireRuntimeEvidence(artifact) {
  if (artifact?.database?.dbName !== 'veyviz_policy_audit') {
    errors.push('database.dbName must be veyviz_policy_audit.');
  }
  if (artifact?.database?.appUser !== 'veyviz_policy_audit_app') {
    errors.push('database.appUser must be veyviz_policy_audit_app.');
  }
  if (artifact?.database?.leastPrivilegeGrantsApplied !== true) {
    errors.push('database.leastPrivilegeGrantsApplied must be true.');
  }
  if (artifact?.secrets?.gcpSecretManager?.payloadPrinted !== false) {
    errors.push('secrets.gcpSecretManager.payloadPrinted must be false.');
  }
  if (artifact?.secrets?.kubernetesSecret?.payloadPrinted !== false) {
    errors.push('secrets.kubernetesSecret.payloadPrinted must be false.');
  }
  if (artifact?.kubernetes?.serviceType !== 'ClusterIP') {
    errors.push('kubernetes.serviceType must be ClusterIP.');
  }
  if (artifact?.kubernetes?.publicIngressCreated !== false) {
    errors.push('kubernetes.publicIngressCreated must be false.');
  }
  if (artifact?.runtimeSmoke?.recordOk !== true) {
    errors.push('runtimeSmoke.recordOk must be true.');
  }
  if (artifact?.runtimeSmoke?.syntheticRecordFound !== true) {
    errors.push('runtimeSmoke.syntheticRecordFound must be true.');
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

for (const filePath of REQUIRED_FILES) readRequired(filePath);

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireExactValues(artifact);
requireSourceEvidence(artifact);
requireRuntimeEvidence(artifact);
requireValidationCommands(artifact);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12H policy-audit service extraction check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12H policy-audit service extraction check passed.');
