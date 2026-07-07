#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11e-lpr-live-health-rollout.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11e-lpr-live-health-rollout.md';

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11E LPR Live Health Rollout',
  'Objective',
  'Live Scope',
  'Private ClusterIP Rollout',
  'Health Proof',
  'Guardrails Honored',
  'Validation',
  'Rollback',
  'runtimeTrafficSwitched=false',
  'legacyAnalyticsCompatibilityPreserved=true',
  'productionReady=false',
];

const REQUIRED_VALIDATION_NAMES = [
  'checker/test',
  'checker',
  'lpr build',
  'lpr test',
  'contracts check',
  'contracts test',
  'secret hygiene',
  'git diff --check',
  'git diff --cached --check',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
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

const REQUIRED_ENDPOINTS = ['/health/live', '/health/ready', '/health/deep'];
const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11E file: ${filePath}`);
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

function requireValue(actual, expected, label) {
  if (actual !== expected) {
    errors.push(`${label} must be ${JSON.stringify(expected)}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireValidationEvidence(result) {
  const validations = result?.validations;
  if (!Array.isArray(validations)) {
    errors.push('validations must be an array.');
    return;
  }

  for (const name of REQUIRED_VALIDATION_NAMES) {
    const validation = validations.find((entry) => entry.name === name);
    if (!validation) {
      errors.push(`validations must include ${name}.`);
      continue;
    }
    requireValue(validation.status, 'passed', `validations.${name}.status`);
    if (!Array.isArray(validation.commands) || validation.commands.length === 0) {
      errors.push(`validations.${name}.commands must list at least one command.`);
    }
  }
}

function requireHealthProof(result) {
  const endpoints = result?.healthProof?.endpoints;
  if (!Array.isArray(endpoints)) {
    errors.push('healthProof.endpoints must be an array.');
    return;
  }

  for (const path of REQUIRED_ENDPOINTS) {
    const endpoint = endpoints.find((entry) => entry.path === path);
    if (!endpoint) {
      errors.push(`healthProof.endpoints must include ${path}.`);
      continue;
    }
    requireValue(endpoint.httpStatus, 200, `${path} httpStatus`);
    requireValue(endpoint.serviceId, 'lpr', `${path} serviceId`);
    requireValue(endpoint.kind, path.split('/').pop(), `${path} kind`);
    requireValue(endpoint.status, 'pass', `${path} status`);
  }
}

function requireArtifact(result) {
  requireValue(result?.phase, '11E', 'phase');
  requireValue(
    result?.objective,
    'deploy LPR as private ClusterIP service for health/runtime proof without switching API traffic',
    'objective',
  );
  requireValue(result?.targetEnvironment?.projectId, 'veyviz-qa', 'targetEnvironment.projectId');
  requireValue(
    result?.targetEnvironment?.cluster,
    'veyviz-qa-gke-asia-south1',
    'targetEnvironment.cluster',
  );
  requireValue(result?.targetEnvironment?.namespace, 'veyviz-qa', 'targetEnvironment.namespace');
  requireValue(
    result?.targetEnvironment?.kubectlContext,
    'gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1',
    'targetEnvironment.kubectlContext',
  );

  requireValue(result?.lprImageBuiltAndPushed, true, 'lprImageBuiltAndPushed');
  requireValue(result?.lprDeploymentCreated, true, 'lprDeploymentCreated');
  requireValue(result?.lprServiceType, 'ClusterIP', 'lprServiceType');
  requireValue(result?.lprRolloutReady, true, 'lprRolloutReady');
  requireValue(result?.lprHealthLive, 'pass', 'lprHealthLive');
  requireValue(result?.lprHealthReady, 'pass', 'lprHealthReady');
  requireValue(result?.lprHealthDeep, 'pass', 'lprHealthDeep');
  requireValue(result?.runtimeTrafficSwitched, false, 'runtimeTrafficSwitched');
  requireValue(
    result?.legacyAnalyticsCompatibilityPreserved,
    true,
    'legacyAnalyticsCompatibilityPreserved',
  );
  requireValue(result?.productionReady, false, 'productionReady');

  requireValue(result?.forbiddenActions?.apiGatewayTrafficSwitched, false, 'forbiddenActions.apiGatewayTrafficSwitched');
  requireValue(result?.forbiddenActions?.dbMigrationPerformed, false, 'forbiddenActions.dbMigrationPerformed');
  requireValue(result?.forbiddenActions?.redisStreamChanged, false, 'forbiddenActions.redisStreamChanged');
  requireValue(result?.forbiddenActions?.publicIngressCreated, false, 'forbiddenActions.publicIngressCreated');
  requireValue(result?.forbiddenActions?.customerDataTouched, false, 'forbiddenActions.customerDataTouched');
  requireValue(
    result?.forbiddenActions?.analyticsCompatibilityRemoved,
    false,
    'forbiddenActions.analyticsCompatibilityRemoved',
  );
  requireValue(result?.forbiddenActions?.jetStreamEnabled, false, 'forbiddenActions.jetStreamEnabled');
  requireValue(result?.forbiddenActions?.cqrsEnabled, false, 'forbiddenActions.cqrsEnabled');

  requireValue(result?.kubernetes?.deployment, 'lpr-service', 'kubernetes.deployment');
  requireValue(result?.kubernetes?.service, 'lpr-service', 'kubernetes.service');
  requireValue(result?.kubernetes?.serviceType, 'ClusterIP', 'kubernetes.serviceType');
  requireValue(result?.kubernetes?.apiTrafficSwitched, false, 'kubernetes.apiTrafficSwitched');
  requireValue(
    result?.rollback?.command,
    'kubectl delete deployment/lpr-service service/lpr-service -n veyviz-qa --ignore-not-found',
    'rollback.command',
  );

  if (!/^sha256:[a-f0-9]{64}$/.test(result?.image?.digest ?? '')) {
    errors.push('image.digest must be a sha256 digest.');
  }

  requireHealthProof(result);
  requireValidationEvidence(result);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireArtifact(result);
}
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11E LPR live health rollout check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11E LPR live health rollout check passed.');
