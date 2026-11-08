import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';
const contractsRequire = createRequire(new URL('../../../../libs/contracts/package.json', import.meta.url));
const runtime = loadServiceModule('mobileHistoricalRecordingRuntime.ts', { requireOverrides: { zod: contractsRequire('zod') } });
const uuid = '12345678-1234-4234-8234-123456789012';
const request = { cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'version-1', from: 0, to: 60000, idempotencyKey: uuid, acceptedCodecs: ['h264'] };
const session = { accessToken: 'fixture-human-token', tenantId: 'tenant', principalId: 'reader' };
const now = Math.floor(Date.now() / 1000) * 1000;
const command = { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'reader', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: uuid, cameraResourceId: 'canonical', cameraId: 'local-camera', sourceId: 'actual-source', sourceVersion: 'version-1', recorderId: 'recorder', channelId: 'channel' }, capabilityRevision: 1, sessionId: uuid, commandId: uuid, revision: 1, action: 'open', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000 };
const view = { sessionId: uuid, revision: 1, state: 'ready', cleanupPending: false, leaseExpiresAt: now + 30000, from: 0, to: 60000, cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'version-1', seek: true, pause: true, rates: [1, 2], sourceUtcMs: 5000, mediaPositionMs: 1234, command, access: { ticket: 'fixture-private-grant', expiresAt: new Date(now + 30000).toISOString() } };
const ok = data => ({ ok: true, data, meta: {} });
const flush = async () => { for (let index = 0; index < 30; index += 1) await Promise.resolve(); };
const latch = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function harness({ failDirect = false, waitDecoded } = {}) {
  const calls = []; const policies = []; const attached = []; const closed = [];
  const api = {
    openHistoricalRecording: async () => { calls.push(['open-owner']); return ok(view); },
    closeHistoricalRecording: async (...args) => { calls.push(['close-owner', ...args]); return ok({}); },
    getHistoricalRecordingSession: async () => ok(view),
    controlHistoricalRecording: async (_session, input) => ok({ ...view, revision: input.expectedRevision + 1, command: { ...command, action: input.action, revision: input.expectedRevision + 1 } }),
  };
  const adapterFactory = (policy, onStream) => {
    policies.push(policy); let track;
    const peer = {
      createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }), setLocalDescription: async () => undefined,
      setRemoteDescription: async () => track?.({ toURL: () => 'ephemeral-native-stream' }),
      subscribeToRemoteStream: callback => { track = callback; return () => { track = undefined; }; },
      waitForRenderableMedia: async () => { if (failDirect && policy === 'all') throw new Error('direct unavailable'); await waitDecoded?.(); },
      close: async () => { closed.push(policy); },
    };
    return { createPeerConnection: () => peer, videoPlayback: { attachRemoteStream: async stream => { attached.push(stream); onStream(stream.toURL()); }, detachRemoteStream: async () => onStream(undefined) } };
  };
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body); calls.push([url, body, init]);
    return new Response(JSON.stringify(url.endsWith('/ice') ? { expiresAt: now + 29000, iceServers: [{ urls: body.route === 'turn' ? ['turn:private.example'] : ['stun:private.example'] }] }
      : url.endsWith('/session') ? { accepted: true, sessionId: body.command.sessionId, commandId: body.command.commandId, revision: body.command.revision, route: body.route }
        : { answer: { type: 'answer', sdp: 'v=0\r\n' }, route: body.route }), { status: 200 });
  };
  const input = { api, session, request, signal: new AbortController().signal, baseUrl: 'https://staging.veyviz.com', fetchImpl, adapterFactory, onStream() {}, onView() {}, onReady() {}, onFailure() {} };
  return { input, calls, policies, attached, closed, api };
}
test('metadata codecs and access validation fail closed for unsupported modules, wrong source and mismatched expiry', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.nativeHistoricalCodecs(() => { throw new Error('not installed'); }))), []);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.nativeHistoricalCodecs(() => ({ RTCRtpSender: { getCapabilities: () => ({ codecs: [{ mimeType: 'video/H264' }] }) } })))), []);
  assert.deepEqual(JSON.parse(JSON.stringify(runtime.nativeHistoricalCodecs(() => ({ RTCRtpReceiver: { getCapabilities: () => ({ codecs: [{ mimeType: 'video/H264' }] }) } })))), ['h264']);
  assert.equal(runtime.readMobileHistoricalAccess(view, request).sourceUtcMs, 5000);
  assert.throws(() => runtime.readMobileHistoricalAccess({ ...view, sourceVersion: 'other-version' }, request));
  assert.throws(() => runtime.readMobileHistoricalAccess({ ...view, access: { ...view.access, expiresAt: new Date(now + 29000).toISOString() } }, request));
});
test('native history waits for decoded media, uses exact private historical envelope, and closes its owner on exit', async () => {
  const decoding = latch(), decoded = latch();
  const h = harness({ waitDecoded: () => { decoding.resolve(); return decoded.promise; } });
  let ready = false; h.input.onReady = () => { ready = true; };
  const controller = new AbortController(); h.input.signal = controller.signal;
  const pending = runtime.openMobileHistoricalRecording(h.input); await decoding.promise;
  assert.equal(ready, false); assert.equal(h.attached.length, 0); decoded.resolve(); const handle = await pending;
  assert.equal(ready, true); assert.equal(h.attached.length, 1);
  const offer = h.calls.find(call => String(call[0]).endsWith('/offer'));
  assert.equal(offer[1].command.ticketKind, 'recording_historical'); assert.equal(offer[1].access.expiresAt, command.expiresAt);
  assert.equal(h.calls.some(call => String(call[0]).includes('/live/') || String(call[0]).includes('/clip')), false);
  handle.close(); await flush(); assert.ok(h.calls.some(call => call[0] === 'close-owner')); assert.ok(h.closed.length);
});
test('a direct failure uses a new forced-relay TURN peer and never a cloud or Live fallback', async () => {
  const h = harness({ failDirect: true }); const handle = await runtime.openMobileHistoricalRecording(h.input);
  assert.deepEqual(h.policies, ['all', 'relay']); handle.close(); await flush();
});
test('late successful owner open after cancellation is released without creating a peer', async () => {
  const h = harness(); let finish;
  h.api.openHistoricalRecording = () => new Promise(resolve => { finish = resolve; });
  const controller = new AbortController(); h.input.signal = controller.signal;
  const pending = runtime.openMobileHistoricalRecording(h.input); controller.abort(); finish(ok(view));
  await assert.rejects(pending); await flush(); assert.equal(h.policies.length, 0); assert.ok(h.calls.some(call => call[0] === 'close-owner'));
});
test('typed mobile historical metadata ports retain canonical authenticated HTTP paths and never retry allocations', async () => {
  const { createMobileVeyvizApi } = loadServiceModule('veyvizPorts.ts'); const requests = [];
  const api = createMobileVeyvizApi({ baseUrl: 'https://staging.veyviz.com', fetchImpl: async (url, init) => { requests.push([url, init]); return new Response(JSON.stringify({ data: { sources: [] } }), { status: 200, headers: { 'content-type': 'application/json' } }); } });
  await api.getHistoricalRecordingSources(session, { cameraResourceId: 'canonical', from: 0, to: 60000 });
  await api.openHistoricalRecording(session, request);
  assert.equal(requests[0][0], 'https://staging.veyviz.com/api/recordings/historical/sources?cameraResourceId=canonical&from=0&to=60000');
  assert.equal(requests[1][0], 'https://staging.veyviz.com/api/recordings/historical/sessions');
  assert.deepEqual(JSON.parse(requests[1][1].body), request); assert.equal(requests.length, 2);
});
test('renew replaces only the viewer peer and waits for a newly decoded stream before closing its predecessor', async () => {
  let count = 0; const decodingReplacement = latch(), replacementDecoded = latch();
  const h = harness({ waitDecoded: async () => { if (++count === 2) { decodingReplacement.resolve(); await replacementDecoded.promise; } } });
  const handle = await runtime.openMobileHistoricalRecording(h.input);
  const renew = handle.control('renew'); await decodingReplacement.promise;
  assert.equal(h.policies.length, 2); assert.equal(h.closed.length, 0); assert.equal(h.attached.length, 1);
  assert.equal(h.calls.filter(call => call[0] === 'open-owner').length, 1);
  const offers = h.calls.filter(call => String(call[0]).endsWith('/offer'));
  assert.equal(offers[1][1].command.action, 'renew'); assert.equal(offers[1][1].command.revision, 2);
  replacementDecoded.resolve(); await renew; assert.equal(h.attached.length, 2); assert.equal(h.closed.length, 1); handle.close(); await flush();
});
test('normal authoritative range completion is not a source or decoder failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(); let ended = 0; let failed = 0;
  h.api.getHistoricalRecordingSession = async () => ok({ ...view, state: 'closed', reason: 'end_of_range' });
  h.input.onEnded = () => { ended += 1; }; h.input.onFailure = () => { failed += 1; };
  const handle = await runtime.openMobileHistoricalRecording(h.input);
  t.mock.timers.tick(2000); await flush(); assert.equal(ended, 1); assert.equal(failed, 0); handle.close(); await flush();
});
test('actual opened/pause/seek ACK CAS revisions can advance independently from command revisions', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(); let acknowledged = { ...view, revision: 2 }; const expected = []; let failed = false; const seen = [];
  h.api.getHistoricalRecordingSession = async () => ok(acknowledged);
  h.api.controlHistoricalRecording = async (_session, input) => {
    expected.push(input.expectedRevision);
    acknowledged = { ...view, revision: input.expectedRevision + 2,
      command: { ...command, action: input.action, revision: input.expectedRevision + 1, ...(input.action === 'seek' ? { targetUtcMs: input.targetUtcMs } : {}) },
      ...(input.action === 'seek' ? { sourceUtcMs: input.targetUtcMs, mediaPositionMs: 0 } : {}),
    }; return ok(acknowledged);
  };
  h.input.onFailure = () => { failed = true; }; h.input.onView = value => seen.push(value);
  const handle = await runtime.openMobileHistoricalRecording(h.input);
  t.mock.timers.tick(2000); await flush(); assert.equal(seen.at(-1).revision, 2);
  await handle.control('pause'); t.mock.timers.tick(2000); await flush();
  await handle.control('seek', 15000); t.mock.timers.tick(2000); await flush();
  assert.deepEqual(expected, [2, 4]); assert.equal(seen.at(-1).revision, 6); assert.equal(seen.at(-1).sourceUtcMs, 15000); assert.equal(failed, false);
  handle.close(); await flush();
});
