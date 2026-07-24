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
  RTCRtpReceiver?: {
    getCapabilities?(kind: 'video'): {
      codecs?: Array<{ mimeType?: string }>;
    } | null;
  };
};

type NativeDecoderCapabilitiesModule = {
  NativeModules?: {
    VeyvizMediaCapabilities?: {
      getVideoDecoderCapabilities?(): Promise<{
        videoCodecs?: unknown;
        hardwareVideoCodecs?: unknown;
        softwareVideoCodecs?: unknown;
        maxDecodeWidth?: unknown;
        maxDecodeHeight?: unknown;
      }>;
    };
  };
};

export type NativeVideoPlaybackCapabilities = {
  transport: 'webrtc';
  videoCodecs: Array<'h265' | 'h264' | 'vp9' | 'vp8' | 'av1'>;
  adaptiveDecoderFallback: true;
  hardwareVideoCodecs?: Array<'h265' | 'h264' | 'vp9' | 'vp8' | 'av1'>;
  softwareVideoCodecs?: Array<'h265' | 'h264' | 'vp9' | 'vp8' | 'av1'>;
  maxDecodeWidth?: number;
  maxDecodeHeight?: number;
};

declare const require: (specifier: string) => unknown;

let cachedNegotiatedCapabilities: Promise<NativeVideoPlaybackCapabilities | undefined> | undefined;

/**
 * Reads codec support from the native WebRTC receiver. This is deliberately
 * runtime-derived: no tenant, handset model or assumed codec is hard-coded.
 */
export function detectNativeVideoPlaybackCapabilities(
  moduleLoader: () => unknown = () => require('react-native-webrtc'),
): NativeVideoPlaybackCapabilities | undefined {
  try {
    const module = asWebRtcModule(moduleLoader());
    const codecs = module?.RTCRtpReceiver?.getCapabilities?.('video')?.codecs ?? [];
    const normalized = Array.from(
      new Set(
        codecs
          .map((codec) => normalizeVideoCodec(codec.mimeType))
          .filter((codec): codec is NativeVideoPlaybackCapabilities['videoCodecs'][number] =>
            Boolean(codec),
          ),
      ),
    );
    if (normalized.length === 0) return undefined;
    return {
      transport: 'webrtc',
      videoCodecs: normalized,
      adaptiveDecoderFallback: true,
    };
  } catch {
    return undefined;
  }
}

/**
 * Probes the actual receive-only SDP offer produced by the installed WebRTC
 * runtime. Android MediaCodec support by itself is not enough: H.265 is
 * advertised only when the same PeerConnection stack can negotiate it.
 */
export function detectNegotiatedNativeVideoPlaybackCapabilities(
  options: {
    webRtcModuleLoader?: () => unknown;
    nativeModuleLoader?: () => unknown;
  } = {},
): Promise<NativeVideoPlaybackCapabilities | undefined> {
  if (!options.webRtcModuleLoader && !options.nativeModuleLoader) {
    cachedNegotiatedCapabilities ??= probeNegotiatedCapabilities(
      () => require('react-native-webrtc'),
      () => require('react-native'),
    );
    return cachedNegotiatedCapabilities;
  }
  return probeNegotiatedCapabilities(
    options.webRtcModuleLoader ?? (() => require('react-native-webrtc')),
    options.nativeModuleLoader ?? (() => require('react-native')),
  );
}

async function probeNegotiatedCapabilities(
  webRtcModuleLoader: () => unknown,
  nativeModuleLoader: () => unknown,
): Promise<NativeVideoPlaybackCapabilities | undefined> {
  const staticallyReported = detectNativeVideoPlaybackCapabilities(webRtcModuleLoader);
  let offerCodecs: NativeVideoPlaybackCapabilities['videoCodecs'] = [];
  let peer: NativePeerConnection | undefined;
  try {
    const module = asWebRtcModule(webRtcModuleLoader());
    if (module?.RTCPeerConnection) {
      peer = new module.RTCPeerConnection({ bundlePolicy: 'max-bundle', iceServers: [] });
      peer.addTransceiver?.('video', { direction: 'recvonly' });
      const offer = await peer.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: true,
      });
      offerCodecs = codecsFromOffer(offer.sdp);
    }
  } catch {
    offerCodecs = [];
  } finally {
    peer?.close();
  }

  // Never claim H.265 from a decoder inventory alone. It must occur in the
  // actual WebRTC offer that will be sent to MediaMTX.
  const videoCodecs =
    offerCodecs.length > 0
      ? offerCodecs
      : (staticallyReported?.videoCodecs ?? []).filter((codec) => codec !== 'h265');
  if (videoCodecs.length === 0) return undefined;

  const native = await readNativeDecoderCapabilities(nativeModuleLoader);
  return {
    transport: 'webrtc',
    videoCodecs,
    adaptiveDecoderFallback: true,
    ...(native.hardwareVideoCodecs.length
      ? { hardwareVideoCodecs: native.hardwareVideoCodecs }
      : {}),
    ...(native.softwareVideoCodecs.length
      ? { softwareVideoCodecs: native.softwareVideoCodecs }
      : {}),
    ...(native.maxDecodeWidth ? { maxDecodeWidth: native.maxDecodeWidth } : {}),
    ...(native.maxDecodeHeight ? { maxDecodeHeight: native.maxDecodeHeight } : {}),
  };
}

function codecsFromOffer(sdp: string | undefined) {
  const codecs: NativeVideoPlaybackCapabilities['videoCodecs'] = [];
  const pattern = /^a=rtpmap:\d+\s+([^/\s]+)\//gim;
  const value = String(sdp ?? '');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    const codec = normalizeVideoCodec(`video/${match[1]}`);
    if (codec && !codecs.includes(codec)) codecs.push(codec);
  }
  return codecs;
}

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
        return adaptPeer(peer, module.RTCSessionDescription);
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

function normalizeVideoCodec(
  mimeType: string | undefined,
): NativeVideoPlaybackCapabilities['videoCodecs'][number] | undefined {
  const value = mimeType?.trim().toLowerCase();
  if (value === 'video/h265' || value === 'video/hevc') return 'h265';
  if (value === 'video/h264' || value === 'video/avc') return 'h264';
  if (value === 'video/vp9') return 'vp9';
  if (value === 'video/vp8') return 'vp8';
  if (value === 'video/av1' || value === 'video/av01') return 'av1';
  return undefined;
}

async function readNativeDecoderCapabilities(loader: () => unknown) {
  const empty = {
    hardwareVideoCodecs: [] as NativeVideoPlaybackCapabilities['videoCodecs'],
    softwareVideoCodecs: [] as NativeVideoPlaybackCapabilities['videoCodecs'],
    maxDecodeWidth: undefined as number | undefined,
    maxDecodeHeight: undefined as number | undefined,
  };
  try {
    const module = loader() as NativeDecoderCapabilitiesModule;
    const value =
      await module?.NativeModules?.VeyvizMediaCapabilities?.getVideoDecoderCapabilities?.();
    if (!value || typeof value !== 'object') return empty;
    const hardwareVideoCodecs = normalizeCodecArray(value.hardwareVideoCodecs);
    const softwareVideoCodecs = normalizeCodecArray(value.softwareVideoCodecs);
    return {
      hardwareVideoCodecs,
      softwareVideoCodecs,
      maxDecodeWidth: positiveInteger(value.maxDecodeWidth),
      maxDecodeHeight: positiveInteger(value.maxDecodeHeight),
    };
  } catch {
    return empty;
  }
}

function normalizeCodecArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  const codecs: NativeVideoPlaybackCapabilities['videoCodecs'] = [];
  for (const entry of value) {
    const codec =
      typeof entry === 'string'
        ? normalizeVideoCodec(entry.includes('/') ? entry : `video/${entry}`)
        : undefined;
    if (codec && !codecs.includes(codec)) codecs.push(codec);
  }
  return codecs;
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function adaptPeer(
  peer: NativePeerConnection,
  SessionDescription?: new (description: WhepPeerDescription) => NativeSessionDescription,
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
    async waitForRenderableMedia(timeoutMs) {
      if (closed) throw new Error('Native WebRTC peer is closed.');
      if (typeof peer.getStats !== 'function') {
        throw new Error('Native WebRTC renderability evidence is unavailable.');
      }
      const deadline = Date.now() + Math.max(1, Math.min(timeoutMs, 45_000));
      let previousInboundBytes = 0;
      while (!closed && Date.now() <= deadline) {
        const failure = connectionFailureState(peer);
        if (failure) throw new Error(`Native WebRTC peer ${failure}.`);
        const evidence = renderableMediaEvidence(await peer.getStats());
        if (evidence.framesDecoded > 0) return;
        if (
          !evidence.decoderCounterAvailable &&
          evidence.framesReceived > 0 &&
          evidence.bytesReceived > 0
        ) {
          return;
        }
        if (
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
