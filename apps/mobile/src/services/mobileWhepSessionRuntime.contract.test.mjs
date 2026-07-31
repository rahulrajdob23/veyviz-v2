import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileWhepSessionRuntime.ts');
const session = { accessToken: 'access-secret', tenantId: 'kgf' };
const stream = {
  cameraId: 'camera-1',
  transport: 'whep',
  variant: 'sd',
  whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep',
  streamToken: 'short-lived-ticket',
  expiresInSec: 60,
};

test('native WHEP negotiates only through the authenticated mobile gateway proxy', async () => {
  const calls = [];
  const attached = [];
  let remoteListener;
  let closed = 0;
  let localDescription;
  let receivedIceServers;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async (description) => {
      localDescription = description;
    },
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\na=candidate:gathered\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async (description) => {
      assert.equal(description.type, 'answer');
      await remoteListener?.({ id: 'remote-stream' });
    },
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {},
    close: async () => {
      closed += 1;
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: (iceServers) => {
      receivedIceServers = iceServers;
      return peer;
    },
    videoPlayback: {
      attachRemoteStream: async (value) => attached.push(value),
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET') {
        return Response.json({
          iceServers: [
            {
              urls: ['stun:turn.veyviz.com:3478', 'turn:turn.veyviz.com:3478?transport=tcp'],
              username: 'ephemeral-user',
              credential: 'ephemeral-credential',
            },
          ],
        });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-1',
          },
        });
      }
      return new Response('', { status: 204 });
    },
  });

  const result = await runtime.startLiveSession({ session, cameraId: 'camera-1', stream });
  assert.equal(result.ok, true);
  assert.equal(localDescription.sdp, 'v=0\r\n');
  assert.equal(calls[0].url, 'https://hub.veyviz.com/signaling/ice');
  assert.equal(calls[0].init.headers.authorization, 'Bearer access-secret');
  assert.deepEqual(JSON.parse(JSON.stringify(receivedIceServers)), [
    {
      urls: ['stun:turn.veyviz.com:3478', 'turn:turn.veyviz.com:3478?transport=tcp'],
      username: 'ephemeral-user',
      credential: 'ephemeral-credential',
    },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    cameraId: 'camera-1',
    sessionId: 'session-1',
    status: 'connected',
    transport: 'whep',
  });
  assert.deepEqual(attached, [{ id: 'remote-stream' }]);
  assert.equal(calls[1].url, `https://hub.veyviz.com${stream.whepEndpoint}`);
  assert.equal(calls[1].init.headers.authorization, 'Bearer access-secret');
  assert.equal(calls[1].init.headers['x-veyviz-stream-token'], 'short-lived-ticket');
  assert.match(calls[1].init.body, /candidate:gathered/);
  assert.doesNotMatch(JSON.stringify(result.data), /token|url|mediamtx|rtsp/i);

  const stopped = await runtime.handleNavigationAway();
  assert.equal(stopped.ok, true);
  assert.equal(calls[2].init.method, 'DELETE');
  assert.equal(closed, 1);
});

test('native WHEP rejects a non-gateway endpoint without peer or network activity', async () => {
  let fetches = 0;
  let peers = 0;
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    fetchImpl: async () => {
      fetches += 1;
      throw new Error('must not fetch');
    },
    createPeerConnection: () => {
      peers += 1;
      return null;
    },
  });
  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: { ...stream, whepEndpoint: 'https://mediamtx:8889/whep' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(fetches, 0);
  assert.equal(peers, 0);
});

test('native WHEP fails closed when track attachment has no renderable media evidence', async () => {
  let remoteListener;
  let closed = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'track-only' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {
      throw new Error('renderable media timed out');
    },
    close: async () => {
      closed += 1;
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      return new Response('v=0\r\n', {
        status: 201,
        headers: {
          location:
            '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-no-frame',
        },
      });
    },
  });

  const result = await runtime.startLiveSession({ session, cameraId: 'camera-1', stream });
  assert.equal(result.ok, false);
  assert.equal(runtime.hasActiveSession(), false);
  assert.equal(closed, 1);
});

test('native WHEP preserves one compatibility lease across a first-frame retry', async () => {
  const calls = [];
  let remoteListener;
  let renderableTimeoutMs = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'compatibility-track' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async (timeoutMs) => {
      renderableTimeoutMs = timeoutMs;
      throw new Error('mobile WHEP first frame timed out');
    },
    close: async () => {},
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init.method });
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-first-frame',
          },
        });
      }
      return new Response('', { status: 204 });
    },
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: {
      ...stream,
      variant: 'sd_h264',
      whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
      compatibilityLease: {
        leaseId: 'sdh_stable_retry',
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        renewAfterMs: 45_000,
      },
    },
  });

  assert.equal(result.ok, false);
  assert.equal(renderableTimeoutMs, 30_000);
  assert.equal(
    calls.some((call) => call.url.includes('/compatibility-leases/')),
    false,
  );
});

test('native WHEP preserves a dedicated first-frame window after slow compatibility negotiation', async () => {
  let remoteListener;
  let renderableTimeoutMs = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    },
    setRemoteDescription: async () => {
      await remoteListener?.({ id: 'late-compatible-stream' });
    },
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async (timeoutMs) => {
      renderableTimeoutMs = timeoutMs;
    },
    close: async () => {},
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    startupTimeoutMs: 2_000,
    firstFrameTimeoutMs: 1_000,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-late-frame',
          },
        });
      }
      return new Response('', { status: 204 });
    },
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: {
      ...stream,
      variant: 'sd_h264',
      whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
      compatibilityLease: {
        leaseId: 'sdh_late_frame',
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        renewAfterMs: 45_000,
      },
    },
  });

  assert.equal(result.ok, true);
  assert.ok(
    renderableTimeoutMs >= 900,
    `expected a dedicated frame window, got ${renderableTimeoutMs}`,
  );
  assert.ok(renderableTimeoutMs <= 1_000);
  await runtime.handleNavigationAway();
});

test('native WHEP tears down an active session when the peer disconnects', async () => {
  const calls = [];
  let remoteListener;
  let failureListener;
  let closed = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'renderable-stream' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    subscribeToConnectionFailure: (listener) => {
      failureListener = listener;
      return () => {
        failureListener = undefined;
      };
    },
    waitForRenderableMedia: async () => {},
    close: async () => {
      closed += 1;
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-disconnect',
          },
        });
      }
      return new Response('', { status: 204 });
    },
  });

  assert.equal(
    (await runtime.startLiveSession({ session, cameraId: 'camera-1', stream })).ok,
    true,
  );
  failureListener?.('disconnected');
  for (let attempt = 0; attempt < 20 && calls.at(-1)?.init.method !== 'DELETE'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(runtime.hasActiveSession(), false);
  assert.equal(closed, 1);
  assert.equal(calls.at(-1).init.method, 'DELETE');
});

test('native WHEP aborts and cleans up startup on failed peer state', async () => {
  let remoteListener;
  let failureListener;
  let closed = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => {
      await remoteListener?.({ id: 'pending-stream' });
      setTimeout(() => failureListener?.('failed'), 0);
    },
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    subscribeToConnectionFailure: (listener) => {
      failureListener = listener;
      return () => {
        failureListener = undefined;
      };
    },
    waitForRenderableMedia: async () => new Promise(() => {}),
    close: async () => {
      closed += 1;
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    startupTimeoutMs: 2_000,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      return new Response('v=0\r\n', {
        status: 201,
        headers: {
          location:
            '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-failed',
        },
      });
    },
  });

  const result = await runtime.startLiveSession({ session, cameraId: 'camera-1', stream });
  assert.equal(result.ok, false);
  assert.equal(runtime.hasActiveSession(), false);
  assert.equal(closed, 1);
});

test('native WHEP fails closed before peer creation when authenticated ICE is unavailable', async () => {
  let peers = 0;
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    fetchImpl: async () => new Response('', { status: 503 }),
    createPeerConnection: () => {
      peers += 1;
      return null;
    },
  });
  const result = await runtime.startLiveSession({ session, cameraId: 'camera-1', stream });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_WHEP_UNAVAILABLE');
  assert.equal(peers, 0);
});

test('native WHEP rejects an insecure API base before sending bearer credentials', async () => {
  let fetches = 0;
  let peers = 0;
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'http://hub.veyviz.com',
    fetchImpl: async () => {
      fetches += 1;
      throw new Error('must not fetch');
    },
    createPeerConnection: () => {
      peers += 1;
      return null;
    },
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream,
  });

  assert.equal(result.ok, false);
  assert.equal(fetches, 0);
  assert.equal(peers, 0);
});

test('pending WHEP startup is cancelled before it can attach after navigation', async () => {
  let fetchStarted = false;
  let peerCreated = false;
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    startupTimeoutMs: 2_000,
    fetchImpl: async (_url, init) => {
      fetchStarted = true;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    },
    createPeerConnection: () => {
      peerCreated = true;
      return null;
    },
  });

  const pending = runtime.startLiveSession({ session, cameraId: 'camera-1', stream });
  while (!fetchStarted) await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.handleNavigationAway();
  const result = await pending;

  assert.equal(result.ok, false);
  assert.equal(peerCreated, false);
  assert.equal(runtime.hasActiveSession(), false);
});

test('native WHEP teardown hooks remain idempotent', async () => {
  const runtime = module.createNativeWhepSessionRuntimeFromEnv({
    fetchImpl: async () => new Response('', { status: 204 }),
  });
  for (const result of [
    await runtime.handleAppStateChange('background'),
    await runtime.handleNavigationAway(),
    await runtime.dispose(),
  ]) {
    assert.equal(result.ok, true);
    assert.equal(result.data.closed, true);
  }
});

test('native WHEP accepts H264 compatibility playback and releases its lease on close', async () => {
  const calls = [];
  let remoteListener;
  const compatibleStream = {
    ...stream,
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
    compatibilityLease: {
      leaseId: 'sdh_1',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 45_000,
    },
  };
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => {
      await remoteListener?.({ id: 'compatible-stream' });
    },
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-2',
          },
        });
      }
      return new Response('', { status: 204 });
    },
  });

  const started = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: compatibleStream,
  });
  assert.equal(started.ok, true);
  assert.doesNotMatch(JSON.stringify(started.data), /lease|token|url/i);

  await runtime.handleNavigationAway();
  assert.equal(calls[2].init.method, 'DELETE');
  assert.match(calls[2].url, /\/sd_h264\/whep\/session-2$/);
  assert.equal(calls[3].init.method, 'DELETE');
  assert.match(calls[3].url, /\/compatibility-leases\/sdh_1$/);
  assert.deepEqual(JSON.parse(calls[3].init.body), { reason: 'route_changed' });
});

test('native WHEP renews an H264 lease on the current token and survives a dropped renewal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Only setTimeout is mocked, so a real macrotask still drains the promise chain the
  // renewal runs on after each tick.
  const settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };

  const calls = [];
  let remoteListener;
  let accessToken = 'access-at-start';
  let leaseStatus = 503;
  const compatibleStream = {
    ...stream,
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
    compatibilityLease: {
      leaseId: 'sdh_renew',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 20_000,
    },
  };
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => {
      await remoteListener?.({ id: 'compatible-stream' });
    },
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://app.veyviz.com',
    resolveAccessToken: () => accessToken,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-3',
          },
        });
      }
      // Null body: a 204 carrying one throws, and the throw would be indistinguishable
      // from the dropped renewal this test is about.
      if (init.method === 'PATCH') return new Response(null, { status: leaseStatus });
      return new Response(null, { status: 204 });
    },
  });

  const started = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: compatibleStream,
  });
  assert.equal(started.ok, true);

  // The app renews the owner's token while the picture keeps running. Nothing recreates the
  // live session when it does, so the renewal below has to pick the new one up by itself.
  accessToken = 'access-after-renewal';

  // One refused renewal is a mobile network, not a dead lease: the picture stays.
  t.mock.timers.tick(20_000);
  await settle();
  assert.equal(runtime.hasActiveSession(), true);
  assert.equal(calls.filter((call) => call.init.method === 'DELETE').length, 0);

  leaseStatus = 204;
  t.mock.timers.tick(2_000);
  await settle();
  const renewals = calls.filter((call) => call.init.method === 'PATCH');
  assert.equal(renewals.length, 2);
  assert.match(renewals[1].url, /\/compatibility-leases\/sdh_renew$/);
  assert.equal(renewals[1].init.headers.authorization, 'Bearer access-after-renewal');
  assert.equal(runtime.hasActiveSession(), true);

  // A network that keeps dropping requests still ends the session rather than retrying for
  // ever - but only after three, not on the first.
  leaseStatus = 503;
  t.mock.timers.tick(20_000);
  await settle();
  t.mock.timers.tick(2_000);
  await settle();
  assert.equal(runtime.hasActiveSession(), true);
  t.mock.timers.tick(4_000);
  await settle();
  assert.equal(runtime.hasActiveSession(), false);
  const closed = calls.filter((call) => call.init.method === 'DELETE');
  assert.equal(closed.length, 2);
  assert.equal(closed[0].init.headers.authorization, 'Bearer access-after-renewal');
});

test('native WHEP stops at once when the server refuses a lease outright', async (t) => {
  // Sign-in gone, access withdrawn, or a lease already released: the server will answer the
  // same way in two seconds and in four. Retrying those only keeps a picture on screen that
  // the server has stopped standing behind, and delays telling the owner.
  for (const status of [401, 403, 404, 410]) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settle = async () => {
      for (let turn = 0; turn < 12; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const calls = [];
    let remoteListener;
    const compatibleStream = {
      ...stream,
      variant: 'sd_h264',
      whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
      compatibilityLease: {
        leaseId: `sdh_${status}`,
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        renewAfterMs: 20_000,
      },
    };
    const peer = {
      createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
      setLocalDescription: async () => {},
      getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
      waitForIceGatheringComplete: async () => {},
      setRemoteDescription: async () => {
        await remoteListener?.({ id: 'compatible-stream' });
      },
      subscribeToRemoteStream: (listener) => {
        remoteListener = listener;
        return () => {};
      },
      waitForRenderableMedia: async () => {},
      close: async () => {},
    };
    const runtime = new module.NativeMobileWhepSessionRuntime({
      baseUrl: 'https://app.veyviz.com',
      createPeerConnection: () => peer,
      videoPlayback: {
        attachRemoteStream: async () => {},
        detachRemoteStream: async () => {},
      },
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init });
        if (init.method === 'GET') {
          return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
        }
        if (init.method === 'POST') {
          return new Response('v=0\r\n', {
            status: 201,
            headers: {
              location: `/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-${status}`,
            },
          });
        }
        if (init.method === 'PATCH') return new Response(null, { status });
        return new Response(null, { status: 204 });
      },
    });

    const started = await runtime.startLiveSession({
      session,
      cameraId: 'camera-1',
      stream: compatibleStream,
    });
    assert.equal(started.ok, true, `status ${status} should have started`);

    t.mock.timers.tick(20_000);
    await settle();
    assert.equal(runtime.hasActiveSession(), false, `status ${status} should have stopped at once`);
    assert.equal(
      calls.filter((call) => call.init.method === 'PATCH').length,
      1,
      `status ${status} should not have been retried`,
    );
    t.mock.timers.reset();
  }
});

test('native WHEP releases an unused H264 lease without creating a peer', async () => {
  const calls = [];
  let peers = 0;
  const compatibleStream = {
    ...stream,
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
    compatibilityLease: {
      leaseId: 'sdh_unused',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 45_000,
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => {
      peers += 1;
      return null;
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response('', { status: 204 });
    },
  });

  const released = await runtime.releaseUnusedCompatibilityLease({
    session,
    cameraId: 'camera-1',
    stream: compatibleStream,
  });

  assert.equal(released.ok, true);
  assert.equal(peers, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, 'DELETE');
  assert.match(calls[0].url, /\/compatibility-leases\/sdh_unused$/);
  assert.deepEqual(JSON.parse(calls[0].init.body), { reason: 'route_changed' });
});

test('native WHEP closes local media before bounded remote cleanup completes', async () => {
  const events = [];
  let remoteListener;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'remote-stream' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => events.push('unsubscribe');
    },
    waitForRenderableMedia: async () => {},
    close: async () => events.push('peer-close'),
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    cleanupTimeoutMs: 20,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => events.push('detach'),
    },
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET')
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-hang',
          },
        });
      }
      events.push('remote-delete-start');
      return new Promise(() => {});
    },
  });

  assert.equal(
    (await runtime.startLiveSession({ session, cameraId: 'camera-1', stream })).ok,
    true,
  );
  const startedAt = Date.now();
  assert.equal((await runtime.stopLiveSession()).ok, true);
  assert.ok(Date.now() - startedAt < 250);
  assert.deepEqual(events.slice(0, 3), ['unsubscribe', 'peer-close', 'detach']);
  assert.equal(events[3], 'remote-delete-start');
});

test('native WHEP releases compatibility demand when ICE or WebRTC startup fails early', async () => {
  const calls = [];
  const compatibleStream = {
    ...stream,
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
    compatibilityLease: {
      leaseId: 'sdh_early_failure',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 45_000,
    },
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    createPeerConnection: () => null,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET')
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      return new Response('', { status: 204 });
    },
  });

  const result = await runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: compatibleStream,
  });
  assert.equal(result.ok, false);
  assert.equal(calls.at(-1).init.method, 'DELETE');
  assert.ok(calls.at(-1).url.endsWith('/compatibility-leases/sdh_early_failure'));
  assert.equal(runtime.hasActiveSession(), false);
});

function renewableRuntime({ renew, events, stopReasons }) {
  let remoteListener;
  const compatibleStream = {
    ...stream,
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep',
    compatibilityLease: {
      leaseId: 'sdh_renewable',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 45_000,
    },
  };
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'renewable-stream' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    compatibilityRenewMaxRetries: 2,
    compatibilityRenewRetryBaseMs: 250,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {},
    },
    onCompatibilityLeaseRenewal: (event) => events.push(event),
    onStopReason: (reason) => stopReasons.push(reason),
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd_h264/whep/session-renew',
          },
        });
      }
      if (init.method === 'PATCH') return renew();
      return new Response('', { status: 204 });
    },
  });
  return { runtime, compatibleStream };
}

test('native WHEP keeps a healthy stream while retrying one transient lease network failure', async () => {
  const events = [];
  const stopReasons = [];
  let renewAttempt = 0;
  const { runtime, compatibleStream } = renewableRuntime({
    events,
    stopReasons,
    renew: async () => {
      renewAttempt += 1;
      if (renewAttempt === 1) throw new Error('transient network interruption');
      return Response.json({
        data: { leaseId: 'sdh_renewable', state: 'active' },
        meta: { generatedAt: '2026-07-23T19:00:00.000Z' },
      });
    },
  });

  assert.equal(
    (await runtime.startLiveSession({ session, cameraId: 'camera-1', stream: compatibleStream }))
      .ok,
    true,
  );
  clearTimeout(runtime.active.compatibilityRenewTimer);
  runtime.active.compatibilityRenewTimer = undefined;
  await runtime.renewCompatibilityLease(runtime.active);

  assert.equal(runtime.hasActiveSession(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { outcome: 'retrying', attempt: 1, reason: 'network_error' },
  ]);
  assert.deepEqual(stopReasons, []);

  clearTimeout(runtime.active.compatibilityRenewTimer);
  runtime.active.compatibilityRenewTimer = undefined;
  await runtime.renewCompatibilityLease(runtime.active);
  assert.equal(runtime.hasActiveSession(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(events.at(-1))), {
    outcome: 'renewed',
    attempt: 2,
  });
  await runtime.stopLiveSession();
});

test('native WHEP fails closed without retrying a denied compatibility lease', async () => {
  const events = [];
  const stopReasons = [];
  const { runtime, compatibleStream } = renewableRuntime({
    events,
    stopReasons,
    renew: async () => new Response('', { status: 403 }),
  });

  assert.equal(
    (await runtime.startLiveSession({ session, cameraId: 'camera-1', stream: compatibleStream }))
      .ok,
    true,
  );
  clearTimeout(runtime.active.compatibilityRenewTimer);
  runtime.active.compatibilityRenewTimer = undefined;
  await runtime.renewCompatibilityLease(runtime.active);

  assert.equal(runtime.hasActiveSession(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { outcome: 'failed', attempt: 1, reason: 'http_403' },
  ]);
  assert.deepEqual(stopReasons, ['lease_renewal_failed']);
});

test('native WHEP rejects HTTP 200 when the compatibility lease is no longer active', async () => {
  const events = [];
  const stopReasons = [];
  const { runtime, compatibleStream } = renewableRuntime({
    events,
    stopReasons,
    renew: async () => Response.json({ leaseId: 'sdh_renewable', state: 'missing' }),
  });

  assert.equal(
    (await runtime.startLiveSession({ session, cameraId: 'camera-1', stream: compatibleStream }))
      .ok,
    true,
  );
  clearTimeout(runtime.active.compatibilityRenewTimer);
  runtime.active.compatibilityRenewTimer = undefined;
  await runtime.renewCompatibilityLease(runtime.active);

  assert.equal(runtime.hasActiveSession(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { outcome: 'failed', attempt: 1, reason: 'invalid_state' },
  ]);
  assert.deepEqual(stopReasons, ['lease_renewal_failed']);
});
