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

export function runMobileV1LoadEvidencePlanCheck() {
  const plan = read('docs/mobile-v1/load-evidence-plan.md');
  const performanceReport = read('docs/mobile-v1/performance-report.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const catalog = read('tools/load-tests/mobile-v1-pilot-catalog.json');
  const scenario = read('tools/load-tests/scenarios/mobile-v1-pilot.js');
  const runner = read('tools/load-tests/run-mobile-v1-pilot.ps1');
  const summaryValidator = read('tools/quality/mobile-v1-load-summary-check.mjs');
  const packageJson = JSON.parse(read('package.json'));

  assertIncludes(
    plan,
    'Status: executable locally; blocked pending pilot tenant inputs for the real run.',
    'Load evidence plan must not claim live proof is complete.',
  );
  assertIncludes(
    plan,
    'artifacts/mobile-v1/load-evidence/',
    'Load evidence must use the safe mobile load evidence artifact directory.',
  );

  for (const scenario of [
    'Dashboard burst',
    'Live groups large site',
    'Alerts workflow',
    'Recordings workflow',
    'LNPR workflow',
    'Notifications/push',
    'Occupancy/operations',
    'Poor network',
  ]) {
    assertIncludes(plan, scenario, `Load evidence plan must include scenario: ${scenario}.`);
  }

  for (const metric of [
    'p50',
    'p95',
    'p99',
    'response bytes',
    'downstream service call counts',
    'audit write success',
    'queue depth',
    'CPU and memory',
    'web smoke status',
  ]) {
    assertMatches(plan, new RegExp(metric, 'i'), `Load evidence plan must require metric: ${metric}.`);
  }

  for (const forbidden of [
    'bearer tokens',
    'refresh tokens',
    'stream tokens',
    'push tokens',
    'RTSP',
    'MediaMTX',
    'signed URLs',
    'bucket names',
    'object keys',
    'file://',
    'raw plate text',
    '/web-api',
  ]) {
    assertIncludes(plan, forbidden, `Load evidence no-go list must forbid ${forbidden}.`);
  }

  for (const noGo of [
    'cross-tenant',
    'unbounded scans',
    'stream-token generation for lists',
    'in the request thread',
    'before the backend confirms',
    'revoked device',
    'Web smoke fails',
  ]) {
    assertIncludes(plan, noGo, `Load evidence no-go conditions must include ${noGo}.`);
  }

  assertIncludes(
    performanceReport,
    'load-evidence-plan.md',
    'Performance report must link to the load evidence plan.',
  );
  assertIncludes(
    performanceReport,
    'check:mobile-v1:load-evidence-plan',
    'Performance report must reference the load evidence plan gate.',
  );
  assertIncludes(
    releaseGates,
    'check:mobile-v1:load-evidence-plan',
    'Release gates must include the load evidence plan gate.',
  );
  assertIncludes(
    finalAudit,
    'load evidence plan',
    'Final audit must mention the load evidence plan while keeping live proof pending.',
  );
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:load-evidence-plan'] ?? '',
    'mobile-v1-load-evidence-plan-check.mjs',
    'Package scripts must expose check:mobile-v1:load-evidence-plan.',
  );

  for (const command of [
    'check:mobile-v1:load-tooling',
    'check:mobile-v1:load-summary',
    'load:mobile-v1:pilot',
  ]) {
    assertIncludes(plan, command, `Load evidence plan must document ${command}.`);
    if (!packageJson.scripts?.[command]) throw new Error(`Package scripts must expose ${command}.`);
  }
  for (const surface of [
    'dashboard',
    'live-groups',
    'alerts',
    'recordings',
    'lnpr',
    'notifications',
    'occupancy',
    'operations',
  ]) {
    assertIncludes(catalog, `"${surface}"`, `Load catalog must include ${surface}.`);
  }
  for (const threshold of ['1000', '2000', '0.01', '262144', '393216', '524288']) {
    assertIncludes(catalog, threshold, `Load catalog must pin threshold ${threshold}.`);
  }
  assertIncludes(scenario, 'artifacts/mobile-v1/load-evidence/run/summary.json', 'k6 scenario must write the final load summary path.');
  assertIncludes(runner, 'mobile-v1-load-summary-check.mjs', 'Load runner must invoke the summary validator.');
  assertIncludes(summaryValidator, 'summary is stale', 'Load summary validator must reject stale evidence.');
  assertIncludes(summaryValidator, 'must be below checked-in threshold', 'Load summary validator must enforce thresholds.');

  return { status: 'passed', checks: 65 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1LoadEvidencePlanCheck();
    console.log(`mobile-v1-load-evidence-plan PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-load-evidence-plan FAILED: ${error.message}`);
    process.exit(1);
  }
}
