import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function loadMobileApiClient() {
  return loadServiceModule('mobileApiClient.ts').MobileApiClient;
}

test('sends only a typed canonical Recording DELETE idempotency header while preserving private auth/cache and no retries', async () => {
  const Client = loadMobileApiClient(); const calls = [];
  const client = new Client({ baseUrl: 'https://staging.veyviz.com', accessToken: 'human-test-token', maxGetRetries: 3,
    fetchImpl: async (url, init) => { calls.push([url, init]); return new Response(JSON.stringify({ message: 'pending' }), { status: 503 }); } });
  await client.request('/api/mobile/v1/recordings/recording-a', { method: 'DELETE', idempotencyKey: 'recording-delete-operation-a', headers: { authorization: 'forged', 'cache-control': 'public' } });
  assert.equal(calls.length, 1); assert.equal(calls[0][1].headers['Idempotency-Key'], 'recording-delete-operation-a');
  assert.equal(calls[0][1].headers.authorization, 'Bearer human-test-token'); assert.equal(calls[0][1].headers['cache-control'], 'no-store');
  for (const [path, method, idempotencyKey] of [['/api/mobile/v1/recordings/recording-a', 'GET', 'key'], ['/api/mobile/v1/alerts/alert-a', 'DELETE', 'key'],
    ['/api/mobile/v1/recordings/recording-a/clip', 'DELETE', 'key'], ['/api/mobile/v1/recordings/recording-a', 'DELETE', 'bad\r\nAuthorization: forged'],
    ['/api/mobile/v1/recordings/recording-a', 'DELETE', 'x'.repeat(129)], ['/api/mobile/v1/recordings/recording-a', 'DELETE', {}]]) {
    const result = await client.request(path, { method, idempotencyKey }); assert.equal(result.ok, false); assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  }
  assert.equal(calls.length, 1);
});

test('the public native delete port reaches the authenticated client with its exact idempotency key', async () => {
  const { createMobileVeyvizApi } = loadServiceModule('veyvizPorts.ts'); const calls = [];
  const api = createMobileVeyvizApi({ baseUrl: 'https://staging.veyviz.com', fetchImpl: async (url, init) => { calls.push([url, init]);
    return new Response(JSON.stringify({ data: { deleted: true, status: 'completed', operationId: 'owner-operation-a' } }), { status: 200 }); } });
  const result = await api.deleteRecording({ accessToken: 'human-test-token', tenantId: 'tenant-a', principalId: 'admin-a' }, 'recording-a', 'recording-delete-operation-a');
  assert.equal(result.ok, true); assert.equal(result.data.status, 'completed'); assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://staging.veyviz.com/api/mobile/v1/recordings/recording-a');
  assert.equal(calls[0][1].headers['Idempotency-Key'], 'recording-delete-operation-a'); assert.equal(calls[0][1].headers.authorization, 'Bearer human-test-token');
});

test('negotiates camera health only on the live inventory GET without overriding authentication', async () => {
  const Client = loadMobileApiClient();
  const calls = [];
  const client = new Client({ baseUrl: 'https://hub.veyviz.com', accessToken: 'access-1', fetchImpl: async (_url, init) => {
    calls.push(init.headers);
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  } });
  await client.request('/api/mobile/v1/live/cameras?siteId=site', { cameraHealthVersion: 1 });
  await client.request('/api/mobile/v1/sites', { cameraHealthVersion: 1 });
  assert.equal(calls[0]['x-veyviz-camera-health-version'], '1');
  assert.equal(calls[0].authorization, 'Bearer access-1');
  assert.equal(calls[1]['x-veyviz-camera-health-version'], undefined);
});

test('calls only approved canonical /api roots and preserves bearer auth', async () => {
  const MobileApiClient = loadMobileApiClient();
  const calls = [];
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com/api/mobile/v1',
    accessToken: 'access-1',
    fetchImpl: async (input, init) => {
      calls.push({ url: String(input), headers: init.headers });
      return new Response(JSON.stringify([{ id: 'site-1' }]), { status: 200 });
    },
  });

  const result = await client.request('/api/sites');

  assert.equal(result.ok, true);
  assert.equal(result.data[0].id, 'site-1');
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/sites');
  assert.equal(calls[0].headers.authorization, 'Bearer access-1');
});

test('rejects non-HTTPS API bases before bearer or refresh material reaches fetch', async () => {
  const MobileApiClient = loadMobileApiClient();
  const calls = [];

  for (const baseUrl of [
    'http://hub.veyviz.com',
    'http://localhost:4000',
    'https://user:password@hub.veyviz.com',
    'not-a-url',
  ]) {
    const bearerClient = new MobileApiClient({
      baseUrl,
      accessToken: 'access-secret',
      fetchImpl: async (...args) => {
        calls.push(args);
        return jsonResponse({ data: { ok: true } });
      },
    });
    const bearerResult = await bearerClient.request('/api/mobile/v1/me');
    assert.equal(bearerResult.ok, false);
    assert.equal(bearerResult.error.code, 'MOBILE_VALIDATION_FAILED');

    const refreshClient = new MobileApiClient({
      baseUrl,
      fetchImpl: async (...args) => {
        calls.push(args);
        return jsonResponse({ data: { ok: true } });
      },
    });
    const refreshResult = await refreshClient.request('/api/mobile/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken: 'refresh-secret' },
      retry: false,
    });
    assert.equal(refreshResult.ok, false);
    assert.equal(refreshResult.error.code, 'MOBILE_VALIDATION_FAILED');
  }

  assert.equal(calls.length, 0);
});

test('allows the pinned mobile v1 namespace and rejects web, absolute, traversal, and unknown paths', async () => {
  const MobileApiClient = loadMobileApiClient();
  const calls = [];
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    fetchImpl: async (input) => {
      calls.push(String(input));
      return new Response('{}', { status: 200 });
    },
  });

  const mobile = await client.request('/api/mobile/v1/alerts');
  assert.equal(mobile.ok, true);
  assert.equal(calls[0], 'https://hub.veyviz.com/api/mobile/v1/alerts');
  calls.length = 0;

  for (const rejected of [
    '/api/mobile/v2/alerts',
    '/web-api/dashboard/snapshot',
    'api/sites',
    'https://hub.veyviz.com/api/sites',
    '/api/sites/../iam/me',
    '/api/sites/%252e%252e/iam/me',
    '/api/internal/audit',
    '/api/unknown',
    '..\\api\\sites',
  ]) {
    const result = await client.request(rejected);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  }
  assert.deepEqual(calls, []);
});

test('normalizes raw and paged canonical responses', async () => {
  const MobileApiClient = loadMobileApiClient();
  const responses = [
    new Response(JSON.stringify([{ id: 'site-1' }]), { status: 200 }),
    new Response(JSON.stringify({ data: [{ id: 'camera-1' }], meta: { page: 1, limit: 50 } }), {
      status: 200,
    }),
  ];
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    fetchImpl: async () => responses.shift(),
  });

  const raw = await client.request('/api/sites');
  const paged = await client.request('/api/cameras?page=1&limit=50');

  assert.equal(raw.ok, true);
  assert.equal(raw.data[0].id, 'site-1');
  assert.equal(paged.ok, true);
  assert.equal(paged.data[0].id, 'camera-1');
  assert.equal(paged.meta.limit, 50);
});

test('preserves legal 428 as an explicit non-retryable gate', async () => {
  const MobileApiClient = loadMobileApiClient();
  let calls = 0;
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    maxGetRetries: 2,
    fetchImpl: async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ message: 'Accept current legal terms', requestId: 'req-1' }),
        { status: 428 },
      );
    },
  });

  const result = await client.request('/api/iam/me');

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'LEGAL_ACCEPTANCE_REQUIRED');
  assert.equal(result.error.status, 428);
  assert.equal(result.error.requestId, 'req-1');
  assert.equal(result.error.retryable, false);
  assert.equal(calls, 1);
});

test('surfaces safe RFC 7807 detail and title messages', async () => {
  const MobileApiClient = loadMobileApiClient();
  const responses = [
    new Response(
      JSON.stringify({ title: 'Not Found', detail: 'Required mobile route is unavailable.' }),
      { status: 404, headers: { 'content-type': 'application/problem+json' } },
    ),
    new Response(JSON.stringify({ title: 'Service Unavailable' }), {
      status: 503,
      headers: { 'content-type': 'application/problem+json' },
    }),
  ];
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    maxGetRetries: 0,
    fetchImpl: async () => responses.shift(),
  });

  const detail = await client.request('/api/mobile/v1/preferences');
  const title = await client.request('/api/mobile/v1/preferences');

  assert.equal(detail.ok, false);
  assert.equal(detail.error.message, 'Required mobile route is unavailable.');
  assert.equal(title.ok, false);
  assert.equal(title.error.message, 'Service Unavailable');
});

// The exact 502 body captured off the handset when the recordings endpoint
// failed. Nothing in it is written for a person, and the recording player shows
// this message verbatim.
test('never hands an untranslated problem key to the owner as a message', async () => {
  const MobileApiClient = loadMobileApiClient();
  const responses = [
    new Response(
      JSON.stringify({
        title: 'problem.title.error',
        detail: 'problem.detail.internalServerError',
      }),
      { status: 502, headers: { 'content-type': 'application/problem+json' } },
    ),
    // A key in detail must not take the readable title down with it.
    new Response(
      JSON.stringify({ title: 'Service Unavailable', detail: 'problem.detail.unexpectedError' }),
      { status: 503, headers: { 'content-type': 'application/problem+json' } },
    ),
    // A refusal from an owner service is a bare snake_case reason the gateway
    // has no translation for, and only 4xx keeps it - a 5xx is scrubbed before
    // it leaves the gateway. This is the shape the owner would actually meet.
    new Response(JSON.stringify({ title: 'Forbidden', detail: 'mobile_tenant_mismatch' }), {
      status: 403,
      headers: { 'content-type': 'application/problem+json' },
    }),
  ];
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    maxGetRetries: 0,
    fetchImpl: async () => responses.shift(),
  });

  const keysOnly = await client.request('/api/mobile/v1/recordings');
  const mixed = await client.request('/api/mobile/v1/recordings');
  const ownerReason = await client.request('/api/mobile/v1/recordings');

  assert.equal(keysOnly.ok, false);
  assert.equal(keysOnly.error.message, 'Request failed.');
  assert.equal(mixed.ok, false);
  assert.equal(mixed.error.message, 'Service Unavailable');
  assert.equal(ownerReason.ok, false);
  assert.equal(ownerReason.error.message, 'Forbidden');
});

test('retries only GET network, 429, and 5xx failures with capped backoff', async () => {
  const MobileApiClient = loadMobileApiClient();
  const delays = [];
  let readCalls = 0;
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    maxGetRetries: 2,
    retryBackoffMs: 5_000,
    sleepImpl: async (delay) => delays.push(delay),
    fetchImpl: async (_input, init) => {
      if (init.method === 'POST') throw new TypeError('write outcome unknown');
      readCalls += 1;
      if (readCalls < 3) return new Response('{}', { status: 503 });
      return new Response(JSON.stringify({ data: { recovered: true } }), { status: 200 });
    },
  });

  const read = await client.request('/api/sites');
  const mutation = await client.request('/api/iam/account/sessions/logout', {
    method: 'POST',
    body: { mode: 'all' },
    retry: true,
  });

  assert.equal(read.ok, true);
  assert.equal(readCalls, 3);
  assert.deepEqual(delays, [1_000, 1_000]);
  assert.equal(mutation.ok, false);
  assert.equal(mutation.error.code, 'NETWORK_UNAVAILABLE');
});

test('allows offline persistence only for safe canonical metadata', () => {
  const MobileApiClient = loadMobileApiClient();
  const client = new MobileApiClient({ baseUrl: 'https://hub.veyviz.com' });

  assert.equal(client.canPersistOffline('/api/iam/me'), false);
  assert.equal(client.canPersistOffline('/api/sites'), true);
  assert.equal(client.canPersistOffline('/api/mobile/v1/me'), false);
  assert.equal(client.canPersistOffline('/api/mobile/v1/sites'), true);
  assert.equal(client.canPersistOffline('/api/mobile/v1/alerts'), false);
  assert.equal(client.canPersistOffline('/api/alerts'), false);
  assert.equal(client.canPersistOffline('/api/operations-ledger/exceptions/event-a'), false);
  assert.equal(client.canPersistOffline('/api/sites', 'POST'), false);
});

test('allows only the authenticated Ledger status operation without enabling unrelated roots or offline caching', async () => {
  const Client=loadMobileApiClient(), calls=[];
  const client=new Client({baseUrl:'https://hub.veyviz.com',accessToken:'human-test-token',fetchImpl:async (url,init)=>{calls.push({url:String(url),init});return new Response('{}',{status:200});}});
  const response=await client.request('/api/operations-ledger/v2/incidents/task-status',{method:'POST',body:{incidentId:'incident-a',commandId:'command-a'},cacheableOffline:true});
  assert.equal(response.ok,true); assert.equal(calls[0].init.headers.authorization,'Bearer human-test-token'); assert.equal(calls[0].init.headers['cache-control'],'no-store');
  assert.equal(client.canPersistOffline('/api/operations-ledger/exceptions/event-a'),false);
  const denied=await client.request('/api/operations-ledger-foreign/exceptions/event-a'); assert.equal(denied.ok,false); assert.equal(calls.length,1);
  for (const [path,method] of [['/api/operations-ledger/v1/events/event-a/task-action','POST'], ['/api/operations-ledger/exceptions/event-a','GET'], ['/api/operations-ledger/v2/incidents/task-status?extra=1','POST'], ['/api/OPERATIONS-LEDGER/v2/incidents/task-status','POST'], ['/api/operations-ledger/v2/incidents/task-status','GET'], ['/api/operations-ledger/v1/incidents/task-context','POST']]) {
    assert.equal((await client.request(path,{method})).ok,false); assert.equal(calls.length,1);
  }
});

test('does not turn a denied Ledger owner response into a cached task result', async () => {
  const Client=loadMobileApiClient(), client=new Client({baseUrl:'https://hub.veyviz.com',accessToken:'human-test-token',maxGetRetries:0,
    fetchImpl:async()=>new Response(JSON.stringify({message:'Forbidden'}),{status:403})});
  const result=await client.request('/api/operations-ledger/v2/incidents/task-status',{method:'POST',cacheableOffline:true});
  assert.equal(result.ok,false); assert.equal(result.error.status,403); assert.equal(client.canPersistOffline('/api/operations-ledger/exceptions/event-a'),false);
});

test('aborts a request at the configured per-attempt timeout', async () => {
  const MobileApiClient = loadMobileApiClient();
  let observedSignal;
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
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

  const result = await client.request('/api/sites');

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'REQUEST_TIMEOUT');
  assert.equal(observedSignal.aborted, true);
});

test('fails closed on empty or malformed successful JSON without retrying writes', async () => {
  const MobileApiClient = loadMobileApiClient();
  for (const response of [
    new Response('', { status: 200 }),
    new Response('{broken', { status: 200 }),
  ]) {
    const client = new MobileApiClient({
      baseUrl: 'https://hub.veyviz.com',
      fetchImpl: async () => response,
    });
    const result = await client.request('/api/mobile/v1/me');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_INVALID_RESPONSE');
    assert.equal(result.error.retryable, false);
  }
});

test('honors caller cancellation without retrying a stale analytics request', async () => {
  const MobileApiClient = loadMobileApiClient();
  const controller = new AbortController();
  let calls = 0;
  const client = new MobileApiClient({
    baseUrl: 'https://hub.veyviz.com',
    maxGetRetries: 2,
    fetchImpl: async (_input, init) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    },
  });
  const pending = client.request('/api/mobile/v1/analytics?siteId=site-1&window=24h', {
    signal: controller.signal,
  });
  controller.abort();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_REQUEST_CANCELLED');
  assert.equal(result.error.retryable, false);
  assert.equal(calls, 1);
});

test('discards success and authentication or denial bodies that finish after the screen or session is cancelled', async () => {
  const MobileApiClient = loadMobileApiClient();
  for (const status of [200, 401, 403]) {
    const controller = new AbortController();
    let finishBody;
    let bodyStarted;
    const started = new Promise((resolve) => { bodyStarted = resolve; });
    const body = new Promise((resolve) => { finishBody = resolve; });
    let calls = 0;
    const client = new MobileApiClient({
      baseUrl: 'https://hub.veyviz.com',
      maxGetRetries: 2,
      fetchImpl: async () => {
        calls += 1;
        return {
          ok: status === 200,
          status,
          text: async () => { bodyStarted(); return body; },
        };
      },
    });
    const pending = client.request('/api/mobile/v1/recordings?siteId=old-site', {
      signal: controller.signal,
    });
    await started;
    controller.abort();
    finishBody(JSON.stringify(status === 200
      ? { data: [{ id: 'old-recording' }], meta: { page: 1, total: 1 } }
      : { error: { code: status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN', message: 'Old site is denied.' }, meta: { requestId: 'old-request' } }));
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_REQUEST_CANCELLED');
    assert.equal(result.error.retryable, false);
    assert.equal(result.error.status, undefined);
    assert.equal(result.error.details, undefined);
    assert.equal(result.error.requestId, undefined);
    assert.equal(result.data, undefined);
    assert.equal(Object.keys(result.meta).length, 0);
    assert.equal(calls, 1);
  }
});

test('negotiates last frame independently and only on canonical camera-list GET', async () => {
  const Client = loadMobileApiClient();
  const calls = [];
  const client = new Client({ baseUrl: 'https://hub.veyviz.com', accessToken: 'access-1', fetchImpl: async (_url, init) => {
    calls.push(init.headers);
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  } });
  await client.request('/api/mobile/v1/live/cameras?siteId=site', { lastFrameVersion: 1 });
  await client.request('/api/mobile/v1/live/cameras', { cameraHealthVersion: 1 });
  await client.request('/api/mobile/v1/live/cameras', { cameraHealthVersion: 1, lastFrameVersion: 1 });
  await client.request('/api/mobile/v1/sites', { lastFrameVersion: 1 });
  await client.request('/api/mobile/v1/live/cameras', { method: 'POST', lastFrameVersion: 1 });
  assert.equal(calls[0]['x-veyviz-last-frame-version'], '1');
  assert.equal(calls[0]['x-veyviz-camera-health-version'], undefined);
  assert.equal(calls[0].authorization, 'Bearer access-1');
  assert.equal(calls[1]['x-veyviz-last-frame-version'], undefined);
  assert.equal(calls[2]['x-veyviz-last-frame-version'], '1');
  assert.equal(calls[2]['x-veyviz-camera-health-version'], '1');
  assert.equal(calls[3]['x-veyviz-last-frame-version'], undefined);
  assert.equal(calls[4]['x-veyviz-last-frame-version'], undefined);
});
