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
    console,
    Date,
    process: { env: {} },
    URL,
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const whepModule = loadTypeScriptModule(
  path.join(currentDir, 'mobileWhepSessionRuntime.ts'),
);

const session = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

test('starts native WHEP through the Mobile BFF without exposing upstream media details', async () => {
  const fetchCalls = [];
  const peerCalls = [];
  const runtime = new whepModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com/api',
    fetchImpl: async (url, options) => {
      fetchCalls.push({ url: String(url), options });
      return response({
        status: 201,
        text: 'answer-sdp',
        headers: {
          location:
            'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
        },
      });
    },
    createPeerConnection: () => ({
      createOffer: async () => ({ type: 'offer', sdp: 'offer-sdp' }),
      setLocalDescription: async (description) => {
        peerCalls.push(['local', description]);
      },
      setRemoteDescription: async (description) => {
        peerCalls.push(['remote', description]);
      },
      close: () => {
        peerCalls.push(['close']);
      },
    }),
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    streamToken: 'opaque-stream-token',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    cameraId: 'camera-1',
    sessionId: 'session-1',
    status: 'connected',
    transport: 'whep',
  });
  assert.equal(result.data.token, undefined);
  assert.equal(result.data.url, undefined);
  assert.equal(fetchCalls[0].url, 'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep');
  assert.equal(fetchCalls[0].options.method, 'POST');
  assert.equal(fetchCalls[0].options.body, 'offer-sdp');
  assert.equal(fetchCalls[0].options.headers.authorization, 'Bearer access-token-1');
  assert.equal(fetchCalls[0].options.headers['x-veyviz-stream-token'], 'opaque-stream-token');
  assert.equal(fetchCalls[0].options.headers['content-type'], 'application/sdp');
  assert.deepEqual(JSON.parse(JSON.stringify(peerCalls)), [
    ['local', { type: 'offer', sdp: 'offer-sdp' }],
    ['remote', { type: 'answer', sdp: 'answer-sdp' }],
  ]);
});

test('patches and closes WHEP sessions only through /api/mobile/v1', async () => {
  const calls = [];
  const runtime = new whepModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com/web-api/live',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return response({ status: 204 });
    },
    createPeerConnection: () => null,
  });

  const patch = await runtime.patchLiveSession({
    session,
    cameraId: 'camera-1',
    sessionId: 'session-1',
    streamToken: 'opaque-stream-token',
    sdpFragment: 'trickle-sdp',
  });
  const close = await runtime.closeLiveSession({
    session,
    cameraId: 'camera-1',
    sessionId: 'session-1',
    streamToken: 'opaque-stream-token',
  });

  assert.equal(patch.ok, true);
  assert.equal(close.ok, true);
  assert.deepEqual(calls.map((call) => [call.options.method, call.url, call.options.body]), [
    [
      'PATCH',
      'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
      'trickle-sdp',
    ],
    [
      'DELETE',
      'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
      undefined,
    ],
  ]);
});

test('fails closed when native WebRTC peer adapter is not configured', async () => {
  const runtime = new whepModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com',
    fetchImpl: async () => {
      throw new Error('fetch should not be called');
    },
    createPeerConnection: () => null,
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    streamToken: 'opaque-stream-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
});

test('rejects WHEP proxy responses that do not return a mobile session location', async () => {
  const closed = [];
  const runtime = new whepModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com',
    fetchImpl: async () =>
      response({
        status: 201,
        text: 'answer-sdp',
        headers: {
          location:
            'https://mediamtx:8889/tenants/tenant-a/agents/agent-1/camera-1/sd/session-1?jwt=secret',
        },
      }),
    createPeerConnection: () => ({
      createOffer: async () => 'offer-sdp',
      setLocalDescription: async () => undefined,
      setRemoteDescription: async () => undefined,
      close: () => closed.push(true),
    }),
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    streamToken: 'opaque-stream-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.deepEqual(closed, [true]);
});

test('retains remote playback and tears it down on background navigation lifecycle', async () => {
  const calls = [];
  let remoteListener;
  let unsubscribed = false;
  const runtime = new whepModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com',
    fetchImpl: async (url, options) => {
      calls.push([options.method, String(url)]);
      return options.method === 'POST'
        ? response({
            status: 201,
            text: 'answer-sdp',
            headers: { location: '/api/mobile/v1/cameras/camera-1/whep/sessions/session-1' },
          })
        : response({ status: 204 });
    },
    createPeerConnection: () => ({
      createOffer: async () => 'offer-sdp',
      setLocalDescription: async () => undefined,
      setRemoteDescription: async () => undefined,
      subscribeToRemoteStream: (listener) => {
        remoteListener = listener;
        return () => { unsubscribed = true; };
      },
      close: () => calls.push(['PEER_CLOSE']),
    }),
    videoPlayback: {
      attachRemoteStream: async (stream) => calls.push(['ATTACH', stream.id]),
      detachRemoteStream: async () => calls.push(['DETACH']),
    },
  });

  assert.equal((await runtime.startLiveSession({ session, cameraId: 'camera-1', streamToken: 'opaque-stream-token' })).ok, true);
  remoteListener({ id: 'remote-stream-1' });
  await Promise.resolve();
  assert.equal(runtime.hasActiveSession(), true);
  assert.equal((await runtime.handleAppStateChange('background')).ok, true);
  assert.equal(runtime.hasActiveSession(), false);
  assert.equal(unsubscribed, true);
  assert.deepEqual(calls.slice(-4), [
    ['ATTACH', 'remote-stream-1'],
    ['DETACH'],
    ['PEER_CLOSE'],
    ['DELETE', 'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep/sessions/session-1'],
  ]);
});

function response(input) {
  return {
    ok: input.status >= 200 && input.status < 300,
    status: input.status,
    text: async () => input.text ?? '',
    headers: {
      get: (name) => input.headers?.[name.toLowerCase()] ?? null,
    },
  };
}
