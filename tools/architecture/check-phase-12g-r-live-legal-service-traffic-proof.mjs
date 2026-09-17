#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12g-r-live-legal-service-traffic-proof.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12g-r-live-legal-service-traffic-proof.md';
const GATEWAY_LEGAL_SERVICE = 'services/api-gateway/src/api/legal/legal.service.ts';

const REQUIRED_VALUES = {
  phase: '12G-R',
  objective: 'live-legal-service-traffic-proof-after-source-switch',
  domain: 'app.veyviz.com',
  sourceMutationPerformed: false,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  legalServiceDeploymentReady: true,
  topologyServiceDeploymentReady: true,
  apiGatewayDeploymentReady: true,
  gatewayLegalHostEnvObserved: 'legal-service',
  gatewayLegalPortEnvObserved: '7001',
  legalServiceTargetUsed: true,
  legalPrivateDbTarget: 'veyviz_legal',
  topologyCompatibilityPreserved: true,
  topologyLegalCodeDeleted: false,
  legalDataMigrationPerformed: false,
  legalDataMigrationStatus: 'not-proven-no-customer-data-assumed',
  tenantAuthPreserved: true,
  tenantALegalAcceptanceSatisfied: true,
  tenantBLegalAcceptanceSatisfied: true,
  legalAcceptancePath: '/web-api/legal/accept',
  gatewayAuthenticatedSoakRerunStatus: 'pass',
  gatewayAuthenticatedSoakRounds: 60,
  lprAuthenticatedSmokeRerunStatus: 'pass-after-transient-session-timeout-rerun',
  lprTransientFirstFailureClass: 'browser-session-navigation-timeout-before-lpr-route',
  legalPreconditionObservedAfterAcceptance: false,
  webHtml404Observed: false,
  oidcMismatchObserved: false,
  writeMethodsUsedOutsideLegalAcceptance: false,
  secretValuesPrinted: false,
  secretValuesDecoded: false,
  tokensPrinted: false,
  storageStatesCommitted: false,
  authDisabled: false,
  tenantSemanticShortcutAdded: false,
  productionReady: false,
};

const REQUIRED_VALIDATIONS = [
  'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts --project=chromium --reporter=line',
  'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/lpr-public-smoke.spec.ts --project=chromium --reporter=line',
  'node --test tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.test.mjs',
  'node tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12G-R Live Legal Service Traffic Proof',
  '`legalServiceDeploymentReady=true`',
  '`apiGatewayDeploymentReady=true`',
  '`legalServiceTargetUsed=true`',
  '`tenantALegalAcceptanceSatisfied=true`',
  '`tenantBLegalAcceptanceSatisfied=true`',
  '/web-api/legal/accept',
  'No legal guard was bypassed',
  'No legal data migration was proven',
  '`productionReady=false`',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  '.eyJ',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12G-R file: ${filePath}`);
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

function requireArrayIncludes(actual, expected, label) {
  if (!Array.isArray(actual)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const value of expected) {
    if (!actual.includes(value)) errors.push(`${label} must include ${JSON.stringify(value)}.`);
  }
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const gatewaySource = readRequired(GATEWAY_LEGAL_SERVICE);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
  requireArrayIncludes(artifact.validationCommands, REQUIRED_VALIDATIONS, 'validationCommands');
  if (!String(artifact.legalServiceImageDigest ?? '').includes('@sha256:')) {
    errors.push('legalServiceImageDigest must be immutable digest-pinned.');
  }
  if (!String(artifact.apiGatewayImageDigest ?? '').includes('@sha256:')) {
    errors.push('apiGatewayImageDigest must be immutable digest-pinned.');
  }
}

if (!gatewaySource.includes("defaultHost: 'legal-service'")) {
  errors.push(`${GATEWAY_LEGAL_SERVICE} must default to legal-service.`);
}
if (gatewaySource.includes("defaultHost: 'topology-service'")) {
  errors.push(`${GATEWAY_LEGAL_SERVICE} must not default legal traffic to topology-service.`);
}

for (const fragment of REQUIRED_REPORT_FRAGMENTS) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12G-R live legal service traffic proof failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12G-R live legal service traffic proof passed.');
