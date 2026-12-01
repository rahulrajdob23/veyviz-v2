import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { playbackStartupTiming } from './playback-startup-timing';

type Target = { agentId: string; cameraId: string; resourceId?: string; sessionId: string };
const connectorOfferPath = '/web-api/live/connector-transport/offer';

/** Keep the old peer alive until the player confirms a frame from the new stream. */
export async function presentConnectorFrame(
  video: HTMLVideoElement,
  stream: MediaStream,
  signal: AbortSignal,
  startupDeadline = performance.now() + 1000,
) {
  if (!video.requestVideoFrameCallback) throw new Error('Displayed-frame confirmation unavailable');
  const previous = video.srcObject;
  let frameId: number | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    if (signal.aborted) throw new Error('Cancelled');
    if (performance.now() >= startupDeadline) throw new Error('Displayed frame unavailable');
    video.srcObject = stream;
    await new Promise<void>((resolve, reject) => {
      let playing = false;
      let displayed = false;
      abort = () => reject(new Error('Cancelled'));
      signal.addEventListener('abort', abort, { once: true });
      timeout = setTimeout(
        () => reject(new Error('Displayed frame unavailable')),
        Math.min(1000, Math.max(0, startupDeadline - performance.now())),
      );
      frameId = video.requestVideoFrameCallback(() => {
        if (signal.aborted) return reject(new Error('Cancelled'));
        if (performance.now() >= startupDeadline)
          return reject(new Error('Displayed frame unavailable'));
        if (video.srcObject !== stream) return reject(new Error('Stream replaced'));
        displayed = true;
        if (playing) resolve();
      });
      void video.play().then(
        () => {
          playing = true;
          if (displayed) resolve();
        },
        reject,
      );
    });
    if (signal.aborted) throw new Error('Cancelled');
    if (performance.now() >= startupDeadline) throw new Error('Displayed frame unavailable');
  } catch (error) {
    if (video.srcObject === stream) {
      video.srcObject = previous;
      void video.play().catch(() => undefined);
    }
    throw error;
  } finally {
    if (frameId !== undefined) video.cancelVideoFrameCallback(frameId);
    clearTimeout(timeout);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

/** A separately buffered connector candidate; callers decide when to display it. */
export async function openConnectorPeer(input: {
  expectedScope: string;
  agentId: string;
  cameraId: string;
  iceServers: RTCIceServer[];
  signal: AbortSignal;
  startupDeadline: number;
  startupTiming?: ReturnType<typeof playbackStartupTiming>;
  onFailure: () => void;
}) {
  const peer = new RTCPeerConnection({ iceServers: input.iceServers });
  const preview = document.createElement('video');
  preview.muted = true;
  preview.playsInline = true;
  let stream: MediaStream | undefined;
  let closed = false;
  let opened = false;
  let renewTimer: ReturnType<typeof setTimeout> | undefined;
  let target: Target = {
    agentId: input.agentId,
    cameraId: input.cameraId,
    sessionId: crypto.randomUUID(),
  };
  const timing = input.startupTiming;
  timing?.bindSession(target.sessionId);
  const post = async (path: string, body: unknown, signal = input.signal, timeoutMs = 3000) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    try {
      if (signal.aborted) throw new Error('Cancelled');
      const response = await authenticatedFetch(input.expectedScope, path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        if (path === connectorOfferPath && response.status === 503) {
          const failure = await response.json().catch(() => null);
          // Signaling rejects this result before publishing the offer to the connector.
          if (failure?.error === 'connector_not_ready') opened = false;
        }
        throw new Error('Connector request failed');
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  };
  const ticket = async (signal = input.signal) => {
    const issued = await post('/web-api/live/connector-access', target, signal);
    const data = issued.data ?? issued;
    if (typeof data.ticket !== 'string') throw new Error('Connector access unavailable');
    if (data.target) target = { ...data.target, sessionId: target.sessionId };
    if (!target.resourceId) throw new Error('Canonical connector target unavailable');
    return data.ticket as string;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    timing?.finish('stopped');
    if (renewTimer) clearTimeout(renewTimer);
    peer.close();
    preview.srcObject = null;
    input.signal.removeEventListener('abort', close);
    if (opened) {
      const cleanupSignal = new AbortController().signal;
      void ticket(cleanupSignal)
        .then((value) =>
          post(
            '/web-api/live/connector-transport/session',
            { ...target, ticket: value, action: 'close' },
            cleanupSignal,
          ),
        )
        .catch(() => undefined);
    }
  };
  input.signal.addEventListener('abort', close, { once: true });
  peer.oniceconnectionstatechange = () => timing?.observeIce(peer.iceConnectionState);
  peer.ontrack = (event) => {
    if (closed) return;
    stream = event.streams[0];
    preview.srcObject = stream ?? null;
    void preview.play().catch(() => undefined);
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed' && !closed) {
      timing?.finish('failed');
      close();
      input.onFailure();
    }
  };
  const start = async () => {
    if (input.signal.aborted || performance.now() >= input.startupDeadline)
      throw new Error('Cancelled');
    peer.addTransceiver('video', { direction: 'recvonly' });
    const offer = await peer.createOffer();
    if (closed) throw new Error('Cancelled');
    await peer.setLocalDescription(offer);
    const gatheringDeadline = Math.min(input.startupDeadline, performance.now() + 1500);
    while (!closed && peer.iceGatheringState !== 'complete' && performance.now() < gatheringDeadline)
      await new Promise((resolve) => setTimeout(resolve, 25));
    if (closed) throw new Error('Cancelled');
    const signedTicket = await ticket();
    if (closed) throw new Error('Cancelled');
    // Reserve BFF/browser transport margins and the displayed-frame confirmation.
    const offerTimeoutMs = Math.min(
      10000,
      Math.floor(input.startupDeadline - performance.now() - 2500),
    );
    if (offerTimeoutMs <= 0) throw new Error('Connector startup timed out');
    opened = true;
    timing?.offerPosted();
    const answer = await post(
      connectorOfferPath,
      {
        ...target,
        ticket: signedTicket,
        sdp: peer.localDescription?.sdp,
        meta: { iceServers: input.iceServers },
        offerTimeoutMs,
      },
      input.signal,
      offerTimeoutMs + 1500,
    );
    if (closed) throw new Error('Cancelled');
    if (typeof answer.answer?.sdp !== 'string') throw new Error('Connector answer unavailable');
    timing?.answerReceived();
    await peer.setRemoteDescription({ type: 'answer', sdp: answer.answer.sdp });
    timing?.sdpApplied();
    let firstDecoded: number | undefined;
    while (!closed) {
      let frames = 0;
      const stats = await peer.getStats();
      if (closed) throw new Error('Cancelled');
      timing?.observeIce(peer.iceConnectionState);
      timing?.sample(stats);
      stats.forEach((entry) => {
        if (entry.type === 'inbound-rtp' && entry.kind === 'video')
          frames = Math.max(frames, entry.framesDecoded ?? 0);
      });
      firstDecoded ??= frames;
      if (stream && frames > 0 && frames - firstDecoded >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (closed || !stream || performance.now() >= input.startupDeadline)
      throw new Error('Connector frames unavailable');
    const renew = async () => {
      if (closed) return;
      try {
        await post('/web-api/live/connector-transport/session', {
          ...target,
          ticket: await ticket(),
          action: 'renew',
        });
        if (!closed) renewTimer = setTimeout(() => void renew(), 10000);
      } catch {
        close();
        input.onFailure();
      }
    };
    renewTimer = setTimeout(() => void renew(), 10000);
    return { peer, stream, close };
  };
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let abortStartup: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    abortStartup = () => reject(new Error('Cancelled'));
    input.signal.addEventListener('abort', abortStartup, { once: true });
    startupTimer = setTimeout(
      () => reject(new Error('Connector startup timed out')),
      Math.max(0, input.startupDeadline - performance.now()),
    );
  });
  try {
    return await Promise.race([cancelled, start()]);
  } catch (error) {
    timing?.finish(input.signal.aborted ? 'stopped' : 'failed');
    close();
    throw error;
  } finally {
    clearTimeout(startupTimer);
    if (abortStartup) input.signal.removeEventListener('abort', abortStartup);
  }
}
