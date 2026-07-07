#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import Redis from 'ioredis';
import WebSocket from 'ws';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '../../..');

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const config = buildConfig(cli);
  const startedAt = Date.now();
  const resultsDir =
    config.resultsDir ??
    path.resolve(repoRoot, 'artifacts', 'load-tests', 'occupancy', timestampDir(startedAt));
  await fs.mkdir(resultsDir, { recursive: true });

  if (config.insecureSkipTlsVerify) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const summary = {
    ok: false,
    mode: config.validateOnly ? 'validate-only' : 'run',
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: '',
    durationMs: 0,
    resultsDir,
    config: {
      baseUrl: config.baseUrl,
      tenant: config.tenant,
      expectedTenant: config.expectedTenant,
      expectedRole: config.expectedRole,
      healthUrl: config.healthUrl,
      alertsWsUrl: config.alertsWsUrl,
      redisUrl: redactUrl(config.redisUrl),
      redisStreamKey: config.redisStreamKey,
      requiredCameras: config.requiredCameras,
      sustainedSeconds: config.sustainedSeconds,
      burstUpdates: config.burstUpdates,
      flushIntervalMs: config.flushIntervalMs,
      maxDeliveryMs: config.maxDeliveryMs,
      historySampleCameras: config.historySampleCameras,
    },
    discovery: {},
    validation: {},
    failures: [],
  };

  let redis;
  let wsHandle;
  try {
    ensureConfig(config);

    redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableAutoPipelining: true,
      tls: config.insecureSkipTlsVerify ? { rejectUnauthorized: false } : undefined,
    });
    await redis.connect();
    await redis.ping();

    const session = await authenticate(config);
    const discovery = await discoverCameras(session, config);
    const selectedCameras = discovery.cameras.slice(0, config.requiredCameras);
    const burstCamera =
      selectedCameras[Math.min(1, Math.max(0, selectedCameras.length - 1))] ?? null;
    const probeCamera = selectedCameras[0] ?? null;
    if (!probeCamera || !burstCamera) {
      throw new Error('Not enough resolved cameras to run occupancy validation.');
    }

    summary.discovery = {
      totalDiscoveredCameras: discovery.cameras.length,
      selectedCameras: selectedCameras.length,
      probeCamera: {
        id: probeCamera.id,
        agentId: probeCamera.agentId,
        cameraId: probeCamera.cameraId,
      },
      burstCamera: {
        id: burstCamera.id,
        agentId: burstCamera.agentId,
        cameraId: burstCamera.cameraId,
      },
      cameraSource: discovery.source,
    };

    const wsTracker = createWsTracker();
    wsHandle = await openDashboardWebSocket(session, config, wsTracker);

    const healthBefore = await checkHealth(config);
    const snapshotBefore = await fetchSnapshot(session, config);
    const historyBefore = await fetchHistory(session, config);

    if (config.validateOnly) {
      summary.ok = true;
      summary.validation = {
        healthBefore,
        websocketOpened: wsHandle.isOpen(),
        websocketOccupancyMessagesSeen: wsTracker.occupancyMessages.length,
        snapshotCamerasSeen: buildSnapshotCameraMap(snapshotBefore).size,
        historyCameraSeriesSeen: Object.keys(historyBefore.cameras ?? {}).length,
      };
      return await finalize(summary, resultsDir, startedAt);
    }

    const sustained = await runSustainedPhase({
      config,
      redis,
      session,
      wsTracker,
      selectedCameras,
      probeCamera,
    });

    const burst = await runBurstPhase({
      config,
      redis,
      session,
      wsTracker,
      burstCamera,
    });

    const healthAfter = await checkHealth(config);
    summary.validation = {
      healthBefore,
      healthAfter,
      websocketOpened: wsHandle.isOpen(),
      websocketOccupancyMessagesSeen: wsTracker.occupancyMessages.length,
      sustained,
      burst,
    };
    summary.ok = true;
    await finalize(summary, resultsDir, startedAt);
  } catch (error) {
    summary.failures.push(error instanceof Error ? error.message : String(error));
    await finalize(summary, resultsDir, startedAt);
    throw error;
  } finally {
    if (wsHandle) {
      await wsHandle.close();
    }
    if (redis) {
      await redis.quit().catch(() => undefined);
    }
  }
}

async function runSustainedPhase(context) {
  const { config, redis, session, wsTracker, selectedCameras, probeCamera } = context;
  const expectedByCamera = new Map();
  const publishDurations = [];
  const probeDeliveryMs = [];
  const healthChecks = [];

  for (let tick = 0; tick < config.sustainedSeconds; tick += 1) {
    const tickStartedAt = Date.now();
    const tickProbe = new Map();
    const publishTsBase = tickStartedAt;
    const pipeline = redis.pipeline();

    selectedCameras.forEach((camera, index) => {
      const peopleCount = sustainedPeopleCount(index, tick);
      tickProbe.set(normalizeId(camera.id), peopleCount);
      pipeline.xadd(
        config.redisStreamKey,
        '*',
        'meta',
        JSON.stringify({
          kind: 'occupancy',
          tenant_id: config.tenant,
          agent_id: camera.agentId,
          camera_id: camera.cameraId,
          people_count: peopleCount,
          ts: publishTsBase + (index % 250),
          load_validation_run: 'occupancy-hardening',
        }),
      );
    });

    const publishStartedAt = Date.now();
    const publishResult = await pipeline.exec();
    if (!Array.isArray(publishResult) || publishResult.some(([error]) => error)) {
      throw new Error(`Redis XADD pipeline failed during sustained tick ${tick + 1}.`);
    }
    publishDurations.push(Date.now() - publishStartedAt);

    tickProbe.forEach((value, key) => expectedByCamera.set(key, value));
    const probeExpected = tickProbe.get(normalizeId(probeCamera.id));
    const delivered = await waitForCameraCount(wsTracker, {
      cameraId: normalizeId(probeCamera.id),
      expectedCount: probeExpected,
      notBefore: publishStartedAt,
      timeoutMs: config.maxDeliveryMs,
      label: `sustained probe tick ${tick + 1}`,
    });
    probeDeliveryMs.push(delivered.deliveryMs);

    if (tick === 0 || (tick + 1) % 5 === 0 || tick === config.sustainedSeconds - 1) {
      healthChecks.push(await checkHealth(config));
    }

    const remainingMs = 1000 - (Date.now() - tickStartedAt);
    if (remainingMs > 0) {
      await sleep(remainingMs);
    }
  }

  await sleep(config.flushIntervalMs + 200);

  const snapshot = await fetchSnapshot(session, config);
  const snapshotCameraMap = buildSnapshotCameraMap(snapshot);
  const mismatches = compareCounts(expectedByCamera, snapshotCameraMap);
  if (mismatches.length > 0) {
    throw new Error(
      `Sustained 1000-camera validation drifted from expected snapshot counts. ` +
        `Examples: ${formatMismatchList(mismatches)}`,
    );
  }

  const history = await fetchHistory(session, config);
  const sampleCameras = selectedCameras.slice(
    0,
    Math.min(config.historySampleCameras, selectedCameras.length),
  );
  const historySamples = sampleCameras.map((camera) => {
    const series = Array.isArray(history.cameras?.[normalizeId(camera.id)])
      ? history.cameras[normalizeId(camera.id)]
      : [];
    const last = series.at(-1) ?? null;
    return {
      cameraId: camera.id,
      expectedValue: expectedByCamera.get(normalizeId(camera.id)) ?? null,
      actualValue: last?.value ?? null,
      sampleTs: last?.ts ?? null,
    };
  });

  const badHistory = historySamples.filter((entry) => entry.expectedValue !== entry.actualValue);
  if (badHistory.length > 0) {
    throw new Error(
      `Sustained history validation did not preserve latest rollups. ` +
        `Examples: ${JSON.stringify(badHistory.slice(0, 5))}`,
    );
  }

  return {
    ticks: config.sustainedSeconds,
    eventsSent: config.sustainedSeconds * selectedCameras.length,
    camerasPerTick: selectedCameras.length,
    publishDurationMs: summarizeNumbers(publishDurations),
    probeDeliveryMs: summarizeNumbers(probeDeliveryMs),
    healthChecks,
    websocketMessagesReceived: wsTracker.occupancyMessages.length,
    expectedTargetSum: sumMapValues(expectedByCamera),
    actualTargetSum: sumSelectedValues(
      snapshotCameraMap,
      selectedCameras.map((camera) => normalizeId(camera.id)),
    ),
    historySamples,
  };
}

async function runBurstPhase(context) {
  const { config, redis, session, wsTracker, burstCamera } = context;
  const checkpoint = wsTracker.occupancyMessages.length;
  const burstCameraId = normalizeId(burstCamera.id);
  const preBurstSnapshot = await fetchSnapshot(session, config);
  const baselineCount = buildSnapshotCameraMap(preBurstSnapshot).get(burstCameraId) ?? 0;
  const burstCounts = Array.from({ length: config.burstUpdates }, (_, index) => 100 + index);
  const tsBase = Math.floor((Date.now() + 1000) / 1000) * 1000 + 25;

  const pipeline = redis.pipeline();
  burstCounts.forEach((peopleCount, index) => {
    pipeline.xadd(
      config.redisStreamKey,
      '*',
      'meta',
      JSON.stringify({
        kind: 'occupancy',
        tenant_id: config.tenant,
        agent_id: burstCamera.agentId,
        camera_id: burstCamera.cameraId,
        people_count: peopleCount,
        ts: tsBase + index,
        load_validation_run: 'occupancy-hardening',
      }),
    );
  });

  const publishStartedAt = Date.now();
  const publishResult = await pipeline.exec();
  if (!Array.isArray(publishResult) || publishResult.some(([error]) => error)) {
    throw new Error('Redis XADD pipeline failed during same-camera burst validation.');
  }

  const finalExpectedCount = burstCounts[burstCounts.length - 1];
  const delivered = await waitForCameraCount(wsTracker, {
    cameraId: burstCameraId,
    expectedCount: finalExpectedCount,
    notBefore: publishStartedAt,
    timeoutMs: config.maxDeliveryMs,
    label: 'same-camera burst final count',
  });
  await sleep(config.flushIntervalMs + 100);

  const observedMessages = wsTracker.occupancyMessages.slice(checkpoint);
  const observedCounts = Array.from(
    new Set(
      observedMessages
        .map((message) => message.cameraCounts.get(burstCameraId))
        .filter((value) => value !== undefined && value !== baselineCount),
    ),
  );

  if (observedCounts.length !== 1 || observedCounts[0] !== finalExpectedCount) {
    throw new Error(
      `Burst coalescing leaked intermediate camera counts over websocket. ` +
        `Observed counts after checkpoint: ${JSON.stringify(observedCounts)}`,
    );
  }

  const changedMessages = observedMessages.filter(
    (message) => message.cameraCounts.get(burstCameraId) === finalExpectedCount,
  );
  if (changedMessages.length > 2) {
    throw new Error(
      `Burst validation observed too many post-flush occupancy websocket frames for one camera burst ` +
        `(${changedMessages.length}).`,
    );
  }

  const snapshot = await fetchSnapshot(session, config);
  const snapshotValue = buildSnapshotCameraMap(snapshot).get(burstCameraId) ?? null;
  if (snapshotValue !== finalExpectedCount) {
    throw new Error(
      `Burst final snapshot count mismatch for ${burstCamera.id}: expected ${finalExpectedCount}, got ${snapshotValue}.`,
    );
  }

  const history = await fetchHistory(session, config);
  const historySeries = Array.isArray(history.cameras?.[burstCameraId])
    ? history.cameras[burstCameraId]
    : [];
  const historyLast = historySeries.at(-1) ?? null;
  if ((historyLast?.value ?? null) !== finalExpectedCount) {
    throw new Error(
      `Burst history rollup mismatch for ${burstCamera.id}: expected ${finalExpectedCount}, ` +
        `got ${historyLast?.value ?? 'null'}.`,
    );
  }

  return {
    burstUpdates: config.burstUpdates,
    baselineCount,
    finalExpectedCount,
    burstDeliveryMs: delivered.deliveryMs,
    websocketMessagesAfterCheckpoint: observedMessages.length,
    websocketChangedMessages: changedMessages.length,
    observedBurstCounts: observedCounts,
    historyLast,
  };
}

async function authenticate(config) {
  const cookieJar = new CookieJar();

  const unauthSession = await requestJson(
    cookieJar,
    resolveUrl(config.baseUrl, '/api/auth/session'),
    {
      timeoutMs: config.requestTimeoutMs,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    },
  );
  if (!isUnauthenticatedSession(unauthSession.payload)) {
    throw new Error('Unauthenticated session contract failed before login.');
  }

  if (config.tenant) {
    cookieJar.setCookie(config.baseUrl, {
      name: 'vv_tenant',
      value: config.tenant,
      domain: new URL(config.baseUrl).hostname,
    });
  }

  if (config.cookieHeader) {
    cookieJar.applyCookieHeader(config.baseUrl, config.cookieHeader);
    return { cookieJar };
  }

  const csrf = await requestJson(cookieJar, resolveUrl(config.baseUrl, '/api/auth/csrf'), {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  const csrfToken =
    typeof csrf.payload?.csrfToken === 'string' ? csrf.payload.csrfToken.trim() : '';
  if (!csrfToken) {
    throw new Error('Could not obtain NextAuth CSRF token.');
  }

  const signIn = await requestText(
    cookieJar,
    resolveUrl(
      config.baseUrl,
      `/api/auth/signin/keycloak?${encodeForm({ tenant: config.tenant })}`,
    ),
    {
      method: 'POST',
      timeoutMs: config.requestTimeoutMs,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: encodeForm({
        csrfToken,
        callbackUrl: config.callbackUrl,
      }),
    },
  );
  if (!isRedirectStatus(signIn.status)) {
    throw new Error(`NextAuth sign-in did not redirect to Keycloak (status=${signIn.status}).`);
  }

  const keycloakAuthUrl = readHeader(signIn.headers, 'location');
  if (!keycloakAuthUrl) {
    throw new Error('Missing Keycloak authorization redirect target.');
  }

  const keycloakPage = await requestText(cookieJar, resolveUrl(config.baseUrl, keycloakAuthUrl), {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  if (keycloakPage.status !== 200 || !looksLikeHtml(keycloakPage.body)) {
    throw new Error(`Keycloak login page did not return HTML (status=${keycloakPage.status}).`);
  }

  const loginForm = parseKeycloakLoginForm(
    keycloakPage.body,
    resolveUrl(config.baseUrl, keycloakAuthUrl),
  );
  if (!loginForm.action) {
    throw new Error('Could not parse Keycloak login form action.');
  }

  const credentialResponse = await requestText(cookieJar, loginForm.action, {
    method: 'POST',
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: encodeForm({
      ...loginForm.hiddenFields,
      username: config.username,
      password: config.password,
      credentialId: loginForm.hiddenFields.credentialId ?? '',
    }),
  });
  if (!isRedirectStatus(credentialResponse.status)) {
    throw new Error(
      `Keycloak credential submit did not complete the redirect flow (status=${credentialResponse.status}).`,
    );
  }

  await followRedirectChain(cookieJar, config, credentialResponse);

  const authenticatedSession = await requestJson(
    cookieJar,
    resolveUrl(config.baseUrl, '/api/auth/session'),
    {
      timeoutMs: config.requestTimeoutMs,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    },
  );
  if (!hasExpectedAuthenticatedSession(authenticatedSession.payload, config)) {
    throw new Error('Authenticated session did not include the expected tenant/role.');
  }

  return { cookieJar };
}

async function followRedirectChain(cookieJar, config, initialResponse) {
  let response = initialResponse;
  for (let hop = 1; hop <= config.maxRedirects; hop += 1) {
    if (!isRedirectStatus(response.status)) {
      return response;
    }
    const location = readHeader(response.headers, 'location');
    if (!location) {
      throw new Error(`Redirect hop ${hop} did not include a Location header.`);
    }
    response = await requestText(cookieJar, resolveUrl(response.requestUrl, location), {
      timeoutMs: config.requestTimeoutMs,
      headers: {
        Accept: 'text/html,application/xhtml+xml,*/*',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
  }

  throw new Error(`Exceeded ${config.maxRedirects} redirects during the authentication flow.`);
}

async function discoverCameras(session, config) {
  const registry = await requestJson(session.cookieJar, config.camerasRegistryUrl, {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  let cameras = normalizeCameraList(registry.payload);
  let source = 'registry';

  if (cameras.length < config.requiredCameras) {
    const legacy = await requestJson(session.cookieJar, config.camerasLegacyUrl, {
      timeoutMs: config.requestTimeoutMs,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
    cameras = normalizeCameraList(legacy.payload);
    source = 'legacy';
  }

  if (cameras.length < config.requiredCameras) {
    throw new Error(
      `Occupancy load validation requires at least ${config.requiredCameras} cameras for tenant ${config.tenant}, ` +
        `but only ${cameras.length} were discoverable.`,
    );
  }

  return {
    source,
    cameras: cameras
      .filter((camera) => camera.id && camera.agentId && camera.cameraId)
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

async function fetchSnapshot(session, config) {
  const response = await requestJson(session.cookieJar, config.snapshotUrl, {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  const payload = response.payload?.data ?? response.payload;
  if (!payload || typeof payload !== 'object') {
    throw new Error('Dashboard snapshot did not return a valid payload.');
  }
  return payload;
}

async function fetchHistory(session, config) {
  const response = await requestJson(session.cookieJar, config.historyUrl, {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  const payload = response.payload?.data ?? response.payload;
  if (!payload || typeof payload !== 'object') {
    throw new Error('Dashboard history did not return a valid payload.');
  }
  return payload;
}

async function openDashboardWebSocket(session, config, tracker) {
  const ticketResponse = await requestJson(session.cookieJar, config.wsTicketUrl, {
    method: 'POST',
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ scope: 'dashboard' }),
  });
  const ticket =
    typeof ticketResponse.payload?.ticket === 'string' ? ticketResponse.payload.ticket.trim() : '';
  if (!ticket) {
    throw new Error('Dashboard websocket ticket request did not return a ticket.');
  }

  const cookieHeader = session.cookieJar.headerFor(config.alertsWsUrl);
  const ws = new WebSocket(config.alertsWsUrl, [`ticket.${ticket}`], {
    headers: {
      'Cache-Control': 'no-cache',
      Origin: config.baseUrl,
      Pragma: 'no-cache',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
    rejectUnauthorized: !config.insecureSkipTlsVerify,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Timed out opening dashboard websocket.')),
      10_000,
    );
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    ws.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  ws.on('message', (data) => tracker.handleMessage(data));
  ws.on('close', (code, reason) => tracker.handleClose(code, reason));
  ws.on('error', (error) => tracker.handleError(error));

  return {
    isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    async close() {
      if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        return;
      }
      await new Promise((resolve) => {
        ws.once('close', () => resolve(undefined));
        ws.close();
      });
    },
  };
}

async function waitForCameraCount(tracker, options) {
  const deadline = Date.now() + options.timeoutMs;
  while (Date.now() <= deadline) {
    const match = tracker.occupancyMessages.find(
      (message) =>
        message.receivedAt >= options.notBefore &&
        message.cameraCounts.get(options.cameraId) === options.expectedCount,
    );
    if (match) {
      return {
        receivedAt: match.receivedAt,
        deliveryMs: match.receivedAt - options.notBefore,
      };
    }

    if (tracker.lastError) {
      throw new Error(
        `Websocket failed while waiting for ${options.label}: ${tracker.lastError.message}`,
      );
    }
    if (tracker.closedAt) {
      throw new Error(`Websocket closed while waiting for ${options.label}.`);
    }
    await sleep(25);
  }

  throw new Error(
    `Timed out waiting for ${options.label} after ${options.timeoutMs}ms ` +
      `(cameraId=${options.cameraId}, expectedCount=${options.expectedCount}).`,
  );
}

function createWsTracker() {
  return {
    occupancyMessages: [],
    closedAt: 0,
    lastError: null,
    handleMessage(data) {
      const raw = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (!payload || payload.kind !== 'occupancy' || !payload.snapshot) {
        return;
      }
      this.occupancyMessages.push({
        receivedAt: Date.now(),
        snapshot: payload.snapshot,
        cameraCounts: buildSnapshotCameraMap(payload.snapshot),
      });
    },
    handleClose() {
      this.closedAt = Date.now();
    },
    handleError(error) {
      this.lastError = error instanceof Error ? error : new Error(String(error));
    },
  };
}

async function checkHealth(config) {
  const startedAt = Date.now();
  const response = await requestText(new CookieJar(), config.healthUrl, {
    timeoutMs: config.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });

  if (response.status !== 200) {
    throw new Error(`Health check failed with status ${response.status} at ${config.healthUrl}.`);
  }

  return {
    at: new Date().toISOString(),
    status: response.status,
    latencyMs: Date.now() - startedAt,
  };
}

async function requestJson(cookieJar, url, options = {}) {
  const response = await requestText(cookieJar, url, options);
  let payload = null;
  try {
    payload = response.body ? JSON.parse(response.body) : null;
  } catch (error) {
    throw new Error(`Expected JSON from ${url} but could not parse the response body.`);
  }
  return {
    ...response,
    payload,
  };
}

async function requestText(cookieJar, url, options = {}) {
  const requestUrl = resolveUrl(url, '');
  const headers = {
    ...(options.headers ?? {}),
  };
  const cookieHeader = cookieJar.headerFor(requestUrl);
  if (cookieHeader && !hasHeader(headers, 'Cookie')) {
    headers.Cookie = cookieHeader;
  }

  const response = await fetch(requestUrl, {
    method: options.method ?? 'GET',
    headers,
    body: options.body,
    redirect: 'manual',
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  cookieJar.capture(requestUrl, response);
  return {
    requestUrl,
    status: response.status,
    headers: response.headers,
    body: await response.text(),
  };
}

class CookieJar {
  constructor() {
    this.cookies = [];
  }

  capture(requestUrl, response) {
    const host = new URL(requestUrl).hostname;
    for (const line of getSetCookieHeaders(response.headers)) {
      const cookie = parseSetCookie(line, host);
      if (!cookie?.name) {
        continue;
      }
      this.setCookie(requestUrl, cookie);
    }
  }

  setCookie(requestUrl, cookie) {
    const url = new URL(requestUrl);
    const domain = normalizeString(cookie.domain || url.hostname).replace(/^\./, '');
    const next = {
      domain,
      name: cookie.name,
      value: cookie.value,
    };
    this.cookies = this.cookies.filter(
      (entry) => !(entry.domain === next.domain && entry.name === next.name),
    );
    this.cookies.push(next);
  }

  applyCookieHeader(requestUrl, cookieHeader) {
    const pairs = normalizeString(cookieHeader)
      .split(';')
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const pair of pairs) {
      const index = pair.indexOf('=');
      if (index <= 0) {
        continue;
      }
      this.setCookie(requestUrl, {
        name: pair.slice(0, index).trim(),
        value: pair.slice(index + 1).trim(),
      });
    }
  }

  headerFor(requestUrl) {
    const host = new URL(requestUrl).hostname;
    const pairs = this.cookies
      .filter((cookie) => host === cookie.domain || host.endsWith(`.${cookie.domain}`))
      .map((cookie) => `${cookie.name}=${cookie.value}`);
    return pairs.join('; ');
  }
}

function parseSetCookie(line, fallbackHost) {
  const trimmed = normalizeString(line);
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(';').map((entry) => entry.trim());
  const [nameValue, ...attributes] = parts;
  const index = nameValue.indexOf('=');
  if (index <= 0) {
    return null;
  }
  let domain = fallbackHost;
  for (const attribute of attributes) {
    const [rawKey, rawValue = ''] = attribute.split('=', 2);
    if (normalizeString(rawKey).toLowerCase() === 'domain') {
      domain = normalizeString(rawValue).replace(/^\./, '') || fallbackHost;
    }
  }
  return {
    name: nameValue.slice(0, index).trim(),
    value: nameValue.slice(index + 1).trim(),
    domain,
  };
}

function getSetCookieHeaders(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const merged = headers.get('set-cookie');
  if (!merged) {
    return [];
  }
  return splitSetCookieHeader(merged);
}

function splitSetCookieHeader(value) {
  const parts = [];
  let current = '';
  let inExpires = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const nextEight = value.slice(index, index + 8).toLowerCase();
    if (nextEight === 'expires=') {
      inExpires = true;
    }
    if (char === ';' && inExpires) {
      inExpires = false;
    }
    if (char === ',' && !inExpires) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

function normalizeCameraList(payload) {
  const rawItems = normalizeArray(payload);
  return rawItems
    .map((item) => {
      const id =
        normalizeString(item?.id) ||
        normalizeString(item?._id?.toString?.()) ||
        normalizeString(item?._id);
      const agentId = normalizeString(item?.agentId);
      const cameraId = normalizeString(item?.cameraId) || id;
      if (!id || !agentId || !cameraId || item?.permitted === false) {
        return null;
      }
      return {
        id,
        agentId,
        cameraId,
        name: normalizeString(item?.name) || id,
      };
    })
    .filter(Boolean);
}

function buildSnapshotCameraMap(snapshot) {
  const map = new Map();
  for (const floor of normalizeArray(snapshot?.floors)) {
    for (const zone of normalizeArray(floor?.zones)) {
      for (const camera of normalizeArray(zone?.cameras)) {
        const cameraId = normalizeId(camera?.cameraId);
        if (!cameraId) {
          continue;
        }
        map.set(cameraId, Number(camera?.peopleCount ?? 0));
      }
    }
  }
  return map;
}

function compareCounts(expectedByCamera, actualByCamera) {
  const mismatches = [];
  for (const [cameraId, expected] of expectedByCamera.entries()) {
    const actual = actualByCamera.get(cameraId);
    if (actual !== expected) {
      mismatches.push({ cameraId, expected, actual: actual ?? null });
    }
  }
  return mismatches;
}

function formatMismatchList(mismatches) {
  return JSON.stringify(mismatches.slice(0, 10));
}

function summarizeNumbers(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: sorted.length,
    min: percentile(sorted, 0),
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: percentile(sorted, 1),
  };
}

function percentile(sortedValues, fraction) {
  if (!sortedValues.length) {
    return 0;
  }
  if (fraction <= 0) {
    return sortedValues[0];
  }
  if (fraction >= 1) {
    return sortedValues[sortedValues.length - 1];
  }
  const index = Math.ceil(sortedValues.length * fraction) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, index))];
}

function sumMapValues(map) {
  let total = 0;
  for (const value of map.values()) {
    total += Number(value ?? 0);
  }
  return total;
}

function sumSelectedValues(actualByCamera, selectedCameraIds) {
  return selectedCameraIds.reduce(
    (total, cameraId) => total + Number(actualByCamera.get(cameraId) ?? 0),
    0,
  );
}

function normalizeArray(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (Array.isArray(payload?.items)) {
    return payload.items;
  }
  if (Array.isArray(payload?.data)) {
    return payload.data;
  }
  return [];
}

function sustainedPeopleCount(cameraIndex, tick) {
  return ((cameraIndex + tick) % 9) + 1;
}

function normalizeId(value) {
  return normalizeString(value).toLowerCase();
}

function hasExpectedAuthenticatedSession(payload, config) {
  const roles = Array.isArray(payload?.roles) ? payload.roles : [];
  return (
    normalizeString(payload?.tenant) === config.expectedTenant &&
    roles.some((role) => normalizeString(role) === config.expectedRole)
  );
}

function isUnauthenticatedSession(payload) {
  const hasUser = payload && typeof payload.user === 'object' && !Array.isArray(payload.user);
  const hasTenant = normalizeString(payload?.tenant).length > 0;
  const hasRoles = Array.isArray(payload?.roles) && payload.roles.length > 0;
  return !hasUser && !hasTenant && !hasRoles;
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

function firstMatch(text, pattern) {
  const match = pattern.exec(text);
  if (!match) {
    return '';
  }
  return match[0] || match[1] || '';
}

function looksLikeHtml(body) {
  const normalized = normalizeString(body).toLowerCase();
  return (
    normalized.includes('<!doctype html') ||
    normalized.includes('<html') ||
    normalized.includes('<body') ||
    normalized.includes('__next')
  );
}

function isRedirectStatus(status) {
  return [301, 302, 303, 307, 308].includes(Number(status));
}

function readHeader(headers, name) {
  if (!headers) {
    return '';
  }
  return headers.get(name) || headers.get(name.toLowerCase()) || '';
}

function hasHeader(headers, name) {
  const target = normalizeString(name).toLowerCase();
  return Object.keys(headers).some((key) => normalizeString(key).toLowerCase() === target);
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

  const originUrl = new URL(normalizedOrigin);
  if (normalizedCandidate.startsWith('/')) {
    return new URL(normalizedCandidate, `${originUrl.protocol}//${originUrl.host}`).toString();
  }
  if (normalizedCandidate.startsWith('?')) {
    return `${originUrl.toString()}${normalizedCandidate}`;
  }
  return new URL(normalizedCandidate, originUrl).toString();
}

function normalizeBaseUrl(value) {
  const normalized = normalizeString(value);
  return normalized.replace(/\/+$/, '');
}

function resolveWsUrl(value) {
  const url = new URL(value);
  if (url.protocol === 'http:') {
    url.protocol = 'ws:';
  }
  if (url.protocol === 'https:') {
    url.protocol = 'wss:';
  }
  return url.toString();
}

function encodeForm(input) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || `${value}` === '') {
      continue;
    }
    params.set(key, String(value));
  }
  return params.toString();
}

function parseCliArgs(argv) {
  const args = {
    validateOnly: false,
    resultsDir: '',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--validate-only') {
      args.validateOnly = true;
      continue;
    }
    if (value === '--results-dir') {
      args.resultsDir = argv[index + 1] ?? '';
      index += 1;
    }
  }
  return args;
}

function buildConfig(cli) {
  const tenant = normalizeString(
    process.env.LOADTEST_TENANT || process.env.E2E_DEFAULT_TENANT || 'demo',
  );
  const baseUrl = normalizeBaseUrl(process.env.BASE_URL || 'https://app.veyviz.com');
  return {
    validateOnly: cli.validateOnly || booleanEnv('OCCUPANCY_LOAD_VALIDATE_ONLY', false),
    resultsDir: normalizeString(cli.resultsDir || process.env.OCCUPANCY_LOAD_RESULTS_DIR),
    baseUrl,
    callbackUrl: normalizeString(process.env.LOADTEST_CALLBACK_URL || '/'),
    tenant,
    expectedTenant: normalizeString(process.env.SESSION_EXPECTED_TENANT || tenant || 'demo'),
    expectedRole: normalizeString(process.env.SESSION_EXPECTED_ROLE || 'admin'),
    username: normalizeString(
      process.env.LOADTEST_USERNAME ||
        process.env.E2E_PROD_ADMIN_USERNAME ||
        process.env.E2E_PROD_USERNAME,
    ),
    password: normalizeString(
      process.env.LOADTEST_PASSWORD ||
        process.env.E2E_PROD_ADMIN_PASSWORD ||
        process.env.E2E_PROD_PASSWORD,
    ),
    cookieHeader: normalizeString(process.env.LOADTEST_COOKIE_HEADER),
    redisUrl: normalizeString(process.env.REDIS_URL),
    redisStreamKey: normalizeString(process.env.REDIS_STREAM_KEY || 'img:stream'),
    requestTimeoutMs: parseDurationMs(process.env.REQUEST_TIMEOUT || '30s'),
    insecureSkipTlsVerify: booleanEnv('INSECURE_SKIP_TLS_VERIFY', false),
    maxRedirects: positiveInt(process.env.MAX_REDIRECTS, 10),
    requiredCameras: positiveInt(process.env.OCCUPANCY_LOAD_REQUIRED_CAMERAS, 1000),
    sustainedSeconds: positiveInt(process.env.OCCUPANCY_LOAD_SUSTAINED_SECONDS, 30),
    burstUpdates: positiveInt(process.env.OCCUPANCY_LOAD_BURST_UPDATES, 25),
    flushIntervalMs: positiveInt(
      process.env.OCCUPANCY_LOAD_FLUSH_INTERVAL_MS || process.env.OCCUPANCY_FLUSH_INTERVAL_MS,
      500,
    ),
    maxDeliveryMs: positiveInt(process.env.OCCUPANCY_LOAD_MAX_DELIVERY_MS, 5000),
    historySampleCameras: positiveInt(process.env.OCCUPANCY_LOAD_HISTORY_SAMPLE_CAMERAS, 5),
    healthUrl: normalizeString(process.env.HEALTH_URL) || resolveUrl(baseUrl, '/api/healthz'),
    alertsWsUrl: resolveWsUrl(
      normalizeString(process.env.ALERTS_WS_URL) || resolveUrl(baseUrl, '/ws/alerts'),
    ),
    wsTicketUrl: resolveUrl(baseUrl, '/web-api/ws-ticket'),
    snapshotUrl: resolveUrl(baseUrl, '/web-api/dashboard/snapshot'),
    historyUrl: resolveUrl(baseUrl, '/web-api/dashboard/history'),
    camerasRegistryUrl: resolveUrl(baseUrl, '/web-api/cameras/registry'),
    camerasLegacyUrl: resolveUrl(
      baseUrl,
      `/web-api/cameras?limit=${Math.max(2000, positiveInt(process.env.OCCUPANCY_LOAD_CAMERA_LIMIT, 2000))}`,
    ),
  };
}

function ensureConfig(config) {
  if (!config.baseUrl) {
    throw new Error('BASE_URL is required.');
  }
  if (!config.redisUrl) {
    throw new Error('REDIS_URL is required for occupancy ingest validation.');
  }
  if (!config.cookieHeader && (!config.username || !config.password)) {
    throw new Error(
      'LOADTEST_USERNAME and LOADTEST_PASSWORD are required unless LOADTEST_COOKIE_HEADER is set.',
    );
  }
}

function booleanEnv(name, defaultValue) {
  const value = normalizeString(process.env[name]);
  if (!value) {
    return defaultValue;
  }
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase());
}

function positiveInt(value, fallbackValue) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return fallbackValue;
  }
  return Math.floor(numeric);
}

function parseDurationMs(value) {
  const normalized = normalizeString(value);
  if (!normalized) {
    return 30_000;
  }
  const match = /^(\d+(?:\.\d+)?)(ms|s|m)?$/i.exec(normalized);
  if (!match) {
    return 30_000;
  }
  const amount = Number(match[1]);
  const unit = (match[2] || 'ms').toLowerCase();
  if (unit === 'm') {
    return amount * 60_000;
  }
  if (unit === 's') {
    return amount * 1000;
  }
  return amount;
}

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function redactUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.password) {
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function timestampDir(value) {
  const date = new Date(value);
  const parts = [
    `${date.getFullYear()}`,
    `${date.getMonth() + 1}`.padStart(2, '0'),
    `${date.getDate()}`.padStart(2, '0'),
    '-',
    `${date.getHours()}`.padStart(2, '0'),
    `${date.getMinutes()}`.padStart(2, '0'),
    `${date.getSeconds()}`.padStart(2, '0'),
  ];
  return parts.join('');
}

async function finalize(summary, resultsDir, startedAt) {
  summary.finishedAt = new Date().toISOString();
  summary.durationMs = Date.now() - startedAt;
  const summaryPath = path.resolve(resultsDir, 'summary.json');
  await fs.writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
