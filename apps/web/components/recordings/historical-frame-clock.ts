import { historicalPresentedFrameUtc, type HistoricalFrameClock } from '@veyviz/contracts/dist/recording-historical-session';

/** The owner binds the map to the exact SDP; this observes only that peer's single video track. */
export function observeHistoricalFrameClock(input: {
  video: HTMLVideoElement; peer: RTCPeerConnection; stream: MediaStream; receiver: RTCRtpReceiver; track: MediaStreamTrack;
  frameClock: HistoricalFrameClock; window: { from: number; to: number }; signal: AbortSignal;
  isCurrent: () => boolean; onUtc: (at: number | null) => void; onIdentityLost?: () => void;
}) {
  let closed = false;
  let callback: number | undefined;
  let lastFrame = -1;
  let lastUtc = -1;
  const remoteSdp = input.peer.remoteDescription?.sdp;
  const localFingerprints = input.peer.localDescription?.sdp.split(/\r?\n/).filter(line => line.startsWith('a=fingerprint:')).join('\n');
  const identityMatches = () => {
    if (typeof input.peer.getReceivers !== 'function' || typeof input.stream.getVideoTracks !== 'function') return false;
    try {
    const receivers = input.peer.getReceivers().filter(receiver => receiver.track?.kind === 'video');
    const tracks = input.stream.getVideoTracks();
    return input.video.srcObject === input.stream && Boolean(remoteSdp?.split(/\r?\n/).some(line => line.startsWith('a=fingerprint:')) && localFingerprints) &&
      input.peer.remoteDescription?.sdp === remoteSdp &&
      input.peer.localDescription?.sdp.split(/\r?\n/).filter(line => line.startsWith('a=fingerprint:')).join('\n') === localFingerprints &&
      receivers.length === 1 && receivers[0] === input.receiver && input.receiver.track === input.track &&
      tracks.length === 1 && tracks[0] === input.track && input.track.readyState === 'live' &&
      !['closed', 'failed'].includes(input.peer.connectionState);
    } catch { return false; }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    if (callback !== undefined) input.video.cancelVideoFrameCallback?.(callback);
    input.signal.removeEventListener('abort', close);
    input.track.removeEventListener('ended', identityLost);
    input.stream.removeEventListener('addtrack', identityLost); input.stream.removeEventListener('removetrack', identityLost);
    input.onUtc(null);
  };
  const identityLost = () => { input.onIdentityLost?.(); close(); };
  const observe: VideoFrameRequestCallback = (_now, metadata) => {
    if (closed) return;
    if (input.signal.aborted || !input.isCurrent()) { close(); return; }
    if (!identityMatches()) { identityLost(); return; }
    const rtpTimestamp = (metadata as VideoFrameCallbackMetadata & { rtpTimestamp?: number }).rtpTimestamp;
    const at = typeof rtpTimestamp === 'number' ? historicalPresentedFrameUtc(input.frameClock, rtpTimestamp, input.window) : null;
    const advanced = Number.isSafeInteger(metadata.presentedFrames) && metadata.presentedFrames > lastFrame;
    if (advanced) lastFrame = metadata.presentedFrames;
    if (!advanced || at === null || at < lastUtc) input.onUtc(null);
    else { lastUtc = at; input.onUtc(at); }
    callback = input.video.requestVideoFrameCallback(observe);
  };
  input.onUtc(null);
  if (input.signal.aborted || !input.isCurrent() || !input.video.requestVideoFrameCallback || !input.video.cancelVideoFrameCallback) return close;
  if (!identityMatches()) { identityLost(); return close; }
  input.signal.addEventListener('abort', close, { once: true }); input.track.addEventListener('ended', identityLost, { once: true });
  input.stream.addEventListener('addtrack', identityLost); input.stream.addEventListener('removetrack', identityLost);
  callback = input.video.requestVideoFrameCallback(observe);
  return close;
}
