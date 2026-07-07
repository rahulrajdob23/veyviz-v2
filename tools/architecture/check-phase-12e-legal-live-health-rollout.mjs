#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12e-legal-live-health-rollout.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12e-legal-live-health-rollout.md';

const EXPECTED_CONTEXT = 'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1';
const EXPECTED_NAMESPACE = 'veyviz-qa';
const EXPECTED_PROJECT = 'veyviz-qa';
const EXPECTED_SERVICE = 'legal-service';
const EXPECTED_REPOSITORY = 'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/legal-service';

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12E Legal Live Health Rollout',
  'Target service: `legal-service`.',
  'Live mutation performed: `true`.',
  'Mutation scope: `veyviz-qa only`.',
  'Runtime owner before: `topology-service`.',
  'Runtime owner after: `topology-service`.',
  'Service type: `ClusterIP`.',
  'Public ingress created: `false`.',
  'Topology traffic switched: `false`.',
  'API Gateway route switched: `false`.',
  'DB migration performed: `false`.',
  'Policy audit behavior changed: `false`.',
  'Customer data accessed: `false`.',
  'deployment/legal-service',
  'service/legal-service',
  '/health/live',
  '/health/ready',
  '/health/deep',
  '## Rollback',
  'Validation',
  'Residual Risks',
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
  'redis://',
  'rediss://',
  'Bearer ',
];

const ALLOWED_EXACT_CHANGED_PATHS = new Set(
  [
    'artifacts/architecture/phase-12e-legal-live-health-rollout.json',
    'docs/architecture/phase-12e-legal-live-health-rollout.md',
    'tools/architecture/check-phase-12e-legal-live-health-rollout.mjs',
    'tools/architecture/check-phase-12e-legal-live-health-rollout.test.mjs',
  ].map((path) => normalize(path)),
);

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12E file: ${filePath}`);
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

function requireValue(value, expected, label) {
  if (value !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireBooleanFalse(value, label) {
  requireValue(value, false, label);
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

function requireHealthProof(result, key) {
  const proof = result?.healthProof?.[key];
  if (!proof) {
    errors.push(`healthProof.${key} is required.`);
    return;
  }
  requireValue(proof.statusCode, 200, `healthProof.${key}.statusCode`);
  requireValue(proof.serviceId, 'legal', `healthProof.${key}.serviceId`);
  requireValue(proof.kind, key, `healthProof.${key}.kind`);
  if (!String(proof.url ?? '').includes(`/health/${key}`)) {
    errors.push(`healthProof.${key}.url must include /health/${key}.`);
  }
}

function requireArtifact(result) {
  requireValue(result?.phase, '12E', 'phase');
  requireValue(result?.targetService, EXPECTED_SERVICE, 'targetService');
  requireValue(result?.runtimeOwnerBefore, 'topology-service', 'runtimeOwnerBefore');
  requireValue(result?.runtimeOwnerAfter, 'topology-service', 'runtimeOwnerAfter');
  requireValue(result?.liveMutationPerformed, true, 'liveMutationPerformed');
  requireValue(result?.mutationScope, 'veyviz-qa only', 'mutationScope');

  requireValue(
    result?.targetEnvironment?.projectId,
    EXPECTED_PROJECT,
    'targetEnvironment.projectId',
  );
  requireValue(result?.targetEnvironment?.region, 'asia-south1', 'targetEnvironment.region');
  requireValue(
    result?.targetEnvironment?.cluster,
    'veyviz-qa-gke-asia-south1',
    'targetEnvironment.cluster',
  );
  requireValue(
    result?.targetEnvironment?.namespace,
    EXPECTED_NAMESPACE,
    'targetEnvironment.namespace',
  );
  requireValue(
    result?.targetEnvironment?.kubectlContext,
    EXPECTED_CONTEXT,
    'targetEnvironment.kubectlContext',
  );

  requireValue(result?.image?.repository, EXPECTED_REPOSITORY, 'image.repository');
  if (!/^phase-12e-[0-9a-f]{7,40}$/.test(result?.image?.tag ?? '')) {
    errors.push('image.tag must be a phase-12e git-derived tag.');
  }
  if (!/^sha256:[0-9a-f]{64}$/.test(result?.image?.digest ?? '')) {
    errors.push('image.digest must be a sha256 digest.');
  }

  requireValue(result?.kubernetes?.deployment, EXPECTED_SERVICE, 'kubernetes.deployment');
  requireValue(result?.kubernetes?.service, EXPECTED_SERVICE, 'kubernetes.service');
  requireValue(result?.kubernetes?.serviceType, 'ClusterIP', 'kubernetes.serviceType');
  requireBooleanFalse(result?.kubernetes?.publicIngressCreated, 'kubernetes.publicIngressCreated');
  requireBooleanFalse(
    result?.kubernetes?.apiGatewayRouteSwitched,
    'kubernetes.apiGatewayRouteSwitched',
  );
  requireBooleanFalse(
    result?.kubernetes?.topologyTrafficSwitched,
    'kubernetes.topologyTrafficSwitched',
  );
  requireBooleanFalse(
    result?.kubernetes?.databaseMigrationPerformed,
    'kubernetes.databaseMigrationPerformed',
  );
  requireBooleanFalse(
    result?.kubernetes?.policyAuditBehaviorChanged,
    'kubernetes.policyAuditBehaviorChanged',
  );
  requireBooleanFalse(result?.kubernetes?.customerDataAccessed, 'kubernetes.customerDataAccessed');
  requireValue(result?.kubernetes?.ports?.http, 3000, 'kubernetes.ports.http');

  for (const key of ['live', 'ready', 'deep']) requireHealthProof(result, key);

  const rollback = result?.kubernetes?.rollback ?? [];
  if (!Array.isArray(rollback) || rollback.length !== 2) {
    errors.push('kubernetes.rollback must contain the two delete commands.');
  } else {
    for (const fragment of [
      `--context ${EXPECTED_CONTEXT}`,
      `-n ${EXPECTED_NAMESPACE}`,
      'delete deployment/legal-service',
      'delete service/legal-service',
    ]) {
      if (!rollback.join('\n').includes(fragment)) {
        errors.push(`rollback must include ${fragment}.`);
      }
    }
  }
}

function requireOnlyOwnedGitChanges() {
  if (process.env.PHASE_12E_ENFORCE_OWNED_GIT !== '1') return;
  const result = spawnSync('git', ['status', '--porcelain=v1'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.slice(3))
    .filter(Boolean)
    .map((line) => line.replace(/^.* -> /, ''))
    .map((line) => normalize(line));
  for (const changedPath of changedPaths) {
    if (!ALLOWED_EXACT_CHANGED_PATHS.has(changedPath)) {
      errors.push(`Phase 12E changed non-owned path: ${changedPath}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireArtifact(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 12E legal live health rollout check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12E legal live health rollout check passed.');
