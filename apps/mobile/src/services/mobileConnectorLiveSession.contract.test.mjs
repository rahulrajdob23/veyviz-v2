import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

// The module under test is compiled into its own vm realm, so its objects do not
// share this file's prototypes and deepStrictEqual refuses them on identity
// alone. Compared by value instead, exactly as every other mobile contract test
// here does.
const sameValue = (actual, expected, message) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

const currentDir = path.dirname(fileURLToPath(import.meta.url));

// Loaded per test so the module-level "this camera just failed" memory starts
// empty every time; a shared one would make the cooldown test depend on order.
const load = () => loadServiceModule('mobileConnectorLiveSession.ts');

const BASE_URL = 'https://hub.veyviz.com';
const ROOM = 'connector:kgf-studio:resource-1';
const TARGET = { resourceId: 'resource-1', agentId: 'agent-1', cameraId: 'camera-1' };
const SIGNALING_URL = 'wss://hub.veyviz.com/ws/live';

function peerAnswer(overrides = {}) {
  return {
    data: {
      resourceId: 'resource-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      connector: { available: true, room: ROOM, signalingUrl: SIGNALING_URL },
      iceServers: [
        {
          urls: ['stun:turn.veyviz.com:3478', 'turns:turn.veyviz.com:5349'],
          username: 'ephemeral-user',
          credential: 'ephemeral-credential',
        },
      ],
      turnCredentialExpiresAt: 1_760_000_000,
      relay: { maxDurationMs: 300_000 },
      ...overrides,
    },
    meta: { generatedAt: '2026-08-04T00:00:00.000Z' },
  };
}

test('asks the mobile live boundary which peer a camera plays from', async () => {
  const { fetchLivePeer } = load();
  const calls = [];
  const result = await fetchLivePeer({
    baseUrl: BASE_URL,
    accessToken: 'access-secret',
    camera: { cameraId: 'camera-1', agentId: 'agent-1', resourceId: 'resource-1' },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return Response.json(peerAnswer());
    },
  });

  assert.equal(result.ok, true);
  sameValue(result.peer.connector, {
    target: TARGET,
    available: true,
    room: ROOM,
    signalingUrl: SIGNALING_URL,
  });
  assert.equal(result.peer.iceServers.length, 1);
  const asked = new URL(calls[0].url);
  assert.equal(asked.origin + asked.pathname, 'https://hub.veyviz.com/api/mobile/v1/live/peer');
  assert.equal(asked.searchParams.get('cameraId'), 'camera-1');
  assert.equal(asked.searchParams.get('agentId'), 'agent-1');
  assert.equal(asked.searchParams.get('resourceId'), 'resource-1');
  assert.equal(calls[0].init.headers.authorization, 'Bearer access-secret');
  assert.equal(calls[0].init.headers['cache-control'], 'no-store');
});

test('anything unexpected on the wire becomes "no connector", never a thrown error', async () => {
  const { fetchLivePeer } = load();
  const bodies = [
    null,
    {},
    { data: null },
    { data: { connector: null } },
    { data: { connector: { available: true } } },
    { data: { connector: { available: true, room: ROOM } } },
    { data: { connector: { available: true, room: '', signalingUrl: SIGNALING_URL } } },
    // Plaintext signalling would carry the ticket that authorises this
    // introduction over an open network.
    { data: { connector: { available: true, room: ROOM, signalingUrl: 'ws://hub/live' } } },
    { data: { connector: { available: true, room: ROOM, signalingUrl: 'not-a-url' } } },
    { data: { connector: 'yes' } },
    { data: { connector: { available: 'true', room: ROOM, signalingUrl: SIGNALING_URL } } },
  ];

  for (const body of bodies) {
    const result = await fetchLivePeer({
      baseUrl: BASE_URL,
      accessToken: 'access-secret',
      camera: { cameraId: 'camera-1' },
      fetchImpl: async () => Response.json(body),
    });
    assert.equal(result.ok, true, JSON.stringify(body));
    assert.equal(result.peer.connector.available, false, JSON.stringify(body));
    assert.equal(typeof result.peer.connector.reason, 'string');
  }
});

test('carries the reason the server gave for a camera having no connector', async () => {
  const { fetchLivePeer } = load();
  for (const reason of [
    'connector_not_reporting',
    'connector_listener_not_running',
    'connector_room_id_unsupported',
    'signaling_not_configured',
  ]) {
    const result = await fetchLivePeer({
      baseUrl: BASE_URL,
      accessToken: 'access-secret',
      camera: { cameraId: 'camera-1' },
      fetchImpl: async () => Response.json(peerAnswer({ connector: { available: false, reason } })),
    });
    assert.equal(result.ok, true);
    sameValue(result.peer.connector, { available: false, reason });
  }
});

test('a relay-credential outage is kept apart from a site that simply has no box', async () => {
  const { fetchLivePeer } = load();
  const outage = await fetchLivePeer({
    baseUrl: BASE_URL,
    accessToken: 'access-secret',
    camera: { cameraId: 'camera-1' },
    fetchImpl: async () => new Response('', { status: 503 }),
  });
  sameValue(outage, { ok: false, reason: 'relay_credentials_unconfigured' });

  // An older server that has never heard of this endpoint is not an outage and
  // must not be reported as one.
  const missing = await fetchLivePeer({
    baseUrl: BASE_URL,
    accessToken: 'access-secret',
    camera: { cameraId: 'camera-1' },
    fetchImpl: async () => new Response('', { status: 404 }),
  });
  assert.equal(missing.ok, false);
  assert.notEqual(missing.reason, 'relay_credentials_unconfigured');

  const unreachable = await fetchLivePeer({
    baseUrl: BASE_URL,
    accessToken: 'access-secret',
    camera: { cameraId: 'camera-1' },
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(unreachable.ok, false);
});

test('an unusable ICE list stays empty rather than gaining a public server', async () => {
  const { fetchLivePeer } = load();
  for (const iceServers of [undefined, null, [], 'stun:stun.l.google.com:19302', [{}], [null]]) {
    const result = await fetchLivePeer({
      baseUrl: BASE_URL,
      accessToken: 'access-secret',
      camera: { cameraId: 'camera-1' },
      fetchImpl: async () => Response.json(peerAnswer({ iceServers })),
    });
    assert.equal(result.ok, true);
    assert.equal(result.peer.iceServers.length, 0);
  }
});

test('no live path in this app carries a hard-coded STUN or TURN address', () => {
  // The browser shipped a public STUN fallback: it told a third party every
  // viewer's IP address and could never have completed a connection, because it
  // carried no relay. It was deleted from apps/web deliberately and must not
  // reappear here. Every address comes from the server's own answer.
  for (const file of [
    'mobileConnectorLiveSession.ts',
    'mobileWhepSessionRuntime.ts',
    'mobileNativeMediaAdapter.ts',
    'mobileReactNativeWebRtcAdapter.ts',
  ]) {
    const source = fs.readFileSync(path.join(currentDir, file), 'utf8');
    assert.doesNotMatch(source, /google/i, file);
    assert.doesNotMatch(
      source,
      /(?:stun|turns?):\/\/|(?:stun|turns?):[a-z0-9.-]+\.[a-z]{2,}/i,
      file,
    );
  }
});

function connectorHarness(options = {}) {
  const participants = options.participants ?? [{ id: 'agent-1', role: 'agent', meta: {} }];
  const sent = [];
  const sockets = [];
  let socket;

  const deliver = (message) =>
    setTimeout(() => socket?.onmessage?.({ data: JSON.stringify(message) }), 0);

  const createSocket = (url, protocols) => {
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
        sent.push(message);
        if (message.type === 'join') {
          if (options.refuseJoin) {
            deliver({ type: 'error', payload: { reason: options.refuseJoin } });
            return;
          }
          if (options.silentRoom) return;
          deliver({
            type: 'joined',
            payload: { room: message.payload.room, id: 'viewer-1', role: 'viewer', participants },
          });
        }
        if (message.type === 'signal' && message.payload?.data?.type === 'offer') {
          if (options.lateCandidate) {
            deliver({
              type: 'signal',
              payload: {
                room: message.payload.room,
                from: message.payload.targetId,
                data: { type: 'candidate', candidate: { candidate: 'a=candidate:late' } },
              },
            });
          }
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

  const candidates = [];
  let remoteDescription;
  const peer = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\noffer\r\n' }),
    setLocalDescription: async () => {},
    getLocalDescription: () => ({
      type: 'offer',
      sdp: 'v=0\r\noffer\r\na=candidate:gathered\r\n',
    }),
    waitForIceGatheringComplete: async () => {},
    setRemoteDescription: async (description) => {
      remoteDescription = description;
    },
    addIceCandidate: async (candidate) => {
      candidates.push(candidate);
    },
    close: () => {},
  };

  const ticketCalls = [];
  const fetchImpl = async (url, init) => {
    ticketCalls.push({ url: String(url), init });
    if (options.ticketStatus) return new Response('', { status: options.ticketStatus });
    return Response.json({ ticket: options.ticket ?? 'ws-ticket-value', expiresInMs: 60_000 });
  };

  return {
    sent,
    sockets,
    candidates,
    ticketCalls,
    peer,
    fetchImpl,
    createSocket,
    remote: () => remoteDescription,
    open: (module, overrides = {}) =>
      module.openConnectorSession({
        baseUrl: BASE_URL,
        accessToken: 'access-secret',
        connector: { available: true, room: ROOM, signalingUrl: SIGNALING_URL, target: TARGET },
        cameraId: 'camera-1',
        peer,
        fetchImpl,
        createSocket,
        timeoutMs: 500,
        ...overrides,
      }),
  };
}

test('joins the room the server named, as a connector introduction for that camera', async () => {
  const module = load();
  const harness = connectorHarness();
  const result = await harness.open(module);

  assert.equal(result.ok, true);
  assert.equal(harness.sockets[0].url, SIGNALING_URL);
  // The ticket rides as a subprotocol. Signalling refuses a URL carrying a
  // token, and a URL is the one part of a request every proxy writes down.
  sameValue(harness.sockets[0].protocols, ['ticket.ws-ticket-value']);
  assert.doesNotMatch(harness.sockets[0].url, /ticket|token/i);
  assert.equal(harness.ticketCalls[0].url, 'https://hub.veyviz.com/signaling/ws-ticket');
  assert.equal(harness.ticketCalls[0].init.headers.authorization, 'Bearer access-secret');
  sameValue(JSON.parse(harness.ticketCalls[0].init.body).target, TARGET);

  const join = harness.sent.find((message) => message.type === 'join');
  sameValue(join.payload, {
    room: ROOM,
    role: 'viewer',
    // Signalling authorises on the room name AND on peerType, and refuses a join
    // whose room and cameraId disagree. Dropping either turns every
    // introduction into a refusal.
    peerType: 'connector',
    cameraId: 'resource-1',
  });

  const offer = harness.sent.find((message) => message.type === 'signal');
  assert.equal(offer.payload.targetId, 'agent-1');
  assert.equal(offer.payload.room, ROOM);
  assert.equal(offer.payload.data.type, 'offer');
  // Candidates travel inside the offer: the shared peer adapter has no outbound
  // candidate channel, so an offer sent before gathering finishes would arrive
  // with no way for the connector to reach this phone.
  assert.match(offer.payload.data.sdp, /candidate:gathered/);
  assert.equal(harness.remote().type, 'answer');
  result.handle.close();
});

test('offers to the connector, never to another phone watching the same camera', async () => {
  const module = load();
  const harness = connectorHarness({
    participants: [
      { id: 'viewer-2', role: 'viewer', meta: {} },
      { id: 'someone-else', role: 'unknown', meta: {} },
      { id: 'agent-9', role: 'agent', meta: {} },
    ],
  });
  const result = await harness.open(module);

  assert.equal(result.ok, true);
  const offers = harness.sent.filter((message) => message.type === 'signal');
  assert.equal(offers.length, 1);
  assert.equal(offers[0].payload.targetId, 'agent-9');
  result.handle.close();
});

test('takes a candidate the connector sends after its answer', async () => {
  const module = load();
  const harness = connectorHarness({ lateCandidate: true });
  const result = await harness.open(module);
  assert.equal(result.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  sameValue(harness.candidates, [{ candidate: 'a=candidate:late' }]);
  result.handle.close();
});

test('ignores signalling traffic that did not come from the peer we offered to', async () => {
  const module = load();
  const harness = connectorHarness({ silentRoom: true });
  const pending = harness.open(module, { timeoutMs: 120 });
  setTimeout(() => {
    harness.sockets[0]?.onmessage?.({
      data: JSON.stringify({
        type: 'signal',
        payload: { room: ROOM, from: 'stranger', data: { type: 'answer', sdp: 'v=0\r\nfake\r\n' } },
      }),
    });
  }, 10);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(harness.remote(), undefined);
});

test('a refusal from signalling ends the attempt and closes the socket', async () => {
  const module = load();
  const harness = connectorHarness({ refuseJoin: 'permission_denied' });
  const result = await harness.open(module);
  assert.equal(result.ok, false);
  assert.match(result.reason, /permission_denied/);
  assert.equal(harness.sockets[0].closed, 1);
});

test('gives up when no connector ever joins the room', async () => {
  const module = load();
  const harness = connectorHarness({ silentRoom: true });
  const result = await harness.open(module, { timeoutMs: 60 });
  sameValue(result, { ok: false, reason: 'connector_timeout' });
  assert.equal(harness.sockets[0].closed, 1);
});

test('no ticket means no socket is ever opened', async () => {
  const module = load();
  const harness = connectorHarness({ ticketStatus: 401 });
  const result = await harness.open(module);
  assert.equal(result.ok, false);
  assert.match(result.reason, /ws_ticket_status_401/);
  assert.equal(harness.sockets.length, 0);
});

test('a ticket that could not ride as a subprotocol is refused before the handshake', async () => {
  const module = load();
  const harness = connectorHarness({ ticket: 'has a space' });
  const result = await harness.open(module);
  sameValue(result, { ok: false, reason: 'ws_ticket_unreadable' });
  assert.equal(harness.sockets.length, 0);
});

test('a camera whose connector just failed stays on the cloud for a while', () => {
  const module = load();
  const now = 1_000_000;
  assert.equal(module.connectorAttemptRecentlyFailed('camera-1', now), false);
  module.recordConnectorAttemptFailure('camera-1', now);
  assert.equal(module.connectorAttemptRecentlyFailed('camera-1', now + 1_000), true);
  // Another camera on the same site is unaffected: one box being unreachable is
  // not evidence about the next one.
  assert.equal(module.connectorAttemptRecentlyFailed('camera-2', now + 1_000), false);
  assert.equal(
    module.connectorAttemptRecentlyFailed('camera-1', now + module.CONNECTOR_RETRY_COOLDOWN_MS + 1),
    false,
  );
});
