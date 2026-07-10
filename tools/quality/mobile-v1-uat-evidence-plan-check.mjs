#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) {
    throw new Error(message);
  }
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) {
    throw new Error(message);
  }
}

export function runMobileV1UatEvidencePlanCheck() {
  const plan = read('docs/mobile-v1/uat-evidence-plan.md');
  const scripts = read('docs/mobile-v1/uat-scripts.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(plan, 'Status: blocked pending real device/operator UAT inputs.', 'UAT evidence plan must stay blocked until real UAT proof exists.');
  assertIncludes(plan, 'artifacts/mobile-v1/uat-evidence/', 'UAT evidence plan must define the safe artifact path.');
  assertIncludes(plan, 'suite": "mobile-v1-uat-evidence"', 'UAT evidence manifest must identify the suite.');
  assertIncludes(plan, 'runId', 'UAT evidence manifest must include a run id.');
  assertIncludes(plan, 'deviceMatrix', 'UAT evidence manifest must include the device matrix.');
  assertIncludes(plan, 'scriptResults', 'UAT evidence manifest must include script results.');
  assertIncludes(plan, 'evidenceRefs', 'UAT evidence manifest must include evidence references.');

  for (const deviceClass of [
    'Android low device',
    'Android mid device',
    'Android high device',
    'Recent iPhone',
    'older supported iPhone',
  ]) {
    assertMatches(plan, new RegExp(deviceClass, 'i'), `UAT evidence plan must include ${deviceClass}.`);
  }

  for (const field of [
    'Device model',
    'OS version',
    'app build',
    'tenant',
    'role',
    'timestamp',
    'request IDs',
    'audit IDs',
    'screenshots or video',
    'artifactRef',
  ]) {
    assertMatches(plan, new RegExp(field, 'i'), `UAT evidence plan must require ${field}.`);
  }

  for (const scriptName of [
    'Script 1 - Auth And Site Entry',
    'Script 2 - Situation Dashboard',
    'Script 3 - Alerts',
    'Script 4 - Live Playback',
    'Script 5 - Recordings And Export',
    'Script 6 - LNPR Review',
    'Script 7 - Push And Deep Links',
    'Script 8 - Offline And Poor Network',
  ]) {
    assertIncludes(plan, scriptName, `UAT evidence plan must include ${scriptName}.`);
    assertIncludes(scripts, scriptName, `UAT scripts must include ${scriptName}.`);
  }

  for (const proof of [
    'OIDC PKCE login/refresh/logout/logout-all',
    'disabled/revoked denial',
    'no auth material in WebView state',
    'Phone-sized situation summary',
    'no desktop table clone',
    'tenant/site/floor/zone prioritization',
    'idempotent acknowledge retry',
    'cross-tenant denial',
    'WHEP offer/answer/patch/delete',
    'expired token denial',
    'wrong-camera token denial',
    'queued export',
    'completed download/share',
    'LNPR list/detail/history POST',
    'full-plate denial/masking',
    'Device register',
    'tap logged in/out',
    'revoked/unregister denial',
    'Stale read markers',
    'no fake success',
  ]) {
    assertMatches(plan, new RegExp(proof.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), `UAT evidence plan must require ${proof}.`);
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
    '/api/media',
    'fake mutation success',
    'hidden permission error',
    'desktop-only fallback',
    'web-only fallback',
  ]) {
    assertIncludes(plan, forbidden, `UAT no-go list must include ${forbidden}.`);
  }

  for (const doc of [releaseGates, readiness, finalAudit]) {
    assertIncludes(doc, 'check:mobile-v1:uat-evidence-plan', 'Release docs must mention the UAT evidence plan gate.');
  }

  if (packageJson.scripts?.['check:mobile-v1:uat-evidence-plan'] !== 'node tools/quality/mobile-v1-uat-evidence-plan-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:uat-evidence-plan.');
  }

  return { status: 'passed', checks: 56 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1UatEvidencePlanCheck();
    console.log(`mobile-v1-uat-evidence-plan PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-uat-evidence-plan FAILED: ${error.message}`);
    process.exit(1);
  }
}
