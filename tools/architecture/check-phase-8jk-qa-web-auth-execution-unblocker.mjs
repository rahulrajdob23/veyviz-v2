#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-8jk-qa-web-auth-execution-unblocker.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8jk-qa-web-auth-execution-unblocker.md';

const REQUIRED_VALUES = {
  phase: '8JK',
  objective: 'qa-web-auth-execution-unblocker',
  liveMutationPerformed: false,
  productionMutationPerformed: false,
  keycloakMutationPerformed: false,
  secretMutationPerformed: false,
  userCreationPerformed: false,
  dbMutationPerformed: false,
  appSourceChanged: false,
  executionPrepStatus: 'blocked',
  executionBlocker: 'operator QA base URL and tenant A/B read-only auth material unavailable',
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8jk-qa-web-auth-execution-unblocker.test.mjs',
  'node tools/architecture/check-phase-8jk-qa-web-auth-execution-unblocker.mjs',
  'git diff --check',
];

const REQUIRED_ENV_FLAGS = [
  'E2E_WEB_BASE_URL',
  'E2E_PRODUCT_READINESS_RUN',
  'E2E_PRODUCT_READINESS_AUTH_READY',
  'E2E_NON_MUTATING_MODE',
  'E2E_TENANT_A_STORAGE_STATE_READY',
  'E2E_TENANT_B_STORAGE_STATE_READY',
  'E2E_TENANT_A_STORAGE_STATE',
  'E2E_TENANT_B_STORAGE_STATE',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8J/8K',
  'Objective',
  'Execution Prep Status',
  'Required QA Base URL',
  'Tenant A/B Read-Only Account Requirements',
  'Storage-State Generation Steps',
  'Operator Input Checklist',
  'Execution Readiness Criteria',
  'What Was Not Changed',
  'Rollback Note',
  'Validation Commands',
  'operator QA base URL and tenant A/B read-only auth material unavailable',
  'Codex must not create users',
  'No live mutation was performed',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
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
  'Bearer ',
];

const FORBIDDEN_COMMAND_FRAGMENTS = [
  'kcadm',
  'create user',
  'users create',
  'set-password',
  'gcloud secrets versions access',
  'kubectl create secret',
  'kubectl patch secret',
  'kubectl edit secret',
  'method: "POST"',
  "method: 'POST'",
  'method: "PUT"',
  "method: 'PUT'",
  'method: "PATCH"',
  "method: 'PATCH'",
  'method: "DELETE"',
  "method: 'DELETE'",
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8J/8K file: ${filePath}`);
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

function scanForbiddenFragments(filePath, source, fragments, label = 'forbidden fragment') {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains ${label}: ${fragment}`);
    }
  }
}

function requireQaBaseUrl(result) {
  const baseUrl = result?.qaBaseUrlDetermination;
  if (!baseUrl || typeof baseUrl !== 'object') {
    errors.push('qaBaseUrlDetermination must be an object.');
    return;
  }
  if (baseUrl.status !== 'operator-input-required') {
    errors.push('qaBaseUrlDetermination.status must be operator-input-required.');
  }
  if (baseUrl.requiredEnv !== 'E2E_WEB_BASE_URL') {
    errors.push('qaBaseUrlDetermination.requiredEnv must be E2E_WEB_BASE_URL.');
  }
  if (baseUrl.valueCommitted !== false) {
    errors.push('qaBaseUrlDetermination.valueCommitted must be false.');
  }
  for (const required of [
    'HTTPS web origin approved by the operator for Phase 8J/8K non-mutating QA execution',
    'Not production unless the operator explicitly approves production read-only execution',
  ]) {
    if (!baseUrl.requirements?.includes(required)) {
      errors.push(`qaBaseUrlDetermination.requirements must include: ${required}`);
    }
  }
}

function requireTenantRequirements(result) {
  const tenants = result?.tenantReadOnlyAccountRequirements;
  if (!Array.isArray(tenants) || tenants.length !== 2) {
    errors.push('tenantReadOnlyAccountRequirements must contain tenant A and tenant B.');
    return;
  }
  const expected = [
    ['tenant-a-read-only-user', 'tenant A'],
    ['tenant-b-read-only-user', 'tenant B'],
  ];
  tenants.forEach((tenant, index) => {
    const [principal, tenantLabel] = expected[index];
    const prefix = `tenantReadOnlyAccountRequirements.${principal}`;
    if (tenant.principal !== principal) errors.push(`${prefix}.principal is incorrect.`);
    if (tenant.tenantLabel !== tenantLabel) errors.push(`${prefix}.tenantLabel is incorrect.`);
    if (tenant.accountState !== 'operator-provided-existing-account-required') {
      errors.push(`${prefix}.accountState must require an existing operator-provided account.`);
    }
    const properties = tenant.requiredProperties ?? [];
    if (!properties.some((property) => property.includes('Codex must not create it'))) {
      errors.push(`${prefix}.requiredProperties must forbid Codex user creation.`);
    }
    if (!properties.some((property) => property.includes('read-only'))) {
      errors.push(`${prefix}.requiredProperties must require read-only access.`);
    }
    if (!properties.some((property) => property.includes('outside git'))) {
      errors.push(`${prefix}.requiredProperties must keep credentials outside git.`);
    }
  });
}

function requireStorageSteps(result) {
  const storage = result?.storageStateGeneration;
  if (!storage || typeof storage !== 'object') {
    errors.push('storageStateGeneration must be an object.');
    return;
  }
  if (storage.status !== 'operator-action-required') {
    errors.push('storageStateGeneration.status must be operator-action-required.');
  }
  if (storage.storageStateDirectory !== '.tmp-phase-8jk-auth') {
    errors.push('storageStateGeneration.storageStateDirectory must be .tmp-phase-8jk-auth.');
  }
  requireExactArray(storage, 'storageStateFiles', [
    '.tmp-phase-8jk-auth/tenant-a.storage-state.json',
    '.tmp-phase-8jk-auth/tenant-b.storage-state.json',
  ]);
  const commands = (storage.steps ?? []).map((step) => step.command).join('\n');
  for (const envFlag of REQUIRED_ENV_FLAGS) {
    if (!commands.includes(envFlag)) {
      errors.push(`storageStateGeneration.steps must include ${envFlag}.`);
    }
  }
  for (const fragment of [
    'playwright codegen --save-storage=.tmp-phase-8jk-auth/tenant-a.storage-state.json',
    'playwright codegen --save-storage=.tmp-phase-8jk-auth/tenant-b.storage-state.json',
    'product-wide-readiness.spec.ts',
    'tenant-negative-auth-regression.spec.ts',
  ]) {
    if (!commands.includes(fragment)) {
      errors.push(`storageStateGeneration.steps must include: ${fragment}`);
    }
  }
  scanForbiddenFragments('storageStateGeneration.steps', commands, FORBIDDEN_COMMAND_FRAGMENTS);
}

function requireOperatorChecklist(result) {
  const checklist = result?.operatorInputChecklist;
  if (!Array.isArray(checklist) || checklist.length !== 4) {
    errors.push('operatorInputChecklist must contain four exact operator inputs.');
    return;
  }
  const inputs = checklist.map((entry) => entry.input);
  const expected = [
    'approved QA web base URL',
    'tenant A existing read-only account',
    'tenant B existing read-only account',
    'explicit approval if the URL is production',
  ];
  if (JSON.stringify(inputs) !== JSON.stringify(expected)) {
    errors.push(`operatorInputChecklist inputs must be exactly ${expected.join(' | ')}.`);
  }
  for (const entry of checklist) {
    if (entry.required !== true) errors.push(`${entry.input}.required must be true.`);
    if (entry.currentStatus !== 'missing')
      errors.push(`${entry.input}.currentStatus must be missing.`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireQaBaseUrl(result);
requireTenantRequirements(result);
requireStorageSteps(result);
requireOperatorChecklist(result);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
for (const envFlag of REQUIRED_ENV_FLAGS) {
  requireFragments(REPORT_PATH, reportSource, [envFlag]);
}
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);

if (errors.length > 0) {
  console.error('Phase 8J/8K QA web auth execution unblocker check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8J/8K QA web auth execution unblocker check passed.');
