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

export function runMobileV1OperatorProofRequestCheck() {
  const request = read('docs/mobile-v1/operator-proof-request.md');
  const externalInputs = read('docs/mobile-v1/external-proof-inputs.md');
  const finalization = read('docs/mobile-v1/release-evidence-finalization.md');
  const operatorInputsTemplate = read('tools/quality/mobile-v1-operator-inputs-template.mjs');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(request, 'Status: parked operator action items; not release-ready.', 'Operator proof request must stay parked and not-ready.');
  assertIncludes(request, 'What We Need From You', 'Operator proof request must include the ask table.');
  assertIncludes(request, 'Safe Evidence Format', 'Operator proof request must define safe evidence format.');
  assertIncludes(request, 'Resume Order', 'Operator proof request must define resume order.');
  assertIncludes(request, 'Completion Rule', 'Operator proof request must define completion rule.');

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
    assertMatches(request, new RegExp(`\\| ${area.replace('/', '\\/')} \\|`, 'u'), `Operator proof request must list ${area}.`);
  }

  for (const unblocker of [
    'PKCE login',
    'Real device smoke',
    'Live playback',
    'Recording playback',
    'Completed export download',
    'Push fanout',
    'Pilot-volume load',
    'Operator UAT signoff',
    'Endpoint/audit matrix',
    'Internal canary',
  ]) {
    assertIncludes(request, unblocker, `Operator proof request must explain unblocker: ${unblocker}.`);
  }

  for (const safeRef of [
    'ticket://mobile-v1/',
    'evidence://mobile-v1/',
    'artifact:artifacts/mobile-v1/',
  ]) {
    assertIncludes(request, safeRef, `Operator proof request must allow ${safeRef}.`);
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
  ]) {
    assertIncludes(request, forbidden, `Operator proof request must forbid ${forbidden}.`);
  }

  for (const command of [
    'pnpm run check:mobile-v1:operator-inputs-template',
    'pnpm run check:mobile-v1:release-readiness-local',
    'pnpm run check:mobile-v1:release-evidence-finalizer',
    'node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json',
    'node tools/quality/mobile-v1-operator-inputs-template.mjs --output artifacts/mobile-v1/operator-inputs/operator-inputs.template.json',
    'node tools/quality/mobile-v1-operator-inputs-template.mjs --validate artifacts/mobile-v1/operator-inputs/operator-inputs.json',
  ]) {
    assertIncludes(request, command, `Operator proof request must include command: ${command}.`);
  }

  for (const externalArea of [
    'OIDC',
    'Devices',
    'Push',
    'Live media',
    'Recordings',
    'Storage/export',
    'Performance',
    'UAT',
    'Canary',
    'Audit',
  ]) {
    assertIncludes(externalInputs, externalArea, `External proof inputs must still list ${externalArea}.`);
  }

  assertIncludes(finalization, 'mobile-v1-release-evidence-final', 'Release finalization must still define final manifest.');
  assertIncludes(operatorInputsTemplate, 'template status must remain template-only', 'Operator input template must keep scaffolds template-only.');
  assertIncludes(operatorInputsTemplate, 'manifest status must be ready-for-live-proof-preflight or blocked', 'Operator input template must validate filled manifests.');
  assertIncludes(request, 'operator-inputs/operator-inputs.json', 'Operator proof request must mention the filled operator-input manifest.');
  assertIncludes(releaseGates, 'check:mobile-v1:operator-inputs-template', 'Release gates must mention the operator input template gate.');
  assertIncludes(releaseGates, 'check:mobile-v1:operator-proof-request', 'Release gates must mention the operator proof request gate.');
  assertIncludes(readiness, 'check:mobile-v1:operator-inputs-template', 'Release readiness must mention the operator input template gate.');
  assertIncludes(readiness, 'check:mobile-v1:operator-proof-request', 'Release readiness must mention the operator proof request gate.');
  assertIncludes(finalAudit, 'operator-proof-request.md', 'Final audit must reference the operator proof request.');

  if (packageJson.scripts?.['check:mobile-v1:operator-inputs-template'] !== 'node tools/quality/mobile-v1-operator-inputs-template.mjs --check') {
    throw new Error('Package scripts must expose check:mobile-v1:operator-inputs-template.');
  }

  if (packageJson.scripts?.['check:mobile-v1:operator-proof-request'] !== 'node tools/quality/mobile-v1-operator-proof-request-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:operator-proof-request.');
  }

  return { status: 'passed', checks: 76 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1OperatorProofRequestCheck();
    console.log(`mobile-v1-operator-proof-request PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-operator-proof-request FAILED: ${error.message}`);
    process.exit(1);
  }
}
