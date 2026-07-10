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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function runMobileV1ReleaseEvidenceManifestContractCheck() {
  const contract = read('docs/mobile-v1/release-evidence-manifest-contract.md');
  const finalization = read('docs/mobile-v1/release-evidence-finalization.md');
  const finalizer = read('tools/quality/mobile-v1-release-evidence-finalizer.mjs');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(contract, 'Status: contract-only; not release-ready', 'Manifest contract must not claim release readiness.');
  assertIncludes(contract, 'mobile-v1-release-evidence-final', 'Manifest contract must name the final suite.');
  assertIncludes(contract, 'artifacts/mobile-v1/release-final/manifest.json', 'Manifest contract must name the manifest path.');

  for (const field of [
    '`suite`',
    '`runId`',
    '`environment`',
    '`status`',
    '`decision`',
    '`window.startedAt`',
    '`window.endedAt`',
  ]) {
    assertIncludes(contract, field, `Manifest contract must document ${field}.`);
  }

  const requiredEvidenceRefs = {
    endpointEvidence: 'artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json',
    loadEvidence: 'artifact:artifacts/mobile-v1/load-evidence/run/summary.json',
    uatEvidence: 'artifact:artifacts/mobile-v1/uat-evidence/run/summary.json',
    observabilityEvidence: 'artifact:artifacts/mobile-v1/observability-evidence/run/summary.json',
    canaryEvidence: 'artifact:artifacts/mobile-v1/canary-evidence/run/summary.json',
    webRegressionEvidence: 'artifact:artifacts/mobile-v1/web-regression/run/summary.json',
    nativeDeviceEvidence: 'artifact:artifacts/mobile-v1/native-device/run/summary.json',
    mediaEvidence: 'artifact:artifacts/mobile-v1/media/run/summary.json',
    pushEvidence: 'artifact:artifacts/mobile-v1/push/run/summary.json',
    storageExportEvidence: 'artifact:artifacts/mobile-v1/storage-export/run/summary.json',
    rollbackEvidence: 'artifact:artifacts/mobile-v1/rollback/run/summary.json',
  };

  for (const [area, expectedRef] of Object.entries(requiredEvidenceRefs)) {
    assertIncludes(contract, area, `Manifest contract must document evidence area ${area}.`);
    assertIncludes(contract, expectedRef, `Manifest contract must document exact final bundle ref for ${area}.`);
    assertMatches(finalizer, new RegExp(`${area}\\s*:\\s*'${escapeRegExp(expectedRef)}'`, 'u'), `Finalizer must enforce exact evidence ref for ${area}.`);
  }

  for (const id of Array.from({ length: 13 }, (_, index) => index + 1)) {
    assertMatches(contract, new RegExp(`\\| ${id} \\|`, 'u'), `Manifest contract must document DoD row ${id}.`);
  }

  for (const check of [
    'allDodRowsPassed',
    'sameWindowEvidence',
    'webRegressionPassed',
    'tenantIsolationPassed',
    'auditReadbackPassed',
    'loadPassed',
    'uatPassed',
    'canaryRollbackReady',
    'secretsRedacted',
    'noGoConditionsAbsent',
  ]) {
    assertIncludes(contract, check, `Manifest contract must document final check ${check}.`);
    assertIncludes(finalizer, `'${check}'`, `Finalizer must enforce final check ${check}.`);
  }

  for (const enforcement of [
    ['readEvidenceArtifact', 'Finalizer must dereference evidence artifacts.'],
    ['artifact does not exist', 'Finalizer must reject missing artifacts.'],
    ['.runId must match manifest.runId', 'Finalizer must bind artifacts to the release run.'],
    ['.window must exactly match the manifest window', 'Finalizer must bind artifacts to the release window.'],
    ['must be unique', 'Finalizer must reject duplicate DoD rows.'],
    ['.approvedBy is required', 'Finalizer must require artifact approval.'],
  ]) {
    assertIncludes(finalizer, enforcement[0], enforcement[1]);
  }
  assertIncludes(contract, 'Every exact final bundle reference is dereferenced', 'Manifest contract must document artifact dereferencing.');
  assertIncludes(contract, 'Rows must be unique', 'Manifest contract must document unique DoD rows.');

  for (const safeRef of [
    'artifact:artifacts/mobile-v1/',
    'evidence://mobile-v1/',
    'ticket://mobile-v1/',
  ]) {
    assertIncludes(contract, safeRef, `Manifest contract must allow ${safeRef}.`);
    assertIncludes(finalizer, safeRef, `Finalizer must allow ${safeRef}.`);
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
    assertIncludes(contract, forbidden, `Manifest contract must forbid ${forbidden}.`);
  }

  for (const command of [
    'pnpm run check:mobile-v1:release-evidence-manifest-contract',
    'pnpm run check:mobile-v1:release-evidence-finalizer',
    'node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json',
  ]) {
    assertIncludes(contract, command, `Manifest contract must include command: ${command}.`);
  }

  assertIncludes(finalization, 'release-evidence-manifest-contract.md', 'Release finalization must link the manifest contract.');
  assertIncludes(releaseGates, 'check:mobile-v1:release-evidence-manifest-contract', 'Release gates must mention the manifest contract gate.');
  assertIncludes(readiness, 'check:mobile-v1:release-evidence-manifest-contract', 'Release readiness must mention the manifest contract gate.');
  assertIncludes(finalAudit, 'release-evidence-manifest-contract.md', 'Final audit must reference the manifest contract.');

  if (packageJson.scripts?.['check:mobile-v1:release-evidence-manifest-contract'] !== 'node tools/quality/mobile-v1-release-evidence-manifest-contract-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:release-evidence-manifest-contract.');
  }

  return { status: 'passed', checks: 91 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1ReleaseEvidenceManifestContractCheck();
    console.log(`mobile-v1-release-evidence-manifest-contract PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-release-evidence-manifest-contract FAILED: ${error.message}`);
    process.exit(1);
  }
}
