import type { ViewerVariant } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

type PeerRoute = 'p2p' | 'turn';
type Target = {
  agentId: string; cameraId: string; resourceId?: string; sessionId: string;
  variant: ViewerVariant; route: PeerRoute; policyRevision: number;
};

export function connectorIceConfiguration(iceServers: RTCIceServer[], route: PeerRoute): RTCConfiguration {
  if (route === 'turn') return { iceServers, iceTransportPolicy: 'relay' };
  return { iceServers: iceServers.flatMap((server) => {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
      .filter((url) => /^stuns?:/i.test(url));
    return urls.length ? [{ urls }] : [];
  }), iceTransportPolicy: 'all' };
}

/** Keep the old peer alive until the player confirms a frame from the new stream. */
export async function presentConnectorFrame(
  video: HTMLVideoElement,
  stream: MediaStream,
  signal: AbortSignal,
) {
  if (!video.requestVideoFrameCallback) throw new Error('Displayed-frame confirmation unavailable');
  const previous = video.srcObject;
  let frameId: number | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    if (signal.aborted) throw new Error('Cancelled');
    video.srcObject = stream;
    await video.play();
    if (signal.aborted) throw new Error('Cancelled');
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(new Error('Cancelled'));
      signal.addEventListener('abort', abort, { once: true });
      timeout = setTimeout(() => reject(new Error('Displayed frame unavailable')), 1000);
      frameId = video.requestVideoFrameCallback(() =>
        video.srcObject === stream ? resolve() : reject(new Error('Stream replaced')),
      );
    });
  } catch (error) {
    video.srcObject = previous;
    void video.play().catch(() => undefined);
    throw error;
  } finally {
    if (frameId !== undefined) video.cancelVideoFrameCallback(frameId);
    clearTimeout(timeout);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

/** A separately buffered connector candidate; callers decide when to display it. */
export async function openConnectorPeer(input: {
  agentId: string;
  cameraId: string;
  variant: ViewerVariant;
  route: PeerRoute;
  policyRevision: number;
  iceServers: RTCIceServer[];
  signal: AbortSignal;
  onFailure: () => void;
}) {
  const peer = new RTCPeerConnection(connectorIceConfiguration(input.iceServers, input.route));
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
    variant: input.variant,
    route: input.route,
    policyRevision: input.policyRevision,
  };
  const post = async (path: string, body: unknown, signal = input.signal) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 3000);
    try {
      if (signal.aborted) throw new Error('Cancelled');
      const response = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) throw Object.assign(new Error('Connector request failed'), { status: response.status });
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
    if (data.target) {
      if (data.target.agentId !== target.agentId || data.target.cameraId !== target.cameraId ||
          data.target.variant !== target.variant || data.target.route !== target.route ||
          data.target.policyRevision !== target.policyRevision ||
          (target.resourceId && data.target.resourceId !== target.resourceId))
        throw new Error('Connector ticket target changed');
      target = { ...target, resourceId: data.target.resourceId };
    }
    if (!target.resourceId) throw new Error('Canonical connector target unavailable');
    return data.ticket as string;
  };
  const close = () => {
    if (closed) return;
    closed = true;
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
  peer.ontrack = (event) => {
    stream = event.streams[0];
    preview.srcObject = stream ?? null;
    void preview.play().catch(() => undefined);
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed' && !closed) {
      close();
      input.onFailure();
    }
  };
  try {
    peer.addTransceiver('video', { direction: 'recvonly' });
    await peer.setLocalDescription(await peer.createOffer());
    const gatheringDeadline = Date.now() + 1500;
    while (!closed && peer.iceGatheringState !== 'complete' && Date.now() < gatheringDeadline)
      await new Promise((resolve) => setTimeout(resolve, 25));
    if (closed) throw new Error('Cancelled');
    if (input.route === 'turn' && !/\btyp relay\b/.test(peer.localDescription?.sdp ?? ''))
      throw new Error('Relay candidate unavailable');
    const signedTicket = await ticket();
    opened = true;
    const answer = await post('/web-api/live/connector-transport/offer', {
      ...target,
      ticket: signedTicket,
      sdp: peer.localDescription?.sdp,
      meta: { iceServers: connectorIceConfiguration(input.iceServers, input.route).iceServers },
    });
    if (typeof answer.answer?.sdp !== 'string') throw new Error('Connector answer unavailable');
    await peer.setRemoteDescription({ type: 'answer', sdp: answer.answer.sdp });
    let firstDecoded: number | undefined;
    while (!closed) {
      let frames = 0;
      (await peer.getStats()).forEach((entry) => {
        if (entry.type === 'inbound-rtp' && entry.kind === 'video')
          frames = Math.max(frames, entry.framesDecoded ?? 0);
      });
      firstDecoded ??= frames;
      if (stream && frames > 0 && frames - firstDecoded >= 2) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (closed || !stream) throw new Error('Connector frames unavailable');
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
  } catch (error) {
    close();
    throw error;
  }
}
