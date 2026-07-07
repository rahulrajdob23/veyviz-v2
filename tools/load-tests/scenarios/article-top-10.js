import http from 'k6/http';
import ws from 'k6/ws';
import exec from 'k6/execution';
import { check, group, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const scenarioCatalog = JSON.parse(open('../scenario-catalog.json'));
const scenarioName = normalizeString(__ENV.SCENARIO) || 'steady-state';
const scenarioProfile = scenarioCatalog[scenarioName];

if (!scenarioProfile) {
  throw new Error(
    `Unknown scenario "${scenarioName}". Available scenarios: ${Object.keys(scenarioCatalog).join(', ')}`,
  );
}

const baseUrl = normalizeBaseUrl(__ENV.BASE_URL || 'http://localhost:3001');
const wsBaseUrl = normalizeBaseUrl(__ENV.WS_BASE_URL || '') || defaultWsBaseUrl(baseUrl);
const authToken =
  normalizeString(__ENV.LOADTEST_BEARER_TOKEN) || normalizeString(__ENV.BEARER_TOKEN);
const requireAuth = booleanEnv('REQUIRE_AUTH');
const hostHeader = normalizeString(__ENV.HOST_HEADER);
const forwardedHost = normalizeString(__ENV.X_FORWARDED_HOST);
const requestTimeout = normalizeString(__ENV.REQUEST_TIMEOUT) || '30s';
const reportWindowMs = positiveInt(__ENV.REPORT_WINDOW_MS, 86400000);
const alertsLimit = positiveInt(__ENV.ALERTS_LIMIT, 25);
const httpP95BudgetMs = positiveInt(__ENV.HTTP_P95_MS, 1500);
const allowedErrorRate = positiveFloat(__ENV.HTTP_ERROR_RATE, 0.02);
const durationScale = positiveFloat(__ENV.DURATION_SCALE, 1);
const rateScale = positiveFloat(__ENV.RATE_SCALE, 1);
const vuScale = positiveFloat(__ENV.VU_SCALE, 1);
const discardResponseBodies = booleanEnv('DISCARD_RESPONSE_BODIES');
const hotAgentId = normalizeString(__ENV.HOT_AGENT_ID);
const hotPerimeterId = normalizeString(__ENV.HOT_PERIMETER_ID);
const hotSourceId = normalizeString(__ENV.HOT_SOURCE_ID);
const hotTargetId = normalizeString(__ENV.HOT_TARGET_ID);

if (scenarioProfile.requiresAuth && requireAuth && !authToken) {
  throw new Error(
    `Scenario "${scenarioName}" requires LOADTEST_BEARER_TOKEN or BEARER_TOKEN when REQUIRE_AUTH=true.`,
  );
}

export const options = {
  discardResponseBodies,
  insecureSkipTLSVerify: booleanEnv('INSECURE_SKIP_TLS_VERIFY'),
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: {
    http_req_failed: [`rate<${allowedErrorRate}`],
    http_req_duration: [`p(95)<${httpP95BudgetMs}`],
    journey_failures: [`rate<${allowedErrorRate}`],
    ws_ticket_failures: ['rate<0.05'],
    ws_handshake_failures: ['rate<0.05'],
  },
  scenarios: {
    [scenarioName]: buildScenarioOptions(scenarioProfile),
  },
};

const protectedRequestSkips = new Counter('protected_request_skips');
const journeyFailures = new Rate('journey_failures');
const wsTicketFailures = new Rate('ws_ticket_failures');
const wsHandshakeFailures = new Rate('ws_handshake_failures');

export function mixedReadJourney() {
  group('mixed-read', () => {
    requestHealth();
    runWeightedRead();
    if (chance(0.35)) {
      runWeightedRead();
    }
  });
}

export function burstJourney() {
  group('burst-read', () => {
    const requests = authToken
      ? [
          buildRequestSpec('dashboard.snapshot', 'GET', '/api/dashboard/snapshot'),
          buildRequestSpec(
            'alerts.list',
            'GET',
            `/api/alerts?${buildQuery({
              limit: alertsLimit,
              from: isoTimeOffsetMinutes(90),
              to: isoTimeOffsetMinutes(0),
            })}`,
          ),
          buildRequestSpec('analytics.kpis', 'GET', '/api/analytics/kpis'),
        ]
      : [
          buildRequestSpec('health.1', 'GET', '/api/health', null, {
            authRequired: false,
          }),
          buildRequestSpec('health.2', 'GET', '/api/healthz', null, {
            authRequired: false,
          }),
          buildRequestSpec('health.3', 'GET', '/api/health', null, {
            authRequired: false,
          }),
        ];

    executeBatch(requests);
  });
}

export function thinkTimeJourney() {
  group('think-time', () => {
    requestHealth();
    requestDashboardSnapshot();
    sleep(randomBetween(0.75, 2.5));
    requestAlertsList();
    sleep(randomBetween(1.25, 3.25));
    requestAlertsStats();
    if (authToken) {
      requestReportSummary();
    }
  });
}

export function safeReadWriteJourney() {
  group('safe-read-write', () => {
    requestHealth();
    const selector = Math.random();
    if (selector < 0.55) {
      runWeightedRead();
      return;
    }
    if (selector < 0.8) {
      requestReportSummary();
      return;
    }
    requestReportTemplateData();
  });
}

export function cacheJourney() {
  group('cache-churn', () => {
    requestHealth();
    requestDashboardSnapshot();
    requestAlertsList({ cacheBust: chance(0.35) });
    if (chance(0.4)) {
      requestAnalyticsKpis({ cacheBust: true });
    }
  });
}

export function hotspotJourney() {
  group('hotspot-skew', () => {
    requestHealth();
    if (chance(0.85)) {
      requestAnalyticsKpis({ agentId: hotAgentId, cacheBust: false });
      if (hotPerimeterId) {
        requestAnalyticsTrends({ perimeterId: hotPerimeterId });
      }
      return;
    }

    const coldPick = pickOne([
      () => requestAlertsList({ cacheBust: true }),
      () => requestFloorTraffic(),
      () => requestFeaturesList(),
      () => requestWatchlist(),
      () => requestAnalyticsDirectory(),
      ...(hotSourceId && hotTargetId ? [() => requestConversion()] : []),
    ]);
    coldPick();
  });
}

export function wsChurnJourney() {
  group('ws-churn', () => {
    if (!authToken) {
      protectedRequestSkips.add(1, { reason: 'missing_token', endpoint: 'ws' });
      requestHealth();
      return;
    }

    const ticketResponse = requestWsTicket();
    if (!ticketResponse || ticketResponse.status !== 201) {
      wsTicketFailures.add(1);
      return;
    }

    let ticket;
    try {
      ticket = ticketResponse.json('ticket');
    } catch {
      ticket = '';
    }

    if (!ticket) {
      wsTicketFailures.add(1);
      return;
    }

    const headers = {};
    const origin = extractOrigin(baseUrl);
    if (origin) {
      headers.Origin = origin;
    }
    if (hostHeader) {
      headers.Host = hostHeader;
    }
    if (forwardedHost) {
      headers['X-Forwarded-Host'] = forwardedHost;
    }
    headers['Sec-WebSocket-Protocol'] = `ticket.${ticket}`;

    const response = ws.connect(
      `${wsBaseUrl}/ws/alerts`,
      {
        headers,
        tags: {
          scenario: scenarioName,
          endpoint: 'ws.alerts',
        },
      },
      (socket) => {
        socket.on('open', () => {
          socket.setTimeout(() => socket.close(), 4000);
        });
        socket.on('error', () => {
          wsHandshakeFailures.add(1);
        });
      },
    );

    const ok = check(response, {
      'ws alert handshake': (res) => res && res.status === 101,
    });
    wsHandshakeFailures.add(ok ? 0 : 1);
    journeyFailures.add(ok ? 0 : 1, { journey: 'ws-churn' });
  });
}

function buildScenarioOptions(profile) {
  const options = deepClone(profile.options);
  const executor = normalizeString(options.executor);

  if (executor === 'constant-arrival-rate' || executor === 'ramping-arrival-rate') {
    scaleNumericField(options, 'rate', rateScale);
    scaleNumericField(options, 'startRate', rateScale);
    scaleNumericField(options, 'preAllocatedVUs', vuScale);
    scaleNumericField(options, 'maxVUs', vuScale);
  }

  if (executor === 'constant-vus' || executor === 'ramping-vus') {
    scaleNumericField(options, 'vus', vuScale);
    scaleNumericField(options, 'startVUs', vuScale);
    scaleNumericField(options, 'preAllocatedVUs', vuScale);
    scaleNumericField(options, 'maxVUs', vuScale);
  }

  if (Array.isArray(options.stages)) {
    options.stages = options.stages.map((stage) => {
      const scaled = { ...stage };
      if (typeof scaled.duration === 'string') {
        scaled.duration = scaleDurationString(scaled.duration, durationScale);
      }
      if (typeof scaled.target === 'number') {
        const multiplier = executor === 'ramping-vus' ? vuScale : rateScale;
        scaled.target = Math.max(0, Math.round(scaled.target * multiplier));
      }
      return scaled;
    });
  }

  scaleDurationField(options, 'duration', durationScale);
  scaleDurationField(options, 'gracefulStop', durationScale);
  scaleDurationField(options, 'gracefulRampDown', durationScale);
  scaleDurationField(options, 'maxDuration', durationScale);

  return {
    exec: profile.exec,
    ...options,
  };
}

function runWeightedRead() {
  const pick = Math.random();
  if (pick < 0.22) {
    requestDashboardSnapshot();
    return;
  }
  if (pick < 0.42) {
    requestAlertsList();
    return;
  }
  if (pick < 0.55) {
    requestAlertsStats();
    return;
  }
  if (pick < 0.68) {
    requestAnalyticsKpis();
    return;
  }
  if (pick < 0.78) {
    requestDashboardHistory();
    return;
  }
  if (pick < 0.86) {
    requestFloorTraffic();
    return;
  }
  if (pick < 0.93) {
    requestFeaturesList();
    return;
  }
  requestWatchlist();
}

function requestHealth() {
  return executeRequest(
    buildRequestSpec('health', 'GET', '/api/health', null, {
      authRequired: false,
    }),
  );
}

function requestDashboardSnapshot() {
  return executeRequest(buildRequestSpec('dashboard.snapshot', 'GET', '/api/dashboard/snapshot'));
}

function requestDashboardHistory() {
  return executeRequest(buildRequestSpec('dashboard.history', 'GET', '/api/dashboard/history'));
}

function requestAlertsList({ cacheBust = false } = {}) {
  const query = {
    limit: alertsLimit,
    from: isoTimeOffsetMinutes(90),
    to: isoTimeOffsetMinutes(0),
  };
  if (cacheBust) {
    query.cursor = `${scenarioName}-${exec.scenario.iterationInTest}`;
  }
  return executeRequest(buildRequestSpec('alerts.list', 'GET', `/api/alerts?${buildQuery(query)}`));
}

function requestAlertsStats() {
  return executeRequest(
    buildRequestSpec(
      'alerts.stats',
      'GET',
      `/api/alerts/stats?${buildQuery({
        from: isoTimeOffsetMinutes(240),
        to: isoTimeOffsetMinutes(0),
      })}`,
    ),
  );
}

function requestAnalyticsKpis({ agentId = hotAgentId, cacheBust = false } = {}) {
  const query = {};
  if (agentId) {
    query.agentId = agentId;
  }
  if (cacheBust) {
    query.refreshKey = `${scenarioName}-${exec.scenario.iterationInTest}`;
  }
  const suffix = buildQuery(query);
  return executeRequest(
    buildRequestSpec('analytics.kpis', 'GET', `/api/analytics/kpis${suffix ? `?${suffix}` : ''}`),
  );
}

function requestAnalyticsTrends({ perimeterId = hotPerimeterId } = {}) {
  const query = {};
  if (perimeterId) {
    query.perimeterId = perimeterId;
  }
  const suffix = buildQuery(query);
  return executeRequest(
    buildRequestSpec(
      'analytics.trends',
      'GET',
      `/api/analytics/trends${suffix ? `?${suffix}` : ''}`,
    ),
  );
}

function requestAnalyticsDirectory() {
  return executeRequest(buildRequestSpec('analytics.directory', 'GET', '/api/analytics/directory'));
}

function requestFloorTraffic() {
  return executeRequest(
    buildRequestSpec('analytics.floor-traffic', 'GET', '/api/analytics/floor-traffic'),
  );
}

function requestWatchlist() {
  return executeRequest(buildRequestSpec('watchlist.list', 'GET', '/api/watchlist'));
}

function requestFeaturesList() {
  return executeRequest(buildRequestSpec('features.list', 'GET', '/api/features'));
}

function requestReportSummary() {
  return executeRequest(
    buildRequestSpec('reports.summary', 'POST', '/api/reports/summary', buildReportPayload()),
  );
}

function requestReportTemplateData() {
  return executeRequest(
    buildRequestSpec(
      'reports.template-data',
      'POST',
      '/api/reports/template-data',
      buildReportPayload(),
    ),
  );
}

function requestWsTicket() {
  return executeRequest(
    buildRequestSpec('ws.ticket', 'POST', '/api/ws/ticket', {
      scope: 'alerts',
      ttlMs: 30000,
    }),
  );
}

function requestConversion() {
  const sourceId = hotSourceId || 'source-a';
  const targetId = hotTargetId || 'target-b';
  return executeRequest(
    buildRequestSpec(
      'analytics.conversion',
      'GET',
      `/api/analytics/conversion?${buildQuery({
        sourceId,
        targetId,
        range: '24h',
      })}`,
    ),
  );
}

function buildReportPayload() {
  return {
    windowMs: reportWindowMs,
    email: false,
  };
}

function executeBatch(requests) {
  const materialized = requests.map(materializeRequestSpec).filter((entry) => entry !== null);

  if (!materialized.length) {
    requestHealth();
    return;
  }

  const requestsForBatch = materialized.map((entry) => ({
    method: entry.method,
    url: entry.url,
    body: entry.body,
    params: entry.params,
  }));
  const responses = http.batch(requestsForBatch);
  responses.forEach((response, index) => {
    const spec = materialized[index];
    const ok = check(response, {
      [`${spec.tags.endpoint} status`]: (res) => spec.expectedStatuses.includes(res.status),
    });
    journeyFailures.add(ok ? 0 : 1, {
      endpoint: spec.tags.endpoint,
      journey: 'burst',
    });
  });
}

function executeRequest(spec) {
  const materialized = materializeRequestSpec(spec);
  if (!materialized) {
    return requestHealth();
  }

  const response = http.request(
    materialized.method,
    materialized.url,
    materialized.body,
    materialized.params,
  );
  const ok = check(response, {
    [`${materialized.tags.endpoint} status`]: (res) =>
      materialized.expectedStatuses.includes(res.status),
  });
  journeyFailures.add(ok ? 0 : 1, {
    endpoint: materialized.tags.endpoint,
    journey: scenarioProfile.exec,
  });
  return response;
}

function buildRequestSpec(endpoint, method, path, body = null, options = {}) {
  return {
    endpoint,
    method,
    path,
    body,
    authRequired: options.authRequired !== false,
    expectedStatuses: Array.isArray(options.expectedStatuses)
      ? options.expectedStatuses
      : [200, 201, 204],
  };
}

function materializeRequestSpec(spec) {
  if (spec.authRequired && !authToken) {
    protectedRequestSkips.add(1, {
      reason: 'missing_token',
      endpoint: spec.endpoint,
    });
    return null;
  }

  const headers = buildHeaders();
  const payload = spec.body === null || spec.body === undefined ? null : JSON.stringify(spec.body);
  if (payload !== null && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  return {
    method: spec.method,
    url: `${baseUrl}${spec.path}`,
    body: payload,
    params: {
      headers,
      timeout: requestTimeout,
      tags: {
        scenario: scenarioName,
        endpoint: spec.endpoint,
        method: spec.method,
      },
    },
    tags: {
      scenario: scenarioName,
      endpoint: spec.endpoint,
      method: spec.method,
    },
    expectedStatuses: spec.expectedStatuses,
  };
}

function buildHeaders() {
  const headers = {
    Accept: 'application/json',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  if (hostHeader) {
    headers.Host = hostHeader;
  }
  if (forwardedHost) {
    headers['X-Forwarded-Host'] = forwardedHost;
  }
  return headers;
}

function defaultWsBaseUrl(httpBaseUrl) {
  if (httpBaseUrl.startsWith('https://')) {
    return `wss://${httpBaseUrl.slice('https://'.length)}`;
  }
  if (httpBaseUrl.startsWith('http://')) {
    return `ws://${httpBaseUrl.slice('http://'.length)}`;
  }
  return httpBaseUrl;
}

function normalizeBaseUrl(value) {
  const normalized = normalizeString(value);
  return normalized.replace(/\/+$/, '');
}

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function booleanEnv(name) {
  return normalizeString(__ENV[name]).toLowerCase() === 'true';
}

function positiveInt(value, fallbackValue) {
  const parsed = Number.parseInt(normalizeString(String(value ?? '')), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackValue;
}

function positiveFloat(value, fallbackValue) {
  const parsed = Number.parseFloat(normalizeString(String(value ?? '')));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackValue;
}

function scaleNumericField(target, key, scale) {
  if (typeof target[key] !== 'number') {
    return;
  }
  if (target[key] === 0) {
    return;
  }
  target[key] = Math.max(1, Math.round(target[key] * scale));
}

function scaleDurationField(target, key, scale) {
  if (typeof target[key] !== 'string') {
    return;
  }
  target[key] = scaleDurationString(target[key], scale);
}

function scaleDurationString(value, scale) {
  const match = /^(\d+)(ms|s|m|h)$/.exec(normalizeString(value));
  if (!match || scale === 1) {
    return value;
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2];
  const scaled = Math.max(1, Math.round(amount * scale));
  return `${scaled}${unit}`;
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function buildQuery(input) {
  return Object.entries(input)
    .filter(([, value]) => value !== undefined && value !== null && `${value}` !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function isoTimeOffsetMinutes(offsetMinutes) {
  return new Date(Date.now() - offsetMinutes * 60 * 1000).toISOString();
}

function chance(probability) {
  return Math.random() < probability;
}

function pickOne(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function randomBetween(minValue, maxValue) {
  return Math.random() * (maxValue - minValue) + minValue;
}

function extractOrigin(url) {
  const match = /^(https?:\/\/[^/]+)/.exec(url);
  return match ? match[1] : '';
}
