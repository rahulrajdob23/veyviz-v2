import type {
  MobileIceServer,
  NativeRemoteMediaStream,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';

export type ReactNativeWebRtcAdapterOptions = {
  onRemoteStreamUrl(streamUrl: string | undefined): void;
  moduleLoader?: () => unknown;
};

type NativeSessionDescription = WhepPeerDescription | Record<string, unknown>;

type NativePeerConnection = {
  localDescription?: { type?: string; sdp?: string } | null;
  iceGatheringState?: string;
  iceConnectionState?: string;
  connectionState?: string;
  addTransceiver?(kind: 'video', init: { direction: 'recvonly' }): unknown;
  createOffer(options?: Record<string, unknown>): Promise<{ type?: string; sdp?: string }>;
  setLocalDescription(description: NativeSessionDescription): Promise<void>;
  setRemoteDescription(description: NativeSessionDescription): Promise<void>;
  addIceCandidate?(candidate: unknown): Promise<void>;
  getStats?(): Promise<unknown>;
  addEventListener?(type: string, listener: (event: NativePeerEvent) => void): void;
  removeEventListener?(type: string, listener: (event: NativePeerEvent) => void): void;
  ontrack?: ((event: NativeTrackEvent) => void) | null;
  close(): void;
};

type NativeTrackEvent = { streams?: NativeRemoteMediaStream[] };
type NativePeerEvent = NativeTrackEvent | Record<string, unknown>;

type ReactNativeWebRtcModule = {
  RTCPeerConnection?: new (configuration?: Record<string, unknown>) => NativePeerConnection;
  RTCSessionDescription?: new (description: WhepPeerDescription) => NativeSessionDescription;
  RTCIceCandidate?: new (candidate: unknown) => unknown;
};

declare const require: (specifier: string) => unknown;

/**
 * Adapts the installed react-native-webrtc runtime to the narrow WHEP interface.
 * Native stream URLs remain ephemeral render handles and are never returned in
 * the coordinator's serializable media state.
 */
export function createReactNativeWebRtcVideoAdapter(
  options: ReactNativeWebRtcAdapterOptions,
): NativeWebRtcVideoAdapter {
  const loadModule = options.moduleLoader ?? (() => require('react-native-webrtc'));

  return {
    createPeerConnection: (iceServers = []) => {
      try {
        const module = asWebRtcModule(loadModule());
        if (!module?.RTCPeerConnection) return null;
        const peer = new module.RTCPeerConnection({
          bundlePolicy: 'max-bundle',
          iceServers: normalizeIceServers(iceServers),
        });
        peer.addTransceiver?.('video', { direction: 'recvonly' });
        return adaptPeer(peer, module.RTCSessionDescription, module.RTCIceCandidate);
      } catch {
        return null;
      }
    },
    videoPlayback: {
      attachRemoteStream: (stream) => {
        const streamUrl = remoteStreamUrl(stream);
        if (!streamUrl) throw new Error('Native remote stream is unavailable.');
        options.onRemoteStreamUrl(streamUrl);
      },
      detachRemoteStream: () => {
        options.onRemoteStreamUrl(undefined);
      },
    },
  };
}

function adaptPeer(
  peer: NativePeerConnection,
  SessionDescription?: new (description: WhepPeerDescription) => NativeSessionDescription,
  IceCandidate?: new (candidate: unknown) => unknown,
): NativeWhepPeerAdapter {
  const unsubscribers = new Set<() => void>();
  let closed = false;

  return {
    async createOffer() {
      const offer = normalizeDescription(
        await peer.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: true }),
        'offer',
      );
      if (!offer) throw new Error('Native WebRTC offer is unavailable.');
      return offer;
    },
    async setLocalDescription(description) {
      if (closed) throw new Error('Native WebRTC peer is closed.');
      await peer.setLocalDescription(toNativeDescription(description, SessionDescription));
    },
    getLocalDescription() {
      return normalizeDescription(peer.localDescription ?? {}, 'offer');
    },
    waitForIceGatheringComplete(timeoutMs) {
      if (peer.iceGatheringState === 'complete') return Promise.resolve();
      if (!peer.addEventListener || !peer.removeEventListener) return Promise.resolve();
      return new Promise<void>((resolve) => {
        let completed = false;
        const finish = () => {
          if (completed) return;
          completed = true;
          clearTimeout(timer);
          peer.removeEventListener?.('icegatheringstatechange', onState);
          resolve();
        };
        const onState = () => {
          if (peer.iceGatheringState === 'complete') finish();
        };
        const timer = setTimeout(finish, Math.max(0, Math.min(timeoutMs, 10_000)));
        peer.addEventListener?.('icegatheringstatechange', onState);
      });
    },
    async setRemoteDescription(description) {
      if (closed) throw new Error('Native WebRTC peer is closed.');
      await peer.setRemoteDescription(toNativeDescription(description, SessionDescription));
    },
    // Only the connector path uses this - the cloud path gathers everything into
    // one offer and is answered the same way. A runtime with no such method is
    // left without one here rather than given a no-op, so a caller can tell
    // "this build cannot take late candidates" from "it took them".
    ...(peer.addIceCandidate
      ? {
          addIceCandidate: async (candidate: unknown) => {
            if (closed) throw new Error('Native WebRTC peer is closed.');
            await peer.addIceCandidate!(IceCandidate ? new IceCandidate(candidate) : candidate);
          },
        }
      : {}),
    // Passed straight through so the session runtime can tell a direct session
    // from a relayed one. Undefined when the installed runtime does not expose
    // statistics at all: the caller reports that as "cannot measure", never as a
    // route, because a guess here would make every unmeasured session look direct.
    getStats: peer.getStats ? () => peer.getStats!() : undefined,
    subscribeToRemoteStream(listener) {
      if (closed) return () => undefined;
      let subscribed = true;
      const onTrack = (event: NativeTrackEvent) => {
        const stream = event.streams?.[0];
        if (subscribed && stream) listener(stream);
      };
      if (peer.addEventListener && peer.removeEventListener) {
        peer.addEventListener('track', onTrack);
        const unsubscribe = () => {
          if (!subscribed) return;
          subscribed = false;
          peer.removeEventListener?.('track', onTrack);
          unsubscribers.delete(unsubscribe);
        };
        unsubscribers.add(unsubscribe);
        return unsubscribe;
      }

      const previous = peer.ontrack;
      peer.ontrack = onTrack;
      const unsubscribe = () => {
        if (!subscribed) return;
        subscribed = false;
        if (peer.ontrack === onTrack) peer.ontrack = previous ?? null;
        unsubscribers.delete(unsubscribe);
      };
      unsubscribers.add(unsubscribe);
      return unsubscribe;
    },
    subscribeToConnectionFailure(listener) {
      if (closed) {
        listener('closed');
        return () => undefined;
      }
      if (!peer.addEventListener || !peer.removeEventListener) return () => undefined;
      let subscribed = true;
      let lastFailure: 'failed' | 'disconnected' | 'closed' | undefined;
      const onState = () => {
        const failure = connectionFailureState(peer);
        if (!failure) {
          lastFailure = undefined;
          return;
        }
        if (subscribed && failure !== lastFailure) listener(failure);
        lastFailure = failure;
      };
      peer.addEventListener('connectionstatechange', onState);
      peer.addEventListener('iceconnectionstatechange', onState);
      const unsubscribe = () => {
        if (!subscribed) return;
        subscribed = false;
        peer.removeEventListener?.('connectionstatechange', onState);
        peer.removeEventListener?.('iceconnectionstatechange', onState);
        unsubscribers.delete(unsubscribe);
      };
      unsubscribers.add(unsubscribe);
      onState();
      return unsubscribe;
    },
    async waitForRenderableMedia(timeoutMs, minimumDecodedFrames = 1) {
      if (closed) throw new Error('Native WebRTC peer is closed.');
      if (typeof peer.getStats !== 'function') {
        throw new Error('Native WebRTC renderability evidence is unavailable.');
      }
      const deadline = Date.now() + Math.max(1, Math.min(timeoutMs, 15_000));
      let previousInboundBytes = 0;
      let initialFrames: number | undefined;
      while (!closed && Date.now() <= deadline) {
        const failure = connectionFailureState(peer);
        if (failure) throw new Error(`Native WebRTC peer ${failure}.`);
        const evidence = renderableMediaEvidence(await peer.getStats());
        initialFrames ??= evidence.framesDecoded;
        if (
          evidence.framesDecoded > 0 &&
          (minimumDecodedFrames <= 1 ||
            evidence.framesDecoded - initialFrames >= minimumDecodedFrames - 1)
        )
          return;
        if (
          minimumDecodedFrames <= 1 &&
          !evidence.decoderCounterAvailable &&
          evidence.framesReceived > 0 &&
          evidence.bytesReceived > 0
        ) {
          return;
        }
        if (
          minimumDecodedFrames <= 1 &&
          !evidence.decoderCounterAvailable &&
          previousInboundBytes > 0 &&
          evidence.bytesReceived > previousInboundBytes
        ) {
          return;
        }
        previousInboundBytes = Math.max(previousInboundBytes, evidence.bytesReceived);
        if (Date.now() >= deadline) break;
        await delay(Math.min(100, Math.max(1, deadline - Date.now())));
      }
      if (closed) throw new Error('Native WebRTC peer is closed.');
      throw new Error('Native WebRTC renderable media timed out.');
    },
    close() {
      if (closed) return;
      closed = true;
      for (const unsubscribe of Array.from(unsubscribers)) unsubscribe();
      peer.close();
    },
  };
}

function connectionFailureState(
  peer: NativePeerConnection,
): 'failed' | 'disconnected' | 'closed' | undefined {
  const states = [peer.connectionState, peer.iceConnectionState];
  if (states.includes('failed')) return 'failed';
  if (states.includes('closed')) return 'closed';
  return undefined;
}

function renderableMediaEvidence(value: unknown) {
  let framesDecoded = 0;
  let framesReceived = 0;
  let bytesReceived = 0;
  let decoderCounterAvailable = false;
  for (const report of statsReports(value)) {
    if (report.type !== 'inbound-rtp') continue;
    const kind = String(report.kind ?? report.mediaType ?? '').toLowerCase();
    const hasVideoCounters =
      finiteCounter(report.framesDecoded) > 0 || finiteCounter(report.framesReceived) > 0;
    if (kind && kind !== 'video') continue;
    if (!kind && !hasVideoCounters) continue;
    decoderCounterAvailable ||= typeof report.framesDecoded === 'number';
    framesDecoded = Math.max(framesDecoded, finiteCounter(report.framesDecoded));
    framesReceived = Math.max(framesReceived, finiteCounter(report.framesReceived));
    bytesReceived = Math.max(bytesReceived, finiteCounter(report.bytesReceived));
  }
  return { framesDecoded, framesReceived, bytesReceived, decoderCounterAvailable };
}

function statsReports(value: unknown): Array<Record<string, unknown>> {
  const reports: Array<Record<string, unknown>> = [];
  const append = (candidate: unknown) => {
    if (candidate && typeof candidate === 'object') {
      reports.push(candidate as Record<string, unknown>);
    }
  };
  if (Array.isArray(value)) {
    value.forEach(append);
    return reports;
  }
  const collection = value as { forEach?: (listener: (entry: unknown) => void) => void };
  if (typeof collection?.forEach === 'function') {
    collection.forEach(append);
    return reports;
  }
  append(value);
  return reports;
}

function finiteCounter(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function normalizeIceServers(servers: MobileIceServer[]) {
  return servers.slice(0, 8).flatMap((server) => {
    const urls = server.urls
      .slice(0, 8)
      .map((value) => value.trim())
      .filter((value) => /^(?:stun|turn|turns):/i.test(value) && value.length <= 2048);
    if (!urls.length) return [];
    return [
      {
        urls,
        ...(server.username && server.username.length <= 512 ? { username: server.username } : {}),
        ...(server.credential && server.credential.length <= 1024
          ? { credential: server.credential }
          : {}),
      },
    ];
  });
}

function toNativeDescription(
  description: WhepPeerDescription,
  SessionDescription?: new (description: WhepPeerDescription) => NativeSessionDescription,
) {
  return SessionDescription ? new SessionDescription(description) : description;
}

function normalizeDescription(
  value: { type?: string; sdp?: string },
  expectedType: WhepPeerDescription['type'],
): WhepPeerDescription | undefined {
  const sdp = typeof value?.sdp === 'string' ? value.sdp : '';
  return value?.type === expectedType && sdp.trim() ? { type: expectedType, sdp } : undefined;
}

function remoteStreamUrl(stream: NativeRemoteMediaStream) {
  const candidate = stream as { toURL?: () => unknown };
  if (typeof candidate?.toURL !== 'function') return undefined;
  const value = candidate.toURL();
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= 2048 ? normalized : undefined;
}

function asWebRtcModule(value: unknown): ReactNativeWebRtcModule | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return value as ReactNativeWebRtcModule;
}
