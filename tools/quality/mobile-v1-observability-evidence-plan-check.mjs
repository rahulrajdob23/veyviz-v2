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

export function runMobileV1ObservabilityEvidencePlanCheck() {
  const plan = read('docs/mobile-v1/observability-evidence-plan.md');
  const canary = read('docs/mobile-v1/canary-evidence-plan.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(plan, 'Status: blocked pending live monitoring access', 'Observability evidence plan must stay blocked until live monitoring proof exists.');
  assertIncludes(plan, 'artifacts/mobile-v1/observability-evidence/', 'Observability evidence plan must define the safe artifact path.');
  assertIncludes(plan, 'suite": "mobile-v1-observability-evidence"', 'Observability evidence manifest must identify the suite.');
  assertIncludes(plan, 'runId', 'Observability evidence manifest must include a run id.');
  assertIncludes(plan, 'monitorRefs', 'Observability evidence manifest must include monitor refs.');
  assertIncludes(plan, 'rollbackSignalsCaptured', 'Observability evidence manifest must capture rollback signals.');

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
    assertIncludes(plan, flag, `Observability evidence plan must include feature flag ${flag}.`);
  }

  for (const area of [
    'Mobile API traffic',
    'Auth/session',
    'Permission/tenant safety',
    'Dashboard/live/list reads',
    'Stream/media',
    'Recording export',
    'Push/deep links',
    'Web protection',
  ]) {
    assertIncludes(plan, area, `Observability monitor matrix must include ${area}.`);
  }

  for (const monitor of [
    'mobile API request count',
    'route family',
    'status class',
    'p50/p95/p99 latency',
    'timeout rate',
    '4xx rate',
    '5xx rate',
    'auth failures',
    'refresh failures',
    'tenant allowlist denial',
    'tenant mismatch denial',
    'missing-permission denial',
    'audit write/readback success',
    'dashboard',
    'live groups',
    'alerts',
    'recordings',
    'LNPR',
    'notifications',
    'stream-token issuance/failure',
    'WHEP offer/patch/delete',
    'expired token denial',
    'wrong-camera token denial',
    'export queued/running/completed/failed',
    'queue depth',
    'push registration',
    'provider delivery',
    'revoked-device denial',
    'web smoke status',
    'shared backend health',
  ]) {
    assertMatches(plan, new RegExp(monitor, 'i'), `Observability evidence plan must require monitor: ${monitor}.`);
  }

  for (const logQuery of [
    '/api/mobile/v1',
    'MOBILE_UNAUTHENTICATED',
    'MOBILE_SESSION_EXPIRED',
    'MOBILE_PERMISSION_DENIED',
    'MOBILE_TENANT_MISMATCH',
    'MOBILE_RATE_LIMITED',
    'MOBILE_ACTION_BACKEND_PENDING',
    'MOBILE_UPSTREAM_UNAVAILABLE',
    'Endpoint audit write/readback',
    'Web smoke and protected web-route checks',
  ]) {
    assertIncludes(plan, logQuery, `Observability evidence plan must include log query proof: ${logQuery}.`);
  }

  for (const forbidden of [
    'bearer token',
    'refresh token',
    'stream token',
    'push token',
    'RTSP',
    'MediaMTX',
    'signed URL',
    'bucket name',
    'object key',
    'file://',
    'raw plate text',
    'private media',
    'provider payload',
    '/web-api',
    'raw production payload dump',
    'unredacted tenant/user PII',
    'secret-bearing log query output',
  ]) {
    assertIncludes(plan, forbidden, `Observability no-go list must include ${forbidden}.`);
  }

  assertIncludes(canary, 'Required Monitors', 'Canary evidence plan must keep monitor requirements.');
  for (const doc of [releaseGates, readiness, finalAudit]) {
    assertIncludes(doc, 'check:mobile-v1:observability-evidence-plan', 'Release docs must mention the observability evidence gate.');
  }

  if (packageJson.scripts?.['check:mobile-v1:observability-evidence-plan'] !== 'node tools/quality/mobile-v1-observability-evidence-plan-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:observability-evidence-plan.');
  }

  return { status: 'passed', checks: 64 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1ObservabilityEvidencePlanCheck();
    console.log(`mobile-v1-observability-evidence-plan PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-observability-evidence-plan FAILED: ${error.message}`);
    process.exit(1);
  }
}
