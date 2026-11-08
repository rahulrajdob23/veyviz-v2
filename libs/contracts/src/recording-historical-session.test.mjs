import test from 'node:test';
import assert from 'node:assert/strict';
import { HistoricalOpenRequestSchema, HistoricalSourceCapabilitySchema, HistoricalSourceProofSchema, HistoricalSourcePollSchema, HistoricalControlGrantSchema, HistoricalReaderAcknowledgementSchema, HistoricalTransportVerificationRequestSchema, HistoricalTransportResultDocumentSchema, assertHistoricalCapability, historicalAudience, HistoricalFrameClockSchema, HistoricalTransportVerificationReplySchema, historicalFrameClockEngineRecognized, historicalPresentedFrameUtc } from '../dist/recording-historical-session.js';

const sessionId = '00000000-0000-4000-8000-000000000001';
const commandId = '00000000-0000-4000-8000-000000000002';
const binding = { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: sessionId, cameraResourceId: 'camera', cameraId: 'channel-camera', sourceId: 'nvr-source', sourceVersion: 'v1', recorderId: 'nvr', channelId: '101' };
const capability = () => HistoricalSourceCapabilitySchema.parse({ protocol: 'recording-historical-v1', binding, buildId: 'build', revision: 1, observedAt: 1000, expiresAt: 10000, available: true, from: 0, to: 100000, maxRangeMs: 100000, maxSessions: 1, seek: true, pause: true, maxPauseMs: 30000, rates: [1, 2], codecs: ['h264'], routes: ['direct', 'turn'], livePriority: true });
const request = () => HistoricalOpenRequestSchema.parse({ cameraResourceId: 'camera', sourceId: 'nvr-source', sourceVersion: 'v1', from: 0, to: 10000, idempotencyKey: sessionId, acceptedCodecs: ['h264'] });
const grant = () => ({ protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'user', binding, capabilityRevision: 1, sessionId, commandId, revision: 1, action: 'open', from: 0, to: 10000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: 1000, expiresAt: 31000, leaseExpiresAt: 31000 });

test('historical sessions bind source/time and a distinct audience without browser recorder locators', () => {
  assert.equal(assertHistoricalCapability(capability(), request(), 'tenant', 2000), 'h264');
  assert.equal(historicalAudience(binding), 'veyviz-recording-historical:tenant:connector');
  for (const extra of [{ rtspUrl: 'rtsp://private' }, { tenantId: 'other' }, { recorderId: 'other' }, { channelId: 'other' }]) assert.equal(HistoricalOpenRequestSchema.safeParse({ ...request(), ...extra }).success, false);
  assert.equal(HistoricalSourceCapabilitySchema.safeParse({ ...capability(), viewerPeer: true }).success, false);
});

test('old/live, stale, wrong scope/version/range, missing TURN and incompatible codecs never negotiate historical playback', () => {
  assert.equal(HistoricalSourceCapabilitySchema.safeParse({ version: 2, variants: ['sd'], ready: true }).success, false);
  for (const [cap, input, tenant, now] of [
    [capability(), request(), 'other', 2000],
    [capability(), { ...request(), sourceVersion: 'v2' }, 'tenant', 2000],
    [capability(), { ...request(), cameraResourceId: 'other' }, 'tenant', 2000],
    [capability(), request(), 'tenant', 10000],
    [capability(), request(), 'tenant', 999],
    [capability(), { ...request(), to: 100001 }, 'tenant', 2000],
    [{ ...capability(), routes: ['direct'] }, request(), 'tenant', 2000],
    [capability(), { ...request(), acceptedCodecs: ['vp9'] }, 'tenant', 2000],
  ]) assert.throws(() => assertHistoricalCapability(cap, input, tenant, now));
});

test('control assertions cannot become Live tickets, broaden source/time, carry credentials or outlive thirty seconds', () => {
  assert.deepEqual(HistoricalControlGrantSchema.parse(grant()), grant());
  for (const change of [{ ticketKind: 'viewer_peer' }, { principalType: 'client' }, { expiresAt: 31001 }, { leaseExpiresAt: 31001 }, { transportPolicy: 'cloud_fallback' }, { from: 10000, to: 0 }, { rtspPassword: 'never' }]) assert.equal(HistoricalControlGrantSchema.safeParse({ ...grant(), ...change }).success, false);
  assert.equal(HistoricalControlGrantSchema.safeParse({ ...grant(), action: 'seek', targetUtcMs: 10000 }).success, false);
  assert.equal(HistoricalControlGrantSchema.safeParse({ ...grant(), action: 'seek', targetUtcMs: 0 }).success, true);
});

test('source acknowledgements distinguish real position acceptance from confirmed cleanup', () => {
  const ack = { sessionId, commandId, revision: 1, binding, state: 'opened', readerClosed: false, sourceUtcMs: 0, mediaPositionMs: 0 };
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse(ack).success, true);
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse({ ...ack, sourceUtcMs: undefined }).success, false);
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse({ ...ack, state: 'closed', readerClosed: false }).success, false);
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse({ ...ack, state: 'closed', readerClosed: true }).success, true);
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse({ ...ack, state: 'closed', readerClosed: true, reason: 'end_of_range' }).success, true);
});

test('enrolled source proofs bind a bounded purpose, tenant, connector and exact signed document', () => {
  const document = HistoricalSourcePollSchema.parse({ tenantId: 'tenant', connectorId: 'connector' });
  const proof = { kind: 'poll', tenantId: 'tenant', connectorId: 'connector', issuedAt: 1000, expiresAt: 31000, nonce: sessionId, document };
  assert.deepEqual(HistoricalSourceProofSchema.parse(proof), proof);
  for (const patch of [{ kind: 'viewer_peer' }, { nonce: 'reusable' }, { expiresAt: 31001 }, { expiresAt: 1000 }, { privateKey: 'never' }]) assert.equal(HistoricalSourceProofSchema.safeParse({ ...proof, ...patch }).success, false);
  assert.equal(HistoricalSourcePollSchema.safeParse({ ...document, rtspUrl: 'rtsp://private' }).success, false);
});

test('transport proof verification binds a strict complete source result and does not allow a raw SDP in its signed digest document', () => {
  const fields = { sessionId, commandId, revision: 1, binding, state: 'opened', readerClosed: false, reason: 'none',
    sourceUtcMs: 0, mediaPositionMs: 0, error: '', route: 'direct', tenantId: binding.tenantId, agentId: binding.agentId, cameraId: binding.cameraId };
  const result = { ...fields, sdp: 'v=0\r\ns=answer\r\n', answerType: 'answer', sourceProof: 'source-signed-proof' };
  const request = { operation: 'offer', command: grant(), route: 'direct', offerSdp: 'v=0\r\ns=offer\r\n', result };
  assert.equal(HistoricalTransportVerificationRequestSchema.safeParse(request).success, true);
  for (const patch of [{ offerSdp: undefined }, { result: { ...result, sourceProof: undefined } }, { result: { ...result, answerType: 'offer' } }, { principalType: 'device' }, { rtspUrl: 'rtsp://private' }]) {
    assert.equal(HistoricalTransportVerificationRequestSchema.safeParse({ ...request, ...patch }).success, false);
  }
  const document = { ...fields, operation: 'offer', offerSdpSha256: '0'.repeat(64), answerSdpSha256: '1'.repeat(64), answerType: 'answer' };
  assert.equal(HistoricalTransportResultDocumentSchema.safeParse(document).success, true);
  assert.equal(HistoricalTransportResultDocumentSchema.safeParse({ ...document, sdp: result.sdp }).success, false);
  assert.equal(HistoricalSourceProofSchema.safeParse({ kind: 'transport-result', tenantId: binding.tenantId, connectorId: binding.connectorId, issuedAt: 1000, expiresAt: 31000, nonce: sessionId, document }).success, true);
});

const frameClock = () => ({ protocol: 'rtp-capture-utc-v1', epochId: sessionId, clockRate: 90000,
  sourceRtpAnchor: 200, outputRtpAnchor: 0xfffffff0, captureUtcAnchorMs: 1000, captureToUtcMs: 2000, maxDeltaTicks: 90000,
  sourceBuildId: 'historical-' + 'a'.repeat(64), route: 'direct', engine: { name: 'mediamtx', version: '1.18.1',
    sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a',
    configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' } });
test('presented RTP maps through a bounded source epoch, including unsigned wrap, with no wall clock', () => {
  const map = frameClock(), window = { from: 1000, to: 3000 };
  assert.equal(historicalFrameClockEngineRecognized(map), true);
  assert.equal(historicalPresentedFrameUtc(map, map.outputRtpAnchor, window), 1000);
  assert.equal(historicalPresentedFrameUtc(map, (map.outputRtpAnchor + 900) % 0x100000000, window), 1010);
  for (const rtp of [map.outputRtpAnchor - 1, (map.outputRtpAnchor + 90000) % 0x100000000, -1, 0x100000000, 0.5, undefined])
    assert.equal(historicalPresentedFrameUtc(map, rtp, window), null);
  assert.equal(historicalPresentedFrameUtc(map, map.outputRtpAnchor, { from: 1001, to: 3000 }), null);
  assert.equal(historicalPresentedFrameUtc(map, map.outputRtpAnchor, { from: 1000, to: 1999 }), null);
});
test('frame clock rejects inferred durations, unknown engine/profile and extra source locators', () => {
  const map = frameClock();
  for (const patch of [{ maxDeltaTicks: 89999 }, { captureToUtcMs: 1000 }, { sourceRtpAnchor: -1 }, { outputRtpAnchor: 0x100000000 },
    { maxDeltaTicks: 324000001 }, { sourceBuildId: 'old-build' }, { rtspUrl: 'rtsp://private' }])
    assert.equal(HistoricalFrameClockSchema.safeParse({ ...map, ...patch }).success, false);
  for (const change of [{ sha256: '0'.repeat(64) }, { version: '1.18.2' }, { configSha256: '0'.repeat(64) }]) {
    const unknown = { ...map, engine: { ...map.engine, ...change } };
    assert.equal(historicalFrameClockEngineRecognized(unknown), false);
    assert.equal(historicalPresentedFrameUtc(unknown, map.outputRtpAnchor, { from: 0, to: 3000 }), null);
  }
  assert.equal(historicalFrameClockEngineRecognized({ ...map, route: 'turn' }), false);
});
test('owner receipt accepts an optional strict frame clock without changing legacy acknowledgement or session shapes', () => {
  const reply = { accepted: true, sessionId, commandId, revision: 1, route: 'direct', operation: 'offer' };
  assert.deepEqual(HistoricalTransportVerificationReplySchema.parse(reply), reply);
  assert.deepEqual(HistoricalTransportVerificationReplySchema.parse({ ...reply, frameClock: frameClock() }).frameClock, frameClock());
  const ack = { sessionId, commandId, revision: 1, binding, state: 'opened', readerClosed: false, sourceUtcMs: 1000, mediaPositionMs: 1000 };
  assert.equal(HistoricalReaderAcknowledgementSchema.safeParse({ ...ack, frameClock: frameClock() }).success, false);
});
