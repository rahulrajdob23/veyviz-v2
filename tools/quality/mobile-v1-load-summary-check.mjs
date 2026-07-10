#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const catalogPath = path.join(repoRoot, 'tools', 'load-tests', 'mobile-v1-pilot-catalog.json');
const defaultSummaryPath = path.join(
  repoRoot,
  'artifacts',
  'mobile-v1',
  'load-evidence',
  'run',
  'summary.json',
);
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

export const MOBILE_V1_LOAD_SURFACES = Object.freeze(Object.keys(catalog.surfaces));
export const MOBILE_V1_LOAD_THRESHOLDS = Object.freeze({ ...catalog.thresholds });

const MAX_SUMMARY_BYTES = 1024 * 1024;
const MAX_SUMMARY_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_WINDOW_MS = 30 * 60 * 1000;
const FUTURE_SKEW_MS = 5 * 60 * 1000;
const SAFE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{1,127}$/u;
const REQUIRED_REDACTIONS = [
  'authorization-header',
  'response-bodies',
  'tenant-resource-identifiers',
  'target-configuration',
];
const METRIC_FIELDS = [
  'requestCount',
  'successCount',
  'errorCount',
  'p50Ms',
  'p95Ms',
  'p99Ms',
  'errorRate',
  'p95ResponseBytes',
  'p99ResponseBytes',
  'maxResponseBytes',
];
const TOP_LEVEL_FIELDS = [
  'suite',
  'scenario',
  'runId',
  'environment',
  'window',
  'result',
  'tenantAlias',
  'roles',
  'devices',
  'requestIds',
  'auditIds',
  'redactions',
  'owner',
  'approvedBy',
  'metrics',
];
const FORBIDDEN_CONTENT = [
  /\bbearer\s+\S+/iu,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\b(?:access|refresh|stream|push|playback|export)[_-]?token\s*[:=]/iu,
  /\bpassword\s*[:=]/iu,
  /\bsecret\s*[:=]/iu,
  /rtsp:\/\//iu,
  /mediamtx/iu,
  /https?:\/\//iu,
  /file:\/\//iu,
  /(?:x-amz-|x-goog-|signature=)/iu,
  /\/web-api(?:\/|\b)/iu,
  /\/api\/media(?:\/|\b)/iu,
  /raw[-_ ]?plate/iu,
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectStrings(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, result));
  else if (isObject(value)) Object.values(value).forEach((item) => collectStrings(item, result));
  return result;
}

function rejectUnexpectedFields(value, allowed, label, errors) {
  if (!isObject(value)) return;
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${label} contains unexpected field ${key}`);
  }
}

function parseTimestamp(value, label, errors) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value)
  ) {
    errors.push(`${label} must be an ISO-8601 UTC timestamp`);
    return null;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    errors.push(`${label} must be a valid timestamp`);
    return null;
  }
  return timestamp;
}

function validateWindow(window, now, errors) {
  if (!isObject(window)) {
    errors.push('window is required');
    return;
  }
  rejectUnexpectedFields(window, ['startedAt', 'endedAt'], 'window', errors);
  const startedAt = parseTimestamp(window.startedAt, 'window.startedAt', errors);
  const endedAt = parseTimestamp(window.endedAt, 'window.endedAt', errors);
  if (startedAt === null || endedAt === null) return;
  if (startedAt >= endedAt) errors.push('window.startedAt must be before window.endedAt');
  if (endedAt - startedAt > MAX_WINDOW_MS) {
    errors.push(`window must not exceed ${MAX_WINDOW_MS / 60000} minutes`);
  }
  if (endedAt > now + FUTURE_SKEW_MS) errors.push('window.endedAt is in the future');
  if (now - endedAt > MAX_SUMMARY_AGE_MS) {
    errors.push(`summary is stale; window.endedAt is older than ${MAX_SUMMARY_AGE_MS / 3600000} hours`);
  }
}

function validateSafeScalar(value, label, errors) {
  if (typeof value !== 'string' || !SAFE_VALUE.test(value)) {
    errors.push(`${label} must be a safe non-secret identifier`);
  }
}

function validateSafeList(value, label, errors, minimum = 1) {
  if (!Array.isArray(value)) {
    errors.push(`${label} must be an array`);
    return;
  }
  if (value.length < minimum) errors.push(`${label} must contain at least ${minimum} entries`);
  if (new Set(value).size !== value.length) errors.push(`${label} entries must be unique`);
  value.forEach((item, index) => validateSafeScalar(item, `${label}[${index}]`, errors));
}

function validateThresholds(value, errors) {
  if (!isObject(value)) {
    errors.push('metrics.thresholds is required');
    return;
  }
  const expectedKeys = Object.keys(MOBILE_V1_LOAD_THRESHOLDS);
  rejectUnexpectedFields(value, expectedKeys, 'metrics.thresholds', errors);
  for (const key of expectedKeys) {
    if (value[key] !== MOBILE_V1_LOAD_THRESHOLDS[key]) {
      errors.push(
        `metrics.thresholds.${key} must equal the checked-in limit ${MOBILE_V1_LOAD_THRESHOLDS[key]}`,
      );
    }
  }
}

function finiteNonNegative(value, label, errors, integer = false) {
  if (!Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    errors.push(`${label} must be a finite non-negative${integer ? ' integer' : ' number'}`);
    return false;
  }
  return true;
}

function validateMetricRecord(value, label, errors, requireName = false, extraFields = []) {
  if (!isObject(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const allowed = requireName
    ? ['name', 'result', ...METRIC_FIELDS, ...extraFields]
    : [...METRIC_FIELDS, ...extraFields];
  rejectUnexpectedFields(value, allowed, label, errors);
  for (const field of METRIC_FIELDS) {
    finiteNonNegative(
      value[field],
      `${label}.${field}`,
      errors,
      ['requestCount', 'successCount', 'errorCount'].includes(field),
    );
  }

  if (!Number.isInteger(value.requestCount) || value.requestCount <= 0) {
    errors.push(`${label}.requestCount must be greater than zero`);
  }
  if (value.successCount + value.errorCount !== value.requestCount) {
    errors.push(`${label} successCount plus errorCount must equal requestCount`);
  }
  if (Number.isInteger(value.requestCount) && value.requestCount > 0) {
    const expectedRate = value.errorCount / value.requestCount;
    if (Math.abs(value.errorRate - expectedRate) > 1e-9) {
      errors.push(`${label}.errorRate must equal errorCount divided by requestCount`);
    }
  }
  if (!(value.p50Ms <= value.p95Ms && value.p95Ms <= value.p99Ms)) {
    errors.push(`${label} latency percentiles must be ordered p50 <= p95 <= p99`);
  }
  if (
    !(
      value.p95ResponseBytes <= value.p99ResponseBytes &&
      value.p99ResponseBytes <= value.maxResponseBytes
    )
  ) {
    errors.push(`${label} response byte metrics must be ordered p95 <= p99 <= max`);
  }

  const limits = MOBILE_V1_LOAD_THRESHOLDS;
  for (const [field, thresholdField] of [
    ['p95Ms', 'latencyP95Ms'],
    ['p99Ms', 'latencyP99Ms'],
    ['errorRate', 'errorRate'],
    ['p95ResponseBytes', 'responseBytesP95'],
    ['p99ResponseBytes', 'responseBytesP99'],
    ['maxResponseBytes', 'maxResponseBytes'],
  ]) {
    if (Number.isFinite(value[field]) && value[field] >= limits[thresholdField]) {
      errors.push(`${label}.${field} must be below checked-in threshold ${limits[thresholdField]}`);
    }
  }

  if (requireName && value.result !== 'passed') errors.push(`${label}.result must be passed`);
}

function validateMetrics(metrics, errors) {
  if (!isObject(metrics)) {
    errors.push('metrics is required');
    return;
  }
  rejectUnexpectedFields(metrics, ['thresholds', 'surfaces', ...METRIC_FIELDS], 'metrics', errors);
  validateThresholds(metrics.thresholds, errors);
  validateMetricRecord(metrics, 'metrics', errors, false, ['thresholds', 'surfaces']);

  if (!Array.isArray(metrics.surfaces)) {
    errors.push('metrics.surfaces must be an array');
    return;
  }
  if (metrics.surfaces.length !== MOBILE_V1_LOAD_SURFACES.length) {
    errors.push(`metrics.surfaces must contain exactly ${MOBILE_V1_LOAD_SURFACES.length} entries`);
  }

  const surfaceNames = metrics.surfaces.map((surface) => surface?.name);
  if (new Set(surfaceNames).size !== surfaceNames.length) {
    errors.push('metrics.surfaces names must be unique');
  }
  for (const requiredSurface of MOBILE_V1_LOAD_SURFACES) {
    if (!surfaceNames.includes(requiredSurface)) {
      errors.push(`metrics.surfaces is missing ${requiredSurface}`);
    }
  }
  metrics.surfaces.forEach((surface, index) => {
    validateMetricRecord(surface, `metrics.surfaces[${index}]`, errors, true);
    if (!MOBILE_V1_LOAD_SURFACES.includes(surface?.name)) {
      errors.push(`metrics.surfaces[${index}].name is not a catalog surface`);
    }
  });

  for (const field of ['requestCount', 'successCount', 'errorCount']) {
    const surfaceTotal = metrics.surfaces.reduce(
      (total, surface) => total + (Number.isInteger(surface?.[field]) ? surface[field] : 0),
      0,
    );
    if (metrics[field] !== surfaceTotal) {
      errors.push(`metrics.${field} must equal the sum of surface ${field} values`);
    }
  }
}

function validateUnsafeContent(summary, errors) {
  for (const text of collectStrings(summary)) {
    for (const pattern of FORBIDDEN_CONTENT) {
      if (pattern.test(text)) {
        errors.push(`summary contains unsafe content matching ${pattern}`);
      }
    }
  }
}

export function validateMobileV1LoadSummary(summary, { now = Date.now() } = {}) {
  const errors = [];
  if (!isObject(summary)) return { ok: false, errors: ['summary must be a JSON object'] };

  const nowTimestamp = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowTimestamp)) return { ok: false, errors: ['validator now must be a timestamp'] };

  rejectUnexpectedFields(summary, TOP_LEVEL_FIELDS, 'summary', errors);
  if (summary.suite !== catalog.suite) errors.push(`suite must be ${catalog.suite}`);
  if (summary.scenario !== catalog.releaseScenario) {
    errors.push(`scenario must be ${catalog.releaseScenario}`);
  }
  validateSafeScalar(summary.runId, 'runId', errors);
  if (!['local-vm', 'staging', 'production'].includes(summary.environment)) {
    errors.push('environment must be local-vm, staging, or production');
  }
  validateWindow(summary.window, nowTimestamp, errors);
  if (summary.result !== 'passed') errors.push('result must be passed');
  validateSafeScalar(summary.tenantAlias, 'tenantAlias', errors);
  validateSafeList(summary.roles, 'roles', errors);
  validateSafeList(summary.devices, 'devices', errors);
  validateSafeList(summary.requestIds, 'requestIds', errors, MOBILE_V1_LOAD_SURFACES.length);
  validateSafeList(summary.auditIds, 'auditIds', errors);
  validateSafeList(summary.redactions, 'redactions', errors, REQUIRED_REDACTIONS.length);
  for (const redaction of REQUIRED_REDACTIONS) {
    if (!summary.redactions?.includes(redaction)) errors.push(`redactions is missing ${redaction}`);
  }
  validateSafeScalar(summary.owner, 'owner', errors);
  validateSafeScalar(summary.approvedBy, 'approvedBy', errors);
  validateMetrics(summary.metrics, errors);
  validateUnsafeContent(summary, errors);

  return { ok: errors.length === 0, errors };
}

export function runMobileV1LoadSummaryCheck({ summaryPath = defaultSummaryPath, now = Date.now() } = {}) {
  if (!fs.existsSync(summaryPath) || !fs.statSync(summaryPath).isFile()) {
    throw new Error(`Mobile v1 load summary is missing: ${summaryPath}`);
  }
  if (fs.statSync(summaryPath).size > MAX_SUMMARY_BYTES) {
    throw new Error(`Mobile v1 load summary exceeds ${MAX_SUMMARY_BYTES} bytes.`);
  }

  let summary;
  try {
    summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  } catch (error) {
    throw new Error(`Mobile v1 load summary is not valid JSON: ${error.message}`);
  }

  const validation = validateMobileV1LoadSummary(summary, { now });
  if (!validation.ok) throw new Error(validation.errors.join('\n'));
  return { status: 'passed', checks: 64, summaryPath };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1LoadSummaryCheck();
    console.log(`mobile-v1-load-summary PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-load-summary FAILED: ${error.message}`);
    process.exit(1);
  }
}
