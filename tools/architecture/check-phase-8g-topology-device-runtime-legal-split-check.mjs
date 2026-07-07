#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8g-topology-device-runtime-legal-split-check.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-8g-topology-device-runtime-legal-split-check.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const TARGET_SERVICES = [
  'topology-inventory-service',
  'device-identity-service',
  'runtime-config-service',
  'legal-service',
  'policy-audit-service',
];

const REQUIRED_CURRENT_RESPONSIBILITIES = [
  'site topology CRUD and tenant-scoped topology sync',
  'camera inventory and stream policy persistence',
  'agent registry, health, and heartbeat ingest',
  'zones and polygon ROI ownership',
  'drawing calibration draft, publish, frame, readiness, and AI rule criteria ownership',
  'device registry, device mappings, bootstrap tokens, mTLS certificates, certificate rotation, revocation, and RTSP publish authorization',
  'service-client registry, bootstrap tokens, mTLS certificates, certificate rotation, revocation, runtime permissions, and integration subscriptions',
  'runtime-config refresh requests for ACL, processor, and transcoder targets',
  'legal document current-version lookup, acceptance status, acceptance writes, and acceptance audit listing',
  'IAM permission, role, binding, audit, allowed-camera, session history, and revocation commands',
  'policy audit persistence for security-sensitive decisions',
];

const REQUIRED_SECURITY_RESPONSIBILITIES = [
  'device certificate authority',
  'device bootstrap token exchange',
  'device certificate rotation and revocation',
  'service-client certificate authority',
  'service-client bootstrap token exchange',
  'service-client certificate rotation and revocation',
  'service-client runtime permission provisioning',
  'IAM role and binding mutation',
  'legal acceptance audit trail',
  'policy audit event persistence',
  'runtime-config refresh request authority',
];

const REQUIRED_RISKS = [
  'Device and service-client certificate extraction can break mTLS trust anchors, publish-ticket flows, bootstrap-token recovery, and certificate rotation if CA material or revocation semantics drift.',
  'Runtime-config extraction can double-apply or drop ACL, processor, and transcoder refresh requests unless generation ownership and status handoff are defined first.',
  'Drawing calibration and AI-rule criteria are topology-sync inputs and runtime-config consumers; splitting them from camera inventory too early can orphan topology cursors.',
  'Policy audit writes are invoked from device, service-client, IAM, and legal decisions; extracting audit storage without correlation and idempotency can reduce forensic value.',
  'API Gateway currently bridges route groups to topology RPC commands; extraction requires compatibility shims or route-by-route client rewiring to avoid external contract drift.',
  'Mongo model co-location means data ownership is not yet cleanly separated; collection indexes and migration order need an explicit dual-read or backfill plan.',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8G',
  'Objective',
  'Current Responsibility Map',
  'Certificate Ownership',
  'Service-Client Ownership',
  'Runtime Config Ownership',
  'Legal And Policy Audit Ownership',
  'Drawing Calibration Ownership',
  'Target Services',
  'Split Risks',
  'What Was Not Changed',
  'Production Readiness',
  'Validation',
  'Audit Criteria',
  'First extraction candidate: `legal-service`.',
  'Phase 8G did not mutate topology source',
  'Production ready: `false`.',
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
  'services/topology/src',
  'services/api-gateway/src',
  'apps/web',
  'services/runtime-config-controller',
  'deploy/k8s',
  'deploy/helm',
  'deploy/terraform',
  'package.json',
  'pnpm-lock.yaml',
];

const ALLOWED_CHANGED_PATHS = new Set([
  normalize('artifacts/architecture/phase-8g-topology-device-runtime-legal-split-check.json'),
  normalize('docs/architecture/phase-8g-topology-device-runtime-legal-split-check.md'),
  normalize('tools/architecture/check-phase-8g-topology-device-runtime-legal-split-check.mjs'),
  normalize('tools/architecture/check-phase-8g-topology-device-runtime-legal-split-check.test.mjs'),
]);

const PROTECTED_MUTATION_MARKERS = [
  '8G_TOPOLOGY_SPLIT_MUTATION',
  'PHASE_8G_CERT_SOURCE_MUTATION',
  'PHASE_8G_LIVE_MUTATION',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8G file: ${filePath}`);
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

function requirePathValue(result, path, expected) {
  const actual = path.split('.').reduce((value, key) => value?.[key], result);
  if (actual !== expected) {
    errors.push(`${path} must be ${JSON.stringify(expected)}.`);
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

function requireObjectEvidence(result, key, requiredOwnerPaths) {
  const value = result?.[key];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${key} must be an object.`);
    return;
  }
  for (const [path, expected] of Object.entries(requiredOwnerPaths)) {
    requirePathValue(result, `${key}.${path}`, expected);
  }
  const evidence = value.currentEvidence;
  if (!Array.isArray(evidence) || evidence.length < 3) {
    errors.push(`${key}.currentEvidence must include at least three evidence entries.`);
  }
  if (value.mustNotMoveInPhase8G !== true) {
    errors.push(`${key}.mustNotMoveInPhase8G must be true.`);
  }
  if (typeof value.splitBoundary !== 'string' || !value.splitBoundary.trim()) {
    errors.push(`${key}.splitBoundary must be a non-empty string.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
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

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_MUTATION_MARKERS);
    }
  }
}

function requireOnlyOwnedGitChanges() {
  if (PROTECTED_ROOT !== '.') return;
  const result = spawnSync('git', ['diff', '--name-only', 'HEAD', '--'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => normalize(line));
  for (const changedPath of changedPaths) {
    if (!ALLOWED_CHANGED_PATHS.has(changedPath)) {
      errors.push(`Phase 8G changed non-owned path: ${changedPath}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireValue(result, 'phase', '8G');
requireValue(result, 'liveMutationPerformed', false);
requireValue(result, 'productionReady', false);
requireValue(result, 'firstExtractionCandidate', 'legal-service');
requireExactArray(result, 'currentResponsibilities', REQUIRED_CURRENT_RESPONSIBILITIES);
requireExactArray(result, 'securitySensitiveResponsibilities', REQUIRED_SECURITY_RESPONSIBILITIES);
requireExactArray(result, 'targetServices', TARGET_SERVICES);
requireExactArray(result, 'risks', REQUIRED_RISKS);
requireObjectEvidence(result, 'certificateOwnership', {
  currentOwner: 'topology-service',
  targetOwner: 'device-identity-service',
});
requireObjectEvidence(result, 'serviceClientOwnership', {
  currentOwner: 'topology-service',
  targetOwner: 'device-identity-service',
});
requireObjectEvidence(result, 'runtimeConfigOwnership', {
  currentOwner: 'topology-service request authority plus runtime-config-controller reconciler',
  targetOwner: 'runtime-config-service',
});
requireObjectEvidence(result, 'legalPolicyAuditOwnership', {
  currentOwner: 'topology-service',
  legalTargetOwner: 'legal-service',
  policyAuditTargetOwner: 'policy-audit-service',
});
requireObjectEvidence(result, 'drawingCalibrationOwnership', {
  currentOwner: 'topology-service',
  targetOwner: 'topology-inventory-service',
});
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 8G topology device runtime legal split check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8G topology device runtime legal split check passed.');
