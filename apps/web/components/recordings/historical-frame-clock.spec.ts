/** @jest-environment jsdom */
import type { HistoricalFrameClock } from '@veyviz/contracts/dist/recording-historical-session';
import { observeHistoricalFrameClock } from './historical-frame-clock';

const map: HistoricalFrameClock = {
  protocol: 'rtp-capture-utc-v1', epochId: '11111111-1111-4111-8111-111111111111', clockRate: 90000,
  sourceRtpAnchor: 500, outputRtpAnchor: 1000, captureUtcAnchorMs: 10_000, captureToUtcMs: 20_000, maxDeltaTicks: 900_000,
  sourceBuildId: `historical-${'a'.repeat(64)}`, route: 'direct', engine: { name: 'mediamtx', version: '1.18.1',
    sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a', configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' },
};
function fixture(frameClock = map) {
  const track = Object.assign(new EventTarget(), { kind: 'video', readyState: 'live' });
  const receiver = { track };
  let receivers = [receiver];
  const stream = Object.assign(new EventTarget(), { getVideoTracks: () => [track] });
  const peer = { connectionState: 'connected', getReceivers: () => receivers,
    localDescription: { sdp: 'v=0\r\na=fingerprint:sha-256 00:11\r\n' }, remoteDescription: { sdp: 'v=0\r\na=fingerprint:sha-256 22:33\r\n' } };
  const callbacks: VideoFrameRequestCallback[] = [];
  const video = { srcObject: stream, requestVideoFrameCallback: jest.fn((callback: VideoFrameRequestCallback) => { callbacks.push(callback); return callbacks.length; }), cancelVideoFrameCallback: jest.fn() };
  const onUtc = jest.fn(), isCurrent = jest.fn(() => true), controller = new AbortController();
  const close = observeHistoricalFrameClock({ video: video as never, peer: peer as never, stream: stream as never, receiver: receiver as never, track: track as never,
    frameClock, window: { from: 0, to: 60_000 }, signal: controller.signal, isCurrent, onUtc });
  const emit = (rtpTimestamp?: number, presentedFrames = callbacks.length) => callbacks[callbacks.length - 1](0,
    { rtpTimestamp, presentedFrames, mediaTime: 999, presentationTime: 999_999_999, expectedDisplayTime: 999_999_999, width: 640, height: 360 } as VideoFrameCallbackMetadata & { rtpTimestamp?: number });
  return { video, peer, stream, receiver, track, onUtc, isCurrent, controller, close, emit, callbacks, replaceReceivers: (value: typeof receivers) => { receivers = value; } };
}

it('maps only an actually presented RTP timestamp, ignoring presentation/wall/media clocks and skipped callbacks', () => {
  const f = fixture(); expect(f.onUtc).toHaveBeenLastCalledWith(null);
  f.emit(91_000, 1); expect(f.onUtc).toHaveBeenLastCalledWith(11_000);
  f.emit(181_000, 9); expect(f.onUtc).toHaveBeenLastCalledWith(12_000);
  expect(f.onUtc).toHaveBeenCalledTimes(3); f.close();
});

it('keeps absent, malformed, pre-anchor, out-of-window and backward frame timestamps unverified', () => {
  const f = fixture();
  for (const timestamp of [undefined, NaN, -1, 0x100000000, 999, 901_000]) { f.emit(timestamp); expect(f.onUtc).toHaveBeenLastCalledWith(null); }
  f.emit(181_000); expect(f.onUtc).toHaveBeenLastCalledWith(12_000);
  f.emit(91_000); expect(f.onUtc).toHaveBeenLastCalledWith(null);
  f.emit(271_000); expect(f.onUtc).toHaveBeenLastCalledWith(13_000); f.close();
});

it('handles a valid uint32 wrap but cannot treat old-epoch frames as a new PLAY', () => {
  const wrapped = fixture({ ...map, outputRtpAnchor: 0xffffff00 });
  wrapped.emit((0xffffff00 + 90_000) % 0x100000000); expect(wrapped.onUtc).toHaveBeenLastCalledWith(11_000); wrapped.close();
  const fresh = fixture({ ...map, epochId: '22222222-2222-4222-8222-222222222222', outputRtpAnchor: 500_000 });
  fresh.emit(91_000); expect(fresh.onUtc).toHaveBeenLastCalledWith(null);
  fresh.emit(590_000); expect(fresh.onUtc).toHaveBeenLastCalledWith(11_000); fresh.close();
});

it('rejects duplicate/regressing callback counters even when their timestamp would otherwise map', () => {
  const f = fixture(); f.emit(91_000, 3); f.emit(181_000, 3); expect(f.onUtc).toHaveBeenLastCalledWith(null);
  f.emit(181_000, 2); expect(f.onUtc).toHaveBeenLastCalledWith(null);
  f.emit(181_000, 4); expect(f.onUtc).toHaveBeenLastCalledWith(12_000); f.close();
});

it.each(['generation', 'stream', 'receiver', 'multiple receivers', 'track', 'answer', 'fingerprint', 'closed'] as const)('clears the clock on changed current-peer identity: %s', variant => {
  const f = fixture(); f.emit(91_000);
  if (variant === 'generation') f.isCurrent.mockReturnValue(false);
  if (variant === 'stream') f.video.srcObject = {} as never;
  if (variant === 'receiver') f.replaceReceivers([{ track: f.track }]);
  if (variant === 'multiple receivers') f.replaceReceivers([f.receiver, { track: f.track }]);
  if (variant === 'track') f.receiver.track = { ...f.track } as never;
  if (variant === 'answer') f.peer.remoteDescription.sdp += 'a=changed\r\n';
  if (variant === 'fingerprint') f.peer.localDescription.sdp = 'a=fingerprint:sha-256 FF:FF\r\n';
  if (variant === 'closed') f.peer.connectionState = 'closed';
  const old = f.callbacks[f.callbacks.length - 1]; f.emit(181_000);
  expect(f.onUtc).toHaveBeenLastCalledWith(null); expect(f.video.cancelVideoFrameCallback).toHaveBeenCalled();
  const count = f.onUtc.mock.calls.length; old(0, { rtpTimestamp: 181_000, presentedFrames: 99 } as never); expect(f.onUtc).toHaveBeenCalledTimes(count);
});

it('cancels old callbacks immediately on source teardown or an unexpected track event', () => {
  const f = fixture(); f.emit(91_000); f.stream.dispatchEvent(new Event('addtrack'));
  expect(f.onUtc).toHaveBeenLastCalledWith(null); const count = f.onUtc.mock.calls.length; f.emit(181_000); expect(f.onUtc).toHaveBeenCalledTimes(count);
  const next = fixture(); next.controller.abort(); expect(next.video.cancelVideoFrameCallback).toHaveBeenCalled();
});

it('does not replace unknown engine/profile evidence with receiver time or a plausible RTP value', () => {
  for (const frameClock of [{ ...map, engine: { ...map.engine, sha256: 'f'.repeat(64) } }, { ...map, engine: { ...map.engine, configSha256: 'f'.repeat(64) } }]) {
    const f = fixture(frameClock); f.emit(91_000); expect(f.onUtc).toHaveBeenLastCalledWith(null); f.close();
  }
});
