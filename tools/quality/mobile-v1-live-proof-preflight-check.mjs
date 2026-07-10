#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

export function runMobileV1LiveProofPreflightCheck() {
  const preflight = read('docs/mobile-v1/live-proof-preflight.md');
  const operatorRequest = read('docs/mobile-v1/operator-proof-request.md');
  const operatorInputsTemplate = read('tools/quality/mobile-v1-operator-inputs-template.mjs');
  const externalInputs = read('docs/mobile-v1/external-proof-inputs.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(preflight, 'Status: preflight-only; not release-ready.', 'Live proof preflight must not claim readiness.');
  assertIncludes(preflight, 'Required Safe Refs Before Starting', 'Live proof preflight must include required safe refs.');
  assertIncludes(preflight, 'Preflight Order', 'Live proof preflight must define order.');
  assertIncludes(preflight, 'No-Go Conditions', 'Live proof preflight must include no-go conditions.');
  assertIncludes(preflight, 'Release Rule', 'Live proof preflight must preserve release rule.');

  for (const area of [
    'OIDC/Auth',
    'Devices',
    'Camera/WHEP',
    'Recordings/media',
    'Storage/export',
    'Push',
    'Pilot data volume',
    'UAT roles/window',
    'Monitoring/audit access',
    'Canary/rollback authority',
  ]) {
    assertMatches(preflight, new RegExp(`\\| ${area.replace('/', '\\/')} \\|`, 'u'), `Preflight must list ${area}.`);
    assertIncludes(operatorRequest, area, `Operator proof request must also list ${area}.`);
  }

  for (const safeRef of [
    'ticket://mobile-v1/oidc-auth',
    'ticket://mobile-v1/device-matrix',
    'ticket://mobile-v1/whep-camera',
    'ticket://mobile-v1/recordings-media',
    'ticket://mobile-v1/storage-export',
    'ticket://mobile-v1/push',
    'ticket://mobile-v1/pilot-data-volume',
    'ticket://mobile-v1/uat-window',
    'ticket://mobile-v1/monitoring-audit',
    'ticket://mobile-v1/canary-rollback',
    'evidence://mobile-v1/auth-smoke',
    'evidence://mobile-v1/device-smoke',
    'evidence://mobile-v1/media-live',
    'evidence://mobile-v1/recording-playback',
    'evidence://mobile-v1/storage-export',
    'evidence://mobile-v1/push-canary',
    'evidence://mobile-v1/load',
    'evidence://mobile-v1/uat',
    'evidence://mobile-v1/observability',
    'evidence://mobile-v1/canary',
  ]) {
    assertIncludes(preflight, safeRef, `Preflight must require safe ref ${safeRef}.`);
  }

  for (const blocker of [
    'allowed/disabled/revoked/missing-permission/cross-tenant users',
    'real Android and iOS coverage',
    'WHEP-capable camera',
    'allowed and denied recording pair',
    'private storage/export path',
    'provider config owner',
    'sites/floors/zones/cameras/alerts/recordings/LNPR/notifications/devices',
    'UAT window',
    'audit/log readback access',
    'flag owner, support owner, rollback owner',
  ]) {
    assertIncludes(preflight, blocker, `Preflight must list stop condition: ${blocker}.`);
  }

  for (const command of [
    'pnpm run check:mobile-v1:operator-inputs-template',
    'pnpm run check:mobile-v1:live-proof-preflight',
    'pnpm run check:mobile-v1:operator-proof-request',
    'pnpm run check:mobile-v1:release-readiness-local',
    'pnpm run check:mobile-v1:final-integration-audit',
  ]) {
    assertIncludes(preflight, command, `Preflight must include command: ${command}.`);
  }

  for (const forbidden of [
    'bearer tokens',
    'refresh tokens',
    'stream tokens',
    'push tokens',
    'RTSP',
    'MediaMTX',
    'signed URLs',
    'bucket/object keys',
    'file://',
    'raw plate text',
    'private media',
    'provider payloads',
    'raw production payload dumps',
    '/web-api',
    '/api/media',
    'secrets',
    'passwords',
    'certificates',
    'direct database credentials',
    'direct storage credentials',
    'Redis credentials',
    'Mongo credentials',
    'unredacted tenant/user PII',
  ]) {
    assertIncludes(preflight, forbidden, `Preflight must forbid ${forbidden}.`);
  }

  for (const externalArea of ['OIDC', 'Devices', 'Push', 'Live media', 'Recordings', 'Storage/export', 'Performance', 'UAT', 'Canary', 'Audit']) {
    assertIncludes(externalInputs, externalArea, `External proof inputs must still include ${externalArea}.`);
  }

  assertIncludes(preflight, 'operator-inputs/operator-inputs.json', 'Preflight must mention the filled operator-input manifest.');
  assertIncludes(preflight, 'mobile-v1-operator-inputs-template.mjs --validate artifacts/mobile-v1/operator-inputs/operator-inputs.json', 'Preflight must require operator-input manifest validation.');
  assertIncludes(operatorInputsTemplate, 'template status must remain template-only', 'Operator inputs template must keep scaffolds template-only.');
  assertIncludes(operatorInputsTemplate, 'manifest status must be ready-for-live-proof-preflight or blocked', 'Operator inputs template must validate filled manifests.');
  assertIncludes(releaseGates, 'check:mobile-v1:operator-inputs-template', 'Release gates must mention the operator input template gate.');
  assertIncludes(releaseGates, 'check:mobile-v1:live-proof-preflight', 'Release gates must mention the live proof preflight gate.');
  assertIncludes(readiness, 'check:mobile-v1:operator-inputs-template', 'Release readiness must mention the operator input template gate.');
  assertIncludes(readiness, 'check:mobile-v1:live-proof-preflight', 'Release readiness must mention the live proof preflight gate.');
  assertIncludes(finalAudit, 'live-proof-preflight.md', 'Final audit must reference live proof preflight.');

  if (packageJson.scripts?.['check:mobile-v1:operator-inputs-template'] !== 'node tools/quality/mobile-v1-operator-inputs-template.mjs --check') {
    throw new Error('Package scripts must expose check:mobile-v1:operator-inputs-template.');
  }

  if (packageJson.scripts?.['check:mobile-v1:live-proof-preflight'] !== 'node tools/quality/mobile-v1-live-proof-preflight-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:live-proof-preflight.');
  }

  return { status: 'passed', checks: 90 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1LiveProofPreflightCheck();
    console.log(`mobile-v1-live-proof-preflight PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-live-proof-preflight FAILED: ${error.message}`);
    process.exit(1);
  }
}
