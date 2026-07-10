import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const catalog = JSON.parse(open('../mobile-v1-pilot-catalog.json'));
const scenarioName = requiredEnv('MOBILE_V1_SCENARIO');
const scenario = catalog.scenarios[scenarioName];

if (!scenario) {
  throw new Error('MOBILE_V1_SCENARIO does not name a checked-in Mobile v1 pilot profile.');
}

const baseUrl = normalizeBaseUrl(requiredEnv('MOBILE_V1_BASE_URL'));
const runId = safeAlias(requiredEnv('MOBILE_V1_RUN_ID'), 'MOBILE_V1_RUN_ID');
const environment = normalizeEnvironment(requiredEnv('MOBILE_V1_ENVIRONMENT'));
const tenantAlias = safeAlias(requiredEnv('MOBILE_V1_TENANT_ALIAS'), 'MOBILE_V1_TENANT_ALIAS');
const authContexts = parseAuthContexts(requiredEnv('MOBILE_V1_AUTH_CONTEXTS_JSON'));
const auditIds = parseSafeList(requiredEnv('MOBILE_V1_AUDIT_IDS'), 'MOBILE_V1_AUDIT_IDS');
const owner = safeAlias(requiredEnv('MOBILE_V1_OWNER'), 'MOBILE_V1_OWNER');
const approvedBy = safeAlias(requiredEnv('MOBILE_V1_APPROVED_BY'), 'MOBILE_V1_APPROVED_BY');
const requestTimeout = normalizeTimeout(requiredEnv('MOBILE_V1_REQUEST_TIMEOUT'));
const startedAt = new Date().toISOString();

const scope = {
  siteId: optionalEnv('MOBILE_V1_SITE_ID'),
  floorId: optionalEnv('MOBILE_V1_FLOOR_ID'),
  zoneId: optionalEnv('MOBILE_V1_ZONE_ID'),
  cameraId: optionalEnv('MOBILE_V1_CAMERA_ID'),
};

const mobileRequests = new Counter('mobile_v1_requests');
const mobileErrorRate = new Rate('mobile_v1_error_rate');
const mobileDuration = new Trend('mobile_v1_duration_ms', true);
const mobileResponseBytes = new Trend('mobile_v1_response_bytes');

export const options = {
  discardResponseBodies: false,
  insecureSkipTLSVerify: false,
  noConnectionReuse: false,
  summaryTrendStats: ['count', 'avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: buildThresholds(catalog.thresholds, scenario.surfaces),
  scenarios: {
    [scenarioName]: {
      ...scenario.options,
      exec: scenario.exec,
      tags: { load_profile: scenarioName },
    },
  },
};

export function setup() {
  scenario.surfaces.forEach((surface, index) => {
    const responseOk = runSurface(
      surface,
      authContexts[index % authContexts.length],
      anchorRequestId(surface),
    );
    if (!responseOk) {
      throw new Error(`Mobile v1 pilot preflight failed for ${surface}.`);
    }
  });
}

export function mobileV1PilotJourney() {
  const index = (__VU + __ITER - 1) % scenario.surfaces.length;
  executeJourney(scenario.surfaces[index]);
}

export function dashboardJourney() {
  executeJourney('dashboard');
}

export function liveGroupsJourney() {
  executeJourney('live-groups');
}

export function alertsJourney() {
  executeJourney('alerts');
}

export function recordingsJourney() {
  executeJourney('recordings');
}

export function lnprJourney() {
  executeJourney('lnpr');
}

export function notificationsJourney() {
  executeJourney('notifications');
}

export function occupancyJourney() {
  executeJourney('occupancy');
}

export function operationsJourney() {
  executeJourney('operations');
}

export function handleSummary(data) {
  const surfaces = scenario.surfaces.map((surface) => metricSnapshot(data, surface));
  const overall = metricSnapshot(data);
  const result =
    scenarioName === catalog.releaseScenario &&
    surfaces.length === Object.keys(catalog.surfaces).length &&
    metricSetPassed(overall, catalog.thresholds) &&
    surfaces.every((surface) => surface.result === 'passed')
      ? 'passed'
      : 'failed';

  const summary = {
    suite: catalog.suite,
    scenario: scenarioName,
    runId,
    environment,
    window: {
      startedAt,
      endedAt: new Date().toISOString(),
    },
    result,
    tenantAlias,
    roles: unique(authContexts.map((context) => context.roleAlias)),
    devices: unique(authContexts.map((context) => context.deviceAlias)),
    requestIds: scenario.surfaces.map(anchorRequestId),
    auditIds,
    redactions: [
      'authorization-header',
      'response-bodies',
      'tenant-resource-identifiers',
      'target-configuration',
    ],
    owner,
    approvedBy,
    metrics: {
      thresholds: { ...catalog.thresholds },
      ...overall,
      surfaces,
    },
  };

  return {
    'artifacts/mobile-v1/load-evidence/run/summary.json': `${JSON.stringify(summary, null, 2)}\n`,
    stdout: `mobile-v1 pilot summary written (${result})\n`,
  };
}

function executeJourney(surface) {
  const context = authContexts[(__VU + __ITER - 1) % authContexts.length];
  const requestId = `${runId}-${surface}-v${__VU}-i${__ITER}`;
  runSurface(surface, context, requestId);
  sleep(scenario.paceSeconds);
}

function runSurface(surface, context, requestId) {
  const spec = catalog.surfaces[surface];
  if (!spec) throw new Error(`Unknown Mobile v1 pilot surface: ${surface}.`);

  const response = http.get(`${baseUrl}${buildSurfacePath(surface, spec.path)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${context.accessToken}`,
      'x-request-id': requestId,
    },
    redirects: 0,
    responseType: 'text',
    tags: {
      route_name: `mobile-v1.${surface}`,
      surface,
    },
    timeout: requestTimeout,
  });

  const tags = { surface };
  const bodyBytes = utf8ByteLength(typeof response.body === 'string' ? response.body : '');
  const ok = check(
    response,
    {
      [`${surface} returns 200`]: (value) => value.status === 200,
      [`${surface} returns a JSON envelope`]: (value) => isMobileEnvelope(value),
      [`${surface} stays below the hard response cap`]: () =>
        bodyBytes < catalog.thresholds.maxResponseBytes,
    },
    tags,
  );

  mobileRequests.add(1, tags);
  mobileErrorRate.add(!ok, tags);
  mobileDuration.add(response.timings.duration, tags);
  mobileResponseBytes.add(bodyBytes, tags);
  return ok;
}

function buildSurfacePath(surface, routePath) {
  const query = {};
  if (surface === 'live-groups') query.limit = 100;
  if (['alerts', 'lnpr', 'notifications'].includes(surface)) query.limit = 25;
  if (surface === 'recordings') query.limit = 20;
  if (surface === 'notifications') query.unreadOnly = 'false';
  if (surface === 'operations') query.range = '24h';

  if (scope.siteId) query.siteId = scope.siteId;
  if (scope.floorId && ['live-groups', 'occupancy', 'operations'].includes(surface)) {
    query.floorId = scope.floorId;
  }
  if (scope.zoneId && ['live-groups', 'occupancy', 'operations'].includes(surface)) {
    query.zoneId = scope.zoneId;
  }
  if (scope.cameraId && ['recordings', 'occupancy', 'operations'].includes(surface)) {
    query.cameraId = scope.cameraId;
  }

  const encoded = Object.keys(query)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(query[key])}`)
    .join('&');
  return encoded ? `${routePath}?${encoded}` : routePath;
}

function buildThresholds(thresholds, surfaces) {
  const result = {
    mobile_v1_duration_ms: [
      `p(95)<${thresholds.latencyP95Ms}`,
      `p(99)<${thresholds.latencyP99Ms}`,
    ],
    mobile_v1_error_rate: [`rate<${thresholds.errorRate}`],
    mobile_v1_response_bytes: [
      `p(95)<${thresholds.responseBytesP95}`,
      `p(99)<${thresholds.responseBytesP99}`,
      `max<${thresholds.maxResponseBytes}`,
    ],
  };

  for (const surface of surfaces) {
    result[`mobile_v1_requests{surface:${surface}}`] = ['count>0'];
    result[`mobile_v1_duration_ms{surface:${surface}}`] = [
      `p(95)<${thresholds.latencyP95Ms}`,
      `p(99)<${thresholds.latencyP99Ms}`,
    ];
    result[`mobile_v1_error_rate{surface:${surface}}`] = [
      `rate<${thresholds.errorRate}`,
    ];
    result[`mobile_v1_response_bytes{surface:${surface}}`] = [
      `p(95)<${thresholds.responseBytesP95}`,
      `p(99)<${thresholds.responseBytesP99}`,
      `max<${thresholds.maxResponseBytes}`,
    ];
  }

  return result;
}

function metricSnapshot(data, surface) {
  const suffix = surface ? `{surface:${surface}}` : '';
  const duration = metricValues(data, `mobile_v1_duration_ms${suffix}`);
  const errors = metricValues(data, `mobile_v1_error_rate${suffix}`);
  const responseBytes = metricValues(data, `mobile_v1_response_bytes${suffix}`);
  const requestCount = integer(duration.count);
  const errorCount = integer(errors.passes ?? requestCount * finite(errors.rate));
  const snapshot = {
    requestCount,
    successCount: Math.max(0, requestCount - errorCount),
    errorCount,
    p50Ms: finite(duration.med),
    p95Ms: finite(duration['p(95)']),
    p99Ms: finite(duration['p(99)']),
    errorRate: finite(errors.rate),
    p95ResponseBytes: finite(responseBytes['p(95)']),
    p99ResponseBytes: finite(responseBytes['p(99)']),
    maxResponseBytes: finite(responseBytes.max),
  };
  const result = metricSetPassed(snapshot, catalog.thresholds) ? 'passed' : 'failed';
  return surface ? { name: surface, result, ...snapshot } : snapshot;
}

function metricValues(data, name) {
  return data.metrics[name]?.values ?? {};
}

function metricSetPassed(metrics, thresholds) {
  return (
    metrics.requestCount > 0 &&
    metrics.p95Ms < thresholds.latencyP95Ms &&
    metrics.p99Ms < thresholds.latencyP99Ms &&
    metrics.errorRate < thresholds.errorRate &&
    metrics.p95ResponseBytes < thresholds.responseBytesP95 &&
    metrics.p99ResponseBytes < thresholds.responseBytesP99 &&
    metrics.maxResponseBytes < thresholds.maxResponseBytes
  );
}

function isMobileEnvelope(response) {
  const contentType = String(response.headers['Content-Type'] || response.headers['content-type'] || '');
  if (!contentType.toLowerCase().includes('json')) return false;
  try {
    const payload = response.json();
    return payload && typeof payload === 'object' && 'data' in payload && 'meta' in payload;
  } catch {
    return false;
  }
}

function parseAuthContexts(source) {
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('MOBILE_V1_AUTH_CONTEXTS_JSON must be valid JSON.');
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 8) {
    throw new Error('MOBILE_V1_AUTH_CONTEXTS_JSON must contain 1 to 8 contexts.');
  }

  return parsed.map((context) => {
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      throw new Error('Each Mobile v1 auth context must be an object.');
    }
    const roleAlias = safeAlias(context.roleAlias, 'auth context roleAlias');
    const deviceAlias = safeAlias(context.deviceAlias, 'auth context deviceAlias');
    const accessToken = typeof context.accessToken === 'string' ? context.accessToken.trim() : '';
    if (accessToken.length < 20 || /[\r\n]/u.test(accessToken)) {
      throw new Error('Each Mobile v1 auth context must contain a valid accessToken.');
    }
    return { roleAlias, deviceAlias, accessToken };
  });
}

function requiredEnv(name) {
  const value = optionalEnv(name);
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function optionalEnv(name) {
  return typeof __ENV[name] === 'string' ? __ENV[name].trim() : '';
}

function safeAlias(value, label) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@/-]{1,127}$/u.test(normalized)) {
    throw new Error(`${label} must be a safe non-secret alias.`);
  }
  return normalized;
}

function parseSafeList(value, label) {
  const items = unique(value.split(',').map((item) => item.trim()).filter(Boolean));
  if (items.length === 0 || items.length > 64) {
    throw new Error(`${label} must contain 1 to 64 safe identifiers.`);
  }
  return items.map((item) => safeAlias(item, label));
}

function normalizeBaseUrl(value) {
  const normalized = value.replace(/\/+$/u, '');
  const https = /^https:\/\/[^/?#@]+(?::\d+)?$/iu.test(normalized);
  const localHttp = /^http:\/\/(?:localhost|127\.0\.0\.1|host\.docker\.internal)(?::\d+)?$/iu.test(
    normalized,
  );
  if (!https && !localHttp) {
    throw new Error('MOBILE_V1_BASE_URL must be an HTTPS origin or an approved local HTTP origin.');
  }
  return normalized;
}

function normalizeEnvironment(value) {
  if (!['local-vm', 'staging', 'production'].includes(value)) {
    throw new Error('MOBILE_V1_ENVIRONMENT must be local-vm, staging, or production.');
  }
  return value;
}

function normalizeTimeout(value) {
  const match = /^(\d{1,2})s$/u.exec(value);
  const seconds = Number(match?.[1]);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 30) {
    throw new Error('MOBILE_V1_REQUEST_TIMEOUT must be between 1s and 30s.');
  }
  return value;
}

function anchorRequestId(surface) {
  return `${runId}-${surface}-anchor`;
}

function unique(values) {
  return [...new Set(values)];
}

function finite(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function integer(value) {
  return Math.max(0, Math.round(finite(value)));
}

function utf8ByteLength(value) {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      index += 1;
      bytes += 4;
    } else bytes += 3;
  }
  return bytes;
}
