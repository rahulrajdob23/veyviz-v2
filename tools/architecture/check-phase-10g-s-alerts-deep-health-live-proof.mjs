#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-10g-s-alerts-deep-health-live-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-10g-s-alerts-deep-health-live-proof.md';

const REQUIRED_VALUES = {
  phase: '10G-S',
  liveMutationPerformed: true,
  alertsDeploymentPatched: true,
  alertsRolloutReady: true,
  websocketGatewayProofFlagPresent: true,
  websocketGatewayProofEnvName: 'ALERTS_WEBSOCKET_GATEWAY_PROOF_CARRIED_FORWARD',
  alertsDeepHealthLiveProofExecuted: true,
  alertsHealthLive: 'pass',
  alertsHealthReady: 'pass',
  alertsHealthDeep: 'pass',
  redisFanoutProofCarriedForward: true,
  watchlistProofCarriedForward: true,
  websocketGatewayProofCarriedForward: true,
  mediaSigningProofCarriedForward: true,
  notificationNoSendProofCarriedForward: true,
  notificationSent: false,
  publicMediaExposed: false,
  alertSeedingPerformed: false,
  authTenantShortcutUsed: false,
  secretValuesPrinted: false,
  productionReady: false,
};

const REQUIRED_VALIDATION_COMMANDS = [
  'node --test tools/architecture/check-phase-10g-s-alerts-deep-health-live-proof.test.mjs',
  'node tools/architecture/check-phase-10g-s-alerts-deep-health-live-proof.mjs',
  'pnpm --filter @veyviz/alerts run build',
  'pnpm --filter @veyviz/alerts exec jest src/health/alerts-health.controller.spec.ts --runInBand',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 10G-S Alerts Deep Health Live Proof',
  'alertsDeepHealthLiveProofExecuted=true',
  'alertsDeploymentPatched=true',
  'alertsRolloutReady=true',
  'websocketGatewayProofFlagPresent=true',
  'alertsHealthLive=pass',
  'alertsHealthReady=pass',
  'alertsHealthDeep=pass',
  'productionReady=false',
  'remainingWarnings=[]',
  'No alert seeding',
  'No real notification sending',
  'No public media exposure',
  'Rollback Command',
];

const REQUIRED_DEEP_REASON_CODES = [
  'alerts-process-running',
  'mongoose-connected',
  'alerts-deep-warnings-classified',
  'alerts-redis-fanout-config-present',
  'alerts-websocket-route-ownership-proof-carried-forward',
  'alerts-notification-provider-config-present',
  'alerts-private-media-config-present',
  'alerts-watchlist-side-effect-config-present',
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
    errors.push(`Missing required Phase 10G-S file: ${filePath}`);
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

function requireRemainingWarnings(artifact) {
  if (!Array.isArray(artifact?.remainingWarnings)) {
    errors.push('remainingWarnings must be an array.');
    return;
  }
  if (artifact.remainingWarnings.length !== 0) {
    errors.push('remainingWarnings must be empty for Phase 10G-S live pass evidence.');
  }
}

function requireLiveProbe(artifact) {
  const probe = artifact?.liveHealthProbe;
  if (probe?.transport !== 'nestjs-tcp') {
    errors.push('liveHealthProbe.transport must be nestjs-tcp.');
  }
  for (const command of ['health.live', 'health.ready', 'health.deep']) {
    if (!probe?.commands?.includes(command)) {
      errors.push(`liveHealthProbe.commands must include ${command}.`);
    }
  }
  for (const code of REQUIRED_DEEP_REASON_CODES) {
    if (!probe?.deepPassingReasonCodes?.includes(code)) {
      errors.push(`liveHealthProbe.deepPassingReasonCodes must include ${code}.`);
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
requireRemainingWarnings(artifact);
requireLiveProbe(artifact);
requireRollback(artifact);
requireValidationCommands(artifact);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 10G-S alerts deep health live proof check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10G-S alerts deep health live proof check passed.');
