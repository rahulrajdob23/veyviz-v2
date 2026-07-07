#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-10f-alerts-private-media-signing-wif.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-10f-alerts-private-media-signing-wif.md';

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
  'BEGIN OPENSSH PRIVATE KEY',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'redis://:',
  'rediss://:',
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
    errors.push(`Missing required Phase 10F file: ${filePath}`);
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
  requireEqual(result.phase, '10F', 'phase');
  requireEqual(result.alertsWorkloadIdentityConfigured, true, 'alertsWorkloadIdentityConfigured');
  requireEqual(result.alertsServiceAccountAnnotated, true, 'alertsServiceAccountAnnotated');
  requireOneOf(result.privateMediaSigningStatus, ['pass', 'blocked'], 'privateMediaSigningStatus');
  requireEqual(result.privateMediaBucketPublicAccess, 'prevented', 'privateMediaBucketPublicAccess');
  requireEqual(result.signedUrlGenerated, false, 'signedUrlGenerated');
  requireEqual(result.publicMediaExposed, false, 'publicMediaExposed');
  requireEqual(result.secretValuesPrinted, false, 'secretValuesPrinted');
  requireEqual(result.secretKeyJsonCreated, false, 'secretKeyJsonCreated');
  requireEqual(result.secretKeyJsonCommitted, false, 'secretKeyJsonCommitted');
  requireEqual(result.broadStorageAdminGranted, false, 'broadStorageAdminGranted');
  requireEqual(result.publicIngressCreated, false, 'publicIngressCreated');
  requireEqual(result.alertsHealthLive, 'pass', 'alertsHealthLive');
  requireEqual(result.alertsHealthReady, 'pass', 'alertsHealthReady');
  requireOneOf(result.alertsHealthDeep, ['pass', 'warn'], 'alertsHealthDeep');
  requireEqual(result.productionReady, false, 'productionReady');
}

for (const fragment of [
  'Phase 10F Alerts Private Media Signing WIF',
  'Alerts Workload Identity is configured',
  'Private media signing status',
  'productionReady=false',
  'No public media was exposed.',
  'Rollback',
]) {
  requireFragment(reportSource, fragment, REPORT_PATH);
}

scanForbidden(ARTIFACT_PATH, artifactSource);
scanForbidden(REPORT_PATH, reportSource);

if (errors.length > 0) {
  console.error('Phase 10F alerts private media signing WIF check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 10F alerts private media signing WIF check passed.');
