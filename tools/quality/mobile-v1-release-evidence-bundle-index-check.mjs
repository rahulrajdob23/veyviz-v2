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

function assertNotMatches(source, pattern, message) {
  if (pattern.test(source)) throw new Error(message);
}

export function runMobileV1ReleaseEvidenceBundleIndexCheck() {
  const index = read('docs/mobile-v1/release-evidence-bundle-index.md');
  const manifestContract = read('docs/mobile-v1/release-evidence-manifest-contract.md');
  const finalization = read('docs/mobile-v1/release-evidence-finalization.md');
  const operatorRequest = read('docs/mobile-v1/operator-proof-request.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(index, 'Status: bundle-shape only; not release-ready', 'Bundle index must not claim release readiness.');
  assertIncludes(index, 'artifact:artifacts/mobile-v1/', 'Bundle index must use the mobile v1 artifact root.');
  assertIncludes(index, 'operator-proof-request.md', 'Bundle index must link operator proof intake.');
  assertIncludes(index, 'ticket://mobile-v1/', 'Bundle index must document ticket refs under mobile-v1 only.');
  assertIncludes(index, 'evidence://mobile-v1/', 'Bundle index must document mobile-v1 evidence refs.');
  assertIncludes(index, 'release-evidence-manifest-contract.md', 'Bundle index must link manifest contract.');

  for (const [label, source] of [
    ['bundle index', index],
    ['operator proof request', operatorRequest],
    ['release gates', releaseGates],
    ['release readiness', readiness],
    ['final integration audit', finalAudit],
    ['manifest contract', manifestContract],
  ]) {
    assertNotMatches(source, /ticket:\/\/(?!mobile-v1\/)/u, `${label} must not contain unscoped ticket refs.`);
  }

  for (const [field, bundlePath] of [
    ['endpointEvidence', 'artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json'],
    ['loadEvidence', 'artifact:artifacts/mobile-v1/load-evidence/run/summary.json'],
    ['uatEvidence', 'artifact:artifacts/mobile-v1/uat-evidence/run/summary.json'],
    ['observabilityEvidence', 'artifact:artifacts/mobile-v1/observability-evidence/run/summary.json'],
    ['canaryEvidence', 'artifact:artifacts/mobile-v1/canary-evidence/run/summary.json'],
    ['webRegressionEvidence', 'artifact:artifacts/mobile-v1/web-regression/run/summary.json'],
    ['nativeDeviceEvidence', 'artifact:artifacts/mobile-v1/native-device/run/summary.json'],
    ['mediaEvidence', 'artifact:artifacts/mobile-v1/media/run/summary.json'],
    ['pushEvidence', 'artifact:artifacts/mobile-v1/push/run/summary.json'],
    ['storageExportEvidence', 'artifact:artifacts/mobile-v1/storage-export/run/summary.json'],
    ['rollbackEvidence', 'artifact:artifacts/mobile-v1/rollback/run/summary.json'],
  ]) {
    assertIncludes(index, field, `Bundle index must document manifest field ${field}.`);
    assertIncludes(index, bundlePath, `Bundle index must document path ${bundlePath}.`);
    assertIncludes(manifestContract, field, `Manifest contract must document ${field}.`);
  }

  for (const id of Array.from({ length: 13 }, (_, index) => index + 1)) {
    assertIncludes(index, `artifact:artifacts/mobile-v1/release-final/dod-${id}.json`, `Bundle index must document DoD row artifact ${id}.`);
  }

  for (const field of [
    'runId',
    'environment',
    'window.startedAt',
    'window.endedAt',
    'tenantAlias',
    'roles',
    'devices',
    'requestIds',
    'auditIds',
    'result',
    'redactions',
    'owner',
    'approvedBy',
  ]) {
    assertIncludes(index, field, `Bundle summaries must include ${field}.`);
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
    assertIncludes(index, forbidden, `Bundle index must forbid ${forbidden}.`);
  }

  for (const step of [
    'Collect safe operator references',
    'Generate or attach redacted summary artifacts',
    'Generate one DoD row artifact',
    'same release window',
    'Build `artifacts/mobile-v1/release-final/manifest.json`',
    'Run the finalizer',
  ]) {
    assertIncludes(index, step, `Bundle index must include assembly step: ${step}.`);
  }

  for (const command of [
    'pnpm run check:mobile-v1:release-evidence-bundle-index',
    'pnpm run check:mobile-v1:release-evidence-manifest-contract',
    'pnpm run check:mobile-v1:release-evidence-finalizer',
    'node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json',
  ]) {
    assertIncludes(index, command, `Bundle index must include command: ${command}.`);
  }

  assertIncludes(finalization, 'release-evidence-bundle-index.md', 'Release finalization must link the bundle index.');
  assertIncludes(operatorRequest, 'ticket://mobile-v1/', 'Operator request must use mobile-v1 ticket refs.');
  assertIncludes(operatorRequest, 'evidence://mobile-v1/', 'Operator request must use mobile-v1 evidence refs.');
  assertIncludes(operatorRequest, 'artifact:artifacts/mobile-v1/', 'Operator request must use safe artifact refs.');
  assertIncludes(releaseGates, 'check:mobile-v1:release-evidence-bundle-index', 'Release gates must mention the bundle index gate.');
  assertIncludes(readiness, 'check:mobile-v1:release-evidence-bundle-index', 'Release readiness must mention the bundle index gate.');
  assertIncludes(finalAudit, 'release-evidence-bundle-index.md', 'Final audit must reference the bundle index.');

  assertMatches(index, /Mobile v1 remains not release-ready/u, 'Bundle index must preserve the not-ready rule.');

  if (packageJson.scripts?.['check:mobile-v1:release-evidence-bundle-index'] !== 'node tools/quality/mobile-v1-release-evidence-bundle-index-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:release-evidence-bundle-index.');
  }

  return { status: 'passed', checks: 86 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1ReleaseEvidenceBundleIndexCheck();
    console.log(`mobile-v1-release-evidence-bundle-index PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-release-evidence-bundle-index FAILED: ${error.message}`);
    process.exit(1);
  }
}
