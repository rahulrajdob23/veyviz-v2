import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MOBILE_V1_LOAD_SURFACES,
  MOBILE_V1_LOAD_THRESHOLDS,
  runMobileV1LoadSummaryCheck,
  validateMobileV1LoadSummary,
} from './mobile-v1-load-summary-check.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const validationNow = Date.parse('2026-07-10T12:20:00.000Z');

function metricRecord(requestCount) {
  return {
    requestCount,
    successCount: requestCount,
    errorCount: 0,
    p50Ms: 120,
    p95Ms: 400,
    p99Ms: 700,
    errorRate: 0,
    p95ResponseBytes: 32768,
    p99ResponseBytes: 65536,
    maxResponseBytes: 98304,
  };
}

function validSummary() {
  const surfaces = MOBILE_V1_LOAD_SURFACES.map((name) => ({
    name,
    result: 'passed',
    ...metricRecord(10),
  }));
  return {
    suite: 'mobile-v1-pilot',
    scenario: 'mobile-v1-pilot-mixed',
    runId: 'mobile-v1-load-20260710-1200',
    environment: 'staging',
    window: {
      startedAt: '2026-07-10T12:00:00.000Z',
      endedAt: '2026-07-10T12:10:00.000Z',
    },
    result: 'passed',
    tenantAlias: 'pilot-tenant-a',
    roles: ['viewer-pilot', 'operator-pilot'],
    devices: ['android-pilot-1', 'ios-pilot-1'],
    requestIds: MOBILE_V1_LOAD_SURFACES.map((surface) => `load-anchor-${surface}`),
    auditIds: ['audit-query-20260710-1200'],
    redactions: [
      'authorization-header',
      'response-bodies',
      'tenant-resource-identifiers',
      'target-configuration',
    ],
    owner: 'mobile-performance-owner',
    approvedBy: 'release-approver',
    metrics: {
      thresholds: { ...MOBILE_V1_LOAD_THRESHOLDS },
      ...metricRecord(80),
      surfaces,
    },
  };
}

test('mobile v1 load summary validator accepts a fresh complete passing artifact', () => {
  const result = validateMobileV1LoadSummary(validSummary(), { now: validationNow });
  assert.deepEqual(result, { ok: true, errors: [] });
});

test('mobile v1 load summary validator rejects missing evidence and incomplete summaries', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-v1-load-summary-'));
  assert.throws(
    () => runMobileV1LoadSummaryCheck({ summaryPath: path.join(directory, 'missing.json') }),
    /load summary is missing/,
  );

  const summary = validSummary();
  delete summary.roles;
  summary.metrics.surfaces = summary.metrics.surfaces.filter(
    (surface) => surface.name !== 'operations',
  );
  const result = validateMobileV1LoadSummary(summary, { now: validationNow });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /roles must be an array/);
  assert.match(result.errors.join('\n'), /missing operations/);
});

test('mobile v1 load summary validator rejects over-threshold metrics', () => {
  const summary = validSummary();
  summary.metrics.p95Ms = MOBILE_V1_LOAD_THRESHOLDS.latencyP95Ms;
  summary.metrics.surfaces[0].p99ResponseBytes =
    MOBILE_V1_LOAD_THRESHOLDS.responseBytesP99;
  summary.metrics.surfaces[0].maxResponseBytes =
    MOBILE_V1_LOAD_THRESHOLDS.responseBytesP99;

  const result = validateMobileV1LoadSummary(summary, { now: validationNow });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /metrics\.p95Ms must be below checked-in threshold/);
  assert.match(
    result.errors.join('\n'),
    /metrics\.surfaces\[0\]\.p99ResponseBytes must be below checked-in threshold/,
  );
});

test('mobile v1 load summary validator rejects unsafe content and unexpected fields', () => {
  const summary = validSummary();
  summary.owner = 'Bearer abc.def.ghi';
  summary.notes = 'https://internal.example.test/private';

  const result = validateMobileV1LoadSummary(summary, { now: validationNow });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /unexpected field notes/);
  assert.match(result.errors.join('\n'), /summary contains unsafe content/);
});

test('mobile v1 load summary validator rejects stale and future summaries', () => {
  const stale = validSummary();
  stale.window.startedAt = '2026-07-08T12:00:00.000Z';
  stale.window.endedAt = '2026-07-08T12:10:00.000Z';
  const staleResult = validateMobileV1LoadSummary(stale, { now: validationNow });
  assert.equal(staleResult.ok, false);
  assert.match(staleResult.errors.join('\n'), /summary is stale/);

  const future = validSummary();
  future.window.startedAt = '2026-07-10T12:25:00.000Z';
  future.window.endedAt = '2026-07-10T12:30:00.000Z';
  const futureResult = validateMobileV1LoadSummary(future, { now: validationNow });
  assert.equal(futureResult.ok, false);
  assert.match(futureResult.errors.join('\n'), /window\.endedAt is in the future/);
});

test('mobile v1 pilot catalog and scenario retain bounded release coverage', () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'tools/load-tests/mobile-v1-pilot-catalog.json'), 'utf8'),
  );
  const scenarioSource = fs.readFileSync(
    path.join(repoRoot, 'tools/load-tests/scenarios/mobile-v1-pilot.js'),
    'utf8',
  );

  assert.deepEqual(Object.keys(catalog.surfaces), MOBILE_V1_LOAD_SURFACES);
  assert.deepEqual(catalog.scenarios[catalog.releaseScenario].surfaces, MOBILE_V1_LOAD_SURFACES);
  for (const profile of Object.values(catalog.scenarios)) {
    assert.ok(profile.options.maxVUs <= 16);
    assert.match(profile.options.duration, /^(?:5|10)m$/);
    assert.ok(profile.options.rate <= 120);
  }
  for (const name of [
    'MOBILE_V1_BASE_URL',
    'MOBILE_V1_TENANT_ALIAS',
    'MOBILE_V1_AUTH_CONTEXTS_JSON',
  ]) {
    assert.match(scenarioSource, new RegExp(`requiredEnv\\('${name}'\\)`));
  }
  assert.match(
    scenarioSource,
    /artifacts\/mobile-v1\/load-evidence\/run\/summary\.json/,
  );
  assert.doesNotMatch(scenarioSource, /MOBILE_V1_BASE_URL\)\s*\|\|/);
});
