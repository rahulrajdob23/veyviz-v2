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

export function runMobileV1CanaryEvidencePlanCheck() {
  const plan = read('docs/mobile-v1/canary-evidence-plan.md');
  const canary = read('docs/mobile-v1/canary-rollback-plan.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(
    plan,
    'Status: blocked pending operator canary window',
    'Canary evidence plan must not claim canary proof is complete.',
  );
  assertIncludes(
    plan,
    'artifacts/mobile-v1/canary-evidence/',
    'Canary evidence must use the safe canary evidence artifact directory.',
  );
  assertIncludes(
    canary,
    'Status: plan only; no mobile v1 canary or rollback proof has been run.',
    'Canary rollback plan must remain truthful about missing proof.',
  );

  for (const flag of [
    'MOBILE_API_V1_ENABLED',
    'MOBILE_API_V1_ALLOWED_TENANTS',
    'MOBILE_PUSH_ENABLED',
    'MOBILE_STREAM_TOKEN_ENABLED',
    'MOBILE_RECORDING_EXPORT_ENABLED',
    'MOBILE_LNPR_ENABLED',
    'MOBILE_OCCUPANCY_ANALYTICS_ENABLED',
    'MOBILE_OPERATIONS_ANALYTICS_ENABLED',
  ]) {
    assertIncludes(plan, flag, `Canary evidence plan must include flag ${flag}.`);
  }

  for (const phase of ['| 0 |', '| 1 |', '| 2 |', '| 3 |', '| 4 |']) {
    assertIncludes(plan, phase, `Canary evidence plan must include phase ${phase}.`);
  }

  for (const evidence of [
    'webSmoke',
    'endpointAudit',
    'load',
    'uat',
    'flags-before',
    'flags-after',
    'unallowlisted tenant denied',
    'web smoke passed during canary window',
  ]) {
    assertIncludes(plan, evidence, `Canary evidence artifact shape must include ${evidence}.`);
  }

  for (const monitor of [
    'mobile request count',
    'p95/p99 latency',
    'auth login',
    'tenant allowlist denial',
    'stream-token issuance',
    'WHEP offer/patch/delete',
    'recording export queue depth',
    'push registration',
    'endpoint audit write/readback',
    'web smoke',
  ]) {
    assertMatches(plan, new RegExp(monitor, 'i'), `Canary evidence plan must require monitor: ${monitor}.`);
  }

  for (const rollback of [
    'feature flags changed',
    'tenant allowlist before/after',
    'mobile route denial result',
    'web smoke result after rollback',
    'session revocation',
    'residual user impact',
  ]) {
    assertIncludes(plan, rollback, `Canary rollback evidence must include ${rollback}.`);
  }

  for (const forbidden of [
    'bearer tokens',
    'refresh tokens',
    'stream tokens',
    'push tokens',
    'RTSP',
    'MediaMTX internals',
    'signed URLs',
    'bucket names',
    'object keys',
    'file://',
    'raw plate text',
    'private media',
    'provider payloads',
    '/web-api',
  ]) {
    assertIncludes(plan, forbidden, `Canary no-go list must forbid ${forbidden}.`);
  }

  for (const doc of [releaseGates, readiness, finalAudit]) {
    assertIncludes(
      doc,
      'check:mobile-v1:canary-evidence-plan',
      'Release docs must reference the canary evidence plan gate.',
    );
  }
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:canary-evidence-plan'] ?? '',
    'mobile-v1-canary-evidence-plan-check.mjs',
    'Package scripts must expose check:mobile-v1:canary-evidence-plan.',
  );

  return { status: 'passed', checks: 59 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1CanaryEvidencePlanCheck();
    console.log(`mobile-v1-canary-evidence-plan PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-canary-evidence-plan FAILED: ${error.message}`);
    process.exit(1);
  }
}