/** @jest-environment jsdom */
import { openHistoricalPeer, parseHistoricalAccess, browserHistoricalCodecs } from './historical-client';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { presentConnectorFrame } from '@/lib/live/connector-peer';
import type { HistoricalFrameClock, HistoricalOpenRequest } from '@veyviz/contracts/dist/recording-historical-session';
jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
jest.mock('@/lib/live/connector-peer', () => ({ presentConnectorFrame: jest.fn() }));
const uuid = '12345678-1234-4234-8234-123456789012';
const request: HistoricalOpenRequest = { cameraResourceId: 'canonical', sourceId: 'recorder-source', sourceVersion: 'version-1', from: 0, to: 60000, idempotencyKey: uuid, acceptedCodecs: ['h264'] };
const now = 1000000;
const grant = { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'reader', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: uuid, cameraResourceId: 'canonical', cameraId: 'local-camera', sourceId: 'recorder-source', sourceVersion: 'version-1', recorderId: 'recorder', channelId: 'channel' }, capabilityRevision: 1, sessionId: uuid, commandId: uuid, revision: 1, action: 'open', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000 };
const view = (action = 'open', revision = 1, control: { targetUtcMs?: number; rate?: number } = {}) => ({ sessionId: uuid, revision, state: 'ready', cleanupPending: false, leaseExpiresAt: now + 30000, from: 0, to: 60000, sourceId: request.sourceId, sourceVersion: request.sourceVersion, cameraResourceId: request.cameraResourceId, seek: true, pause: true, rates: [1, 2], sourceUtcMs: 5000, mediaPositionMs: 5000, command: { ...grant, action, revision, ...(action === 'seek' ? { targetUtcMs: control.targetUtcMs } : {}), ...(action === 'rate' ? { rate: control.rate } : {}) }, access: { ticket: 'private-signed-grant', expiresAt: new Date(now + 30000).toISOString() } });
const configs: RTCConfiguration[] = [];
const peers: Peer[] = [];
class Track extends EventTarget { kind = 'video'; readyState = 'live'; stop = jest.fn(); }
class Stream extends EventTarget { track = new Track(); getTracks() { return [this.track]; } getVideoTracks() { return [this.track]; } }
class Peer {
  constructor(config: RTCConfiguration) { configs.push(config); peers.push(this); }
  iceGatheringState = 'complete'; connectionState = 'connected'; localDescription = { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 00:11\r\n' };
  remoteDescription: { type: string; sdp: string } | null = null;
  receiver: { track: Track } | null = null;
  ontrack: ((event: { streams: Stream[]; track: Track; receiver: { track: Track } }) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  getReceivers() { return this.receiver ? [this.receiver] : []; }
  close = jest.fn(); addTransceiver = jest.fn();
  createOffer = async () => this.localDescription;
  setLocalDescription = async () => undefined;
  setRemoteDescription = async (answer: { type: string; sdp: string }) => { this.remoteDescription = answer; const stream = new Stream(); this.receiver = { track: stream.track }; this.ontrack?.({ streams: [stream], track: stream.track, receiver: this.receiver }); };
}
beforeEach(() => {
  configs.length = 0; peers.length = 0; jest.spyOn(Date, 'now').mockReturnValue(now);
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  Object.defineProperty(globalThis, 'RTCPeerConnection', { configurable: true, value: Peer });
  Object.defineProperty(globalThis, 'MediaStream', { configurable: true, value: Stream });
  jest.mocked(presentConnectorFrame).mockResolvedValue(undefined);
  jest.mocked(authenticatedFetch).mockImplementation(async (_scope, path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const data = String(path).endsWith('/sessions') ? { data: view() }
      : String(path).endsWith('/ice') ? { expiresAt: now + 29000, iceServers: [{ urls: body.route === 'turn' ? 'turn:private.example' : 'stun:private.example' }] }
        : String(path).endsWith('/offer') ? { answer: { type: 'answer', sdp: 'v=0\r\n' }, route: body.route }
          : String(path).endsWith('/control') ? { data: view(body.action, body.expectedRevision + 1, body) }
            : String(path).endsWith('/session') ? { accepted: true, sessionId: uuid, commandId: uuid, revision: body.command.revision, route: body.route }
              : { data: view() };
    return { ok: true, json: async () => data } as Response;
  });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); jest.resetAllMocks(); });
const flush = async () => { for (let index = 0; index < 30; index += 1) await Promise.resolve(); };

it('rejects cross-source/revision/expiry access and reports unsupported codecs honestly', () => {
  expect(parseHistoricalAccess(view(), request).sourceUtcMs).toBe(5000);
  for (const payload of [{ ...view(), sourceId: 'live-source' }, { ...view(), access: { ticket: 'x', expiresAt: new Date(now + 29000).toISOString() } }, { ...view(), command: { ...grant, revision: 2 } }]) expect(() => parseHistoricalAccess(payload, request)).toThrow();
  Object.defineProperty(globalThis, 'RTCRtpReceiver', { configurable: true, value: undefined });
  expect(browserHistoricalCodecs()).toEqual([]);
});
it('opens only a historical peer, waits for an actual displayed frame, controls the same source and tears it down', async () => {
  let show: () => void = () => undefined;
  jest.mocked(presentConnectorFrame).mockImplementation(() => new Promise(resolve => { show = resolve; }));
  const controller = new AbortController(); const ready = jest.fn(); const onView = jest.fn();
  const pending = openHistoricalPeer({ scope: 'scope', request, signal: controller.signal, video: document.createElement('video'), onReady: ready, onView, onFailure: jest.fn() });
  await flush(); expect(ready).not.toHaveBeenCalled(); show(); const runtime = await pending;
  expect(ready).toHaveBeenCalledTimes(1); expect(onView.mock.calls[0][0].sourceUtcMs).toBe(5000);
  await runtime.control('pause');
  const paths = jest.mocked(authenticatedFetch).mock.calls.map(call => String(call[1]));
  expect(paths.some(path => path.includes('/live/'))).toBe(false);
  const offer = jest.mocked(authenticatedFetch).mock.calls.find(call => String(call[1]).endsWith('/offer'))!;
  expect(JSON.parse(String(offer[2]!.body))).toMatchObject({ command: { ticketKind: 'recording_historical', binding: { sourceId: 'recorder-source' } }, access: { expiresAt: now + 30000 }, route: 'direct' });
  controller.abort(); await flush(); expect(paths.some(path => path.includes('/media/'))).toBe(false);
  expect(jest.mocked(authenticatedFetch).mock.calls.some(call => String(call[1]).endsWith(`/sessions/${uuid}/close`))).toBe(true);
});
it('retries direct failure only through owner-issued TURN with relay enforced, never a Live/file fallback', async () => {
  const implementation = jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation(async (...args) => String(args[1]).endsWith('/offer') && JSON.parse(String(args[2]!.body)).route === 'direct' ? { ok: false } as Response : implementation(...args));
  const runtime = await openHistoricalPeer({ scope: 'scope', request, signal: new AbortController().signal, video: document.createElement('video'), onReady: jest.fn(), onView: jest.fn(), onFailure: jest.fn() });
  expect(configs.map(config => config.iceTransportPolicy)).toEqual(['all', 'relay']); runtime.close(); await flush();
});
it('closes a late successful open after selection abort without creating a peer', async () => {
  let finish: (response: Response) => void = () => undefined;
  const implementation = jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation((...args) => String(args[1]).endsWith('/sessions') ? new Promise(resolve => { finish = resolve; }) : implementation(...args));
  const controller = new AbortController();
  const pending = openHistoricalPeer({ scope: 'scope', request, signal: controller.signal, video: document.createElement('video'), onReady: jest.fn(), onView: jest.fn(), onFailure: jest.fn() });
  controller.abort(); finish({ ok: true, json: async () => ({ data: view() }) } as Response);
  await expect(pending).rejects.toThrow(); await flush(); expect(configs).toHaveLength(0);
  expect(jest.mocked(authenticatedFetch).mock.calls.some(call => String(call[1]).endsWith('/close'))).toBe(true);
});
it('rotates a renewed peer with fresh ICE and preserves the old display until the new peer proves a frame', async () => {
  let display: () => void = () => undefined;
  jest.mocked(presentConnectorFrame).mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise(resolve => { display = resolve; }));
  const onReady = jest.fn();
  const runtime = await openHistoricalPeer({ scope: 'scope', request, signal: new AbortController().signal, video: document.createElement('video'), onReady, onView: jest.fn(), onFailure: jest.fn() });
  const renew = runtime.control('renew'); await flush();
  expect(configs).toHaveLength(2); expect(peers[0].close).not.toHaveBeenCalled(); expect(onReady).toHaveBeenCalledTimes(1);
  expect(jest.mocked(authenticatedFetch).mock.calls.filter(call => String(call[1]).endsWith('/sessions'))).toHaveLength(1);
  const offers = jest.mocked(authenticatedFetch).mock.calls.filter(call => String(call[1]).endsWith('/offer'));
  expect(JSON.parse(String(offers[1][2]!.body))).toMatchObject({ command: { action: 'renew', revision: 2 } });
  display(); await renew; expect(peers[0].close).toHaveBeenCalled(); expect(onReady).toHaveBeenCalledTimes(2);
  runtime.close(); await flush();
});
it('reports authoritative end-of-range separately from failure and releases the source', async () => {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance'] });
  const implementation = jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation(async (...args) => String(args[1]).endsWith(`/sessions/${uuid}`)
    ? { ok: true, json: async () => ({ data: { ...view(), state: 'closed', reason: 'end_of_range' } }) } as Response : implementation(...args));
  const ended = jest.fn(); const failed = jest.fn();
  const runtime = await openHistoricalPeer({ scope: 'scope', request, signal: new AbortController().signal, video: document.createElement('video'), onReady: jest.fn(), onView: jest.fn(), onFailure: failed, onEnded: ended });
  jest.advanceTimersByTime(2000); await flush(); expect(ended).toHaveBeenCalledTimes(1); expect(failed).not.toHaveBeenCalled(); runtime.close(); await flush();
});
it('keeps opened/pause/seek ACK polls alive when owner CAS revision advances beyond the dispatched command', async () => {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance'] });
  let acknowledged = { ...view(), revision: 2 };
  const implementation = jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation(async (...args) => {
    if (String(args[1]).endsWith(`/sessions/${uuid}`)) return { ok: true, json: async () => ({ data: acknowledged }) } as Response;
    if (String(args[1]).endsWith('/control')) {
      const body = JSON.parse(String(args[2]!.body));
      acknowledged = { ...view(body.action, body.expectedRevision + 1), revision: body.expectedRevision + 2,
        ...(body.action === 'seek' ? { sourceUtcMs: body.targetUtcMs, mediaPositionMs: 0 } : {}),
        command: { ...grant, action: body.action, revision: body.expectedRevision + 1, ...(body.action === 'seek' ? { targetUtcMs: body.targetUtcMs } : {}) } };
      return { ok: true, json: async () => ({ data: acknowledged }) } as Response;
    }
    return implementation(...args);
  });
  const failed = jest.fn(); const onView = jest.fn();
  const runtime = await openHistoricalPeer({ scope: 'scope', request, signal: new AbortController().signal, video: document.createElement('video'), onReady: jest.fn(), onView, onFailure: failed });
  jest.advanceTimersByTime(2000); await flush(); expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2 }));
  await runtime.control('pause'); jest.advanceTimersByTime(2000); await flush();
  await runtime.control('seek', 15000); jest.advanceTimersByTime(2000); await flush();
  expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 6, sourceUtcMs: 15000 })); expect(failed).not.toHaveBeenCalled();
  const controls = jest.mocked(authenticatedFetch).mock.calls.filter(call => String(call[1]).endsWith('/control')).map(call => JSON.parse(String(call[2]!.body)));
  expect(controls.map(body => body.expectedRevision)).toEqual([2, 4]);
  runtime.close(); await flush();
});

const frameClock: HistoricalFrameClock = { protocol: 'rtp-capture-utc-v1', epochId: '11111111-1111-4111-8111-111111111111', clockRate: 90000,
  sourceRtpAnchor: 500, outputRtpAnchor: 1000, captureUtcAnchorMs: 0, captureToUtcMs: 60_000, maxDeltaTicks: 5_400_000,
  sourceBuildId: `historical-${'a'.repeat(64)}`, route: 'direct', engine: { name: 'mediamtx', version: '1.18.1',
    sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a', configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' } };
async function clockPlayback() {
  let offerMap: HistoricalFrameClock | undefined = frameClock, sessionMap: HistoricalFrameClock | undefined;
  const implementation = jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation(async (...args) => {
    const response = await implementation(...args);
    if (String(args[1]).endsWith('/offer')) return { ok: true, json: async () => ({ answer: { type: 'answer', sdp: 'v=0\r\na=fingerprint:sha-256 22:33\r\n' }, route: 'direct', ...(offerMap ? { frameClock: offerMap } : {}) }) } as Response;
    if (String(args[1]).endsWith('/session')) return { ok: true, json: async () => ({ ...(await response.json()), ...(sessionMap ? { frameClock: sessionMap } : {}) }) } as Response;
    return response;
  });
  const video = document.createElement('video');
  const callbacks: VideoFrameRequestCallback[] = [];
  Object.defineProperty(video, 'requestVideoFrameCallback', { value: jest.fn((callback: VideoFrameRequestCallback) => { callbacks.push(callback); return callbacks.length; }) });
  Object.defineProperty(video, 'cancelVideoFrameCallback', { value: jest.fn() });
  jest.mocked(presentConnectorFrame).mockImplementation(async (element, stream) => { element.srcObject = stream; });
  const onFrameUtc = jest.fn();
  const runtime = await openHistoricalPeer({ scope: 'scope', request, signal: new AbortController().signal, video, onView: jest.fn(), onReady: jest.fn(), onFailure: jest.fn(), onFrameUtc });
  const emit = (rtpTimestamp: number, presentedFrames = callbacks.length) => callbacks[callbacks.length - 1](0,
    { rtpTimestamp, presentedFrames, presentationTime: 0, expectedDisplayTime: 0, mediaTime: 9999, width: 640, height: 360 } as VideoFrameCallbackMetadata & { rtpTimestamp: number });
  return { runtime, onFrameUtc, callbacks, emit, setSessionMap: (map: HistoricalFrameClock | undefined) => { sessionMap = map; }, setOfferMap: (map: HistoricalFrameClock | undefined) => { offerMap = map; } };
}

it('clears before source seek, uses only the approved new transport epoch and rechecks expiry in the frame callback', async () => {
  const f = await clockPlayback(); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  f.emit(91_000); expect(f.onFrameUtc).toHaveBeenLastCalledWith(1000);
  const old = f.callbacks[f.callbacks.length - 1];
  f.setSessionMap({ ...frameClock, epochId: '22222222-2222-4222-8222-222222222222', outputRtpAnchor: 181_000, captureUtcAnchorMs: 15_000, maxDeltaTicks: 4_050_000 });
  const seek = f.runtime.control('seek', 15_000); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  old(0, { rtpTimestamp: 181_000, presentedFrames: 99 } as never); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  await seek; f.emit(91_000); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  expect(jest.mocked(authenticatedFetch).mock.calls.some(call => String(call[1]).endsWith('/session') && JSON.parse(String(call[2]!.body)).command.action === 'seek')).toBe(true);
  f.emit(271_000); expect(f.onFrameUtc).toHaveBeenLastCalledWith(16_000);
  jest.mocked(Date.now).mockReturnValue(now + 30_001); f.emit(361_000); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  f.runtime.close(); await flush();
});

it('cannot revive an old epoch after seek from an ACK position or a same-epoch renew receipt', async () => {
  const f = await clockPlayback(); f.emit(91_000); f.setSessionMap(frameClock);
  const count = f.callbacks.length; await f.runtime.control('seek', 15_000);
  expect(jest.mocked(authenticatedFetch).mock.calls.some(call => String(call[1]).endsWith('/session') && JSON.parse(String(call[2]!.body)).command.action === 'seek')).toBe(true);
  expect(f.onFrameUtc).toHaveBeenLastCalledWith(null); expect(f.callbacks).toHaveLength(count);
  await f.runtime.control('renew'); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null); expect(f.callbacks).toHaveLength(count);
  f.runtime.close(); await flush();
});

it('clears missing renew maps and unexpected renegotiation without a reader-clock or wall-time substitute', async () => {
  const f = await clockPlayback(); f.emit(91_000); const old = f.callbacks[f.callbacks.length - 1];
  peers[0].onnegotiationneeded?.(); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  old(0, { rtpTimestamp: 181_000, presentedFrames: 99 } as never); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  f.setOfferMap(undefined); await f.runtime.control('renew'); expect(f.onFrameUtc).toHaveBeenLastCalledWith(null);
  expect(f.callbacks).toHaveLength(2); f.runtime.close(); await flush();
});
