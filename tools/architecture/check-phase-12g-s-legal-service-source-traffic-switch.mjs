#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12g-s-legal-service-source-traffic-switch.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12g-s-legal-service-source-traffic-switch.md';
const GATEWAY_LEGAL_SERVICE = 'services/api-gateway/src/api/legal/legal.service.ts';
const LEGAL_CONTROLLER = 'services/legal/src/legal-command.controller.ts';
const LEGAL_SERVICE = 'services/legal/src/legal.service.ts';
const LEGAL_MODULE = 'services/legal/src/legal.module.ts';
const LEGAL_MONGO_MODULE = 'services/legal/src/config/mongo.module.ts';

const REQUIRED_VALUES = {
  phase: '12G-S',
  objective: 'legal-service-source-traffic-switch',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  legalServiceHandlersImplemented: true,
  legalServiceTargetUsedByGatewaySource: true,
  legalPrivateDbTargetConfigured: true,
  legalPrivateDbTarget: 'veyviz_legal',
  topologyCompatibilityPreserved: true,
  topologyLegalCodeDeleted: false,
  legalDataMigrationPerformed: false,
  legalLiveRolloutPerformed: false,
  policyAuditBehaviorPreserved: true,
  tenantAuthPreserved: true,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  productionReady: false,
};

const REQUIRED_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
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
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12G-S file: ${filePath}`);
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

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const gatewaySource = readRequired(GATEWAY_LEGAL_SERVICE);
const controllerSource = readRequired(LEGAL_CONTROLLER);
const serviceSource = readRequired(LEGAL_SERVICE);
const moduleSource = readRequired(LEGAL_MODULE);
const mongoSource = readRequired(LEGAL_MONGO_MODULE);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

if (!gatewaySource.includes("hostEnvKeys: ['LEGAL_SERVICE_HOST', 'LEGAL_HOST']")) {
  errors.push(`${GATEWAY_LEGAL_SERVICE} must target legal-service host env keys.`);
}
if (!gatewaySource.includes("portEnvKeys: ['LEGAL_SERVICE_PORT', 'LEGAL_PORT']")) {
  errors.push(`${GATEWAY_LEGAL_SERVICE} must target legal-service port env keys.`);
}
if (gatewaySource.includes("hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST']")) {
  errors.push(`${GATEWAY_LEGAL_SERVICE} must not target topology-service for legal commands.`);
}
for (const command of REQUIRED_COMMANDS) {
  if (!controllerSource.includes(command))
    errors.push(`${LEGAL_CONTROLLER} must handle ${command}.`);
  if (!gatewaySource.includes(command))
    errors.push(`${GATEWAY_LEGAL_SERVICE} must send ${command}.`);
}
if (!serviceSource.includes('class LegalService')) {
  errors.push(`${LEGAL_SERVICE} must define LegalService.`);
}
if (!moduleSource.includes('LegalCommandController') || !moduleSource.includes('LegalService')) {
  errors.push(`${LEGAL_MODULE} must wire legal command controller and service.`);
}
if (!mongoSource.includes('veyviz_legal') || !mongoSource.includes('LEGAL_MONGO_URI')) {
  errors.push(`${LEGAL_MONGO_MODULE} must target legal private DB config.`);
}
for (const fragment of ['Phase 12G-S', 'legal-service', 'veyviz_legal', 'productionReady=false']) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include: ${fragment}`);
}

scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12G-S legal-service source traffic switch failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12G-S legal-service source traffic switch passed.');
