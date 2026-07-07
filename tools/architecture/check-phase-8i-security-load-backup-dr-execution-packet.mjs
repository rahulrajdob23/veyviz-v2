#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8i-security-load-backup-dr-execution-packet.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-8i-security-load-backup-dr-execution-packet.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '8I',
  objective: 'security-load-backup-dr-execution-packet',
  liveMutationPerformed: false,
  executionPerformed: false,
  tenantNegativeTestPlanDefined: true,
  authPermissionRegressionPlanDefined: true,
  loadBaselinePlanDefined: true,
  soakBaselinePlanDefined: true,
  backupRestorePlanDefined: true,
  drPlanDefined: true,
  secretRotationPlanDefined: true,
  rollbackDrillPlanDefined: true,
  externalAiServiceClientContractRegressionPlanDefined: true,
  productionReady: false,
  executionRequiresSeparateApproval: true,
  actualLoadTestPerformed: false,
  backupRestorePerformed: false,
  secretRotationPerformed: false,
  productionMutationPerformed: false,
  publicIngressCreated: false,
  packageJsonChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  rawLogsCommitted: false,
};

const REQUIRED_SCOPE = [
  'tenant-negative tests',
  'auth/permission regression',
  'load baseline',
  'soak baseline',
  'backup restore drill',
  'DR procedure',
  'secret rotation drill',
  'rollback drill',
  'external AI/service-client contract non-regression',
];

const REQUIRED_BLOCKERS = [
  'no execution approval',
  'no tenant-negative execution evidence',
  'no auth/permission regression execution evidence',
  'no load baseline execution evidence',
  'no soak baseline execution evidence',
  'no backup restore drill execution evidence',
  'no DR procedure validation evidence',
  'no secret rotation drill execution evidence',
  'no rollback drill execution evidence',
  'no external AI/service-client contract regression execution evidence',
];

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-8i-security-load-backup-dr-execution-packet.test.mjs',
  'node tools/architecture/check-phase-8i-security-load-backup-dr-execution-packet.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'node tools/security/docker-build-context-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8I',
  'Objective',
  'Execution Boundary',
  'Readiness Packet Scope',
  'Tenant-Negative Test Plan',
  'Auth/Permission Regression Plan',
  'Load Baseline Plan',
  'Soak Baseline Plan',
  'Backup Restore Plan',
  'DR Procedure',
  'Secret Rotation Plan',
  'Rollback Drill Plan',
  'External AI/Service-Client Contract Plan',
  'Current Blockers',
  'Forbidden Operations',
  'What Was Not Changed',
  'Validation Commands',
  'Rollback Note',
  'Audit Criteria',
  'Phase 8I is plan/checker only.',
  'Phase 8I does not execute load tests.',
  'Phase 8I does not perform backup restore.',
  'Phase 8I does not rotate secrets.',
  'Phase 8I does not mutate production.',
  'Phase 8I does not create public ingress.',
  'Phase 8I does not change package.json.',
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
  'Bearer ',
];

const PROTECTED_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'package.json',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

const PROTECTED_PRODUCTION_MARKERS = [
  'phase-8i-live-mutation-approved',
  'phase-8i-execution-approved',
  'phase-8i-load-test-executed',
  'phase-8i-backup-restore-executed',
  'phase-8i-secret-rotation-executed',
  'phase-8i-production-mutated',
  'phase-8i-public-ingress-created',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8I file: ${filePath}`);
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

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'readinessPacketScope', REQUIRED_SCOPE);
requireExactArray(result, 'currentBlockers', REQUIRED_BLOCKERS);
requireExactArray(result, 'validationCommands', REQUIRED_VALIDATION_COMMANDS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 8I security load backup DR execution packet check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8I security load backup DR execution packet check passed.');
