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

export function runMobileV1EndpointLiveEvidencePlanCheck() {
  const plan = read('docs/mobile-v1/endpoint-live-evidence-plan.md');
  const endpointMatrix = read('docs/mobile-v1/endpoint-e2e-audit-matrix.md');
  const externalInputs = read('docs/mobile-v1/external-proof-inputs.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(plan, 'Status: blocked pending external inputs.', 'Plan must not claim live proof is complete.');
  assertIncludes(plan, 'Do not mark endpoint e2e/audit complete', 'Plan must preserve no-go rule.');
  assertIncludes(plan, 'artifacts/mobile-v1/endpoint-evidence/', 'Plan must define safe artifact reference path.');

  for (const field of [
    'area:',
    'environment:',
    'tenant:',
    'role:',
    'device:',
    'timestamp:',
    'requestIds:',
    'auditQueryRef:',
    'artifactRef:',
    'result:',
    'redactions:',
  ]) {
    assertIncludes(plan, field, `Evidence template must include ${field}`);
  }

  for (const family of [
    'Auth and sessions',
    'Profile, sites, preferences, pins, and dashboard',
    'Devices and notifications',
    'Alerts and acknowledge',
    'Cameras, live groups, stream token, and WHEP',
    'Recordings, playback, export, and download',
    'LNPR, occupancy, and operations analytics',
  ]) {
    assertIncludes(plan, family, `Live evidence plan must include family: ${family}`);
    assertIncludes(endpointMatrix, family, `Endpoint matrix must include family: ${family}`);
  }

  for (const proof of [
    'authenticated success with request id',
    'unauthenticated denial',
    'missing-permission or wrong-role denial',
    'tenant or resource mismatch denial',
    'Cache-Control: no-store',
    'audit write/readback request id',
    'redaction proof',
  ]) {
    assertIncludes(plan, proof, `Live evidence plan must require ${proof}.`);
  }

  for (const forbidden of [
    'bearer, refresh, stream, playback, export, push, or provider token',
    'RTSP, MediaMTX internal location, signed URL, bucket name, object key, local `file://` URI, or raw plate text',
    'web `/web-api` contract',
  ]) {
    assertIncludes(plan, forbidden, `No-go conditions must include ${forbidden}.`);
  }

  for (const command of [
    'pnpm run check:mobile-v1:security-audit-matrix',
    'pnpm run check:mobile-v1:endpoint-audit-coverage',
    'pnpm run check:mobile-v1:endpoint-live-evidence-plan',
  ]) {
    assertIncludes(plan, command, `Plan must include command evidence for ${command}.`);
  }

  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:endpoint-live-evidence-plan'] ?? '',
    'mobile-v1-endpoint-live-evidence-plan-check.mjs',
    'Package scripts must expose check:mobile-v1:endpoint-live-evidence-plan.',
  );
  assertIncludes(
    externalInputs,
    'Endpoint e2e/audit matrix',
    'External inputs must keep audit evidence user/operator-owned.',
  );
  assertIncludes(
    releaseGates,
    'data-backed fixtures',
    'Release gates must still require data-backed fixtures.',
  );
  assertMatches(
    finalAudit,
    /Data-backed endpoint e2e\/audit proof remains pending|Data-backed e2e\/audit matrix evidence/,
    'Final audit must still list data-backed endpoint proof as pending.',
  );
  assertIncludes(
    readiness,
    'live data-backed endpoint-by-endpoint HTTP/e2e matrix proof',
    'Release readiness must still keep live endpoint proof as a blocker.',
  );

  return { status: 'passed', checks: 49 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1EndpointLiveEvidencePlanCheck();
    console.log(`mobile-v1-endpoint-live-evidence-plan PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-endpoint-live-evidence-plan FAILED: ${error.message}`);
    process.exit(1);
  }
}
