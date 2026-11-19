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

test('a refused WHEP cleanup never revokes camera access', async () => {
  let remote;
  let denials = 0;
  let deleted = false;
  const runtime = new module.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    onAccessDenied: () => { denials += 1; },
    createPeerConnection: () => ({
      createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
      setLocalDescription: async () => {},
      setRemoteDescription: async () => remote?.({ id: 'video' }),
      subscribeToRemoteStream: listener => { remote = listener; return () => {}; },
      waitForRenderableMedia: async () => {}, close: async () => {},
    }),
    videoPlayback: { attachRemoteStream: async () => {}, detachRemoteStream: async () => {} },
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      if (init.method === 'DELETE') { deleted = true; return new Response(null, { status: 403 }); }
      return new Response('v=0\r\n', { status: 201, headers: { location: stream.whepEndpoint + '/session-one' } });
    },
  });
  try {
    const started = await runtime.startLiveSession({ session, cameraId: stream.cameraId, stream });
    assert.equal(started.ok, true);
  } finally { await runtime.dispose(); }
  assert.equal(deleted, true);
  assert.equal(denials, 0);
});

test('an initial demand denial awaits current authorization proof before startup ends', async () => {
  const loaded = loadServiceModule('mobileWhepSessionRuntime.ts', {
    requireOverrides: { 'expo-crypto': { randomUUID: () => 'demand-one' } },
  });
  let release;
  let checking = false;
  let proved = false;
  let restored = false;
  let requestedCloud = false;
  const proof = new Promise(resolve => { release = resolve; });
  const runtime = new loaded.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    onViewerDemandAuthorized: () => { restored = true; },
    acquireCloudDescriptor: async () => { requestedCloud = true; return { ok: true, data: stream }; },
    onAccessDenied: async () => { checking = true; await proof; proved = true; },
    fetchImpl: async () => new Response(null, { status: 403 }),
  });
  let finished = false;
  const startup = runtime.startGridSession(session, {
    cameraId: stream.cameraId, agentId: 'agent-1', resourceId: 'resource-1',
  }).then(result => { finished = true; return result; });
  try {
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(checking, true);
    assert.equal(finished, false);
    release();
    const result = await startup;
    assert.equal(result.ok, false);
    assert.equal(proved, true);
    assert.equal(restored, false);
    assert.equal(requestedCloud, false);
  } finally { release(); await runtime.dispose(); }
});

for (const cancelBeforeGrant of [false, true]) {
  test(`cloud offer preparation overlaps descriptor readiness (${cancelBeforeGrant ? 'cancelled' : 'admitted'})`, { timeout: 4_000 }, async () => {
    const loaded = loadServiceModule('mobileWhepSessionRuntime.ts', {
      requireOverrides: { 'expo-crypto': { randomUUID: () => 'parallel-start' } },
    });
    const compatibleStream = {
      ...stream,
      variant: 'sd_h264',
      compatibilityLease: {
        leaseId: 'parallel-compat',
        expiresAt: new Date(Date.now() + 90_000).toISOString(),
        renewAfterMs: 45_000,
      },
    };
    let provideDescriptor, offerReady, patchRequested, allowPatch, leaseReleased;
    const descriptor = new Promise(resolve => { provideDescriptor = resolve; });
    const gathered = new Promise(resolve => { offerReady = resolve; });
    const patchStarted = new Promise(resolve => { patchRequested = resolve; });
    const patch = new Promise(resolve => { allowPatch = resolve; });
    const released = new Promise(resolve => { leaseReleased = resolve; });
    let preparingCloud = false;
    let cloudCloses = 0;
    let whepPosts = 0;
    const runtime = new loaded.NativeMobileWhepSessionRuntime({
      baseUrl: 'https://hub.veyviz.com',
      acquireCloudDescriptor: () => {
        preparingCloud = true;
        return descriptor;
      },
      createPeerConnection: () => {
        const cloud = preparingCloud;
        let remote;
        return {
          createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
          setLocalDescription: async () => {},
          waitForIceGatheringComplete: async () => { if (cloud) offerReady(); },
          getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\na=candidate:gathered\r\n' }),
          setRemoteDescription: async () => remote?.({ id: 'relay-stream' }),
          subscribeToRemoteStream: listener => { remote = listener; return () => {}; },
          waitForRenderableMedia: async () => {},
          close: async () => { if (cloud) cloudCloses += 1; },
        };
      },
      videoPlayback: { attachRemoteStream: async () => {}, detachRemoteStream: async () => {} },
      fetchImpl: async (url, init) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/ice')) return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
        if (path.endsWith('/connector-access')) return new Response(null, { status: 404 });
        if (path.endsWith('/sd-demand-leases')) return Response.json({ data: { leaseId: 'parallel-demand' } });
        if (path.endsWith('/parallel-demand')) {
          if (init.method === 'PATCH' && JSON.parse(init.body).cloudActive === true) {
            patchRequested();
            await patch;
          }
          return Response.json({ data: {} });
        }
        if (path.endsWith('/parallel-compat')) {
          leaseReleased();
          return new Response(null, { status: 204 });
        }
        if (init.method === 'DELETE') return new Response(null, { status: 204 });
        assert.equal(path, stream.whepEndpoint);
        assert.match(init.body, /candidate:gathered/);
        whepPosts += 1;
        return new Response('v=0\r\n', { status: 201, headers: { location: stream.whepEndpoint + '/session-one' } });
      },
    });
    const startup = runtime.startGridSession(session, {
      cameraId: stream.cameraId, agentId: 'agent-1', resourceId: 'resource-1',
    });
    const grant = () => provideDescriptor({ ok: true, data: compatibleStream, meta: {} });
    try {
      await gathered;
      assert.equal(whepPosts, 0);
      await patchStarted;
      assert.equal(whepPosts, 0);
      if (cancelBeforeGrant) {
        await runtime.dispose();
        allowPatch();
        assert.equal(cloudCloses, 1);
        grant();
        await released;
        assert.equal((await startup).ok, false);
        assert.equal(whepPosts, 0);
      } else {
        grant();
        assert.equal(whepPosts, 0);
        allowPatch();
        assert.equal((await startup).ok, true);
        assert.equal(whepPosts, 1);
      }
    } finally {
      grant();
      allowPatch();
      await runtime.dispose();
    }
  });
}

test('canonical grid grants the exact camera before connecting P2P, without waiting on a cloud descriptor', async () => {
  const loaded = loadServiceModule('mobileWhepSessionRuntime.ts', {
    requireOverrides: {
      'expo-crypto': { randomUUID: () => '7a9f43db-39e5-4ad8-958a-4f059661d88a' },
    },
  });
  const calls = [];
  const attached = [];
  let grantCount = 0;
  let requestedCloud = false;
  let remote;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\na=candidate:complete\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remote?.({ id: 'connector-stream' }),
    subscribeToRemoteStream: (listener) => {
      remote = listener;
      return () => {};
    },
    subscribeToConnectionFailure: () => () => {},
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };
  const runtime = new loaded.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    onViewerDemandAuthorized: () => { grantCount += 1; },
    acquireCloudDescriptor: async () => { requestedCloud = true; return { ok: true, data: stream }; },
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async (value) => attached.push(value),
      detachRemoteStream: async () => {},
    },
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : {};
      calls.push({ path, method: init.method, body });
      if (path.endsWith('sd-demand-leases'))
        return Response.json({ data: { leaseId: 'lease-one' } });
      if (path.includes('sd-demand-leases/')) return Response.json({ data: {} });
      if (path.endsWith('/ice'))
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      if (path.endsWith('/connector-access'))
        return Response.json({ data: { ticket: 'scoped-admission-ticket' } });
      if (path.endsWith('/offer')) {
        assert.equal(grantCount, 1);
        assert.equal(body.resourceId, 'canonical-camera');
        assert.equal(body.ticket, 'scoped-admission-ticket');
        assert.match(body.sdp, /candidate:complete/);
        return Response.json({ answer: { sdp: 'v=0\r\n' } });
      }
      if (path.endsWith('/peer-session')) return Response.json({ ok: true });
      throw new Error(`Unexpected request ${path}`);
    },
  });
  try {
    const result = await runtime.startGridSession(session, {
      cameraId: 'camera-1',
      agentId: 'agent-1',
      resourceId: 'canonical-camera',
    });
    assert.equal(result.ok, true);
    assert.equal(result.data.transport, 'direct');
    assert.equal(calls[0].path, '/api/mobile/v1/live/sd-demand-leases');
    assert.equal(calls[0].body.resourceId, 'canonical-camera');
    assert.equal(requestedCloud, false);
    assert.deepEqual(
      attached.map((value) => value.id),
      ['connector-stream'],
    );
    assert.equal(
      calls.some((call) => call.body.cloudActive === true),
      false,
    );
  } finally {
    await runtime.dispose();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(
    calls.some((call) => call.path.endsWith('/peer-session') && call.body.action === 'close'),
  );
  assert.ok(
    calls.some(
      (call) => call.path.endsWith('/sd-demand-leases/lease-one') && call.method === 'DELETE',
    ),
  );
});

test('native WHEP negotiates only through the authenticated mobile gateway proxy', async () => {
  const modes = [];
  let statsAvailable = true;
  const calls = [];
  const attached = [];
  let remoteListener;
  let closed = 0;
  let localDescription;
  let receivedIceServers;
  const peer = {
    getStats: async () => {
      if (!statsAvailable) throw new Error('statistics unavailable');
      return [
        { id: 'transport', type: 'transport', selectedCandidatePairId: 'pair' },
        {
          id: 'pair',
          type: 'candidate-pair',
          state: 'succeeded',
          localCandidateId: 'local',
          remoteCandidateId: 'remote',
        },
        { id: 'local', type: 'local-candidate', candidateType: 'relay' },
        { id: 'remote', type: 'remote-candidate', candidateType: 'host' },
      ];
    },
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
    onConnectionMode: (mode) => modes.push(mode),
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
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modes.at(-1), 'Cloud relay · TURN');
  statsAvailable = false;
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(modes.at(-1), 'Connection mode unknown');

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
    baseUrl: 'https://hub.veyviz.com',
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

// The relayed path is the one that costs internet bandwidth on every byte, so a
// viewing on it runs for five minutes and then stops. What must not happen is the
// picture simply going: the owner has to be told, in the same instant, that their
// time is up rather than that something broke.
function cappedSessionRuntime(loadedModule, { viewerLease, onViewerLeaseExpired }) {
  const calls = [];
  let remoteListener;
  let detached = 0;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'remote-stream' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };
  const runtime = new loadedModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    onViewerLeaseExpired,
    createPeerConnection: () => peer,
    videoPlayback: {
      attachRemoteStream: async () => {},
      detachRemoteStream: async () => {
        detached += 1;
      },
    },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init.method === 'GET')
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-cap',
          },
        });
      }
      return new Response(null, { status: 204 });
    },
  });
  const issuedAt = Date.now();
  return {
    runtime,
    calls,
    detachedCount: () => detached,
    stream: {
      ...stream,
      expiresAt: new Date(issuedAt + 60_000).toISOString(),
      expiresInSec: 60,
      viewerLease,
    },
  };
}

test('a relayed viewing is ended at its time limit, and the reason is reported first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const expired = [];
  const capped = cappedSessionRuntime(module, {
    viewerLease: { expiresAtMs: Date.now() + 300_000 },
    onViewerLeaseExpired: (cameraId) => expired.push(cameraId),
  });

  const started = await capped.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: capped.stream,
  });
  assert.equal(started.ok, true);
  // Nothing about the limit reaches the owner through the start result: five
  // minutes of video is still five minutes of video.
  assert.doesNotMatch(JSON.stringify(started.data), /lease|expires/i);

  // Four minutes in, the picture is still up. A cap that fires early is worse
  // than no cap: it takes video away that was paid for.
  t.mock.timers.tick(240_000);
  await settle();
  assert.deepEqual(expired, []);
  assert.equal(capped.runtime.hasActiveSession(), true);
  assert.equal(capped.detachedCount(), 0);

  t.mock.timers.tick(60_000);
  await settle();
  // Named camera, exactly once: the screen showing this camera is the one that
  // has to change its words, and a second call would be a second message.
  assert.deepEqual(expired, ['camera-1']);
  // Told, then torn down - in that order, so no frozen last frame is left with
  // nothing to explain it.
  assert.equal(capped.runtime.hasActiveSession(), false);
  assert.equal(capped.detachedCount(), 1);
  // And ended at the server too, not merely abandoned on the phone: an
  // abandoned session keeps paying for the relay this cap exists to bound.
  assert.equal(capped.calls.at(-1).init.method, 'DELETE');
  assert.match(capped.calls.at(-1).url, /\/whep\/session-cap$/);
});

test('a session the server did not cap is never cut off by this phone', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const expired = [];
  // `null` is the server saying this one costs no relay bandwidth. Capping it
  // anyway would make the cheap path feel worse than the expensive one.
  const capped = cappedSessionRuntime(module, {
    viewerLease: { expiresAtMs: null },
    onViewerLeaseExpired: (cameraId) => expired.push(cameraId),
  });

  assert.equal(
    (
      await capped.runtime.startLiveSession({
        session,
        cameraId: 'camera-1',
        stream: capped.stream,
      })
    ).ok,
    true,
  );
  t.mock.timers.tick(3_600_000);
  await settle();
  assert.deepEqual(expired, []);
  assert.equal(capped.runtime.hasActiveSession(), true);
  assert.equal(capped.detachedCount(), 0);
});

test('the time limit is measured on the server clock, never on this handset', () => {
  // A phone with a wrong clock is ordinary. Comparing the server's absolute
  // deadline against Date.now() would let a fast handset kill every picture the
  // instant it appeared, and a slow one never stop anything at all.
  const serverNow = 1_800_000_000_000;
  const descriptor = {
    ...stream,
    expiresAt: new Date(serverNow + 60_000).toISOString(),
    expiresInSec: 60,
    viewerLease: { expiresAtMs: serverNow + 300_000 },
  };
  assert.equal(module.resolveViewerLeaseMs(descriptor, serverNow + 3_600_000), 300_000);
  assert.equal(module.resolveViewerLeaseMs(descriptor, serverNow - 3_600_000), 300_000);

  // Where the server states the duration outright it is taken as given, and no
  // clock of either side is consulted at all.
  assert.equal(
    module.resolveViewerLeaseMs(
      {
        ...descriptor,
        viewerLease: { expiresAtMs: serverNow + 9_000_000, maxDurationMs: 180_000 },
      },
      serverNow + 3_600_000,
    ),
    180_000,
  );
  // Both null is the server saying this session costs it nothing.
  assert.equal(
    module.resolveViewerLeaseMs(
      { ...descriptor, viewerLease: { expiresAtMs: null, maxDurationMs: null } },
      serverNow,
    ),
    undefined,
  );

  // No cap at all, and a server too old to send one, are both "do not cut this off".
  assert.equal(
    module.resolveViewerLeaseMs({ ...descriptor, viewerLease: { expiresAtMs: null } }, serverNow),
    undefined,
  );
  assert.equal(module.resolveViewerLeaseMs(stream, serverNow), undefined);

  // Only where the server sent no token times to measure against does this fall
  // back to the handset's own clock.
  assert.equal(
    module.resolveViewerLeaseMs(
      { ...stream, expiresAt: undefined, viewerLease: { expiresAtMs: serverNow + 300_000 } },
      serverNow,
    ),
    300_000,
  );
});

// The direct path: the phone plays from the box that already serves the camera,
// and pays no relay bandwidth for it. Everything below drives the real
// signalling message contract - join, joined, offer, answer - through a fake
// socket. NOTHING HERE HAS EVER TALKED TO A REAL CONNECTOR; no connector in the
// field serves WebRTC yet, so none of it is evidence that a phone and a box can
// actually reach each other.
const DIRECT_ROOM = 'connector:kgf:camera-1';
const DIRECT_SIGNALING_URL = 'wss://hub.veyviz.com/ws/live';

function directCapableRuntime(loadedModule, options = {}) {
  const calls = [];
  const attached = [];
  const sockets = [];
  let detached = 0;
  let remoteListener;
  let socket;

  const deliver = (message) =>
    setTimeout(() => socket?.onmessage?.({ data: JSON.stringify(message) }), 0);

  const createSignalingSocket = (url, protocols) => {
    socket = {
      url,
      protocols,
      closed: 0,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      send(raw) {
        const message = JSON.parse(raw);
        if (message.type === 'join') {
          deliver({
            type: 'joined',
            payload: {
              room: message.payload.room,
              id: 'viewer-1',
              role: 'viewer',
              participants: [{ id: 'agent-1', role: 'agent', meta: {} }],
            },
          });
        }
        if (message.type === 'signal' && message.payload?.data?.type === 'offer') {
          deliver({
            type: 'signal',
            payload: {
              room: message.payload.room,
              from: message.payload.targetId,
              data: { type: 'answer', sdp: 'v=0\r\nanswer\r\n' },
            },
          });
        }
      },
      close() {
        this.closed += 1;
      },
    };
    sockets.push(socket);
    setTimeout(() => socket.onopen?.(), 0);
    return socket;
  };

  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async () => remoteListener?.({ id: 'remote-stream' }),
    subscribeToRemoteStream: (listener) => {
      remoteListener = listener;
      return () => {};
    },
    subscribeToConnectionFailure: () => () => {},
    waitForRenderableMedia: async () => {},
    close: async () => {},
  };

  const runtime = new loadedModule.NativeMobileWhepSessionRuntime({
    baseUrl: 'https://hub.veyviz.com',
    onViewerLeaseExpired: options.onViewerLeaseExpired,
    createSignalingSocket: options.withoutSocket ? undefined : createSignalingSocket,
    createPeerConnection: options.createPeerConnection ?? (() => peer),
    requestStartedAt: options.requestStartedAt,
    videoPlayback: {
      attachRemoteStream: async (value) => attached.push(value),
      detachRemoteStream: async () => {
        detached += 1;
      },
    },
    fetchImpl: async (url, init) => {
      const href = String(url);
      calls.push({ url: href, init });
      if (href.includes('/api/mobile/v1/live/peer')) {
        return Response.json({
          data: {
            resourceId: 'resource-1',
            agentId: 'agent-1',
            cameraId: 'camera-1',
            connector: options.connector ?? {
              available: true,
              room: DIRECT_ROOM,
              signalingUrl: DIRECT_SIGNALING_URL,
            },
            iceServers: options.iceServers ?? [
              {
                urls: ['stun:turn.veyviz.com:3478', 'turns:turn.veyviz.com:5349'],
                username: 'ephemeral-user',
                credential: 'ephemeral-credential',
              },
            ],
            turnCredentialExpiresAt: null,
            relay: { maxDurationMs: 300_000 },
          },
          meta: {},
        });
      }
      if (href.includes('/signaling/ws-ticket')) {
        return Response.json({ ticket: 'ws-ticket-value', expiresInMs: 60_000 });
      }
      if (href.includes('/signaling/ice')) {
        return Response.json({ iceServers: [{ urls: 'stun:turn.veyviz.com:3478' }] });
      }
      if (init.method === 'POST') {
        return new Response('v=0\r\n', {
          status: 201,
          headers: {
            location:
              '/api/mobile/v1/live/whep/tenants/kgf/agents/agent-1/camera-1/sd/whep/session-cloud',
          },
        });
      }
      return new Response(null, { status: 204 });
    },
  });

  const issuedAt = Date.now();
  return {
    runtime,
    calls,
    attached,
    sockets,
    detachedCount: () => detached,
    stream: {
      ...stream,
      expiresAt: new Date(issuedAt + 60_000).toISOString(),
      expiresInSec: 60,
      viewerLease: options.viewerLease,
    },
  };
}

test('plays a camera from its own connector when the server names one', async () => {
  const direct = directCapableRuntime(module);
  const result = await direct.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: direct.stream,
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.transport, 'direct');
  // The relay was never asked for a session at all, so no relayed byte is billed
  // for this viewing.
  assert.equal(
    direct.calls.some((call) => call.url.includes('/api/mobile/v1/live/whep/')),
    false,
  );
  assert.equal(direct.sockets[0].url, DIRECT_SIGNALING_URL);
  assert.deepEqual(
    direct.attached.map((value) => value.id),
    ['remote-stream'],
  );
  // Nothing an operator sees may carry the room, the ticket or the signalling
  // address.
  assert.doesNotMatch(JSON.stringify(result.data), /connector:|wss:|ticket/i);

  // Hanging up closes the introduction and sends no relay teardown, because
  // there is no relay session to end.
  await direct.runtime.handleNavigationAway();
  assert.equal(direct.sockets[0].closed >= 1, true);
  assert.equal(
    direct.calls.some((call) => call.init.method === 'DELETE'),
    false,
  );
});

test('cloud starts within 1.5 seconds while connector is pending, then upgrades without detaching video', async () => {
  let releaseConnector;
  const ready = new Promise((resolve) => {
    releaseConnector = resolve;
  });
  let peerNumber = 0;
  const closed = [];
  const frameRequirements = [];
  const createPeerConnection = () => {
    const id = ++peerNumber;
    let remote;
    return {
      createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
      setLocalDescription: async () => {},
      getLocalDescription: () => ({ type: 'offer', sdp: 'v=0\r\n' }),
      waitForIceGatheringComplete: async () => {},
      setRemoteDescription: async () => remote?.({ id: `stream-${id}` }),
      subscribeToRemoteStream: (listener) => {
        remote = listener;
        return () => {};
      },
      subscribeToConnectionFailure: () => () => {},
      waitForRenderableMedia: async (_timeout, minimumFrames) => {
        frameRequirements.push(minimumFrames);
        if (id === 1) await ready;
      },
      getStats: async () => [
        { id: 't', type: 'transport', selectedCandidatePairId: 'p' },
        {
          id: 'p',
          type: 'candidate-pair',
          state: 'succeeded',
          localCandidateId: 'l',
          remoteCandidateId: 'r',
        },
        { id: 'l', type: 'local-candidate', candidateType: 'host' },
        { id: 'r', type: 'remote-candidate', candidateType: 'host' },
      ],
      close: async () => {
        closed.push(id);
      },
    };
  };
  const fixture = directCapableRuntime(module, { createPeerConnection, requestStartedAt: Date.now() - 1000 });
  try {
    const began = Date.now();
    const result = await fixture.runtime.startLiveSession({
      session,
      cameraId: 'camera-1',
      stream: fixture.stream,
    });
    assert.equal(result.ok, true);
    assert.equal(result.data.transport, 'whep');
    assert.ok(Date.now() - began < 1000, 'descriptor preparation counts against the original fallback deadline');
    assert.deepEqual(
      fixture.attached.map((item) => item.id),
      ['stream-2'],
    );
    releaseConnector();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(
      fixture.attached.map((item) => item.id),
      ['stream-2', 'stream-1'],
    );
    assert.equal(fixture.detachedCount(), 0);
    assert.ok(frameRequirements.includes(3));
    assert.ok(closed.includes(2));
    assert.equal(closed.includes(1), false);
  } finally {
    releaseConnector();
    await fixture.runtime.dispose();
  }
});

test('a direct viewing is never cut off, while a relayed one still is', async () => {
  // The five-minute cap exists because relayed bytes are billed to us as
  // internet egress. A direct session never leaves the customer own network, so
  // capping it would make the cheap route feel worse than the expensive one.
  const directExpiries = [];
  const relayExpiries = [];
  const cap = { expiresAtMs: null, maxDurationMs: 20 };
  const direct = directCapableRuntime(module, {
    viewerLease: cap,
    onViewerLeaseExpired: (cameraId) => directExpiries.push(cameraId),
  });
  const relayed = directCapableRuntime(module, {
    viewerLease: cap,
    // No connector, so the same descriptor with the same cap goes to the relay.
    connector: { available: false, reason: 'connector_not_reporting' },
    onViewerLeaseExpired: (cameraId) => relayExpiries.push(cameraId),
  });

  const directStart = await direct.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: direct.stream,
  });
  const relayedStart = await relayed.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: relayed.stream,
  });
  assert.equal(directStart.data.transport, 'direct');
  assert.equal(relayedStart.data.transport, 'whep');

  // The cutoff is never scheduled sooner than a second after the picture appears.
  await new Promise((resolve) => setTimeout(resolve, 1_400));
  assert.deepEqual(relayExpiries, ['camera-1']);
  assert.deepEqual(directExpiries, []);
  assert.equal(direct.runtime.hasActiveSession(), true);

  await direct.runtime.handleNavigationAway();
  await relayed.runtime.handleNavigationAway();
});

test('a camera with no connector reaches the cloud with nothing shown in between', async () => {
  const fallback = directCapableRuntime(module, {
    connector: { available: false, reason: 'connector_listener_not_running' },
  });
  const result = await fallback.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: fallback.stream,
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.transport, 'whep');
  // One picture, attached once, and nothing was ever torn off the screen on the
  // way: a route decision the watcher did not make must not flash a tile.
  assert.equal(fallback.attached.length, 1);
  assert.equal(fallback.detachedCount(), 0);
  assert.equal(fallback.sockets.length, 0);
  await fallback.runtime.handleNavigationAway();
});

test('an empty network-credential list is refused rather than tried without one', async () => {
  // No STUN means this phone cannot learn its own address, and no relay means
  // there is nothing to fall back to. The public server that used to stand in
  // for this told a third party every viewer address and could never have
  // completed a connection.
  const noIce = directCapableRuntime(module, { iceServers: [] });
  const result = await noIce.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: noIce.stream,
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.transport, 'whep');
  assert.equal(noIce.sockets.length, 0);
  await noIce.runtime.handleNavigationAway();
});

test('a build with no websocket asks nothing and goes straight to the cloud', async () => {
  const noSocket = directCapableRuntime(module, { withoutSocket: true });
  const result = await noSocket.runtime.startLiveSession({
    session,
    cameraId: 'camera-1',
    stream: noSocket.stream,
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.transport, 'whep');
  assert.equal(
    noSocket.calls.some((call) => call.url.includes('/api/mobile/v1/live/peer')),
    false,
  );
  await noSocket.runtime.handleNavigationAway();
});
