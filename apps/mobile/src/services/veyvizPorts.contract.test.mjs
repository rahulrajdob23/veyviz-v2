import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath).exports;
  }

  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);

  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) {
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    Response,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

function loadVeyvizPorts() {
  return loadTypeScriptModule(path.join(currentDir, 'veyvizPorts.ts'));
}

function createApiHarness() {
  const calls = [];
  const { createMobileVeyvizApi } = loadVeyvizPorts();
  const api = createMobileVeyvizApi({
    baseUrl: 'https://app.veyviz.com',
    fetchImpl: async (input, init = {}) => {
      calls.push({
        url: String(input),
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify({ data: { ok: true }, meta: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  return { api, calls };
}

const session = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

test('wires native ports only to /api/mobile/v1 BFF endpoints', async () => {
  const { api, calls } = createApiHarness();

  await api.exchangeAuthorizationCode({
    code: 'auth-code',
    codeVerifier: '12345678',
    redirectUri: 'https://app.veyviz.com/mobile/callback',
    tenantId: 'tenant-a',
    device: {
      deviceId: 'device-1',
      platform: 'ios',
      appVersion: '1.0.0',
      osVersion: '18.0',
    },
  });
  await api.refreshSession({
    tenantId: 'tenant-a',
    refreshToken: 'refresh-token-1',
    sessionId: 'session-1',
    deviceId: 'device-1',
  });
  await api.me(session);
  await api.getPreferences(session);
  await api.updatePreferences(session, {
    selectedSiteId: 'site-1',
    selectedFloorId: 'floor-1',
    notificationPrefs: { criticalOnly: true },
  });
  await api.listPins(session, { targetType: 'camera' });
  await api.upsertPin(session, {
    targetType: 'camera',
    targetId: 'camera-1',
    displayOrder: 1,
  });
  await api.deletePin(session, {
    targetType: 'camera',
    targetId: 'camera-1',
  });
  await api.listSites(session, { limit: 25 });
  await api.selectSite(session, 'site-1');
  await api.getDashboard(session);
  await api.getLiveGroups(session, { siteId: 'site-1', limit: 200 });
  await api.getAlerts(session, 'site-1');
  await api.getAlertDetail(session, 'alert-1');
  await api.acknowledgeAlert(session, 'alert-1', {
    idempotencyKey: 'ack-alert-1',
    note: 'checked',
  });
  await api.getCameras(session, 'site-1');
  await api.getCameraDetail(session, 'camera-1');
  await api.requestStreamToken(session, 'camera-1', { quality: 'hd' });
  await api.requestStreamToken(session, 'camera-1', { quality: 'sd' });
  await api.requestStreamToken(session, 'camera-1', { quality: 'auto' });
  await api.getLnprVisits(session, 'site-1');
  await api.getLnprVisitDetail(session, 'visit-1');
  await api.getVehicleHistory(session, 'KA01AB1234', {
    limit: 25,
    from: '2026-07-08T00:00:00.000Z',
  });
  await api.triageLnprHit(session, 'hit-1', {
    decision: 'denied_entry',
    notes: 'Denied at mobile gate review',
  });
  await api.getRecordings(session, 'site-1');
  await api.getRecordingDetail(session, 'recording-1');
  await api.requestRecordingPlaybackToken(session, 'recording-1', {
    playbackVariant: 'mp4-proxy',
    ttlSeconds: 60,
  });
  await api.startExport(session, 'recording-1', {
    idempotencyKey: 'export-recording-1',
    format: 'mp4',
    includeWatermark: true,
  });
  await api.getExportStatus(session, 'recording-1', 'export-job-1');
  await api.requestRecordingExportDownloadToken(
    session,
    'recording-1',
    'export-job-1',
    { ttlSeconds: 60 },
  );
  await api.listNotifications(session, { unreadOnly: true });
  await api.markNotificationsRead(session, ['notification-1']);
  await api.resolveNotification(session, 'notification-1');
  await api.listDevices(session, 10);
  await api.registerDevice(session, {
    deviceId: 'device-1',
    platform: 'ios',
    appVersion: '1.0.0',
  });
  await api.unregisterDevice(session, 'device-1');
  await api.logout(session);
  await api.logoutAll(session, true);

  assert.equal(calls.length, 38);
  assert.ok(calls.every((call) => call.url.startsWith('https://app.veyviz.com/api/mobile/v1/')));
  assert.ok(calls.every((call) => !call.url.includes('/web-api/')));
  assert.ok(calls.every((call) => !call.url.includes('/api/api/')));
  assert.equal(calls[0].url, 'https://app.veyviz.com/api/mobile/v1/auth/login');
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[2].headers.authorization, 'Bearer access-token-1');
  assert.equal(calls[3].url, 'https://app.veyviz.com/api/mobile/v1/preferences');
  assert.deepEqual(calls[4].body, {
    selectedSiteId: 'site-1',
    selectedFloorId: 'floor-1',
    notificationPrefs: { criticalOnly: true },
  });
  assert.equal(calls[5].url, 'https://app.veyviz.com/api/mobile/v1/pins?targetType=camera');
  assert.deepEqual(calls[6].body, {
    targetType: 'camera',
    targetId: 'camera-1',
    displayOrder: 1,
  });
  assert.deepEqual(calls[7].body, {
    targetType: 'camera',
    targetId: 'camera-1',
  });
  assert.equal(calls[9].url, 'https://app.veyviz.com/api/mobile/v1/sites/select?siteId=site-1');
  assert.equal(calls[10].url, 'https://app.veyviz.com/api/mobile/v1/dashboard');
  assert.equal(calls[13].url, 'https://app.veyviz.com/api/mobile/v1/alerts/alert-1');
  assert.deepEqual(findCall(calls, '/alerts/alert-1/acknowledge')?.body, {
    idempotencyKey: 'ack-alert-1',
    note: 'checked',
  });
  assert.deepEqual(findCall(calls, '/recordings/recording-1/export')?.body, {
    idempotencyKey: 'export-recording-1',
    format: 'mp4',
    includeWatermark: true,
  });
  assert.deepEqual(findCall(calls, '/recordings/recording-1/playback-token')?.body, {
    playbackVariant: 'mp4-proxy',
    ttlSeconds: 60,
  });
  assert.equal(
    findCall(calls, '/recordings/recording-1/exports/export-job-1')?.method,
    'GET',
  );
  const exportDownloadToken = findCall(
    calls,
    '/recordings/recording-1/exports/export-job-1/download-token',
  );
  assert.equal(exportDownloadToken?.method, 'POST');
  assert.deepEqual(exportDownloadToken?.body, { ttlSeconds: 60 });
  assert.equal(exportDownloadToken?.headers.authorization, 'Bearer access-token-1');
  assert.deepEqual(findCall(calls, '/lnpr/plates/history')?.body, {
    plateText: 'KA01AB1234',
    limit: 25,
    from: '2026-07-08T00:00:00.000Z',
  });
  assert.deepEqual(findCall(calls, '/lnpr/hits/hit-1/triage')?.body, {
    decision: 'denied_entry',
    notes: 'Denied at mobile gate review',
  });
  assert.deepEqual(
    calls
      .filter((call) => call.url.includes('/cameras/camera-1/stream-token'))
      .map((call) => call.body),
    [{ quality: 'hd' }, { quality: 'sd' }, { quality: 'auto' }],
  );
});

test('keeps preview password and mfa auth local and fail-closed', async () => {
  const { api, calls } = createApiHarness();

  const passwordResult = await api.signIn({
    organization: 'tenant-a',
    email: 'operator@example.com',
    password: 'not-sent-to-bff',
  });
  const mfaResult = await api.verifyMfa({
    challengeId: 'challenge-1',
    code: '123456',
  });

  assert.equal(passwordResult.ok, false);
  assert.equal(passwordResult.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
  assert.match(passwordResult.error.message, /PKCE code exchange/);
  assert.equal(mfaResult.ok, false);
  assert.equal(mfaResult.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
  assert.match(mfaResult.error.message, /OIDC\/PKCE authorization flow/);
  assert.deepEqual(calls, []);
});

function findCall(calls, pathPart) {
  return calls.find((call) => call.url.includes(pathPart));
}
