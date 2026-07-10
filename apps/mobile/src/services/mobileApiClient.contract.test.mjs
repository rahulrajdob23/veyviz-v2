import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadMobileApiClient() {
  const sourcePath = path.join(currentDir, 'mobileApiClient.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  const context = vm.createContext({
    module,
    exports: module.exports,
    AbortController,
    DOMException,
    Response,
    fetch,
    clearTimeout,
    setTimeout,
    console,
  });
  vm.runInContext(compiled, context, { filename: sourcePath });
  return module.exports.MobileApiClient;
}

async function captureRequestedUrl(MobileApiClient, requestedPath, baseUrl = 'https://app.veyviz.com') {
  const calls = [];
  const client = new MobileApiClient({
    baseUrl,
    fetchImpl: async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ data: { ok: true }, meta: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  await client.request(requestedPath);

  return calls[0];
}

test('scopes every native request to /api/mobile/v1', async () => {
  const MobileApiClient = loadMobileApiClient();

  assert.equal(
    await captureRequestedUrl(MobileApiClient, '/alerts'),
    'https://app.veyviz.com/api/mobile/v1/alerts',
  );
  assert.equal(
    await captureRequestedUrl(MobileApiClient, '/api/mobile/v1/dashboard'),
    'https://app.veyviz.com/api/mobile/v1/dashboard',
  );
  assert.equal(
    await captureRequestedUrl(
      MobileApiClient,
      '/dashboard',
      'https://app.veyviz.com/web-api',
    ),
    'https://app.veyviz.com/api/mobile/v1/dashboard',
  );
  assert.equal(
    await captureRequestedUrl(
      MobileApiClient,
      '/dashboard',
      'https://app.veyviz.com/api',
    ),
    'https://app.veyviz.com/api/mobile/v1/dashboard',
  );
  assert.equal(
    await captureRequestedUrl(
      MobileApiClient,
      '/dashboard',
      'https://app.veyviz.com/api/mobile/v1',
    ),
    'https://app.veyviz.com/api/mobile/v1/dashboard',
  );
});

test('rejects direct web and platform API paths before fetch', async () => {
  const MobileApiClient = loadMobileApiClient();
  const calls = [];
  const client = new MobileApiClient({
    baseUrl: 'https://app.veyviz.com',
    fetchImpl: async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ data: { ok: true }, meta: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  for (const pathToReject of [
    '/web-api/dashboard/snapshot',
    'web-api/alerts',
    '/api/dashboard/snapshot',
    'api/live/cameras',
    '../../../api/dashboard',
    '../../../web-api/dashboard',
    '%2e%2e/%2e%2e/%2e%2e/api/dashboard',
    '..\\..\\..\\api\\dashboard',
    'api/mobile/v1/../dashboard',
    '%61pi/dashboard',
    '%41PI/dashboard',
    '%2561pi/dashboard',
    '%77eb-api/dashboard',
    '%57EB-api/dashboard',
    '%2577eb-api/dashboard',
    '/api/mobile/v1/%61pi/dashboard',
    '%2525252e%2525252e/api/dashboard',
    'api/mobile/v1/%2525252e%2525252e/dashboard',
    'alerts%2f..%2f..%2fapi',
    '..%5c..%5capi%5cdashboard',
    'https://app.veyviz.com/api/dashboard',
    'https://app.veyviz.com/web-api/dashboard',
  ]) {
    const result = await client.request(pathToReject);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
    assert.equal(result.error.retryable, false);
  }

  assert.deepEqual(calls, []);
});

test('persists offline only for explicitly safe mobile metadata reads', () => {
  const MobileApiClient = loadMobileApiClient();
  const client = new MobileApiClient({ baseUrl: 'https://app.veyviz.com' });

  assert.equal(client.canPersistOffline('/me'), true);
  assert.equal(client.canPersistOffline('/sites'), true);
  assert.equal(client.canPersistOffline('/app/config'), true);

  assert.equal(client.canPersistOffline('/alerts'), false);
  assert.equal(client.canPersistOffline('/lnpr/visits'), false);
  assert.equal(client.canPersistOffline('/notifications'), false);
  assert.equal(client.canPersistOffline('/analytics/overview'), false);
  assert.equal(client.canPersistOffline('/occupancy/summary'), false);
  assert.equal(client.canPersistOffline('/cameras'), false);
  assert.equal(client.canPersistOffline('/me', 'POST'), false);
  assert.equal(client.canPersistOffline('../../../api/mobile/v1/me'), false);
});

test('retries GET network, 429, and 5xx failures with capped backoff', async () => {
  const MobileApiClient = loadMobileApiClient();

  for (const failure of ['network', 429, 503]) {
    const calls = [];
    const delays = [];
    const client = new MobileApiClient({
      baseUrl: 'https://app.veyviz.com',
      maxGetRetries: 2,
      retryBackoffMs: 5_000,
      sleepImpl: async (delayMs) => delays.push(delayMs),
      fetchImpl: async (_input, init) => {
        calls.push(init.method);
        if (calls.length < 3) {
          if (failure === 'network') {
            throw new TypeError('network unavailable');
          }
          return new Response(JSON.stringify({ error: { message: 'retry later' } }), {
            status: failure,
          });
        }
        return new Response(JSON.stringify({ data: { recovered: true }, meta: {} }), {
          status: 200,
        });
      },
    });

    const result = await client.request('/sites');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 3);
    assert.deepEqual(delays, [1_000, 1_000]);
  }
});

test('does not retry non-retryable HTTP failures or any mutation', async () => {
  const MobileApiClient = loadMobileApiClient();
  const calls = [];
  const client = new MobileApiClient({
    baseUrl: 'https://app.veyviz.com',
    maxGetRetries: 2,
    retryBackoffMs: 0,
    fetchImpl: async (_input, init) => {
      calls.push(init.method);
      if (init.method === 'POST') {
        throw new TypeError('write outcome unknown');
      }
      return new Response(JSON.stringify({ error: { message: 'denied' } }), {
        status: 403,
      });
    },
  });

  const read = await client.request('/me');
  const mutation = await client.request('/notifications/read', {
    method: 'POST',
    body: { notificationIds: ['notification-1'] },
    retry: true,
  });

  assert.equal(read.ok, false);
  assert.equal(read.error.retryable, false);
  assert.equal(mutation.ok, false);
  assert.equal(mutation.error.code, 'NETWORK_UNAVAILABLE');
  assert.deepEqual(calls, ['GET', 'POST']);
});

test('aborts a request at the configured per-attempt timeout', async () => {
  const MobileApiClient = loadMobileApiClient();
  let observedSignal;
  const client = new MobileApiClient({
    baseUrl: 'https://app.veyviz.com',
    requestTimeoutMs: 5,
    maxGetRetries: 0,
    fetchImpl: async (_input, init) => {
      observedSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    },
  });

  const result = await client.request('/sites');

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'REQUEST_TIMEOUT');
  assert.equal(result.error.retryable, true);
  assert.equal(observedSignal.aborted, true);
});
