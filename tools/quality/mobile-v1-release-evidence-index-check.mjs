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

export function runMobileV1ReleaseEvidenceIndexCheck() {
  const index = read('docs/mobile-v1/release-evidence-index.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(index, 'Status: not release-ready.', 'Release evidence index must not claim readiness.');
  assertIncludes(index, 'Release Definition Of Done Evidence Matrix', 'Release evidence index must include the DoD matrix.');
  assertIncludes(index, 'Do not mark mobile v1 ready', 'Release evidence index must preserve the no-ready rule.');

  for (const requirement of [
    '/api/mobile/v1` endpoints complete',
    'Existing web APIs and web UI pass regression tests',
    'Mobile APIs enforce auth, tenant, site, floor, zone, camera, recording, LNPR, and role permissions',
    'Dashboard and live APIs are bounded, summarized, and performance-tested',
    'Stream token uses short-lived opaque token/proxy handoff',
    'Recording export is async, idempotent, permissioned, audited, rate-limited',
    'Alert acknowledge is idempotent and audited',
    'LNPR data is masked/permissioned',
    'Notification inbox and device token lifecycle are safe',
    'Native app handles auth refresh, logout, cache clearing, offline states, slow networks, and media playback safely',
    'UAT scripts exist for guard, operator, manager, admin, and viewer roles',
    'Canary rollout and rollback plan exist',
    'Production mobile feature flags are off by default until explicitly enabled',
  ]) {
    assertIncludes(index, requirement, `Release evidence index must include requirement: ${requirement}.`);
  }

  for (const gate of [
    'check:mobile-v1:release-readiness-local',
    'check:mobile-v1:endpoint-audit-coverage',
    'check:mobile-v1:web-nonregression',
    'check:mobile-v1:security-audit-matrix',
    'check:mobile-v1:local-performance-safety',
    'check:mobile-v1:native-media-boundary',
    'check:mobile-v1:push-provider-readiness',
    'check:mobile-v1:native-screen-bridge',
    'check:mobile-v1:native-device-proof-tool',
    'check:mobile-v1:uat-evidence-plan',
    'check:mobile-v1:canary-evidence-plan',
    'check:mobile-v1:observability-evidence-plan',
  ]) {
    assertIncludes(index, gate, `Release evidence index must reference gate ${gate}.`);
  }

  for (const artifactPath of [
    'artifacts/mobile-v1/endpoint-evidence/',
    'artifacts/mobile-v1/load-evidence/',
    'artifacts/mobile-v1/native-device-proof/latest/native-device-proof-preflight.json',
    'artifacts/mobile-v1/uat-evidence/',
    'artifacts/mobile-v1/observability-evidence/',
    'artifacts/mobile-v1/canary-evidence/',
    'artifacts/mobile-v1/web-regression/',
    'artifacts/mobile-v1/native-device/',
    'artifacts/mobile-v1/media/',
    'artifacts/mobile-v1/push/',
    'artifacts/mobile-v1/storage-export/',
    'artifacts/mobile-v1/rollback/',
  ]) {
    assertIncludes(index, artifactPath, `Release evidence index must require artifact path ${artifactPath}.`);
  }
  for (const missingProof of [
    'data-backed endpoint-by-endpoint HTTP/e2e and audit readback',
    'final same-window web build/smoke during canary',
    'pilot-volume load evidence',
    'real WHEP camera stream proof on iOS and Android',
    'storage/export canary',
    'live idempotency retry',
    'live full-plate denied/masked proof',
    'FCM/APNs delivery',
    'real iOS/Android device smoke',
    'role/device matrix execution',
    'canary execution',
    'live flag snapshot before/after canary',
  ]) {
    assertIncludes(index, missingProof, `Release evidence index must list missing live proof: ${missingProof}.`);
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
  ]) {
    assertIncludes(index, forbidden, `Release evidence index must forbid ${forbidden}.`);
  }

  assertMatches(index, /\| 13 \|/u, 'Release evidence index must include all 13 DoD rows.');
  assertIncludes(releaseGates, 'check:mobile-v1:release-evidence-index', 'Release gates must mention the release evidence index gate.');
  assertIncludes(readiness, 'check:mobile-v1:release-evidence-index', 'Release readiness must mention the release evidence index gate.');
  assertIncludes(finalAudit, 'release-evidence-index.md', 'Final audit must reference the release evidence index.');

  if (packageJson.scripts?.['check:mobile-v1:release-evidence-index'] !== 'node tools/quality/mobile-v1-release-evidence-index-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:release-evidence-index.');
  }

  return { status: 'passed', checks: 82 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1ReleaseEvidenceIndexCheck();
    console.log(`mobile-v1-release-evidence-index PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-release-evidence-index FAILED: ${error.message}`);
    process.exit(1);
  }
}
