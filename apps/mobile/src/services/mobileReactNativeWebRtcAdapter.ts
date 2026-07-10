import type {
  NativeRemoteMediaStream,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';

type ReactNativeMediaStream = NativeRemoteMediaStream & { toURL?: () => string };

type ReactNativeWebRtcModule = {
  RTCPeerConnection: new (configuration?: Record<string, unknown>) => {
    createOffer(): Promise<WhepPeerDescription>;
    setLocalDescription(description: unknown): Promise<void>;
    setRemoteDescription(description: unknown): Promise<void>;
    addEventListener?(name: 'track', listener: (event: unknown) => void): void;
    removeEventListener?(name: 'track', listener: (event: unknown) => void): void;
    ontrack?: ((event: unknown) => void) | null;
    close(): void;
  };
  RTCSessionDescription?: new (description: WhepPeerDescription) => unknown;
};

export type ReactNativeWebRtcAdapterOptions = {
  onRemoteStreamUrl(streamUrl: string | undefined): void;
  moduleLoader?: () => ReactNativeWebRtcModule;
};

declare const require: (specifier: string) => ReactNativeWebRtcModule;

export function createReactNativeWebRtcVideoAdapter(
  options: ReactNativeWebRtcAdapterOptions,
): NativeWebRtcVideoAdapter {
  const load = options.moduleLoader ?? (() => require('react-native-webrtc'));
  return {
    createPeerConnection: () => createPeerAdapter(load()),
    videoPlayback: {
      attachRemoteStream: (stream) => {
        const streamUrl = (stream as ReactNativeMediaStream).toURL?.();
        if (!streamUrl || !/^[A-Za-z0-9._:-]{3,512}$/.test(streamUrl)) {
          throw new Error('Native WebRTC stream handle is unavailable.');
        }
        options.onRemoteStreamUrl(streamUrl);
      },
      detachRemoteStream: () => options.onRemoteStreamUrl(undefined),
    },
  };
}

function createPeerAdapter(module: ReactNativeWebRtcModule): NativeWhepPeerAdapter | null {
  if (typeof module?.RTCPeerConnection !== 'function') return null;
  const peer = new module.RTCPeerConnection({});
  const description = (value: WhepPeerDescription) =>
    module.RTCSessionDescription ? new module.RTCSessionDescription(value) : value;

  return {
    createOffer: () => peer.createOffer(),
    setLocalDescription: (value) => peer.setLocalDescription(description(value)),
    setRemoteDescription: (value) => peer.setRemoteDescription(description(value)),
    subscribeToRemoteStream: (listener) => subscribeToRemoteStream(peer, listener),
    close: () => peer.close(),
  };
}

function subscribeToRemoteStream(
  peer: InstanceType<ReactNativeWebRtcModule['RTCPeerConnection']>,
  listener: (stream: NativeRemoteMediaStream) => void,
) {
  const onTrack = (event: unknown) => {
    const stream = (event as { streams?: unknown[] } | undefined)?.streams?.[0];
    if (stream && typeof stream === 'object') listener(stream as NativeRemoteMediaStream);
  };
  if (peer.addEventListener && peer.removeEventListener) {
    peer.addEventListener('track', onTrack);
    return () => peer.removeEventListener?.('track', onTrack);
  }
  const previous = peer.ontrack;
  peer.ontrack = onTrack;
  return () => {
    if (peer.ontrack === onTrack) peer.ontrack = previous ?? null;
  };
}
