#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11f-12f-private-db-ownership-plan.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11f-12f-private-db-ownership-plan.md';

const REQUIRED_TARGETS = {
  lprDbTarget: 'veyviz_lpr',
  legalDbTarget: 'veyviz_legal',
  policyAuditDbTarget: 'veyviz_policy_audit',
  deviceIdentityDbTarget: 'veyviz_device_identity',
  runtimeConfigDbTarget: 'veyviz_runtime_config',
};

const REQUIRED_SERVICES = [
  ['lpr-service', 'lprDbTarget', 'LPR'],
  ['legal-service', 'legalDbTarget', 'LEGAL'],
  ['policy-audit-service', 'policyAuditDbTarget', 'POLICY_AUDIT'],
  ['device-identity-service', 'deviceIdentityDbTarget', 'DEVICE_IDENTITY'],
  ['runtime-config-service', 'runtimeConfigDbTarget', 'RUNTIME_CONFIG'],
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11F/12F Private DB Ownership Execution Plan',
  'Objective',
  'Required Fields',
  'Service Execution Plan',
  'No Live Mutation',
  'Execution Approval Boundary',
  'Rollback and Redeploy',
  'Validation',
  'Residual Risks',
  'Private DB/schema plan created: `true`.',
  'DB mutation performed: `false`.',
  'Migration execution approved: `false`.',
  'Production ready: `false`.',
  '`lpr-service` -> `veyviz_lpr`',
  '`legal-service` -> `veyviz_legal`',
  '`policy-audit-service` -> `veyviz_policy_audit`',
  '`device-identity-service` -> `veyviz_device_identity`',
  '`runtime-config-service` -> `veyviz_runtime_config`',
  'node tools/architecture/check-phase-11f-12f-private-db-ownership-plan.mjs',
  'node --test tools/architecture/check-phase-11f-12f-private-db-ownership-plan.test.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://',
  'rediss://',
  'Bearer ',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11F-12F file: ${filePath}`);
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

function requireValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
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

function requireArrayIncludes(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) errors.push(`${key} must include ${expected}.`);
  }
}

function requireArtifact(result) {
  requireValue(result, 'phase', '11F-12F');
  requireValue(result, 'privateDbSchemaPlanCreated', true);
  requireValue(result, 'dbMutationPerformed', false);
  requireValue(result, 'migrationExecutionApproved', false);
  requireValue(result, 'productionReady', false);
  requireValue(result, 'liveMutationPerformed', false);
  requireValue(result, 'runtimeTrafficSwitched', false);

  for (const [key, expected] of Object.entries(REQUIRED_TARGETS)) {
    requireValue(result, key, expected);
  }

  const services = result?.services;
  if (!Array.isArray(services)) {
    errors.push('services must be an array.');
    return;
  }
  for (const [serviceName, dbTargetKey, envPrefix] of REQUIRED_SERVICES) {
    const service = services.find((entry) => entry?.service === serviceName);
    if (!service) {
      errors.push(`services must include ${serviceName}.`);
      continue;
    }
    const expectedDb = REQUIRED_TARGETS[dbTargetKey];
    if (service.dbTarget !== expectedDb) {
      errors.push(`${serviceName} dbTarget must be ${expectedDb}.`);
    }
    if (service.schemaTarget !== expectedDb) {
      errors.push(`${serviceName} schemaTarget must be ${expectedDb}.`);
    }
    if (service.executionState !== 'plan-only') {
      errors.push(`${serviceName} executionState must be plan-only.`);
    }
    if (service.liveMutationAllowed !== false) {
      errors.push(`${serviceName} liveMutationAllowed must be false.`);
    }
    if (service.approvalRequired !== true) {
      errors.push(`${serviceName} approvalRequired must be true.`);
    }
    requireArrayIncludes(service, 'requiredEnvKeys', [
      `${envPrefix}_DATABASE_ISOLATION_MODE`,
      `${envPrefix}_DATABASE_CLUSTER_REF`,
    ]);
    if (!Array.isArray(service.executionSteps) || service.executionSteps.length < 5) {
      errors.push(`${serviceName} executionSteps must include the planned create/grant/migrate/verify steps.`);
    }
  }

  if (result?.rollbackPlan?.requiresDataRestore !== false) {
    errors.push('rollbackPlan.requiresDataRestore must be false for a plan-only artifact.');
  }
  requireArrayIncludes(result, 'guardrails', [
    'No live DB mutation.',
    'No schema migration execution.',
    'No production traffic switch.',
    'No secret value committed.',
  ]);
  requireArrayIncludes(result, 'validation', [
    'node tools/architecture/check-phase-11f-12f-private-db-ownership-plan.mjs',
    'node --test tools/architecture/check-phase-11f-12f-private-db-ownership-plan.test.mjs',
    'pnpm run contracts:check',
    'pnpm run contracts:test',
    'node tools/security/secret-hygiene-check.mjs',
    'git diff --check',
    'git diff --cached --check',
  ]);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length) {
  console.error('Phase 11F-12F private DB ownership plan check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11F-12F private DB ownership plan check passed.');
