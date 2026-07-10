export type NativeRemoteMediaStream = object;

export type WhepPeerDescription = {
  type: 'offer' | 'answer';
  sdp: string;
};

export type NativeWhepPeerAdapter = {
  createOffer(): Promise<WhepPeerDescription | string>;
  setLocalDescription(description: WhepPeerDescription): Promise<void>;
  setRemoteDescription(description: WhepPeerDescription): Promise<void>;
  subscribeToRemoteStream?(
    listener: (stream: NativeRemoteMediaStream) => void,
  ): () => void;
  close(): void | Promise<void>;
};

export type NativeVideoPlaybackAdapter = {
  attachRemoteStream(stream: NativeRemoteMediaStream): void | Promise<void>;
  detachRemoteStream(): void | Promise<void>;
};

export type NativeWebRtcVideoAdapter = {
  createPeerConnection(): NativeWhepPeerAdapter | null;
  videoPlayback: NativeVideoPlaybackAdapter;
};

type BrowserLikePeer = {
  createOffer?: () => Promise<WhepPeerDescription | string>;
  setLocalDescription?: (description: WhepPeerDescription) => Promise<void>;
  setRemoteDescription?: (description: WhepPeerDescription) => Promise<void>;
  addEventListener?: (name: 'track', listener: (event: unknown) => void) => void;
  removeEventListener?: (name: 'track', listener: (event: unknown) => void) => void;
  ontrack?: ((event: unknown) => void) | null;
  close?: () => void;
};

export function createGlobalWhepPeerAdapter(): NativeWhepPeerAdapter | null {
  const PeerConnection = (
    globalThis as unknown as { RTCPeerConnection?: new () => BrowserLikePeer }
  ).RTCPeerConnection;
  if (!PeerConnection) return null;

  const peer = new PeerConnection();
  if (
    typeof peer.createOffer !== 'function' ||
    typeof peer.setLocalDescription !== 'function' ||
    typeof peer.setRemoteDescription !== 'function' ||
    typeof peer.close !== 'function'
  ) {
    peer.close?.();
    return null;
  }

  return {
    createOffer: () => peer.createOffer!(),
    setLocalDescription: (description) => peer.setLocalDescription!(description),
    setRemoteDescription: (description) => peer.setRemoteDescription!(description),
    subscribeToRemoteStream: (listener) => subscribeToTrackStream(peer, listener),
    close: () => peer.close!(),
  };
}

function subscribeToTrackStream(
  peer: BrowserLikePeer,
  listener: (stream: NativeRemoteMediaStream) => void,
) {
  const onTrack = (event: unknown) => {
    const streams = (event as { streams?: unknown[] } | undefined)?.streams;
    const stream = streams?.[0];
    if (stream && typeof stream === 'object') {
      listener(stream as NativeRemoteMediaStream);
    }
  };

  if (peer.addEventListener && peer.removeEventListener) {
    peer.addEventListener('track', onTrack);
    return () => peer.removeEventListener?.('track', onTrack);
  }

  const previous = peer.ontrack;
  peer.ontrack = onTrack;
  return () => {
    if (peer.ontrack === onTrack) {
      peer.ontrack = previous ?? null;
    }
  };
}
