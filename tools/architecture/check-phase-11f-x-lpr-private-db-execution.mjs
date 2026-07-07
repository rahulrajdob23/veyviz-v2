#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-11f-x-lpr-private-db-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11f-x-lpr-private-db-execution.md';

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 11F-X LPR Private DB Execution',
  'Objective',
  'Live Scope',
  'Required Fields',
  'Private DB/User Execution',
  'Secret Wiring',
  'LPR Deployment Patch',
  'Health Proof',
  'Guardrails Honored',
  'Validation',
  'Rollback',
  'Blockers',
  'LPR private DB created: `true`.',
  'LPR DB user created: `true`.',
  'LPR service uses private DB: `true`.',
  'LPR health live: `pass`.',
  'LPR health ready: `pass`.',
  'API Gateway traffic switched: `false`.',
  'Legacy analytics compatibility preserved: `true`.',
  'Production ready: `false`.',
  '`veyviz_lpr`',
  '`veyviz_lpr_app`',
  '`qa-lpr-mongo-auth`',
  'node tools/architecture/check-phase-11f-x-lpr-private-db-execution.mjs',
  'node --test tools/architecture/check-phase-11f-x-lpr-private-db-execution.test.mjs',
  'pnpm --filter @veyviz/lpr run build',
  'pnpm --filter @veyviz/lpr run test -- --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
];

const REQUIRED_VALIDATION_NAMES = [
  'db user least privilege',
  'secret metadata',
  'lpr private health',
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
    errors.push(`Missing required Phase 11F-X file: ${filePath}`);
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

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

function requireHealthProof(result) {
  const endpoints = result?.healthProof?.endpoints;
  if (!Array.isArray(endpoints)) {
    errors.push('healthProof.endpoints must be an array.');
    return;
  }

  for (const [path, kind] of [
    ['/health/live', 'live'],
    ['/health/ready', 'ready'],
    ['/health/deep', 'deep'],
  ]) {
    const endpoint = endpoints.find((entry) => entry?.path === path);
    if (!endpoint) {
      errors.push(`healthProof.endpoints must include ${path}.`);
      continue;
    }
    requireValue(endpoint.httpStatus, 200, `${path} httpStatus`);
    requireValue(endpoint.serviceId, 'lpr', `${path} serviceId`);
    requireValue(endpoint.kind, kind, `${path} kind`);
    if (kind === 'deep') {
      if (!['pass', 'warn'].includes(endpoint.status)) {
        errors.push('/health/deep status must be pass or warn.');
      }
    } else {
      requireValue(endpoint.status, 'pass', `${path} status`);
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
    const validation = validations.find((entry) => entry?.name === name);
    if (!validation) {
      errors.push(`validations must include ${name}.`);
      continue;
    }
    if (!['passed', 'pending'].includes(validation.status)) {
      errors.push(`validations.${name}.status must be passed or pending.`);
    }
    if (!Array.isArray(validation.commands) || validation.commands.length === 0) {
      errors.push(`validations.${name}.commands must list at least one command.`);
    }
  }
}

function requireArtifact(result) {
  requireValue(result?.phase, '11F-X', 'phase');
  requireValue(result?.targetEnvironment?.projectId, 'veyviz-qa', 'targetEnvironment.projectId');
  requireValue(result?.targetEnvironment?.namespace, 'veyviz-qa', 'targetEnvironment.namespace');
  requireValue(result?.database?.dbName, 'veyviz_lpr', 'database.dbName');
  requireValue(result?.database?.appUser, 'veyviz_lpr_app', 'database.appUser');
  requireValue(result?.database?.appRole, 'readWrite', 'database.appRole');
  requireValue(result?.database?.roleScope, 'veyviz_lpr', 'database.roleScope');
  requireValue(result?.database?.legacyReportsAccessDenied, true, 'database.legacyReportsAccessDenied');
  requireValue(
    result?.database?.legacyAnalyticsCollectionsDeleted,
    false,
    'database.legacyAnalyticsCollectionsDeleted',
  );

  requireValue(result?.lprPrivateDbCreated, true, 'lprPrivateDbCreated');
  requireValue(result?.lprDbUserCreated, true, 'lprDbUserCreated');
  requireValue(result?.lprServiceUsesPrivateDb, true, 'lprServiceUsesPrivateDb');
  requireValue(result?.lprHealthLive, 'pass', 'lprHealthLive');
  requireValue(result?.lprHealthReady, 'pass', 'lprHealthReady');
  if (!['pass', 'warn'].includes(result?.lprHealthDeep)) {
    errors.push('lprHealthDeep must be pass or warn.');
  }
  requireValue(result?.apiGatewayTrafficSwitched, false, 'apiGatewayTrafficSwitched');
  requireValue(
    result?.legacyAnalyticsCompatibilityPreserved,
    true,
    'legacyAnalyticsCompatibilityPreserved',
  );
  requireValue(result?.productionReady, false, 'productionReady');

  requireValue(result?.kubernetes?.deployment, 'lpr-service', 'kubernetes.deployment');
  requireValue(result?.kubernetes?.serviceType, 'ClusterIP', 'kubernetes.serviceType');
  requireValue(result?.kubernetes?.rolloutReady, true, 'kubernetes.rolloutReady');
  requireValue(
    result?.kubernetes?.env?.LPR_DATABASE_ISOLATION_MODE,
    'logical-db-per-service',
    'kubernetes.env.LPR_DATABASE_ISOLATION_MODE',
  );
  requireValue(result?.kubernetes?.env?.LPR_MONGO_DB, 'veyviz_lpr', 'kubernetes.env.LPR_MONGO_DB');
  requireValue(
    result?.kubernetes?.env?.LPR_MONGO_USER,
    'veyviz_lpr_app',
    'kubernetes.env.LPR_MONGO_USER',
  );
  requireValue(
    result?.kubernetes?.secretMount?.name,
    'qa-lpr-mongo-auth',
    'kubernetes.secretMount.name',
  );
  requireValue(
    result?.secrets?.gcpSecretManager?.payloadPrinted,
    false,
    'secrets.gcpSecretManager.payloadPrinted',
  );
  requireArrayIncludes(result?.secrets?.gcpSecretManager, 'secretNames', [
    'veyviz-qa-lpr-mongo-uri',
    'veyviz-qa-lpr-mongo-password',
  ]);
  requireArrayIncludes(result?.secrets?.kubernetesSecret, 'keys', [
    'MONGO_DB',
    'MONGO_PASSWORD',
    'MONGO_URI',
    'MONGO_USER',
  ]);

  requireValue(
    result?.forbiddenActions?.apiGatewayTrafficSwitched,
    false,
    'forbiddenActions.apiGatewayTrafficSwitched',
  );
  requireValue(
    result?.forbiddenActions?.analyticsBackfillPerformed,
    false,
    'forbiddenActions.analyticsBackfillPerformed',
  );
  requireValue(
    result?.forbiddenActions?.analyticsLprCollectionsDeleted,
    false,
    'forbiddenActions.analyticsLprCollectionsDeleted',
  );
  requireValue(result?.forbiddenActions?.redisStreamChanged, false, 'forbiddenActions.redisStreamChanged');
  requireValue(result?.forbiddenActions?.jetStreamEnabled, false, 'forbiddenActions.jetStreamEnabled');
  requireValue(result?.forbiddenActions?.cqrsEnabled, false, 'forbiddenActions.cqrsEnabled');

  if (!Array.isArray(result?.blockers)) {
    errors.push('blockers must be an array.');
  }

  requireHealthProof(result);
  requireValidationEvidence(result);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) requireArtifact(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 11F-X LPR private DB execution check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11F-X LPR private DB execution check passed.');
