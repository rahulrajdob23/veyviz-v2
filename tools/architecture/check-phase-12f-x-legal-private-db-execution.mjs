#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12f-x-legal-private-db-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12f-x-legal-private-db-execution.md';

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'postgres://',
  'postgresql://',
  'redis://:',
  'rediss://:',
  'Bearer ',
  'Cookie:',
  'Set-Cookie:',
  'access_token',
  'refresh_token',
  'id_token',
  'password=',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12F-X file: ${filePath}`);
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

function requireEqual(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

function requireOneOf(actual, values, label) {
  if (!values.includes(actual)) errors.push(`${label} must be one of ${values.join(', ')}.`);
}

function requireFragment(source, fragment, filePath) {
  if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
}

function scanForbidden(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment)) errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireEqual(result.phase, '12F-X', 'phase');
  requireEqual(result.legalPrivateDbCreated, true, 'legalPrivateDbCreated');
  requireEqual(result.legalDbUserCreated, true, 'legalDbUserCreated');
  requireEqual(result.legalServiceUsesPrivateDb, true, 'legalServiceUsesPrivateDb');
  requireEqual(result.cloudSqlPrivateIpOnly, true, 'cloudSqlPrivateIpOnly');
  requireEqual(result.legalKubernetesSecretCreated, true, 'legalKubernetesSecretCreated');
  requireEqual(result.temporaryAdminSecretDeleted, true, 'temporaryAdminSecretDeleted');
  requireEqual(result.leastPrivilegeGrantsApplied, true, 'leastPrivilegeGrantsApplied');
  requireEqual(result.legalHealthLive, 'pass', 'legalHealthLive');
  requireOneOf(result.legalHealthReady, ['pass', 'warn'], 'legalHealthReady');
  requireOneOf(result.legalHealthDeep, ['pass', 'warn'], 'legalHealthDeep');
  requireEqual(result.topologyTrafficSwitched, false, 'topologyTrafficSwitched');
  requireEqual(result.topologyCompatibilityPreserved, true, 'topologyCompatibilityPreserved');
  requireEqual(result.legalDataMigrationPerformed, false, 'legalDataMigrationPerformed');
  requireEqual(result.policyAuditBehaviorChanged, false, 'policyAuditBehaviorChanged');
  requireEqual(result.apiGatewayRouteSwitched, false, 'apiGatewayRouteSwitched');
  requireEqual(result.secretValuesPrinted, false, 'secretValuesPrinted');
  requireEqual(result.secretValuesCommitted, false, 'secretValuesCommitted');
  requireEqual(result.rawTenantPayloadsCommitted, false, 'rawTenantPayloadsCommitted');
  requireEqual(result.productionReady, false, 'productionReady');
}

for (const fragment of [
  'Phase 12F-X Legal Private DB Execution',
  'veyviz_legal',
  'veyviz_legal_app',
  'productionReady=false',
  'No topology traffic switch.',
  'Rollback',
]) {
  requireFragment(reportSource, fragment, REPORT_PATH);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length > 0) {
  console.error('Phase 12F-X legal private DB execution check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12F-X legal private DB execution check passed.');
