#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-10g-alerts-deep-health-closure.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-10g-alerts-deep-health-closure.md';

const REQUIRED_VALUES = {
  phase: '10G',
  alertsDeepWarnClassified: true,
  alertsDeepHealthBefore: 'warn',
  redisFanoutProofCarriedForward: true,
  watchlistProofCarriedForward: true,
  websocketGatewayProofCarriedForward: true,
  mediaSigningProofCarriedForward: true,
  notificationNoSendProofCarriedForward: true,
  alertsHealthLive: 'pass',
  alertsHealthReady: 'pass',
  notificationSent: false,
  publicMediaExposed: false,
  secretValuesPrinted: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10g-alerts-deep-health-closure.test.mjs',
  'node tools/architecture/check-phase-10g-alerts-deep-health-closure.mjs',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/alerts exec jest src/health/alerts-health.controller.spec.ts --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10G Alerts Deep Health Closure',
  'alertsDeepWarnClassified=true',
  'alertsDeepHealthBefore=warn',
  'alertsDeepHealthAfter=pass',
  'alertsHealthLive=pass',
  'alertsHealthReady=pass',
  'alertsHealthDeep=pass',
  'productionReady=false',
  'remainingWarnings=[]',
  'No alert seeding',
  'No real notification sending',
  'No public media exposure',
  'Rollback command',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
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
    errors.push(`Missing required Phase 10G file: ${filePath}`);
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

function requireHealth(artifact) {
  if (!artifact) return;
  if (!['pass', 'warn'].includes(artifact.alertsDeepHealthAfter)) {
    errors.push('alertsDeepHealthAfter must be pass or warn.');
  }
  if (!['pass', 'warn'].includes(artifact.alertsHealthDeep)) {
    errors.push('alertsHealthDeep must be pass or warn.');
  }
  if (artifact.alertsHealthDeep !== artifact.alertsDeepHealthAfter) {
    errors.push('alertsHealthDeep must match alertsDeepHealthAfter.');
  }
}

function requireRemainingWarnings(artifact) {
  const warnings = artifact?.remainingWarnings;
  if (!Array.isArray(warnings)) {
    errors.push('remainingWarnings must be an array.');
    return;
  }
  if (artifact.alertsDeepHealthAfter === 'pass' && warnings.length !== 0) {
    errors.push('remainingWarnings must be empty when alertsDeepHealthAfter is pass.');
  }
  if (artifact.alertsDeepHealthAfter === 'warn' && warnings.length === 0) {
    errors.push('remainingWarnings must be non-empty when alertsDeepHealthAfter is warn.');
  }
  for (const [index, warning] of warnings.entries()) {
    for (const key of ['reasonCode', 'criticality', 'blocker']) {
      if (!warning?.[key]) errors.push(`remainingWarnings[${index}].${key} is required.`);
    }
    if (!['required', 'optional'].includes(warning?.criticality)) {
      errors.push(`remainingWarnings[${index}].criticality must be required or optional.`);
    }
  }
}

function requireProofs(artifact) {
  const proofs = artifact?.carriedForwardProofs;
  for (const key of [
    'redisFanout',
    'watchlist',
    'websocketGateway',
    'notificationNoSend',
    'mediaSigning',
  ]) {
    if (proofs?.[key]?.status !== 'pass') {
      errors.push(`carriedForwardProofs.${key}.status must be pass.`);
    }
    if (!proofs?.[key]?.sourcePhase) {
      errors.push(`carriedForwardProofs.${key}.sourcePhase is required.`);
    }
  }
}

function requireRollback(artifact) {
  const commands = artifact?.rollbackCommands;
  if (!Array.isArray(commands) || commands.length === 0) {
    errors.push('rollbackCommands must include the alerts-service rollback command.');
    return;
  }
  const expected =
    'kubectl rollout undo deployment/alerts-service -n veyviz-qa; kubectl rollout status deployment/alerts-service -n veyviz-qa --timeout=300s';
  if (!commands.includes(expected)) {
    errors.push('rollbackCommands must include the required alerts-service rollback command.');
  }
}

function requireValidationCommands(artifact) {
  const commands = artifact?.validationCommands;
  if (!Array.isArray(commands)) {
    errors.push('validationCommands must be an array.');
    return;
  }
  for (const expected of REQUIRED_VALIDATION_COMMANDS) {
    if (!commands.includes(expected)) {
      errors.push(`validationCommands must include: ${expected}`);
    }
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

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireExactValues(artifact);
requireHealth(artifact);
requireRemainingWarnings(artifact);
requireProofs(artifact);
requireRollback(artifact);
requireValidationCommands(artifact);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 10G alerts deep health closure check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10G alerts deep health closure check passed.');
