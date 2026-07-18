export type NativeRemoteMediaStream = object;

export type WhepPeerDescription = {
  type: 'offer' | 'answer';
  sdp: string;
};

export type MobileIceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

export type NativeWhepPeerAdapter = {
  createOffer(): Promise<WhepPeerDescription | string>;
  setLocalDescription(description: WhepPeerDescription): Promise<void>;
  getLocalDescription?(): WhepPeerDescription | undefined;
  waitForIceGatheringComplete?(timeoutMs: number): Promise<void>;
  setRemoteDescription(description: WhepPeerDescription): Promise<void>;
  subscribeToRemoteStream?(listener: (stream: NativeRemoteMediaStream) => void): () => void;
  /** Resolve only after native decoded-frame or sustained inbound-video evidence. */
  waitForRenderableMedia?(timeoutMs: number): Promise<void>;
  subscribeToConnectionFailure?(
    listener: (state: 'failed' | 'disconnected' | 'closed') => void,
  ): () => void;
  close(): void | Promise<void>;
};

export type NativeVideoPlaybackAdapter = {
  attachRemoteStream(stream: NativeRemoteMediaStream): void | Promise<void>;
  detachRemoteStream(): void | Promise<void>;
};

export type NativeWebRtcVideoAdapter = {
  createPeerConnection(iceServers?: MobileIceServer[]): NativeWhepPeerAdapter | null;
  videoPlayback: NativeVideoPlaybackAdapter;
};

/** No native Product WHEP route exists, so global peer creation is disabled. */
export function createGlobalWhepPeerAdapter(): NativeWhepPeerAdapter | null {
  return null;
}
