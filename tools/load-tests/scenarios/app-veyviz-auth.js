import http from 'k6/http';
import ws from 'k6/ws';
import { check, group, sleep } from 'k6';
import { Counter, Rate } from 'k6/metrics';

const scenarioCatalogPath =
  normalizeString(__ENV.SCENARIO_CATALOG_FILE) || '../auth-scenario-catalog.json';
const scenarioCatalog = JSON.parse(open(scenarioCatalogPath));
const scenarioName = normalizeString(__ENV.SCENARIO) || 'contract-smoke';
const scenarioProfile = scenarioCatalog[scenarioName];

if (!scenarioProfile) {
  throw new Error(
    `Unknown scenario "${scenarioName}". Available scenarios: ${Object.keys(scenarioCatalog).join(', ')}`,
  );
}

const baseUrl = normalizeBaseUrl(__ENV.BASE_URL || 'https://hub.veyviz.com');
const tenant = normalizeString(__ENV.LOADTEST_TENANT || 'demo');
const username = normalizeString(__ENV.LOADTEST_USERNAME);
const password = normalizeString(__ENV.LOADTEST_PASSWORD);
const callbackUrl = normalizeCallbackPath(__ENV.LOADTEST_CALLBACK_URL || '/', baseUrl);
const expectedTenant = normalizeString(__ENV.SESSION_EXPECTED_TENANT || tenant || 'demo');
const expectedRole = normalizeString(__ENV.SESSION_EXPECTED_ROLE || 'admin');
const requestTimeout = normalizeString(__ENV.REQUEST_TIMEOUT) || '30s';
const hostHeader = normalizeString(__ENV.HOST_HEADER);
const forwardedHost = normalizeString(__ENV.X_FORWARDED_HOST);
const locale = normalizeString(__ENV.LOADTEST_LOCALE || 'en');
const durationScale = positiveFloat(__ENV.DURATION_SCALE, 1);
const rateScale = positiveFloat(__ENV.RATE_SCALE, 1);
const vuScale = positiveFloat(__ENV.VU_SCALE, 1);
const maxRedirects = positiveInt(__ENV.MAX_REDIRECTS, 10);
const logFailures = booleanEnv('LOG_FAILURES');
const alertsWsUrl = normalizeWsUrl(__ENV.ALERTS_WS_URL || inferWsUrl(baseUrl, '/ws/alerts'));
const writeTestEnabled = booleanEnv('LOADTEST_ENABLE_WRITES');

const authFailures = new Rate('auth_failures');
const sessionFailures = new Rate('session_failures');
const redirectRegressions = new Rate('redirect_regressions');
const publicFailures = new Rate('public_failures');
const pageFailures = new Rate('page_failures');
const apiFailures = new Rate('api_failures');
const assetFailures = new Rate('asset_failures');
const writeFailures = new Rate('write_failures');
const wsFailures = new Rate('ws_failures');
const serverErrors = new Counter('server_errors');

const pageSpecs = [
  { name: 'page.root', path: localizedPath('/'), weight: 20 },
  { name: 'page.alerts', path: localizedPath('/alerts'), weight: 20 },
  { name: 'page.live', path: localizedPath('/live'), weight: 15 },
  { name: 'page.analytics', path: localizedPath('/analytics'), weight: 15 },
  { name: 'page.inventory', path: localizedPath('/inventory'), weight: 15 },
  { name: 'page.recordings', path: localizedPath('/recordings'), weight: 15 },
];

const publicSmokeSpecs = [
  buildRequestSpec('public.login', localizedPath('/login'), {
    routeGroup: 'public',
    authenticated: false,
    accept: 'text/html,application/xhtml+xml',
    validate: (response) => looksLikeHtml(response),
  }),
  buildRequestSpec('public.auth.csrf', '/api/auth/csrf', {
    routeGroup: 'public',
    authenticated: false,
    contentTypeIncludes: ['json'],
    validate: (response) => {
      const payload = safeJson(response);
      return typeof payload?.csrfToken === 'string' && payload.csrfToken.length > 0;
    },
  }),
  buildRequestSpec('public.auth.providers', '/api/auth/providers', {
    routeGroup: 'public',
    authenticated: false,
    contentTypeIncludes: ['json'],
    validate: (response) => {
      const payload = safeJson(response);
      return isObject(payload) && isObject(payload.keycloak);
    },
  }),
  buildRequestSpec('public.auth.session.unauth', '/api/auth/session', {
    routeGroup: 'public',
    authenticated: false,
    contentTypeIncludes: ['json'],
    validate: (response) => isUnauthenticatedSession(safeJson(response)),
  }),
  buildRequestSpec('public.manifest', '/manifest.webmanifest', {
    routeGroup: 'public',
    authenticated: false,
    contentTypeIncludes: ['manifest', 'json'],
    validate: (response) => looksLikeJson(response),
  }),
  buildRequestSpec('public.sw', '/sw.js', {
    routeGroup: 'public',
    authenticated: false,
    accept: 'application/javascript,text/javascript,*/*',
    contentTypeIncludes: ['javascript', 'ecmascript'],
    validate: (response) => looksLikeJavaScript(response),
  }),
  buildRequestSpec('public.offline', '/offline.html', {
    routeGroup: 'public',
    authenticated: false,
    accept: 'text/html,application/xhtml+xml',
    validate: (response) => looksLikeHtml(response),
  }),
];

export const options = {
  insecureSkipTLSVerify: booleanEnv('INSECURE_SKIP_TLS_VERIFY'),
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: buildThresholds(scenarioProfile),
  scenarios: {
    [scenarioName]: buildScenarioOptions(scenarioProfile),
  },
};

export function setup() {
  ensureSetupInputs();

  const unauthSessionResponse = http.get(
    resolveUrl(baseUrl, '/api/auth/session'),
    buildSetupParams('setup.auth.session.unauth', 'application/json'),
  );
  if (unauthSessionResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.auth.session.unauth' });
  }
  assertSetup(
    unauthSessionResponse.status === 200 &&
      isUnauthenticatedSession(safeJson(unauthSessionResponse)),
    'Unauthenticated session contract failed before login.',
  );

  const jar = http.cookieJar();
  if (tenant) {
    jar.set(baseUrl, 'vv_tenant', tenant, { path: '/' });
  }

  const csrfResponse = http.get(
    resolveUrl(baseUrl, '/api/auth/csrf'),
    buildSetupParams('setup.auth.csrf', 'application/json'),
  );
  const csrfPayload = safeJson(csrfResponse);
  if (csrfResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.auth.csrf' });
  }
  assertSetup(
    csrfResponse.status === 200 &&
      typeof csrfPayload?.csrfToken === 'string' &&
      csrfPayload.csrfToken.length > 0,
    'Could not obtain NextAuth CSRF token.',
  );

  const signInResponse = http.post(
    resolveUrl(baseUrl, `/api/auth/signin/keycloak?${buildQuery({ tenant })}`),
    encodeForm({
      csrfToken: csrfPayload.csrfToken,
      callbackUrl,
    }),
    buildFormParams('setup.auth.signin'),
  );
  if (signInResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.auth.signin' });
  }
  assertSetup(
    isRedirectStatus(signInResponse.status),
    'NextAuth sign-in did not redirect to Keycloak.',
  );

  const keycloakAuthUrl = extractLocation(signInResponse);
  assertSetup(Boolean(keycloakAuthUrl), 'Missing Keycloak authorization redirect target.');

  const keycloakPageResponse = http.get(
    resolveUrl(baseUrl, keycloakAuthUrl),
    buildSetupParams('setup.keycloak.page', 'text/html,application/xhtml+xml'),
  );
  if (keycloakPageResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.keycloak.page' });
  }
  assertSetup(keycloakPageResponse.status === 200, 'Keycloak login page did not return 200.');

  const loginForm = parseKeycloakLoginForm(
    keycloakPageResponse.body || '',
    resolveUrl(baseUrl, keycloakAuthUrl),
  );
  assertSetup(Boolean(loginForm.action), 'Could not parse Keycloak login form action.');

  const keycloakBody = {
    ...loginForm.hiddenFields,
    username,
    password,
  };
  if (!Object.prototype.hasOwnProperty.call(keycloakBody, 'credentialId')) {
    keycloakBody.credentialId = '';
  }

  const credentialResponse = http.post(
    loginForm.action,
    encodeForm(keycloakBody),
    buildFormParams('setup.keycloak.submit'),
  );
  if (credentialResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.keycloak.submit' });
  }
  assertSetup(
    isRedirectStatus(credentialResponse.status),
    'Keycloak credential submit did not complete the redirect flow.',
  );

  const terminalResponse = followRedirectChain(credentialResponse);
  if (terminalResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.auth.redirect.final' });
  }
  assertSetup(
    terminalResponse.status === 200 || isRedirectStatus(terminalResponse.status),
    `Unexpected terminal auth response status ${terminalResponse.status}.`,
  );

  const authenticatedSessionResponse = http.get(
    resolveUrl(baseUrl, '/api/auth/session'),
    buildSetupParams('setup.auth.session.authenticated', 'application/json'),
  );
  const authenticatedSession = safeJson(authenticatedSessionResponse);
  if (authenticatedSessionResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.auth.session.authenticated' });
  }
  assertSetup(
    authenticatedSessionResponse.status === 200 &&
      hasExpectedAuthenticatedSession(authenticatedSession),
    'Authenticated session did not include the expected tenant/role.',
  );

  const authenticatedRootInitialResponse = http.get(
    resolveUrl(baseUrl, callbackUrl),
    buildSetupParams('setup.page.root', 'text/html,application/xhtml+xml'),
  );
  if (authenticatedRootInitialResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.page.root' });
  }
  const authenticatedRootResponse = isRedirectStatus(authenticatedRootInitialResponse.status)
    ? followRedirectChain(authenticatedRootInitialResponse)
    : authenticatedRootInitialResponse;
  assertSetup(
    authenticatedRootResponse.status === 200 && looksLikeHtml(authenticatedRootResponse),
    `Authenticated root page did not return HTML (status=${authenticatedRootResponse.status}, content-type=${readHeader(authenticatedRootResponse, 'content-type')}).`,
  );

  const assetSample = extractAssetSample(authenticatedRootResponse.body || '');
  const directoryResponse = getFirstSuccessfulJson(
    ['/web-api/analytics/directory', '/api/analytics/directory'],
    'setup.analytics.directory',
  );
  const directoryPayload = safeJson(directoryResponse);
  if (directoryResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.analytics.directory' });
  }
  const analyticsDiscovery =
    directoryResponse.status === 200 && isObject(directoryPayload)
      ? buildAnalyticsDiscovery(directoryPayload)
      : buildAnalyticsDiscovery({});
  const liveCameraResponse = http.get(
    resolveUrl(baseUrl, '/web-api/live/cameras'),
    buildSetupParams('setup.live.cameras', 'application/json'),
  );
  const liveCameraPayload = safeJson(liveCameraResponse);
  if (liveCameraResponse.status >= 500) {
    serverErrors.add(1, { route_name: 'setup.live.cameras' });
  }
  const liveDiscovery =
    liveCameraResponse.status === 200
      ? buildLiveDiscovery(liveCameraPayload)
      : buildLiveDiscovery([]);
  const sessionCookies = serializeCookies(jar, baseUrl);
  assertSetup(
    Object.keys(sessionCookies).length > 0,
    'Authentication completed without a reusable session cookie.',
  );

  authFailures.add(0);

  return {
    runId: `${Date.now()}`,
    sessionCookies,
    assetSample,
    analyticsDiscovery,
    liveDiscovery,
  };
}

export function contractSmoke(setupData) {
  group('public-bootstrap', () => {
    publicSmokeSpecs.forEach((spec) => requestWithSpec(spec, setupData));
  });

  group('authenticated-session', () => {
    requestWithSpec(buildAuthenticatedSessionSpec(), setupData);
  });

  group('authenticated-pages', () => {
    pageSpecs.forEach((page) => requestWithSpec(buildPageRequestSpec(page), setupData));
  });

  group('authenticated-read-apis', () => {
    buildSmokeApiSpecs(setupData).forEach((spec) => requestWithSpec(spec, setupData));
  });
}

export function authenticatedPageJourney(setupData) {
  const page = weightedPick(pageSpecs);
  const response = requestWithSpec(buildPageRequestSpec(page), setupData);

  if (response && response.status === 200) {
    const assetSpec = buildRandomAssetSpec(setupData);
    if (assetSpec) {
      requestWithSpec(assetSpec, setupData);
    }
  }
}

export function authenticatedApiJourney(setupData) {
  requestWithSpec(weightedPick(buildAuthenticatedApiMix(setupData)), setupData);
}

export function focusedAlertsJourney(setupData) {
  requestWithSpec(pickOne(buildAlertsApiSpecs()), setupData);
}

export function focusedDashboardJourney(setupData) {
  requestWithSpec(pickOne(buildDashboardApiSpecs()), setupData);
}

export function focusedAnalyticsJourney(setupData) {
  requestWithSpec(pickOne(buildAnalyticsFocusSpecs(setupData)), setupData);
}

export function focusedInventoryJourney(setupData) {
  requestWithSpec(pickOne(buildInventoryApiSpecs()), setupData);
}

export function focusedRecordingsJourney(setupData) {
  requestWithSpec(buildRecordingsApiSpec(), setupData);
}

export function focusedLiveControlJourney(setupData) {
  requestWithSpec(pickOne(buildLiveControlApiSpecs()), setupData);
}

export function authenticatedCoreOpsJourney(setupData) {
  const phase = weightedPick([
    { weight: 20, value: 'page' },
    { weight: 80, value: 'api' },
  ]);

  if (phase === 'page') {
    authenticatedPageJourney(setupData);
    return;
  }

  authenticatedApiJourney(setupData);
}

export function highConcurrencyCoreOpsJourney(setupData) {
  authenticatedCoreOpsJourney(setupData);
  sleep(randomBetween(0.4, 1.2));
}

export function controlledWriteCycle(setupData) {
  ensureWriteScenarioEnabled();

  const cycle = buildWriteCycle(setupData);
  const recipientsReadResponse = requestWithSpec(buildReportRecipientsReadSpec(), setupData);
  const baselineRecipients = normalizeEmailList(safeJson(recipientsReadResponse));
  const temporaryRecipients = mergeUniqueStrings(baselineRecipients, [cycle.reportEmail]);

  try {
    requestWithSpec(cycle.siteCreate, setupData);
    requestWithSpec(cycle.agentCreate, setupData);
    requestWithSpec(cycle.zoneCreate, setupData);
    requestWithSpec(cycle.cameraCreate, setupData);
    requestWithSpec(cycle.streamPolicyPatch, setupData);
    sleep(2);
    requestWithSpec(cycle.polygonsReplace, setupData);
    requestWithSpec(cycle.siteUpdate, setupData);
    requestWithSpec(cycle.zoneUpdate, setupData);
    requestWithSpec(cycle.agentUpdate, setupData);
    requestWithSpec(cycle.cameraUpdate, setupData);
    requestWithSpec(
      buildReportRecipientsWriteSpec('write.reports.recipients.update', temporaryRecipients),
      setupData,
    );
  } finally {
    requestWithSpec(
      buildReportRecipientsWriteSpec(
        'write.reports.recipients.restore',
        baselineRecipients,
        [200, 403],
      ),
      setupData,
    );
    cycle.cleanup.forEach((spec) => requestWithSpec(spec, setupData));
  }
}

export function alertsWebSocketJourney(setupData) {
  const scope = 'alerts';
  const ticketResponse = requestWithSpec(buildWsTicketSpec(scope), setupData);
  const ticketPayload = safeJson(ticketResponse);
  const ticket = normalizeString(ticketPayload?.ticket);
  const handshakeOk = Boolean(ticket) && connectAlertsWebSocket(ticket);
  wsFailures.add(handshakeOk ? 0 : 1, { route_name: `ws.${scope}.handshake` });
}

export function liveSignalingJourney(setupData) {
  requestWithSpec(buildLiveCredentialsSpec(), setupData);
  const streamTokenResponse = requestWithSpec(buildLiveStreamTokenSpec(setupData), setupData);
  const streamTokenPayload = safeJson(streamTokenResponse);
  const signedToken = normalizeString(streamTokenPayload?.token);
  if (!signedToken) {
    apiFailures.add(1, { route_name: 'api.live.stream-token' });
    return;
  }
  requestWithSpec(buildWhepOptionsSpec(setupData, signedToken), setupData);
}

function buildThresholds(profile) {
  const thresholds = {
    auth_failures: [{ threshold: 'rate==0', abortOnFail: true }],
    session_failures: ['rate==0'],
    redirect_regressions: ['rate==0'],
    server_errors: ['count==0'],
    public_failures: ['rate==0'],
    asset_failures: ['rate==0'],
    write_failures: ['rate==0'],
    ws_failures: ['rate==0'],
  };
  const budgets = profile.thresholds || {};
  const pageBudgetMs = positiveInt(__ENV.PAGE_P95_MS, budgets.pageP95Ms || 800);
  const apiBudgetMs =
    scenarioName === 'api-step-up'
      ? positiveInt(__ENV.API_STEP_P95_MS, positiveInt(__ENV.API_P95_MS, budgets.apiP95Ms || 900))
      : positiveInt(__ENV.API_P95_MS, budgets.apiP95Ms || 700);
  const pageErrorRate = positiveFloat(__ENV.PAGE_ERROR_RATE, budgets.pageErrorRate || 0.01);
  const apiErrorRate = positiveFloat(__ENV.API_ERROR_RATE, budgets.apiErrorRate || 0.01);

  if (budgets.pages) {
    thresholds.page_failures = [`rate<${pageErrorRate}`];
    thresholds['http_req_duration{route_group:page}'] = [`p(95)<${pageBudgetMs}`];
  }

  if (budgets.apis) {
    thresholds.api_failures = [`rate<${apiErrorRate}`];
    thresholds['http_req_duration{route_group:api}'] = [`p(95)<${apiBudgetMs}`];
  }

  if (scenarioName === 'alerts-focus') {
    thresholds['http_req_duration{route_name:api.alerts.incident50}'] = ['p(95)<700'];
    thresholds['api_failures{route_name:api.alerts.incident50}'] = ['rate<0.01'];
    thresholds['http_reqs{route_name:api.alerts.incident50}'] = ['count>0'];
  }

  if (budgets.writes) {
    thresholds.write_failures = ['rate==0'];
  }

  if (budgets.ws) {
    thresholds.ws_failures = ['rate==0'];
  }

  return thresholds;
}

function buildScenarioOptions(profile) {
  const options = deepClone(profile.options || {});
  const executor = normalizeString(options.executor);

  if (executor === 'constant-arrival-rate' || executor === 'ramping-arrival-rate') {
    scaleNumericField(options, 'rate', rateScale);
    scaleNumericField(options, 'startRate', rateScale);
    scaleNumericField(options, 'preAllocatedVUs', vuScale);
    scaleNumericField(options, 'maxVUs', vuScale);
  }

  if (
    executor === 'constant-vus' ||
    executor === 'ramping-vus' ||
    executor === 'shared-iterations'
  ) {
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
        scaled.target = Math.max(0, Math.round(scaled.target * rateScale));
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

function requestWithSpec(spec, setupData) {
  const path = typeof spec.path === 'function' ? spec.path(setupData) : spec.path;
  if (!path) {
    throw new Error(`Request spec "${spec.name}" resolved to an empty path.`);
  }

  if (spec.authenticated !== false) {
    primeAuthJar(setupData);
  }

  const headers = buildRequestHeaders(spec, setupData);
  const body = typeof spec.body === 'function' ? spec.body(setupData) : (spec.body ?? null);
  const response = http.request(spec.method || 'GET', resolveUrl(baseUrl, path), body, {
    headers,
    redirects: typeof spec.redirects === 'number' ? spec.redirects : 0,
    timeout: requestTimeout,
    tags: {
      scenario: scenarioName,
      route_group: spec.routeGroup,
      route_name: spec.name,
      route_kind: spec.routeGroup,
    },
  });

  const ok = evaluateResponse(spec, response, setupData);
  recordOutcome(spec.routeGroup, ok, spec.name);
  return response;
}

function getFirstSuccessfulJson(paths, routeName) {
  let lastResponse = null;
  for (let index = 0; index < paths.length; index += 1) {
    const response = http.get(
      resolveUrl(baseUrl, paths[index]),
      buildSetupParams(`${routeName}.${index + 1}`, 'application/json'),
    );
    if (response.status >= 500) {
      serverErrors.add(1, { route_name: `${routeName}.${index + 1}` });
    }
    if (response.status === 200 && isObject(safeJson(response))) {
      return response;
    }
    lastResponse = response;
  }
  return lastResponse;
}

function evaluateResponse(spec, response, setupData) {
  const headerLocation = extractLocation(response);
  const loginRedirect = spec.authenticated !== false && isLoginLocation(headerLocation);
  const authRejected =
    spec.authenticated !== false && (response.status === 401 || response.status === 403);
  const statusOk = (spec.expectedStatuses || [200]).includes(response.status);
  const contentTypeOk =
    !Array.isArray(spec.contentTypeIncludes) ||
    spec.contentTypeIncludes.length === 0 ||
    contentTypeMatches(response, spec.contentTypeIncludes);
  const validateOk = spec.validate ? safeBoolean(() => spec.validate(response, setupData)) : true;

  if (response.status >= 500) {
    serverErrors.add(1, {
      route_name: spec.name,
      route_group: spec.routeGroup,
    });
  }

  if (loginRedirect) {
    redirectRegressions.add(1, { route_name: spec.name });
  } else if (spec.authenticated !== false) {
    redirectRegressions.add(0, { route_name: spec.name });
  }

  if (authRejected || loginRedirect) {
    sessionFailures.add(1, { route_name: spec.name, route_group: spec.routeGroup });
  } else if (spec.authenticated !== false) {
    sessionFailures.add(0, { route_name: spec.name, route_group: spec.routeGroup });
  }

  const assertions = {};
  assertions[`${spec.name} status`] = () => statusOk;
  if (spec.authenticated !== false) {
    assertions[`${spec.name} session`] = () => !authRejected && !loginRedirect;
  }
  if (Array.isArray(spec.contentTypeIncludes) && spec.contentTypeIncludes.length > 0) {
    assertions[`${spec.name} content-type`] = () => contentTypeOk;
  }
  if (spec.validate) {
    assertions[`${spec.name} contract`] = () => validateOk;
  }
  check(response, assertions);

  if (!statusOk || !contentTypeOk || !validateOk || authRejected || loginRedirect) {
    logResponseFailure(spec, response, {
      statusOk,
      contentTypeOk,
      validateOk,
      authRejected,
      loginRedirect,
    });
  }

  return statusOk && !authRejected && !loginRedirect && contentTypeOk && validateOk;
}

function recordOutcome(routeGroup, ok, routeName) {
  if (routeGroup === 'page') {
    pageFailures.add(ok ? 0 : 1, { route_name: routeName });
    return;
  }
  if (routeGroup === 'api') {
    apiFailures.add(ok ? 0 : 1, { route_name: routeName });
    return;
  }
  if (routeGroup === 'write') {
    writeFailures.add(ok ? 0 : 1, { route_name: routeName });
    apiFailures.add(ok ? 0 : 1, { route_name: routeName });
    return;
  }
  if (routeGroup === 'asset') {
    assetFailures.add(ok ? 0 : 1, { route_name: routeName });
    return;
  }
  publicFailures.add(ok ? 0 : 1, { route_name: routeName });
}

function buildAuthenticatedSessionSpec() {
  return buildRequestSpec('public.auth.session.authenticated', '/api/auth/session', {
    routeGroup: 'public',
    contentTypeIncludes: ['json'],
    validate: (response) => hasExpectedAuthenticatedSession(safeJson(response)),
  });
}

function buildPageRequestSpec(page) {
  return buildRequestSpec(page.name, page.path, {
    routeGroup: 'page',
    accept: 'text/html,application/xhtml+xml',
    validate: (response) => looksLikeHtml(response),
  });
}

function buildSmokeApiSpecs(setupData) {
  return [
    ...buildDashboardApiSpecs(),
    ...buildAlertsApiSpecs(),
    ...buildAnalyticsSmokeSpecs(setupData),
    ...buildInventoryApiSpecs(),
    buildRecordingsApiSpec(),
    ...buildLiveControlApiSpecs(),
  ];
}

function buildAuthenticatedApiMix(setupData) {
  return [
    {
      weight: 20,
      value: pickOne(buildDashboardApiSpecs()),
    },
    {
      weight: 20,
      value: pickOne(buildAlertsApiSpecs()),
    },
    {
      weight: 25,
      value: pickOne(buildAnalyticsSmokeSpecs(setupData)),
    },
    {
      weight: 15,
      value: pickOne(buildInventoryApiSpecs()),
    },
    {
      weight: 10,
      value: buildRecordingsApiSpec(),
    },
    {
      weight: 10,
      value: pickOne(buildLiveControlApiSpecs()),
    },
  ];
}

function buildDashboardApiSpecs() {
  return [
    buildJsonApiSpec('api.dashboard.snapshot', '/web-api/dashboard/snapshot'),
    buildJsonApiSpec('api.dashboard.history', '/web-api/dashboard/history'),
  ];
}

function buildAlertsApiSpecs() {
  return [
    buildJsonApiSpec('api.alerts.list', '/web-api/alerts?limit=1'),
    buildJsonApiSpec('api.alerts.incident50', '/web-api/alerts?view=incidents&page=1&limit=50'),
    buildJsonApiSpec('api.alerts.stats', '/web-api/alerts/stats'),
  ];
}

function buildAnalyticsSmokeSpecs(setupData) {
  const discovery = setupData.analyticsDiscovery;
  const specs = [
    buildJsonApiSpec('api.analytics.kpis', browserApiPath('/api/analytics/kpis')),
    buildJsonApiSpec('api.analytics.global-kpis', browserApiPath('/api/analytics/global-kpis')),
    buildJsonApiSpec(
      'api.analytics.infrastructure',
      browserApiPath('/api/analytics/infrastructure'),
    ),
    buildJsonApiSpec(
      'api.analytics.trends',
      browserApiPath(`/api/analytics/trends?${buildQuery({ range: discovery.range })}`),
    ),
    buildJsonApiSpec('api.analytics.leaderboards', browserApiPath('/api/analytics/leaderboards')),
    buildJsonApiSpec(
      'api.analytics.hot-cold-zones',
      browserApiPath('/api/analytics/hot-cold-zones'),
    ),
    buildJsonApiSpec('api.analytics.directory', browserApiPath('/api/analytics/directory')),
  ];

  if (discovery.hasEntitySet) {
    specs.push(
      buildJsonApiSpec(
        'api.analytics.conversion',
        browserApiPath(
          `/api/analytics/conversion?${buildQuery({
            sourceId: discovery.conversionSourceId,
            targetId: discovery.conversionTargetId,
            range: discovery.range,
          })}`,
        ),
      ),
    );
    specs.push(
      buildJsonApiSpec(
        'api.analytics.unit-history',
        browserApiPath(
          `/api/analytics/units/${encodeURIComponent(discovery.historyUnitId)}/history?${buildQuery(
            {
              range: discovery.range,
              type: discovery.historyType,
            },
          )}`,
        ),
      ),
    );
  }

  return specs;
}

function buildAnalyticsFocusSpecs(setupData) {
  const discovery = setupData.analyticsDiscovery;
  return [
    buildJsonApiSpec('api.analytics.kpis', browserApiPath('/api/analytics/kpis')),
    buildJsonApiSpec('api.analytics.global-kpis', browserApiPath('/api/analytics/global-kpis')),
    buildJsonApiSpec(
      'api.analytics.infrastructure',
      browserApiPath('/api/analytics/infrastructure'),
    ),
    buildJsonApiSpec(
      'api.analytics.trends',
      browserApiPath(`/api/analytics/trends?${buildQuery({ range: discovery.range })}`),
    ),
  ];
}

function buildInventoryApiSpecs() {
  return [
    buildJsonApiSpec('api.inventory.sites', '/web-api/sites'),
    buildJsonApiSpec('api.inventory.cameras', '/web-api/cameras?limit=1'),
    buildJsonApiSpec('api.inventory.zones', '/web-api/zones'),
  ];
}

function buildRecordingsApiSpec() {
  return buildJsonApiSpec('api.recordings.list', '/web-api/recordings?page=1&limit=1');
}

function buildLiveControlApiSpecs() {
  return [
    buildJsonApiSpec('api.live.cameras', '/web-api/live/cameras'),
    buildJsonApiSpec('api.live.credentials', '/web-api/live/credentials'),
  ];
}

function buildLiveCredentialsSpec() {
  return buildRequestSpec('api.live.credentials', '/web-api/live/credentials', {
    routeGroup: 'api',
    contentTypeIncludes: ['json'],
    validate: (response) => Array.isArray(safeJson(response)?.iceServers),
  });
}

function buildLiveStreamTokenSpec(setupData) {
  return buildRequestSpec(
    'api.live.stream-token',
    `/web-api/live/stream-token?${buildQuery({
      agentId: setupData.liveDiscovery.agentId,
      cameraId: setupData.liveDiscovery.cameraId,
    })}`,
    {
      routeGroup: 'api',
      contentTypeIncludes: ['json'],
      validate: (response) => typeof safeJson(response)?.token === 'string',
    },
  );
}

function buildLiveAccessSpec(setupData) {
  return buildRequestSpec(
    'api.live.stream-access',
    `/web-api/live/stream-access?${buildQuery({
      agentId: setupData.liveDiscovery.agentId,
      cameraId: setupData.liveDiscovery.cameraId,
    })}`,
    {
      routeGroup: 'api',
      contentTypeIncludes: ['json'],
      validate: (response) => {
        const payload = safeJson(response);
        return (
          isObject(payload?.data) &&
          normalizeString(payload?.data?.agentId) === setupData.liveDiscovery.agentId &&
          normalizeString(payload?.data?.cameraId) === setupData.liveDiscovery.cameraId
        );
      },
    },
  );
}

function buildLiveRtspAccessSpec(setupData) {
  return buildRequestSpec(
    'api.live.rtsp-access',
    `/web-api/live/rtsp-access?${buildQuery({
      agentId: setupData.liveDiscovery.agentId,
      cameraId: setupData.liveDiscovery.cameraId,
      variant: 'hd_ai',
      protocol: 'rtsp',
    })}`,
    {
      routeGroup: 'api',
      contentTypeIncludes: ['json'],
      validate: (response) => {
        const payload = safeJson(response);
        return (
          normalizeString(payload?.data?.transport) === 'rtsp' &&
          normalizeString(payload?.data?.rtspUrl).startsWith('rtsp://')
        );
      },
    },
  );
}

function buildLiveHdControlSpec(setupData, enabled) {
  return buildRequestSpec('api.live.hd', '/web-api/live/hd', {
    method: 'POST',
    routeGroup: 'api',
    body: JSON.stringify({
      agentId: setupData.liveDiscovery.agentId,
      cameraId: setupData.liveDiscovery.cameraId,
      hdForward: enabled,
      ttlSec: enabled ? 5 : undefined,
      reason: 'loadtest',
    }),
    expectedStatuses: [200, 201],
    contentTypeIncludes: ['json'],
    validate: (response) => looksLikeJson(response),
  });
}

function buildLivePtzStopSpec(setupData) {
  return buildRequestSpec('api.live.ptz.stop', '/web-api/bridge/ptz', {
    method: 'POST',
    routeGroup: 'api',
    body: JSON.stringify({
      agentId: setupData.liveDiscovery.agentId,
      camId: setupData.liveDiscovery.cameraId,
      action: 'stop',
      duration: 0,
      speed: 0,
    }),
    expectedStatuses: [200, 201],
    contentTypeIncludes: ['json'],
    validate: (response) => looksLikeJson(response),
  });
}

function buildWhepOptionsSpec(setupData, signedToken) {
  return buildRequestSpec(
    'api.live.whep.options',
    `/web-api/live/whep/agents/${encodeURIComponent(
      setupData.liveDiscovery.agentId,
    )}/${encodeURIComponent(setupData.liveDiscovery.cameraId)}/${encodeURIComponent(
      setupData.liveDiscovery.streamPathSuffix,
    )}/whep`,
    {
      method: 'OPTIONS',
      routeGroup: 'api',
      accept: '*/*',
      expectedStatuses: [204],
      headers: {
        'x-veyviz-stream-token': signedToken,
      },
    },
  );
}

function buildWsTicketSpec(scope) {
  return buildRequestSpec('api.ws.ticket', '/web-api/ws-ticket', {
    method: 'POST',
    routeGroup: 'api',
    body: JSON.stringify({ scope }),
    expectedStatuses: [201],
    contentTypeIncludes: ['json'],
    validate: (response) => {
      const payload = safeJson(response);
      return (
        typeof payload?.ticket === 'string' &&
        payload.ticket.length > 20 &&
        typeof payload?.expiresInMs === 'number'
      );
    },
  });
}

function buildWriteCycle(setupData) {
  const suffix = `${setupData.runId}-vu${__VU}-iter${__ITER}`;
  const siteId = `codex-lt-site-${suffix}`;
  const agentId = `codex-lt-agent-${suffix}`;
  const zoneId = `codex-lt-zone-${suffix}`;
  const cameraId = `codex-lt-camera-${suffix}`;
  const cameraRecordId = cameraId;
  const reportEmail = `codex-loadtest+${suffix}@example.invalid`;

  return {
    reportEmail,
    siteCreate: buildJsonWriteSpec(
      'write.site.create',
      '/web-api/sites',
      'POST',
      {
        id: siteId,
        name: `Codex LT ${suffix}`,
      },
      [201],
    ),
    agentCreate: buildJsonWriteSpec(
      'write.agent.create',
      '/web-api/agents/register',
      'POST',
      {
        id: agentId,
        name: `Codex LT Agent ${suffix}`,
        siteId,
        version: 'loadtest',
        capacity: 1,
      },
      [201],
    ),
    zoneCreate: buildJsonWriteSpec(
      'write.zone.create',
      '/web-api/zones',
      'POST',
      {
        id: zoneId,
        floorId: agentId,
        name: `Codex LT Zone ${suffix}`,
        bounds: {
          x: 0.1,
          y: 0.1,
          width: 0.25,
          height: 0.25,
        },
      },
      [201],
    ),
    cameraCreate: buildJsonWriteSpec(
      'write.camera.create',
      '/web-api/cameras/register',
      'POST',
      {
        id: cameraRecordId,
        agentId,
        cameraId,
        siteId,
        zoneId,
        name: `Codex LT Camera ${suffix}`,
        rtspUrl: `rtsp://example.invalid/${cameraId}`,
        health: {
          status: 'critical',
        },
      },
      [201],
    ),
    streamPolicyPatch: buildJsonWriteSpec(
      'write.camera.stream-policy',
      `/web-api/cameras/${encodeURIComponent(cameraRecordId)}/stream-policy`,
      'PATCH',
      {
        aiHdEnabled: false,
      },
      [200],
    ),
    siteUpdate: buildJsonWriteSpec(
      'write.site.update',
      `/web-api/sites/${encodeURIComponent(siteId)}`,
      'PUT',
      {
        id: siteId,
        name: `Codex LT ${suffix} Updated`,
      },
      [200],
    ),
    zoneUpdate: buildJsonWriteSpec(
      'write.zone.update',
      `/web-api/zones/${encodeURIComponent(zoneId)}`,
      'PUT',
      {
        id: zoneId,
        floorId: agentId,
        name: `Codex LT Zone ${suffix} Updated`,
        bounds: {
          x: 0.2,
          y: 0.2,
          width: 0.2,
          height: 0.2,
        },
      },
      [200],
    ),
    agentUpdate: buildJsonWriteSpec(
      'write.agent.update',
      '/web-api/agents/register',
      'POST',
      {
        id: agentId,
        name: `Codex LT Agent ${suffix} Updated`,
        siteId,
        version: 'loadtest',
        capacity: 2,
      },
      [201],
    ),
    cameraUpdate: buildJsonWriteSpec(
      'write.camera.update',
      '/web-api/cameras/register',
      'POST',
      {
        id: cameraRecordId,
        agentId,
        cameraId,
        siteId,
        zoneId,
        name: `Codex LT Camera ${suffix} Updated`,
        rtspUrl: `rtsp://example.invalid/${cameraId}`,
        health: {
          status: 'healthy',
        },
      },
      [201],
    ),
    polygonsReplace: buildJsonWriteSpec(
      'write.polygons.replace',
      '/web-api/polygons',
      'PUT',
      {
        cameraId: cameraRecordId,
        rois: [
          {
            id: `codex-lt-roi-${suffix}`,
            type: 'polygon',
            featureId: '',
            name: `Codex LT ROI ${suffix}`,
            color: '#00bcd4',
            points: [
              { x: 0.1, y: 0.1 },
              { x: 0.2, y: 0.1 },
              { x: 0.2, y: 0.2 },
              { x: 0.1, y: 0.2 },
            ],
          },
        ],
      },
      [200],
    ),
    cleanup: [
      buildJsonWriteSpec(
        'write.polygons.clear',
        '/web-api/polygons',
        'PUT',
        {
          cameraId: cameraRecordId,
          rois: [],
        },
        [200, 404],
      ),
      buildJsonWriteSpec(
        'write.camera.delete',
        `/web-api/cameras/${encodeURIComponent(cameraRecordId)}`,
        'DELETE',
        null,
        [200, 404],
      ),
      buildJsonWriteSpec(
        'write.zone.delete',
        `/web-api/zones/${encodeURIComponent(zoneId)}`,
        'DELETE',
        null,
        [200, 404],
      ),
      buildJsonWriteSpec(
        'write.agent.delete',
        `/web-api/agents/${encodeURIComponent(agentId)}`,
        'DELETE',
        null,
        [200, 404],
      ),
      buildJsonWriteSpec(
        'write.site.delete',
        `/web-api/sites/${encodeURIComponent(siteId)}`,
        'DELETE',
        null,
        [200, 404],
      ),
    ],
  };
}

function buildJsonWriteSpec(name, path, method, payload, expectedStatuses) {
  return buildRequestSpec(name, path, {
    method,
    routeGroup: 'write',
    body: payload === null || payload === undefined ? null : JSON.stringify(payload),
    expectedStatuses,
    contentTypeIncludes: ['json'],
    validate: (response) => looksLikeJson(response),
  });
}

function buildReportRecipientsReadSpec() {
  return buildRequestSpec('write.reports.recipients.read', '/web-api/reports/recipients', {
    routeGroup: 'write',
    expectedStatuses: [200, 403],
    contentTypeIncludes: ['json'],
    validate: (response) => response.status === 403 || looksLikeJson(response),
  });
}

function buildReportRecipientsWriteSpec(name, emails, expectedStatuses = [200, 403]) {
  return buildRequestSpec(name, '/web-api/reports/recipients', {
    method: 'PUT',
    routeGroup: 'write',
    body: JSON.stringify({ emails }),
    expectedStatuses,
    contentTypeIncludes: ['json'],
    validate: (response) => response.status === 403 || looksLikeJson(response),
  });
}

function buildRandomAssetSpec(setupData) {
  const assets = Array.isArray(setupData.assetSample?.urls) ? setupData.assetSample.urls : [];
  if (!assets.length) {
    return null;
  }
  const path = pickOne(assets);
  const isCss = /\.css(?:$|\?)/i.test(path);
  return buildRequestSpec(`asset.${assetSlug(path)}`, path, {
    routeGroup: 'asset',
    accept: isCss ? 'text/css,*/*' : 'application/javascript,text/javascript,*/*',
    contentTypeIncludes: isCss ? ['css'] : ['javascript', 'ecmascript'],
  });
}

function buildJsonApiSpec(name, path) {
  return buildRequestSpec(name, path, {
    routeGroup: 'api',
    contentTypeIncludes: ['json'],
    validate: (response) => looksLikeJson(response),
  });
}

function buildRequestSpec(name, path, options = {}) {
  return {
    name,
    path,
    method: options.method || 'GET',
    routeGroup: options.routeGroup || 'api',
    authenticated: options.authenticated !== false,
    accept: options.accept || 'application/json',
    body: options.body,
    expectedStatuses: Array.isArray(options.expectedStatuses) ? options.expectedStatuses : [200],
    contentTypeIncludes: Array.isArray(options.contentTypeIncludes)
      ? options.contentTypeIncludes
      : [],
    validate: typeof options.validate === 'function' ? options.validate : null,
    redirects: typeof options.redirects === 'number' ? options.redirects : 0,
    headers: isObject(options.headers) ? options.headers : {},
  };
}

function browserApiPath(path) {
  const normalized = normalizeString(path);
  if (!normalized.startsWith('/api/')) {
    return normalized;
  }
  return `/web-api/${normalized.slice('/api/'.length)}`;
}

function buildRequestHeaders(spec, setupData) {
  const headers = {
    Accept: spec.accept || '*/*',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    ...spec.headers,
  };

  if (
    spec.body !== undefined &&
    spec.body !== null &&
    !headers['Content-Type'] &&
    !headers['content-type']
  ) {
    headers['Content-Type'] = 'application/json';
  }

  if (hostHeader) {
    headers.Host = hostHeader;
  }
  if (forwardedHost) {
    headers['X-Forwarded-Host'] = forwardedHost;
  }
  return headers;
}

function logResponseFailure(spec, response, flags) {
  if (!logFailures) {
    return;
  }

  const failure = {
    marker: 'loadtest-failure-json',
    scenario: scenarioName,
    timestamp: new Date().toISOString(),
    vu: typeof __VU === 'number' ? __VU : null,
    iteration: typeof __ITER === 'number' ? __ITER : null,
    route: spec.name,
    method: spec.method || 'GET',
    path: typeof spec.path === 'string' ? spec.path : '<dynamic>',
    routeGroup: spec.routeGroup,
    endpointGroup: classifyEndpointGroup(spec),
    status: response?.status ?? null,
    errorType: classifyResponseError(response),
    error: normalizeString(response?.error).slice(0, 180) || null,
    durationMs: response?.timings?.duration ?? null,
    blockedMs: response?.timings?.blocked ?? null,
    connectingMs: response?.timings?.connecting ?? null,
    tlsHandshakingMs: response?.timings?.tls_handshaking ?? null,
    waitingMs: response?.timings?.waiting ?? null,
    receivingMs: response?.timings?.receiving ?? null,
    location: extractLocation(response) || null,
    contentType: readHeader(response, 'content-type') || null,
    statusOk: flags.statusOk,
    contentTypeOk: flags.contentTypeOk,
    contractOk: flags.validateOk,
    authRejected: flags.authRejected,
    loginRedirect: flags.loginRedirect,
  };

  console.log(`${failure.marker} ${JSON.stringify(failure)}`);
  console.log(
    [
      `loadtest-failure route=${spec.name}`,
      `method=${spec.method || 'GET'}`,
      `path=${failure.path}`,
      `route_group=${spec.routeGroup}`,
      `endpoint_group=${failure.endpointGroup}`,
      `status=${response.status}`,
      `error_type=${failure.errorType}`,
      `error=${failure.error || '-'}`,
      `duration_ms=${failure.durationMs ?? '-'}`,
      `location=${extractLocation(response) || '-'}`,
      `content_type=${readHeader(response, 'content-type') || '-'}`,
      `status_ok=${flags.statusOk}`,
      `content_type_ok=${flags.contentTypeOk}`,
      `contract_ok=${flags.validateOk}`,
      `auth_rejected=${flags.authRejected}`,
      `login_redirect=${flags.loginRedirect}`,
    ].join(' '),
  );
}

function classifyEndpointGroup(spec) {
  const routeGroup = normalizeString(spec?.routeGroup);
  if (routeGroup === 'page') return 'page';
  if (routeGroup === 'asset') return 'static_asset';
  if (routeGroup === 'ws') return 'websocket';
  const path = normalizeString(typeof spec?.path === 'string' ? spec.path : '');
  if (path.startsWith('/web-api/')) return 'web-api';
  if (path.startsWith('/api/')) return 'api';
  if (path.startsWith('/_next/') || path.endsWith('.js') || path.endsWith('.css')) {
    return 'static_asset';
  }
  if (path.startsWith('/en/') || path === '/' || path === '/en') return 'page';
  return routeGroup || 'other';
}

function classifyResponseError(response) {
  const error = normalizeString(response?.error).toLowerCase();
  const status = response?.status;
  if (status === 0) {
    if (error.includes('timeout')) return 'timeout';
    if (error.includes('unexpected eof') || error.includes('eof')) return 'eof';
    if (error.includes('connection refused') || error.includes('connect: connection refused')) {
      return 'connection_refused';
    }
    if (error.includes('tls') || error.includes('certificate')) return 'tls';
    if (error.includes('dns') || error.includes('lookup')) return 'dns';
    if (error) return 'transport_other';
    return 'transport_unknown';
  }
  if (status === 401 || status === 403) return 'auth_rejected';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  return 'contract_or_status';
}

function buildSetupParams(routeName, accept) {
  return {
    headers: buildSetupHeaders(accept),
    redirects: 0,
    timeout: requestTimeout,
    tags: {
      scenario: scenarioName,
      route_group: 'auth',
      route_name: routeName,
      route_kind: 'auth',
    },
  };
}

function buildFormParams(routeName) {
  return {
    headers: {
      ...buildSetupHeaders('text/html,application/xhtml+xml'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    redirects: 0,
    timeout: requestTimeout,
    tags: {
      scenario: scenarioName,
      route_group: 'auth',
      route_name: routeName,
      route_kind: 'auth',
    },
  };
}

function buildSetupHeaders(accept) {
  const headers = {
    Accept: accept || '*/*',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  };
  if (hostHeader) {
    headers.Host = hostHeader;
  }
  if (forwardedHost) {
    headers['X-Forwarded-Host'] = forwardedHost;
  }
  return headers;
}

function ensureSetupInputs() {
  if (!username) {
    throw new Error('LOADTEST_USERNAME is required for authenticated scenarios.');
  }
  if (!password) {
    throw new Error('LOADTEST_PASSWORD is required for authenticated scenarios.');
  }
}

function assertSetup(condition, message) {
  if (!condition) {
    authFailures.add(1);
    throw new Error(message);
  }
}

function followRedirectChain(initialResponse) {
  let response = initialResponse;
  for (let hop = 1; hop <= maxRedirects; hop += 1) {
    if (!isRedirectStatus(response.status)) {
      return response;
    }

    const location = extractLocation(response);
    assertSetup(Boolean(location), `Redirect hop ${hop} did not include a Location header.`);

    response = http.get(resolveUrl(baseUrl, location), {
      headers: buildSetupHeaders('text/html,application/xhtml+xml,*/*'),
      redirects: 0,
      timeout: requestTimeout,
      tags: {
        scenario: scenarioName,
        route_group: 'auth',
        route_name: `setup.redirect.${hop}`,
        route_kind: 'auth',
      },
    });
  }

  authFailures.add(1);
  throw new Error(`Exceeded ${maxRedirects} redirects during the authentication flow.`);
}

function parseKeycloakLoginForm(html, pageUrl) {
  const formMarkup =
    firstMatch(html, /<form\b[^>]*id=["']kc-form-login["'][^>]*>[\s\S]*?<\/form>/i) ||
    firstMatch(html, /<form\b[^>]*>[\s\S]*?<\/form>/i) ||
    '';

  const action = extractFormAction(formMarkup);
  return {
    action: action ? resolveUrl(pageUrl, action) : '',
    hiddenFields: extractHiddenInputs(formMarkup),
  };
}

function extractFormAction(markup) {
  const attributes = extractAttributes(firstMatch(markup, /<form\b[^>]*>/i) || '');
  return attributes.action || '';
}

function extractHiddenInputs(markup) {
  const fields = {};
  const inputPattern = /<input\b[^>]*>/gi;
  let match;
  while ((match = inputPattern.exec(markup))) {
    const attributes = extractAttributes(match[0]);
    const type = normalizeString(attributes.type || 'text').toLowerCase();
    const name = normalizeString(attributes.name);
    if (type !== 'hidden' || !name) {
      continue;
    }
    fields[name] = attributes.value || '';
  }
  return fields;
}

function extractAttributes(markup) {
  const attributes = {};
  const attributePattern = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attributePattern.exec(markup))) {
    const value = match[3] !== undefined ? match[3] : match[4];
    attributes[match[1]] = value;
  }
  return attributes;
}

function extractAssetSample(html) {
  const css = collectUniqueMatches(
    html,
    /href=["']([^"']*\/_next\/static\/[^"']+\.css(?:\?[^"']*)?)["']/gi,
  )
    .slice(0, 1)
    .map((asset) => resolveUrl(baseUrl, asset));
  const js = collectUniqueMatches(
    html,
    /src=["']([^"']*\/_next\/static\/[^"']+\.js(?:\?[^"']*)?)["']/gi,
  )
    .slice(0, 2)
    .map((asset) => resolveUrl(baseUrl, asset));

  return {
    css,
    js,
    urls: [...css, ...js],
  };
}

function buildAnalyticsDiscovery(directoryPayload) {
  const stores = arrayOfObjects(directoryPayload?.stores);
  const passages = arrayOfObjects(directoryPayload?.passages);
  const perimeters = arrayOfObjects(directoryPayload?.perimeters);

  const historyEntity =
    firstEntityWithId(stores, 'unit') ||
    firstEntityWithId(passages, 'unit') ||
    firstEntityWithId(perimeters, '');

  const conversionIds = [
    ...collectEntityIds(stores),
    ...collectEntityIds(passages),
    ...collectEntityIds(perimeters),
  ];

  if (!historyEntity || conversionIds.length === 0) {
    return {
      range: 'day',
      hasEntitySet: false,
      historyUnitId: '',
      historyType: '',
      conversionSourceId: '',
      conversionTargetId: '',
    };
  }

  return {
    range: 'day',
    hasEntitySet: true,
    historyUnitId: historyEntity.id,
    historyType: historyEntity.typeQuery,
    conversionSourceId: conversionIds[0],
    conversionTargetId: conversionIds[1] || conversionIds[0],
  };
}

function buildLiveDiscovery(liveCameraPayload) {
  const rows = arrayOfObjects(liveCameraPayload?.data ?? liveCameraPayload);
  const preferred =
    rows.find(
      (row) =>
        normalizeString(row?.status).toLowerCase() === 'online' &&
        normalizeString(row?.agentId) &&
        normalizeString(row?.cameraId),
    ) || rows.find((row) => normalizeString(row?.agentId) && normalizeString(row?.cameraId));

  if (!preferred) {
    return {
      available: false,
      agentId: '',
      cameraId: '',
      streamPathSuffix: '',
    };
  }

  return {
    available: true,
    agentId: normalizeString(preferred.agentId),
    cameraId: normalizeString(preferred.cameraId),
    streamPathSuffix: 'hd_hevc',
  };
}

function normalizeEmailList(payload) {
  if (Array.isArray(payload)) {
    return payload.map((entry) => normalizeString(entry)).filter((entry) => entry.length > 0);
  }
  if (!isObject(payload)) {
    return [];
  }
  return normalizeEmailList(
    payload.emails ?? payload.items ?? payload.data ?? payload.payload ?? [],
  );
}

function mergeUniqueStrings(existing, additions) {
  const merged = [];
  [...existing, ...additions].forEach((entry) => {
    const normalized = normalizeString(entry);
    if (normalized && !merged.includes(normalized)) {
      merged.push(normalized);
    }
  });
  return merged;
}

function firstEntityWithId(items, typeQuery) {
  for (let index = 0; index < items.length; index += 1) {
    const id = normalizeString(items[index]?.id);
    if (id) {
      return {
        id,
        typeQuery,
      };
    }
  }
  return null;
}

function collectEntityIds(items) {
  return items.map((item) => normalizeString(item?.id)).filter((value) => value.length > 0);
}

function connectAlertsWebSocket(ticket) {
  const response = ws.connect(
    alertsWsUrl,
    {
      headers: {
        'Sec-WebSocket-Protocol': `ticket.${ticket}`,
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
      tags: {
        scenario: scenarioName,
        route_group: 'ws',
        route_name: 'ws.alerts.handshake',
        route_kind: 'ws',
      },
    },
    (socket) => {
      socket.on('open', () => {
        socket.close();
      });
    },
  );

  const ok = check(response, {
    'ws.alerts.handshake status': (res) => res && res.status === 101,
  });

  if (!ok && response?.status >= 500) {
    serverErrors.add(1, { route_name: 'ws.alerts.handshake', route_group: 'ws' });
  }

  return ok;
}

function ensureWriteScenarioEnabled() {
  if (!writeTestEnabled) {
    throw new Error(
      'LOADTEST_ENABLE_WRITES=true is required before running production write scenarios.',
    );
  }
}

function serializeCookies(jar, url) {
  const cookies = jar.cookiesForURL(url);
  const serialized = {};

  Object.keys(cookies).forEach((name) => {
    const rawValues = cookies[name];
    if (!Array.isArray(rawValues) || rawValues.length === 0) {
      return;
    }
    const first = rawValues[0];
    const value =
      typeof first === 'string' ? first : typeof first?.value === 'string' ? first.value : '';
    if (value) {
      serialized[name] = value;
    }
  });

  return serialized;
}

function primeAuthJar(setupData) {
  if (!isObject(setupData?.sessionCookies)) {
    return;
  }

  const jar = http.cookieJar();
  Object.keys(setupData.sessionCookies).forEach((name) => {
    jar.set(baseUrl, name, setupData.sessionCookies[name], { path: '/' });
  });
}

function hasExpectedAuthenticatedSession(payload) {
  if (!isObject(payload)) {
    return false;
  }
  const roleList = Array.isArray(payload.roles) ? payload.roles : [];
  return (
    normalizeString(payload.tenant) === expectedTenant &&
    roleList.some((role) => normalizeString(role) === expectedRole)
  );
}

function isUnauthenticatedSession(payload) {
  if (!isObject(payload)) {
    return false;
  }
  const hasUser = isObject(payload.user);
  const hasTenant = normalizeString(payload.tenant).length > 0;
  const hasRoles = Array.isArray(payload.roles) && payload.roles.length > 0;
  return !hasUser && !hasTenant && !hasRoles;
}

function contentTypeMatches(response, fragments) {
  const headerValue = normalizeString(readHeader(response, 'content-type')).toLowerCase();
  if (!headerValue) {
    return true;
  }
  return fragments.some((fragment) => headerValue.includes(fragment.toLowerCase()));
}

function readHeader(response, name) {
  if (!response || !response.headers) {
    return '';
  }
  const exact = response.headers[name];
  const lower = response.headers[name.toLowerCase()];
  const upper = response.headers[name.toUpperCase()];
  const rawValue = exact ?? lower ?? upper;
  if (Array.isArray(rawValue)) {
    return rawValue[0] || '';
  }
  return typeof rawValue === 'string' ? rawValue : '';
}

function extractLocation(response) {
  return readHeader(response, 'location') || readHeader(response, 'Location');
}

function isLoginLocation(location) {
  const normalized = normalizeString(location);
  if (!normalized) {
    return false;
  }
  return extractPathname(resolveUrl(baseUrl, normalized)) === '/login';
}

function safeJson(response) {
  try {
    return response.json();
  } catch {
    try {
      return JSON.parse(response.body || '{}');
    } catch {
      return null;
    }
  }
}

function looksLikeHtml(response) {
  const body = normalizeString(response?.body || '').toLowerCase();
  return (
    body.includes('<!doctype html') ||
    body.includes('<html') ||
    body.includes('<body') ||
    body.includes('__next')
  );
}

function looksLikeJson(response) {
  const payload = safeJson(response);
  return isObject(payload) || Array.isArray(payload);
}

function looksLikeJavaScript(response) {
  const body = normalizeString(response?.body || '');
  return body.includes('const ') || body.includes('function ') || body.includes('self.');
}

function safeBoolean(callback) {
  try {
    return Boolean(callback());
  } catch {
    return false;
  }
}

function buildQuery(input) {
  return Object.entries(input)
    .filter(([, value]) => value !== undefined && value !== null && `${value}` !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
}

function encodeForm(input) {
  return buildQuery(input);
}

function resolveUrl(origin, candidate) {
  const normalizedOrigin = normalizeBaseUrl(origin);
  const normalizedCandidate = normalizeString(candidate);

  if (!normalizedCandidate) {
    return normalizedOrigin;
  }
  if (/^https?:\/\//i.test(normalizedCandidate)) {
    return normalizedCandidate;
  }
  try {
    return new URL(normalizedCandidate, normalizedOrigin).toString();
  } catch {
    const originMatch = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(normalizedOrigin);
    const originRoot = originMatch ? originMatch[1] : normalizedOrigin;
    const originPath = originMatch && originMatch[2] ? originMatch[2] : '/';

    if (normalizedCandidate.startsWith('/')) {
      return `${originRoot}${normalizedCandidate}`;
    }
    if (normalizedCandidate.startsWith('?')) {
      return `${originRoot}${originPath}${normalizedCandidate}`;
    }

    const baseDir = originPath.endsWith('/') ? originPath : originPath.replace(/\/[^/]*$/, '/');
    return `${originRoot}${baseDir}${normalizedCandidate}`;
  }
}

function normalizeCallbackPath(value, origin) {
  const normalized = normalizeString(value);
  if (/^https?:\/\//i.test(normalized)) {
    const originMatch = /^(https?:\/\/[^/]+)/i.exec(normalizeBaseUrl(origin));
    const callbackMatch = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(normalized);
    if (
      originMatch &&
      callbackMatch &&
      originMatch[1].toLowerCase() === callbackMatch[1].toLowerCase()
    ) {
      return normalizePath(callbackMatch[2] || '/');
    }
  }
  return normalizePath(normalized);
}

function arrayOfObjects(value) {
  return Array.isArray(value) ? value.filter((item) => isObject(item)) : [];
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function collectUniqueMatches(input, pattern) {
  const values = [];
  let match;
  while ((match = pattern.exec(input))) {
    const value = normalizeString(match[1]);
    if (value && !values.includes(value)) {
      values.push(value);
    }
  }
  return values;
}

function firstMatch(input, pattern) {
  const match = pattern.exec(input);
  return match ? match[0] : '';
}

function weightedPick(items) {
  const totalWeight = items.reduce((sum, item) => sum + Number(item.weight || 0), 0);
  let cursor = Math.random() * totalWeight;

  for (let index = 0; index < items.length; index += 1) {
    cursor -= Number(items[index].weight || 0);
    if (cursor <= 0) {
      return items[index].value || items[index];
    }
  }

  return items[items.length - 1].value || items[items.length - 1];
}

function pickOne(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function assetSlug(path) {
  return path
    .replace(/^https?:\/\//i, '')
    .replace(/[^A-Za-z0-9]+/g, '.')
    .replace(/^\.|\.$/g, '');
}

function normalizeBaseUrl(value) {
  return normalizeString(value).replace(/\/+$/, '');
}

function inferWsUrl(origin, path) {
  return (
    normalizeBaseUrl(origin)
      .replace(/^http:/i, 'ws:')
      .replace(/^https:/i, 'wss:') + path
  );
}

function normalizeWsUrl(value) {
  return normalizeString(value).replace(/\/+$/, '');
}

function normalizePath(value) {
  const normalized = normalizeString(value);
  if (!normalized || normalized === '/') {
    return '/';
  }
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function localizedPath(value) {
  const normalized = normalizePath(value);
  const normalizedLocale = locale || 'en';
  if (normalized === '/') {
    return `/${normalizedLocale}`;
  }
  if (normalized === `/${normalizedLocale}` || normalized.startsWith(`/${normalizedLocale}/`)) {
    return normalized;
  }
  return `/${normalizedLocale}${normalized}`;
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

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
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

function isRedirectStatus(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function extractPathname(url) {
  const normalized = normalizeString(url);
  if (!normalized) {
    return '';
  }

  const match = /^(?:https?:\/\/[^/]+)?([^?#]*)/i.exec(normalized);
  const pathname = match && match[1] ? match[1] : '/';
  return pathname || '/';
}
